use super::connection::Connection;
use crate::application::integration::service::AgentRunner;
use crate::application::service::vault_catalog::{
    VaultCatalog, resolve_vault, split_vault_prefix, vault_name_matches,
};
use crate::domain::agent::{
    AgentCapabilities, AgentConfig, AgentLaunch, AgentOption, AgentSession, ElicitationDecision,
    PermissionDecision, PromptBlock,
    ToolServer,
};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

/// Destino de los eventos de los agentes (nombre del evento y contenido).
pub type AgentEventSink = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// Tiempo que un proceso sin sesiones sigue vivo, por si se abre otra conversación enseguida.
const IDLE_SHUTDOWN: Duration = Duration::from_secs(30);
/// Espera máxima a que el agente confirme el cierre de una sesión.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(5);
/// Conversaciones por proceso: con más, se lanza otro proceso del mismo agente. Así una
/// conversación con un turno largo o un fallo del proceso no arrastra a demasiadas otras.
pub const MAX_SESSIONS_PER_PROCESS: usize = 4;

/// Un proceso de agente ya saludado (`initialize`), compartido por todas sus sesiones.
struct AgentProcess {
    conn: Arc<Connection>,
    child: Option<Child>,
    capabilities: AgentCapabilities,
    sessions: HashSet<String>,
    /// Distingue este proceso de otro posterior con la misma clave.
    generation: u64,
}

/// Una conversación (sesión ACP) sobre un proceso.
struct RunningSession {
    process_key: String,
    conn: Arc<Connection>,
    capabilities: AgentCapabilities,
    /// Bóveda de la sesión y si el agente tiene el MCP de Synapse (para indicarle cómo leer las notas).
    cwd: String,
    has_synapse_tools: bool,
    /// Instrucciones de sesión pendientes de enviar con el primer mensaje.
    instructions: Option<String>,
}

/// Lanza cada agente como proceso hijo y conversa con él por ACP sobre `stdin`/`stdout`. Un mismo
/// proceso atiende todas las conversaciones de ese agente en esa bóveda (`session/new` por cada una).
#[derive(Clone)]
pub struct AgentRunnerImpl {
    sink: AgentEventSink,
    processes: Arc<Mutex<HashMap<String, AgentProcess>>>,
    sessions: Arc<Mutex<HashMap<String, RunningSession>>>,
    generation: Arc<AtomicU64>,
    idle_shutdown: Duration,
    /// Conversaciones por proceso de cada agente (si no está, [`MAX_SESSIONS_PER_PROCESS`]).
    limits: Arc<std::sync::Mutex<HashMap<String, usize>>>,
    /// Catálogo de bóvedas para resolver referencias `@Bóveda:/ruta` en `[Synapse Context]`.
    vault_catalog: Option<Arc<dyn VaultCatalog>>,
    /// Sesiones internas con un turno en curso y el texto que lleva respondido. Sus eventos no
    /// salen hacia la interfaz.
    internal: Arc<std::sync::Mutex<HashMap<String, String>>>,
}

/// Clave del proceso: el mismo agente, en la misma bóveda y lanzado igual.
fn process_key(agent_id: &str, cwd: &str, launch: &AgentLaunch) -> String {
    format!(
        "{agent_id}\u{0}{cwd}\u{0}{}\u{0}{}",
        launch.command,
        launch.args.join("\u{1}")
    )
}

impl AgentRunnerImpl {
    pub fn new(sink: AgentEventSink) -> Self {
        let internal: Arc<std::sync::Mutex<HashMap<String, String>>> = Arc::default();
        let sessions: Arc<Mutex<HashMap<String, RunningSession>>> = Arc::default();
        let sink = internal_sink(sink, internal.clone(), sessions.clone());
        Self {
            sink,
            processes: Arc::default(),
            sessions,
            generation: Arc::default(),
            idle_shutdown: IDLE_SHUTDOWN,
            limits: Arc::default(),
            vault_catalog: None,
            internal,
        }
    }

    pub fn with_vault_catalog(mut self, catalog: Arc<dyn VaultCatalog>) -> Self {
        self.vault_catalog = Some(catalog);
        self
    }

    async fn conn(&self, session_id: &str) -> Result<Arc<Connection>, String> {
        Ok(self.running(session_id).await?.0)
    }

    async fn running(
        &self,
        session_id: &str,
    ) -> Result<(Arc<Connection>, AgentCapabilities, Option<String>), String> {
        self.sessions
            .lock()
            .await
            .get(session_id)
            .map(|r| {
                (
                    r.conn.clone(),
                    r.capabilities.clone(),
                    r.has_synapse_tools.then(|| r.cwd.clone()),
                )
            })
            .ok_or_else(|| "agent session is no longer open".to_string())
    }

    /// Saludo ACP: devuelve lo que sabe hacer el agente.
    async fn handshake(conn: &Connection) -> Result<AgentCapabilities, String> {
        let init = conn.request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {
                    "fs": {"readTextFile": false, "writeTextFile": false},
                    "terminal": false,
                    "elicitation": {"form": {}, "url": {}},
                },
                "clientInfo": {"name": "synapsers", "version": env!("CARGO_PKG_VERSION")},
            }),
        )
        .await
        .map_err(|e| format!("Agent did not respond on startup: {e}"))?;
        Ok(capabilities_of(&init))
    }

    /// Lanza el proceso del agente, lo saluda y lo registra con `key`.
    async fn spawn_process(
        &self,
        key: &str,
        agent_id: &str,
        launch: &AgentLaunch,
        cwd: &str,
    ) -> Result<(Arc<Connection>, AgentCapabilities), String> {
        let mut child = Command::new(&launch.command)
            .args(&launch.args)
            .envs(&launch.env)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("Failed to launch agent «{}»: {e}", launch.command))?;
        let stdin = child.stdin.take().ok_or("missing agent stdin")?;
        let stdout = child.stdout.take().ok_or("missing agent stdout")?;
        if let Some(stderr) = child.stderr.take() {
            let id = agent_id.to_string();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    tracing::debug!(agent = %id, "{line}");
                }
            });
        }
        let generation = self.generation.fetch_add(1, Ordering::Relaxed);
        let conn = Connection::spawn(stdout, stdin, self.sink.clone(), {
            let runner = self.clone();
            let key = key.to_string();
            let agent = agent_id.to_string();
            move || {
                tokio::spawn(async move { runner.process_exited(&key, generation, &agent).await });
            }
        });
        let capabilities = Self::handshake(&conn).await?;
        self.processes.lock().await.insert(
            key.to_string(),
            AgentProcess {
                conn: conn.clone(),
                child: Some(child),
                capabilities: capabilities.clone(),
                sessions: HashSet::new(),
                generation,
            },
        );
        Ok((conn, capabilities))
    }

    /// El proceso terminó: sus conversaciones se cierran y la interfaz lo sabe.
    async fn process_exited(&self, key: &str, generation: u64, agent_id: &str) {
        let mut processes = self.processes.lock().await;
        let Some(process) = processes.get(key).filter(|p| p.generation == generation) else {
            return;
        };
        let ids: Vec<String> = process.sessions.iter().cloned().collect();
        processes.remove(key);
        drop(processes);
        let mut sessions = self.sessions.lock().await;
        for id in ids {
            if sessions.remove(&id).is_some() {
                (self.sink)(
                    "acp://status",
                    json!({"sessionId": id, "agentId": agent_id, "status": "stopped"}),
                );
            }
        }
    }

    /// Abre (o retoma) una sesión sobre un proceso ya saludado.
    #[allow(clippy::too_many_arguments)]
    async fn open_session(
        &self,
        key: &str,
        conn: Arc<Connection>,
        capabilities: AgentCapabilities,
        agent_id: &str,
        cwd: &str,
        tools: Vec<ToolServer>,
        instructions: Option<String>,
        resume: Option<String>,
        fork: bool,
    ) -> Result<AgentSession, String> {
        let mcp_servers = mcp_servers_for(&tools, &capabilities);
        // Retomar: el agente repite el historial con `session/update` antes de responder; la
        // interfaz aún no conoce la sesión y descarta esos eventos (ya tiene su transcripción).
        let (method, supported) = if fork {
            ("session/fork", capabilities.fork_session)
        } else {
            ("session/load", capabilities.load_session)
        };
        let loaded = match resume.filter(|_| supported) {
            Some(old) => conn
                .request(
                    method,
                    json!({"sessionId": old, "cwd": cwd, "mcpServers": mcp_servers}),
                )
                .await
                .inspect_err(|e| tracing::warn!("Falló {method} de la sesión {old}: {e}"))
                .ok()
                .map(|mut r| {
                    if !fork {
                        r["sessionId"] = json!(old);
                    }
                    r
                }),
            None => None,
        };
        let resumed = loaded.is_some();
        let result = match loaded {
            Some(r) => r,
            None => conn
                .request("session/new", json!({"cwd": cwd, "mcpServers": mcp_servers}))
                .await
                .map_err(|e| {
                    if e.to_ascii_lowercase().contains("auth") {
                        format!(
                            "Agent requires sign-in ({e}). Sign in from its CLI in a terminal \
                             (for example `agy` or `claude`) and reconnect."
                        )
                    } else {
                        format!("Agent could not open session: {e}")
                    }
                })?,
        };
        let id = result
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or("agent did not return a session ID")?
            .to_string();
        let (modes, current_mode) =
            options_of(result.get("modes"), "availableModes", "currentModeId", "id");
        let config = config_of(&result);
        if let Some(process) = self.processes.lock().await.get_mut(key) {
            process.sessions.insert(id.clone());
        }
        self.sessions.lock().await.insert(
            id.clone(),
            RunningSession {
                process_key: key.to_string(),
                conn,
                capabilities: capabilities.clone(),
                cwd: cwd.to_string(),
                has_synapse_tools: tools.iter().any(|t| t.name == SYNAPSE_TOOLS),
                // Una sesión retomada ya recibió las instrucciones
                instructions: instructions.filter(|_| !resumed),
            },
        );
        Ok(AgentSession {
            id,
            agent_id: agent_id.to_string(),
            cwd: cwd.to_string(),
            capabilities,
            modes,
            current_mode,
            config,
            tool_servers: tools.iter().map(|t| t.name.clone()).collect(),
            resumed,
        })
    }

    /// Cierra el proceso si sigue sin sesiones pasado el tiempo de espera.
    fn schedule_idle_shutdown(&self, key: String, generation: u64) {
        let runner = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(runner.idle_shutdown).await;
            let mut processes = runner.processes.lock().await;
            let idle = processes
                .get(&key)
                .is_some_and(|p| p.generation == generation && p.sessions.is_empty());
            if idle && let Some(mut process) = processes.remove(&key) {
                drop(processes);
                if let Some(child) = process.child.as_mut() {
                    let _ = child.kill().await;
                }
            }
        });
    }

    /// Procesos vivos (para las pruebas).
    #[cfg(test)]
    pub(super) async fn process_count(&self) -> usize {
        self.processes.lock().await.len()
    }

    #[cfg(test)]
    pub(super) fn with_idle_shutdown(mut self, idle: Duration) -> Self {
        self.idle_shutdown = idle;
        self
    }

    /// Registra un agente ya conectado como si fuera el proceso de `key` (para las pruebas).
    #[cfg(test)]
    pub(super) async fn register_process(
        &self,
        key: &str,
        reader: impl tokio::io::AsyncRead + Send + Unpin + 'static,
        writer: impl tokio::io::AsyncWrite + Send + Unpin + 'static,
    ) {
        let conn = Connection::spawn(reader, writer, self.sink.clone(), || {});
        let capabilities = Self::handshake(&conn).await.unwrap();
        self.processes.lock().await.insert(
            key.to_string(),
            AgentProcess {
                conn,
                child: None,
                capabilities,
                sessions: HashSet::new(),
                generation: 7,
            },
        );
    }

    /// Conecta con un agente ya establecido (sin proceso) y abre una sesión, para las pruebas.
    #[cfg(test)]
    pub(super) async fn open_with(
        &self,
        reader: impl tokio::io::AsyncRead + Send + Unpin + 'static,
        writer: impl tokio::io::AsyncWrite + Send + Unpin + 'static,
        cwd: &str,
    ) -> Result<AgentSession, String> {
        let conn = Connection::spawn(reader, writer, self.sink.clone(), || {});
        let capabilities = Self::handshake(&conn).await?;
        self.processes.lock().await.insert(
            "prueba".into(),
            AgentProcess {
                conn: conn.clone(),
                child: None,
                capabilities: capabilities.clone(),
                sessions: HashSet::new(),
                generation: u64::MAX,
            },
        );
        self.open_session(
            "prueba",
            conn,
            capabilities,
            "prueba",
            cwd,
            vec![],
            None,
            None,
            false,
        )
        .await
    }
}

impl AgentRunner for AgentRunnerImpl {
    async fn start(
        &self,
        agent_id: &str,
        launch: AgentLaunch,
        cwd: &str,
        tools: Vec<ToolServer>,
        instructions: Option<String>,
        resume: Option<String>,
        fork: bool,
    ) -> Result<AgentSession, String> {
        let base = process_key(agent_id, cwd, &launch);
        // Otra conversación con el mismo agente: se reutiliza un proceso suyo con sitio libre
        let limit = self
            .limits
            .lock()
            .ok()
            .and_then(|l| l.get(agent_id).copied())
            .unwrap_or(MAX_SESSIONS_PER_PROCESS)
            .max(1);
        let existing = self.processes.lock().await.iter().find_map(|(k, p)| {
            (k.starts_with(&base) && p.sessions.len() < limit)
                .then(|| (k.clone(), p.conn.clone(), p.capabilities.clone()))
        });
        let (key, conn, capabilities) = match existing {
            Some(found) => found,
            None => {
                let key = format!("{base}#{}", self.generation.load(Ordering::Relaxed));
                let (conn, caps) = self.spawn_process(&key, agent_id, &launch, cwd).await?;
                (key, conn, caps)
            }
        };
        self.open_session(
            &key,
            conn,
            capabilities,
            agent_id,
            cwd,
            tools,
            instructions,
            resume,
            fork,
        )
        .await
    }

    async fn prompt(&self, session_id: &str, blocks: Vec<PromptBlock>) -> Result<String, String> {
        let (conn, caps, vault) = self.running(session_id).await?;
        let instructions = self
            .sessions
            .lock()
            .await
            .get_mut(session_id)
            .and_then(|r| r.instructions.take());
        let mut prompt: Vec<Value> = Vec::new();
        if let Some(text) = instructions {
            prompt.push(json!({"type": "text", "text": text}));
        }
        prompt.extend(blocks.iter().map(|b| acp_block(b, &caps)));
        if let Some(hint) =
            vault.and_then(|v| synapse_hint(&blocks, &v, self.vault_catalog.as_deref()))
        {
            prompt.push(json!({"type": "text", "text": hint}));
        }
        let result = conn
            .request(
                "session/prompt",
                json!({"sessionId": session_id, "prompt": prompt}),
            )
            .await?;
        Ok(result
            .get("stopReason")
            .and_then(Value::as_str)
            .unwrap_or("end_turn")
            .to_string())
    }

    async fn prompt_text(&self, session_id: &str, blocks: Vec<PromptBlock>) -> Result<String, String> {
        if let Ok(mut map) = self.internal.lock() {
            map.insert(session_id.to_string(), String::new());
        }
        let stop = self.prompt(session_id, blocks).await;
        let text = self
            .internal
            .lock()
            .ok()
            .and_then(|mut map| map.remove(session_id))
            .unwrap_or_default();
        match stop?.as_str() {
            "cancelled" => Err("cancelled".into()),
            _ => Ok(text.trim().to_string()),
        }
    }

    async fn cancel(&self, session_id: &str) -> Result<(), String> {
        self.conn(session_id)
            .await?
            .notify("session/cancel", json!({"sessionId": session_id}))
            .await
    }

    async fn respond_permission(
        &self,
        session_id: &str,
        request_id: &str,
        decision: PermissionDecision,
    ) -> Result<(), String> {
        let outcome = match decision {
            PermissionDecision::Selected { option_id } => {
                json!({"outcome": "selected", "optionId": option_id})
            }
            PermissionDecision::Cancelled => json!({"outcome": "cancelled"}),
        };
        self.conn(session_id)
            .await?
            .answer_permission(request_id, outcome)
            .await
    }

    async fn respond_elicitation(
        &self,
        session_id: &str,
        request_id: &str,
        decision: ElicitationDecision,
    ) -> Result<(), String> {
        let result = match decision {
            ElicitationDecision::Accept {
                content: Some(content),
            } => json!({"action": "accept", "content": content}),
            ElicitationDecision::Accept { content: None } => json!({"action": "accept"}),
            ElicitationDecision::Decline => json!({"action": "decline"}),
            ElicitationDecision::Cancel => json!({"action": "cancel"}),
        };
        self.conn(session_id)
            .await?
            .answer_elicitation(request_id, result)
            .await
    }

    async fn set_mode(&self, session_id: &str, mode_id: &str) -> Result<(), String> {
        self.conn(session_id)
            .await?
            .request(
                "session/set_mode",
                json!({"sessionId": session_id, "modeId": mode_id}),
            )
            .await
            .map(|_| ())
    }

    async fn set_model(&self, session_id: &str, model_id: &str) -> Result<(), String> {
        self.conn(session_id)
            .await?
            .request(
                "session/set_model",
                json!({"sessionId": session_id, "modelId": model_id}),
            )
            .await
            .map(|_| ())
    }

    async fn set_option(
        &self,
        session_id: &str,
        option_id: &str,
        value: &str,
    ) -> Result<AgentConfig, String> {
        self.conn(session_id)
            .await?
            .request(
                "session/set_config_option",
                json!({"sessionId": session_id, "configId": option_id, "value": value}),
            )
            .await
            .map(|r| config_of(&r))
    }

    async fn set_title(&self, session_id: &str, title: &str) -> Result<String, String> {
        let result = self
            .conn(session_id)
            .await?
            .request(
                "session/set_title",
                json!({"sessionId": session_id, "title": title}),
            )
            .await?;
        // El agente puede recortarlo o limpiarlo: manda el que devuelve
        Ok(result["title"].as_str().unwrap_or(title).to_string())
    }

    async fn title(&self, session_id: &str) -> Result<Option<String>, String> {
        let (conn, cwd) = {
            let sessions = self.sessions.lock().await;
            let session = sessions
                .get(session_id)
                .ok_or("agent session is no longer open")?;
            if !session.capabilities.list_sessions {
                return Ok(None);
            }
            (session.conn.clone(), session.cwd.clone())
        };
        let mut params = json!({"cwd": cwd});
        for _ in 0..MAX_SESSION_PAGES {
            let page = conn.request("session/list", params.clone()).await?;
            let found = page["sessions"]
                .as_array()
                .and_then(|s| s.iter().find(|s| s["sessionId"] == session_id));
            if let Some(found) = found {
                return Ok(found["title"]
                    .as_str()
                    .filter(|t| !t.trim().is_empty())
                    .map(str::to_string));
            }
            let Some(cursor) = page["nextCursor"].as_str() else {
                break;
            };
            params["cursor"] = json!(cursor);
        }
        Ok(None)
    }

    fn set_process_limit(&self, agent_id: &str, limit: usize) {
        if let Ok(mut l) = self.limits.lock() {
            l.insert(agent_id.to_string(), limit.max(1));
        }
    }

    /// Cierra la conversación; el proceso sigue para las demás y se apaga cuando no queda ninguna.
    async fn stop(&self, session_id: &str) -> Result<(), String> {
        let Some(session) = self.sessions.lock().await.remove(session_id) else {
            return Ok(());
        };
        let params = json!({"sessionId": session_id});
        // Se cancela por si estaba trabajando
        let _ = session.conn.notify("session/cancel", params.clone()).await;
        // `session/close` (nunca `session/delete`: se podrá retomar) libera lo que el agente tenga
        // abierto para ella; Claude mantiene un proceso por sesión, que cancelar no cierra
        if session.capabilities.close_session {
            let close = session.conn.request("session/close", params);
            match tokio::time::timeout(CLOSE_TIMEOUT, close).await {
                Ok(Ok(_)) => {}
                Ok(Err(e)) => tracing::warn!("Falló session/close de la sesión {session_id}: {e}"),
                Err(_) => tracing::warn!("session/close de la sesión {session_id} no respondió a tiempo"),
            }
        }
        let mut processes = self.processes.lock().await;
        if let Some(process) = processes.get_mut(&session.process_key) {
            process.sessions.remove(session_id);
            if process.sessions.is_empty() {
                self.schedule_idle_shutdown(session.process_key.clone(), process.generation);
            }
        }
        Ok(())
    }
}

/// Envuelve el destino de eventos: los de una sesión interna no salen; se junta el texto de la
/// respuesta (desde la última herramienta, sin la narración previa) y se rechazan sus permisos y
/// preguntas, que nadie podría contestar.
fn internal_sink(
    outer: AgentEventSink,
    internal: Arc<std::sync::Mutex<HashMap<String, String>>>,
    sessions: Arc<Mutex<HashMap<String, RunningSession>>>,
) -> AgentEventSink {
    Arc::new(move |name: &str, payload: Value| {
        let sid = payload.get("sessionId").and_then(Value::as_str).unwrap_or_default();
        let Ok(mut map) = internal.lock() else {
            return outer(name, payload);
        };
        let Some(buf) = map.get_mut(sid) else {
            drop(map);
            return outer(name, payload);
        };
        match name {
            "acp://stream" if payload.get("kind").and_then(Value::as_str) == Some("message") => {
                buf.push_str(payload.get("text").and_then(Value::as_str).unwrap_or_default());
            }
            "acp://tool-call" => buf.clear(),
            "acp://permission-request" | "acp://elicitation-request" => {
                let permission = name == "acp://permission-request";
                let (sid, sessions) = (sid.to_string(), sessions.clone());
                let request = payload
                    .get("requestId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                // Rechazar la herramienta (no `cancelled`, que en ACP corta el turno entero)
                let reject = payload
                    .get("options")
                    .and_then(Value::as_array)
                    .and_then(|opts| {
                        ["reject_once", "reject_always"].iter().find_map(|kind| {
                            opts.iter()
                                .find(|o| o.get("kind").and_then(Value::as_str) == Some(kind))
                                .and_then(|o| o.get("id").cloned())
                        })
                    });
                let outcome = match reject {
                    Some(id) => json!({"outcome": "selected", "optionId": id}),
                    None => json!({"outcome": "cancelled"}),
                };
                tokio::spawn(async move {
                    let conn = sessions.lock().await.get(&sid).map(|r| r.conn.clone());
                    if let Some(conn) = conn {
                        let _ = if permission {
                            conn.answer_permission(&request, outcome).await
                        } else {
                            conn.answer_elicitation(&request, json!({"action": "cancel"})).await
                        };
                    }
                });
            }
            _ => {}
        }
    })
}

/// Páginas de `session/list` que se recorren buscando una sesión.
const MAX_SESSION_PAGES: usize = 10;

/// Nombre con que se inyecta el MCP de Synapse en las sesiones.
pub const SYNAPSE_TOOLS: &str = "synapse_instance";

/// Extrae referencias `[@]Bóveda:/ruta` de un texto (entre backticks si tienen espacios o sueltas).
fn extract_vault_refs(text: &str) -> Vec<(String, String, String)> {
    let mut out = Vec::new();
    let mut rest = text;
    let mut push_candidate = |raw: &str| {
        if let Some((vault, rel)) = split_vault_prefix(raw) {
            out.push((raw.to_string(), vault.to_string(), rel.to_string()));
        }
    };
    while let Some(open) = rest.find('`') {
        let before = &rest[..open];
        for tok in before.split_whitespace() {
            let trimmed = tok
                .trim_start_matches(['(', '[', '<', '"', '\''])
                .trim_end_matches([',', ';', ')', ']', '>', '"', '\'', '?', '!', '.']);
            push_candidate(trimmed);
        }
        let after_open = &rest[open + 1..];
        if let Some(close) = after_open.find('`') {
            let inside = &after_open[..close];
            if !inside.contains('\n') {
                push_candidate(inside.trim());
            }
            rest = &after_open[close + 1..];
        } else {
            rest = after_open;
            break;
        }
    }
    for tok in rest.split_whitespace() {
        let trimmed = tok
            .trim_start_matches(['(', '[', '<', '"', '\''])
            .trim_end_matches([',', ';', ')', ']', '>', '"', '\'', '?', '!', '.']);
        push_candidate(trimmed);
    }
    out
}

/// Herramienta MCP sugerida según la extensión o tipo de ruta.
fn suggested_tool_for(rel_path: &str) -> &'static str {
    let clean = rel_path.trim();
    if clean.is_empty() || clean.ends_with('/') {
        return "list_folder_contents";
    }
    let lower = clean.to_lowercase();
    if lower.ends_with(".pdf") {
        return "read_pdf_document";
    }
    if [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".drawio", ".excalidraw", ".d2", ".mmd", ".puml"]
        .iter()
        .any(|ext| lower.ends_with(ext))
    {
        return "render_diagram";
    }
    "read_note"
}

/// Indicación para que el agente lea las notas adjuntas y referencias `@Bóveda:/ruta` con el MCP
/// de Synapse, sabiendo cuál es la bóveda activa por defecto.
fn synapse_hint(
    blocks: &[PromptBlock],
    vault: &str,
    catalog: Option<&dyn VaultCatalog>,
) -> Option<String> {
    let active_path = std::path::Path::new(vault);
    let active_name = active_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or(vault);
    let rel = |p: &str| {
        p.strip_prefix(vault)
            .unwrap_or(p)
            .trim_start_matches('/')
            .to_string()
    };
    // Una carpeta llega como archivo cuyo nombre acaba en `/`
    let folders: Vec<String> = blocks
        .iter()
        .filter_map(|b| match b {
            PromptBlock::File { path, name } if name.ends_with('/') => {
                Some(format!("`{}`", rel(path)))
            }
            _ => None,
        })
        .collect();
    let notes: Vec<String> = blocks
        .iter()
        .filter_map(|b| match b {
            PromptBlock::File { path, name } if !name.ends_with('/') => {
                Some(format!("`{}`", rel(path)))
            }
            PromptBlock::Selection {
                path,
                start_line,
                end_line,
                ..
            } if *start_line > 0 => {
                Some(format!("`{}` (lines {start_line}-{end_line})", rel(path)))
            }
            PromptBlock::Selection { path, .. } => Some(format!("`{}`", rel(path))),
            _ => None,
        })
        .collect();

    // Referencias `[@]Bóveda:/ruta` detectadas en el texto y validadas contra la bóveda activa o el catálogo
    let vaults = catalog.map(|c| c.list()).unwrap_or_default();
    let active_canon = active_path.canonicalize().ok();
    let mut seen_refs = HashSet::new();
    let mut ref_lines = Vec::new();
    for block in blocks {
        let PromptBlock::Text { text } = block else {
            continue;
        };
        for (raw, token, rel_path) in extract_vault_refs(text) {
            let (resolved_name, is_active) = if vault_name_matches(active_name, &token) {
                (active_name.to_string(), true)
            } else if let Ok(v) = resolve_vault(&vaults, &token) {
                let same = v.path == active_path
                    || active_canon
                        .as_ref()
                        .is_some_and(|ac| v.path.canonicalize().ok().as_ref() == Some(ac));
                (v.name, same)
            } else {
                continue;
            };
            let key = (resolved_name.to_lowercase(), rel_path.clone());
            if !seen_refs.insert(key) {
                continue;
            }
            let tool = suggested_tool_for(&rel_path);
            let param = if tool == "list_folder_contents" {
                "parent_path"
            } else {
                "relative_path"
            };
            let line = if is_active {
                format!(
                    "- `{raw}` → active vault `{resolved_name}`, `{param}: \"{rel_path}\"` \
                     (use `{tool}` on `{SYNAPSE_TOOLS}`; no `vault` param needed)."
                )
            } else {
                format!(
                    "- `{raw}` → vault `{resolved_name}`, `{param}: \"{rel_path}\"` \
                     (use `{tool}` on `{SYNAPSE_TOOLS}` with `vault: \"{resolved_name}\"`)."
                )
            };
            ref_lines.push(line);
        }
    }

    let mut parts: Vec<String> = Vec::new();
    if !notes.is_empty() {
        // Imágenes y diagramas adjuntos (también un `.drawio.png`): no se leen con read_note
        let visual = |n: &String| {
            let l = n.to_lowercase();
            [".png`", ".jpg`", ".jpeg`", ".gif`", ".webp`", ".svg`", ".drawio`", ".excalidraw`", ".d2`", ".mmd`", ".puml`"]
                .iter()
                .any(|ext| l.contains(ext))
        };
        let visual_hint = if notes.iter().any(visual) {
            " To inspect an attached image or diagram (.png, .svg, .drawio.png, .excalidraw, .d2, .mmd…), use \
             `render_diagram` with `relative_path`; for the text and structure (containers and \
             edges) of a draw.io file, use `extract_note_diagrams`."
        } else {
            ""
        };
        parts.push(format!(
            "[Synapse Context] Active vault in `{SYNAPSE_TOOLS}`: `{active_name}`. \
             The attached notes are in this vault: {}. \
             Read them with the MCP tool `read_note` on server `{SYNAPSE_TOOLS}` using `relative_path`; \
             for long notes first request `mode: \"outline_only\"` and then `mode: \"section\"` or \
             `\"chunk\"` (`start_line`, `line_count`) instead of reading the whole file.{visual_hint} Server \
             `{SYNAPSE_TOOLS}` also provides search, links, backlinks, and Git on the vault.",
            notes.join(", ")
        ));
    }
    if !folders.is_empty() {
        parts.push(format!(
            "[Synapse Context] Active vault in `{SYNAPSE_TOOLS}`: `{active_name}`. \
             The attached folders are in this vault: {}. \
             Browse their contents with the MCP tool `list_folder_contents` on server \
             `{SYNAPSE_TOOLS}`.",
            folders.join(", ")
        ));
    }
    if !ref_lines.is_empty() {
        parts.push(format!(
            "[Synapse Context] Active vault in `{SYNAPSE_TOOLS}`: `{active_name}`. \
             Vault references detected in the message:\n{}",
            ref_lines.join("\n")
        ));
    }
    (!parts.is_empty()).then(|| parts.join("\n"))
}

/// Capacidades que el agente anuncia en `initialize`.
fn capabilities_of(init: &Value) -> AgentCapabilities {
    let caps = &init["agentCapabilities"];
    let flag = |v: &Value| v.as_bool().unwrap_or(false);
    AgentCapabilities {
        image: flag(&caps["promptCapabilities"]["image"]),
        embedded_context: flag(&caps["promptCapabilities"]["embeddedContext"]),
        tools_over_http: flag(&caps["mcpCapabilities"]["http"]),
        load_session: flag(&caps["loadSession"]),
        fork_session: caps["sessionCapabilities"]["fork"].is_object(),
        session_title: caps["sessionCapabilities"]["title"].is_object(),
        list_sessions: caps["sessionCapabilities"]["list"].is_object(),
        close_session: caps["sessionCapabilities"]["close"].is_object(),
    }
}

/// Servidores MCP para `session/new`: HTTP si el agente lo admite, si no un proceso por stdio.
fn mcp_servers_for(tools: &[ToolServer], caps: &AgentCapabilities) -> Vec<Value> {
    tools
        .iter()
        .filter_map(|t| match (&t.http_url, &t.process) {
            (Some(url), _) if caps.tools_over_http => {
                Some(json!({
                    "type": "http",
                    "name": t.name,
                    "url": url,
                    "headers": name_value_list(&t.http_headers),
                }))
            }
            (_, Some(p)) => Some(json!({
                "name": t.name,
                "command": p.command,
                "args": p.args,
                "env": name_value_list(&p.env),
            })),
            _ => None,
        })
        .collect()
}

/// Cabeceras y variables de entorno, como las pide ACP.
fn name_value_list(values: &std::collections::BTreeMap<String, String>) -> Vec<Value> {
    values
        .iter()
        .map(|(name, value)| json!({"name": name, "value": value}))
        .collect()
}

/// Lista de opciones (modos o modelos) de la respuesta de `session/new`.
fn options_of(
    block: Option<&Value>,
    list: &str,
    current: &str,
    id_key: &str,
) -> (Vec<AgentOption>, Option<String>) {
    let Some(block) = block else {
        return (vec![], None);
    };
    let options = block[list]
        .as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|o| {
                    Some(AgentOption {
                        id: o[id_key].as_str()?.to_string(),
                        name: o["name"].as_str().unwrap_or_default().to_string(),
                        description: o["description"].as_str().map(str::to_string),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    (options, block[current].as_str().map(str::to_string))
}

/// Modelo y esfuerzo de una respuesta con `configOptions`; si el agente no los anuncia ahí, el modelo
/// sale del bloque `models`. Los agentes que mandan ambos mezclan el esfuerzo en `models`.
pub(super) fn config_of(v: &Value) -> AgentConfig {
    let select = |category: &str, ids: &[&str]| {
        let all = v["configOptions"].as_array()?;
        let found = all
            .iter()
            .find(|o| o["category"] == category)
            .or_else(|| all.iter().find(|o| ids.iter().any(|id| o["id"] == *id)))?;
        let id = found["id"].as_str()?.to_string();
        // Las opciones pueden venir agrupadas
        let options: Vec<AgentOption> = found["options"]
            .as_array()?
            .iter()
            .flat_map(|o| match o["options"].as_array() {
                Some(group) => group.iter().collect::<Vec<_>>(),
                None => vec![o],
            })
            .filter_map(|o| {
                Some(AgentOption {
                    id: o["value"].as_str()?.to_string(),
                    name: o["name"].as_str().unwrap_or_default().to_string(),
                    description: o["description"].as_str().map(str::to_string),
                })
            })
            .collect();
        let current = found["currentValue"].as_str().map(str::to_string);
        Some((id, options, current))
    };
    let mut config = AgentConfig::default();
    match select("model", &["model"]) {
        Some((id, options, current)) => {
            config.model_option = Some(id);
            config.models = options;
            config.current_model = current;
        }
        None => {
            (config.models, config.current_model) = options_of(
                v.get("models"),
                "availableModels",
                "currentModelId",
                "modelId",
            );
        }
    }
    if let Some((id, options, current)) = select("thought_level", &["thought_level", "effort"]) {
        config.effort_option = Some(id);
        config.efforts = options;
        config.current_effort = current;
    }
    config
}

fn file_uri(path: &str) -> String {
    format!("file://{}", path.replace(' ', "%20"))
}

/// Traduce una parte del mensaje a un bloque de contenido ACP según lo que acepta el agente.
fn acp_block(block: &PromptBlock, caps: &AgentCapabilities) -> Value {
    match block {
        PromptBlock::Text { text } => json!({"type": "text", "text": text}),
        PromptBlock::File { path, name } => {
            json!({"type": "resource_link", "uri": file_uri(path), "name": name})
        }
        PromptBlock::Selection {
            path,
            text,
            start_line,
            end_line,
        } => {
            // Línea 0: fragmento de la vista de lectura, sin números de línea
            let lines = (*start_line > 0).then_some((start_line, end_line));
            if caps.embedded_context {
                let uri = match lines {
                    Some((s, e)) => format!("{}#L{s}-L{e}", file_uri(path)),
                    None => file_uri(path),
                };
                json!({"type": "resource", "resource": {"uri": uri, "mimeType": "text/plain", "text": text}})
            } else {
                let place = match lines {
                    Some((s, e)) => format!("{path} (lines {s}-{e})"),
                    None => format!("{path} (excerpt)"),
                };
                json!({"type": "text", "text": format!("{place}:\n```\n{text}\n```")})
            }
        }
        PromptBlock::Image { mime_type, data } if caps.image => {
            json!({"type": "image", "mimeType": mime_type, "data": data})
        }
        PromptBlock::Image { .. } => {
            json!({"type": "text", "text": "[image omitted: the agent does not accept images]"})
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, duplex};

    /// Agente ACP falso: responde el saludo, abre la sesión, emite un trozo de texto,
    /// pide permiso y termina el turno cuando se le responde.
    async fn fake_agent(io: tokio::io::DuplexStream) {
        let (r, mut w) = tokio::io::split(io);
        let mut lines = BufReader::new(r).lines();
        let mut prompt_id = None;
        while let Ok(Some(line)) = lines.next_line().await {
            let msg: Value = serde_json::from_str(&line).unwrap();
            let reply = match msg.get("method").and_then(Value::as_str) {
                Some("initialize") => {
                    vec![json!({"jsonrpc":"2.0","id":msg["id"],"result":{"protocolVersion":1}})]
                }
                Some("session/new") => {
                    vec![json!({"jsonrpc":"2.0","id":msg["id"],"result":{"sessionId":"ses-1"}})]
                }
                Some("session/prompt") => {
                    prompt_id = Some(msg["id"].clone());
                    vec![
                        json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"ses-1",
                            "update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Hola"}}}}),
                        json!({"jsonrpc":"2.0","id":"perm-7","method":"session/request_permission","params":{
                            "sessionId":"ses-1","toolCall":{"toolCallId":"t1","title":"Editar nota.md"},
                            "options":[{"optionId":"allow","name":"Permitir","kind":"allow_once"}]}}),
                    ]
                }
                None if msg["id"] == "perm-7" => {
                    assert_eq!(msg["result"]["outcome"]["optionId"], "allow");
                    vec![
                        json!({"jsonrpc":"2.0","id":prompt_id.clone().unwrap(),"result":{"stopReason":"end_turn"}}),
                    ]
                }
                _ => vec![],
            };
            for m in reply {
                w.write_all(format!("{m}\n").as_bytes()).await.unwrap();
            }
        }
    }

    #[tokio::test]
    async fn conversa_por_acp_con_streaming_y_permisos() {
        let events: Arc<StdMutex<Vec<(String, Value)>>> = Arc::default();
        let recorded = events.clone();
        let runner = AgentRunnerImpl::new(Arc::new(move |name, payload| {
            recorded.lock().unwrap().push((name.to_string(), payload));
        }));
        let (client, agent) = duplex(64 * 1024);
        tokio::spawn(fake_agent(agent));
        let (r, w) = tokio::io::split(client);
        let session = runner.open_with(r, w, "/boveda").await.unwrap();
        assert_eq!(session.id, "ses-1");

        let prompt = {
            let runner = runner.clone();
            tokio::spawn(async move {
                runner
                    .prompt(
                        "ses-1",
                        vec![PromptBlock::Text {
                            text: "hola".into(),
                        }],
                    )
                    .await
            })
        };
        // Esperar a que llegue la petición de permiso y aprobarla
        let request_id = loop {
            let found = events.lock().unwrap().iter().find_map(|(n, p)| {
                (n == "acp://permission-request")
                    .then(|| p["requestId"].as_str().unwrap().to_string())
            });
            if let Some(id) = found {
                break id;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        };
        runner
            .respond_permission(
                "ses-1",
                &request_id,
                PermissionDecision::Selected {
                    option_id: "allow".into(),
                },
            )
            .await
            .unwrap();
        assert_eq!(prompt.await.unwrap().unwrap(), "end_turn");

        let events = events.lock().unwrap();
        assert!(
            events
                .iter()
                .any(|(n, p)| n == "acp://stream" && p["text"] == "Hola" && p["kind"] == "message")
        );
        let perm = events
            .iter()
            .find(|(n, _)| n == "acp://permission-request")
            .unwrap();
        assert_eq!(perm.1["title"], "Editar nota.md");
        assert_eq!(perm.1["options"][0]["id"], "allow");
    }

    /// Agente falso para una sesión interna: escribe, pide permiso y, si se lo niegan, termina.
    async fn fake_internal_agent(io: tokio::io::DuplexStream) {
        let (r, mut w) = tokio::io::split(io);
        let mut lines = BufReader::new(r).lines();
        let mut prompt_id = None;
        let chunk = |text: &str| {
            json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"ses-1",
                "update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":text}}}})
        };
        while let Ok(Some(line)) = lines.next_line().await {
            let msg: Value = serde_json::from_str(&line).unwrap();
            let reply = match msg.get("method").and_then(Value::as_str) {
                Some("initialize") => {
                    vec![json!({"jsonrpc":"2.0","id":msg["id"],"result":{"protocolVersion":1}})]
                }
                Some("session/new") => {
                    vec![json!({"jsonrpc":"2.0","id":msg["id"],"result":{"sessionId":"ses-1"}})]
                }
                Some("session/prompt") => {
                    prompt_id = Some(msg["id"].clone());
                    vec![
                        chunk("Hola"),
                        json!({"jsonrpc":"2.0","id":"perm-7","method":"session/request_permission","params":{
                            "sessionId":"ses-1","toolCall":{"toolCallId":"t1","title":"Editar nota.md"},
                            "options":[{"optionId":"allow","name":"Permitir","kind":"allow_once"},
                                {"optionId":"deny","name":"Rechazar","kind":"reject_once"}]}}),
                    ]
                }
                None if msg["id"] == "perm-7" => {
                    assert_eq!(msg["result"]["outcome"]["outcome"], "selected");
                    assert_eq!(msg["result"]["outcome"]["optionId"], "deny");
                    vec![
                        chunk(" mundo\n"),
                        json!({"jsonrpc":"2.0","id":prompt_id.clone().unwrap(),"result":{"stopReason":"end_turn"}}),
                    ]
                }
                _ => vec![],
            };
            for m in reply {
                w.write_all(format!("{m}\n").as_bytes()).await.unwrap();
            }
        }
    }

    #[tokio::test]
    async fn una_sesion_interna_devuelve_el_texto_sin_emitir_eventos_y_niega_permisos() {
        let events: Arc<StdMutex<Vec<(String, Value)>>> = Arc::default();
        let recorded = events.clone();
        let runner = AgentRunnerImpl::new(Arc::new(move |name, payload| {
            recorded.lock().unwrap().push((name.to_string(), payload));
        }));
        let (client, agent) = duplex(64 * 1024);
        tokio::spawn(fake_internal_agent(agent));
        let (r, w) = tokio::io::split(client);
        runner.open_with(r, w, "/boveda").await.unwrap();

        let text = runner
            .prompt_text("ses-1", vec![PromptBlock::Text { text: "resume".into() }])
            .await
            .unwrap();
        assert_eq!(text, "Hola mundo");
        assert!(events.lock().unwrap().is_empty());
        assert!(runner.internal.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn conversa_por_acp_con_elicitacion_form_y_url() {
        async fn fake_elicitation_agent(stream: tokio::io::DuplexStream) {
            let (r, mut w) = tokio::io::split(stream);
            let mut lines = BufReader::new(r).lines();
            let mut prompt_id = None;
            while let Ok(Some(line)) = lines.next_line().await {
                let msg: Value = serde_json::from_str(&line).unwrap();
                let reply = match msg.get("method").and_then(Value::as_str) {
                    Some("initialize") => {
                        let cap = &msg["params"]["clientCapabilities"]["elicitation"];
                        assert!(cap["form"].is_object(), "debe anunciar elicitation.form");
                        assert!(cap["url"].is_object(), "debe anunciar elicitation.url");
                        vec![json!({"jsonrpc":"2.0","id":msg["id"],"result":{"protocolVersion":1}})]
                    }
                    Some("session/new") => {
                        vec![json!({"jsonrpc":"2.0","id":msg["id"],"result":{"sessionId":"ses-e"}})]
                    }
                    Some("session/prompt") => {
                        prompt_id = Some(msg["id"].clone());
                        vec![json!({
                            "jsonrpc": "2.0",
                            "id": "el-form",
                            "method": "elicitation/create",
                            "params": {
                                "sessionId": "ses-e",
                                "mode": "form",
                                "message": "¿Qué entorno?",
                                "requestedSchema": {
                                    "type": "object",
                                    "properties": {
                                        "env": { "type": "string", "enum": ["staging", "prod"] }
                                    },
                                    "required": ["env"]
                                }
                            }
                        })]
                    }
                    None if msg["id"] == "el-form" => {
                        assert_eq!(msg["result"]["action"], "accept");
                        assert_eq!(msg["result"]["content"]["env"], "staging");
                        vec![json!({
                            "jsonrpc": "2.0",
                            "id": "el-url",
                            "method": "elicitation/create",
                            "params": {
                                "sessionId": "ses-e",
                                "mode": "url",
                                "message": "Abre el enlace para continuar",
                                "url": "https://auth.example.com/device",
                                "elicitationId": "u-1"
                            }
                        })]
                    }
                    None if msg["id"] == "el-url" => {
                        assert_eq!(msg["result"]["action"], "decline");
                        assert!(msg["result"].get("content").is_none());
                        vec![json!({
                            "jsonrpc": "2.0",
                            "id": prompt_id.clone().unwrap(),
                            "result": {"stopReason": "end_turn"}
                        })]
                    }
                    _ => vec![],
                };
                for m in reply {
                    w.write_all(format!("{m}\n").as_bytes()).await.unwrap();
                }
            }
        }

        let events: Arc<StdMutex<Vec<(String, Value)>>> = Arc::default();
        let recorded = events.clone();
        let runner = AgentRunnerImpl::new(Arc::new(move |name, payload| {
            recorded.lock().unwrap().push((name.to_string(), payload));
        }));
        let (client, agent) = duplex(64 * 1024);
        tokio::spawn(fake_elicitation_agent(agent));
        let (r, w) = tokio::io::split(client);
        let session = runner.open_with(r, w, "/boveda").await.unwrap();
        assert_eq!(session.id, "ses-e");

        let prompt = {
            let runner = runner.clone();
            tokio::spawn(async move {
                runner
                    .prompt(
                        "ses-e",
                        vec![PromptBlock::Text {
                            text: "despliega".into(),
                        }],
                    )
                    .await
            })
        };

        let form_req = loop {
            let found = events.lock().unwrap().iter().find_map(|(n, p)| {
                (n == "acp://elicitation-request" && p["mode"] == "form")
                    .then(|| p["requestId"].as_str().unwrap().to_string())
            });
            if let Some(id) = found {
                break id;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        };
        runner
            .respond_elicitation(
                "ses-e",
                &form_req,
                ElicitationDecision::Accept {
                    content: Some(json!({"env": "staging"})),
                },
            )
            .await
            .unwrap();

        let url_req = loop {
            let found = events.lock().unwrap().iter().find_map(|(n, p)| {
                (n == "acp://elicitation-request" && p["mode"] == "url")
                    .then(|| p["requestId"].as_str().unwrap().to_string())
            });
            if let Some(id) = found {
                break id;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        };
        runner
            .respond_elicitation("ses-e", &url_req, ElicitationDecision::Decline)
            .await
            .unwrap();

        assert_eq!(prompt.await.unwrap().unwrap(), "end_turn");
    }

    /// Agente falso que abre una sesión distinta por cada `session/new`.
    async fn multi_session_agent(io: tokio::io::DuplexStream) {
        let (r, mut w) = tokio::io::split(io);
        let mut lines = BufReader::new(r).lines();
        let mut n = 0;
        while let Ok(Some(line)) = lines.next_line().await {
            let msg: Value = serde_json::from_str(&line).unwrap();
            let reply = match msg.get("method").and_then(Value::as_str) {
                Some("initialize") => {
                    json!({"jsonrpc":"2.0","id":msg["id"],"result":{"protocolVersion":1,
                        "agentCapabilities":{"sessionCapabilities":{"fork":{}}}}})
                }
                Some("session/fork") if msg["params"]["sessionId"] == "ses-1" => {
                    json!({"jsonrpc":"2.0","id":msg["id"],"result":{"sessionId":"ses-1-fork"}})
                }
                Some("session/fork") => {
                    json!({"jsonrpc":"2.0","id":msg["id"],"error":{"code":-1,"message":"no existe"}})
                }
                Some("session/new") => {
                    n += 1;
                    json!({"jsonrpc":"2.0","id":msg["id"],"result":{"sessionId": format!("ses-{n}")}})
                }
                _ => continue,
            };
            w.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
        }
    }

    #[tokio::test]
    async fn las_conversaciones_comparten_proceso_hasta_el_limite() {
        let runner = AgentRunnerImpl::new(Arc::new(|_, _| {}))
            .with_idle_shutdown(std::time::Duration::from_millis(50));
        // Un comando que no existe: si el runner intentara lanzar otro proceso, fallaría
        let launch = AgentLaunch {
            command: "/no/existe/agente".into(),
            ..Default::default()
        };
        let (client, agent) = duplex(64 * 1024);
        tokio::spawn(multi_session_agent(agent));
        let (r, w) = tokio::io::split(client);
        let key = format!("{}#0", process_key("falso", "/b", &launch));
        runner.register_process(&key, r, w).await;

        let mut ids = vec![];
        for _ in 0..MAX_SESSIONS_PER_PROCESS {
            let s = runner
                .start("falso", launch.clone(), "/b", vec![], None, None, false)
                .await
                .unwrap();
            ids.push(s.id);
        }
        assert_eq!(ids, ["ses-1", "ses-2", "ses-3", "ses-4"]);
        assert_eq!(runner.process_count().await, 1);
        // La quinta ya no cabe: intenta lanzar otro proceso
        let err = runner
            .start("falso", launch.clone(), "/b", vec![], None, None, false)
            .await
            .unwrap_err();
        assert!(err.contains("Failed to launch"), "{err}");

        // Con límite 1 por proceso, la siguiente conversación ya no cabe en el proceso existente
        runner.set_process_limit("falso", 1);
        let err = runner
            .start("falso", launch.clone(), "/b", vec![], None, None, false)
            .await
            .unwrap_err();
        assert!(err.contains("Failed to launch"), "{err}");
        runner.set_process_limit("falso", MAX_SESSIONS_PER_PROCESS);

        // Cerrar una deja sitio en el mismo proceso
        runner.stop("ses-2").await.unwrap();
        let s = runner
            .start("falso", launch.clone(), "/b", vec![], None, None, false)
            .await
            .unwrap();
        assert_eq!(s.id, "ses-5");

        // Sin conversaciones, el proceso se apaga tras la espera
        for id in ["ses-1", "ses-3", "ses-4", "ses-5"] {
            runner.stop(id).await.unwrap();
        }
        assert_eq!(runner.process_count().await, 1);
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        assert_eq!(runner.process_count().await, 0);
    }

    #[tokio::test]
    async fn bifurca_en_el_agente_y_si_no_puede_abre_una_sesion_nueva() {
        let runner = AgentRunnerImpl::new(Arc::new(|_, _| {}));
        let launch = AgentLaunch {
            command: "/no/existe/agente".into(),
            ..Default::default()
        };
        let (client, agent) = duplex(64 * 1024);
        tokio::spawn(multi_session_agent(agent));
        let (r, w) = tokio::io::split(client);
        runner
            .register_process(&format!("{}#0", process_key("falso", "/b", &launch)), r, w)
            .await;
        let start = |resume: Option<&str>, fork| {
            let resume = resume.map(str::to_string);
            runner.start("falso", launch.clone(), "/b", vec![], None, resume, fork)
        };
        let first = start(None, false).await.unwrap();
        assert!(first.capabilities.fork_session && !first.resumed);

        let forked = start(Some("ses-1"), true).await.unwrap();
        assert_eq!((forked.id.as_str(), forked.resumed), ("ses-1-fork", true));

        // Sin contexto en el agente: la interfaz lo reenvía (`resumed` es falso)
        let fallback = start(Some("perdida"), true).await.unwrap();
        assert_eq!((fallback.id.as_str(), fallback.resumed), ("ses-2", false));
    }

    /// Agente falso que nombra sus sesiones: las lista en dos páginas y deja renombrarlas.
    async fn titled_agent(io: tokio::io::DuplexStream) {
        let (r, mut w) = tokio::io::split(io);
        let mut lines = BufReader::new(r).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let msg: Value = serde_json::from_str(&line).unwrap();
            let id = &msg["id"];
            let reply = match msg.get("method").and_then(Value::as_str) {
                Some("initialize") => json!({"jsonrpc":"2.0","id":id,"result":{"protocolVersion":1,
                    "agentCapabilities":{"sessionCapabilities":{"title":{},"list":{}}}}}),
                Some("session/new") => json!({"jsonrpc":"2.0","id":id,"result":{"sessionId":"ses-1"}}),
                Some("session/list") if msg["params"]["cursor"] == "2" => {
                    json!({"jsonrpc":"2.0","id":id,"result":{"sessions":[{"sessionId":"ses-1","title":"La mía"}]}})
                }
                Some("session/list") => json!({"jsonrpc":"2.0","id":id,"result":{
                    "sessions":[{"sessionId":"otra","title":"Ajena"}],"nextCursor":"2"}}),
                Some("session/set_title") => {
                    let title = msg["params"]["title"].as_str().unwrap().to_uppercase();
                    json!({"jsonrpc":"2.0","id":id,"result":{"title":title}})
                }
                _ => continue,
            };
            w.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
        }
    }

    #[tokio::test]
    async fn al_parar_cierra_la_sesion_en_el_agente_si_lo_admite() {
        for (capabilities, expected) in [
            (json!({"close":{}}), &["session/cancel", "session/close"][..]),
            (json!({}), &["session/cancel"][..]),
        ] {
            let runner = AgentRunnerImpl::new(Arc::new(|_, _| {}));
            let (client, agent) = duplex(64 * 1024);
            let (seen, mut received) = tokio::sync::mpsc::unbounded_channel();
            tokio::spawn(async move {
                let (r, mut w) = tokio::io::split(agent);
                let mut lines = BufReader::new(r).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let msg: Value = serde_json::from_str(&line).unwrap();
                    let method = msg["method"].as_str().unwrap_or_default().to_string();
                    let result = match method.as_str() {
                        "initialize" => json!({"protocolVersion":1,
                            "agentCapabilities":{"sessionCapabilities":capabilities}}),
                        "session/new" => json!({"sessionId":"ses-1"}),
                        _ => json!({}),
                    };
                    seen.send(method).unwrap();
                    if let Some(id) = msg.get("id") {
                        let reply = json!({"jsonrpc":"2.0","id":id,"result":result});
                        w.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                    }
                }
            });
            let (r, w) = tokio::io::split(client);
            let session = runner.open_with(r, w, "/boveda").await.unwrap();
            runner.stop(&session.id).await.unwrap();
            let mut methods = Vec::new();
            // Tras `initialize` y `session/new`
            while methods.len() < 2 + expected.len() {
                let next = tokio::time::timeout(Duration::from_secs(2), received.recv()).await;
                methods.push(next.expect("no llegó el cierre").unwrap());
            }
            assert_eq!(&methods[2..], expected);
        }
    }

    #[tokio::test]
    async fn lee_y_cambia_el_nombre_de_la_sesion_en_el_agente() {
        let runner = AgentRunnerImpl::new(Arc::new(|_, _| {}));
        let (client, agent) = duplex(64 * 1024);
        tokio::spawn(titled_agent(agent));
        let (r, w) = tokio::io::split(client);
        let session = runner.open_with(r, w, "/boveda").await.unwrap();
        assert!(session.capabilities.session_title && session.capabilities.list_sessions);
        assert_eq!(runner.title("ses-1").await.unwrap().as_deref(), Some("La mía"));
        // Manda el nombre que devuelve el agente
        assert_eq!(runner.set_title("ses-1", "nuevo").await.unwrap(), "NUEVO");
        assert!(runner.set_title("cerrada", "x").await.is_err());
    }

    fn synapse_tools() -> Vec<ToolServer> {
        vec![ToolServer {
            name: "synapse".into(),
            http_url: Some("http://127.0.0.1:4700/mcp".into()),
            http_headers: [("x-clave".to_string(), "uno".to_string())].into(),
            process: Some(AgentLaunch {
                command: "/bin/synapsers".into(),
                args: vec!["--mcp".into()],
                env: [("CLAVE".to_string(), "dos".to_string())].into(),
            }),
        }]
    }

    #[test]
    fn el_mcp_va_por_http_si_el_agente_lo_admite() {
        let caps = AgentCapabilities {
            tools_over_http: true,
            ..Default::default()
        };
        let servers = mcp_servers_for(&synapse_tools(), &caps);
        assert_eq!(servers[0]["type"], "http");
        assert_eq!(servers[0]["url"], "http://127.0.0.1:4700/mcp");
        assert_eq!(servers[0]["headers"], json!([{"name": "x-clave", "value": "uno"}]));
    }

    #[test]
    fn el_mcp_va_por_stdio_si_no() {
        let servers = mcp_servers_for(&synapse_tools(), &AgentCapabilities::default());
        assert_eq!(servers[0]["command"], "/bin/synapsers");
        assert_eq!(servers[0]["args"][0], "--mcp");
        assert_eq!(servers[0]["env"], json!([{"name": "CLAVE", "value": "dos"}]));
        assert!(servers[0].get("type").is_none());
    }

    #[test]
    fn la_seleccion_se_incrusta_o_se_cita() {
        let sel = PromptBlock::Selection {
            path: "/b/n.md".into(),
            text: "hola".into(),
            start_line: 2,
            end_line: 3,
        };
        let embedded = acp_block(
            &sel,
            &AgentCapabilities {
                embedded_context: true,
                ..Default::default()
            },
        );
        assert_eq!(embedded["resource"]["uri"], "file:///b/n.md#L2-L3");
        let quoted = acp_block(&sel, &AgentCapabilities::default());
        assert!(quoted["text"].as_str().unwrap().contains("lines 2-3"));
    }

    #[test]
    fn lee_modelo_y_esfuerzo_de_config_options() {
        let r = json!({
            "models": {"currentModelId": "m-high", "availableModels": [{"modelId": "m-high", "name": "M (High)"}]},
            "configOptions": [
                {"id": "model", "category": "model", "type": "select", "currentValue": "m",
                 "options": [{"group": "g", "name": "G", "options": [{"value": "m", "name": "M"}]}, {"value": "n", "name": "N"}]},
                {"id": "effort", "category": "thought_level", "type": "select", "currentValue": "high",
                 "options": [{"value": "low", "name": "Low"}, {"value": "high", "name": "High"}]}]});
        let c = config_of(&r);
        assert_eq!(c.models.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["m", "n"]);
        assert_eq!(c.current_model.as_deref(), Some("m"));
        assert_eq!(c.model_option.as_deref(), Some("model"));
        assert_eq!(c.efforts.len(), 2);
        assert_eq!(c.current_effort.as_deref(), Some("high"));
        assert_eq!(c.effort_option.as_deref(), Some("effort"));

        // Sin configOptions: el modelo del bloque `models` y sin esfuerzo
        let old = config_of(&json!({"models": r["models"]}));
        assert_eq!(old.current_model.as_deref(), Some("m-high"));
        assert_eq!((old.model_option, old.efforts.len()), (None, 0));
    }

    #[test]
    fn lee_modos_y_modelos() {
        let r = json!({"models": {"currentModelId": "m2", "availableModels": [{"modelId": "m1", "name": "Uno"}, {"modelId": "m2", "name": "Dos"}]}});
        let (models, current) = options_of(
            r.get("models"),
            "availableModels",
            "currentModelId",
            "modelId",
        );
        assert_eq!(models.len(), 2);
        assert_eq!(current.as_deref(), Some("m2"));
    }

    /// Modelo y esfuerzo con un agente real, sin enviarle mensajes:
    /// `SYNAPSE_REAL_AGENT=claude-acp cargo test -- --ignored --nocapture modelo_real`.
    #[tokio::test]
    #[ignore]
    async fn modelo_real() {
        use crate::application::integration::service::AgentInstaller;
        use crate::infrastructure::integration::service::acp::{
            AgentInstallerImpl, registry::RegistryClient,
        };
        let agent = std::env::var("SYNAPSE_REAL_AGENT").unwrap_or_else(|_| "claude-acp".into());
        let launch = AgentInstallerImpl::new(RegistryClient::new())
            .ensure_installed(&agent)
            .await
            .unwrap();
        let vault = tempfile::tempdir().unwrap();
        let cwd = vault.path().to_string_lossy().into_owned();
        let runner = AgentRunnerImpl::new(Arc::new(|_, _| {}));
        let s = runner
            .start(&agent, launch, &cwd, vec![], None, None, false)
            .await
            .unwrap();
        let c = s.config;
        println!("modelo {:?} de {}", c.current_model, c.models.len());
        println!("esfuerzo {:?} de {}", c.current_effort, c.efforts.len());
        let option = c.model_option.expect("sin opción de modelo");
        for m in &c.models {
            match runner.set_option(&s.id, &option, &m.id).await {
                Ok(n) => {
                    println!("{} -> {:?}, esfuerzos {}", m.id, n.current_model, n.efforts.len());
                    if let Some((o, e)) = n.effort_option.zip(n.efforts.first()) {
                        let r = runner.set_option(&s.id, &o, &e.id).await.unwrap();
                        println!("   {} -> {:?}", e.id, r.current_effort);
                    }
                }
                Err(e) => println!("{} -> ERROR {e}", m.id),
            }
        }
        runner.stop(&s.id).await.unwrap();
    }

    /// Prueba real con un agente instalado: `SYNAPSE_REAL_AGENT=claude-acp|antigravity|github-copilot`,
    /// `SYNAPSE_MCP_BIN=<synapsers>` y `cargo test -- --ignored agente_real`. Descarga Claude a
    /// `XDG_DATA_HOME` si hace falta y usa la cuenta del usuario.
    #[tokio::test]
    #[ignore]
    async fn agente_real() {
        use crate::application::integration::service::AgentInstaller;
        use crate::infrastructure::integration::service::acp::{
            AgentInstallerImpl, registry::RegistryClient,
        };
        let agent = std::env::var("SYNAPSE_REAL_AGENT").unwrap_or_else(|_| "claude-acp".into());
        let launch = AgentInstallerImpl::new(RegistryClient::new())
            .ensure_installed(&agent)
            .await
            .unwrap();
        println!("lanzar: {} {:?}", launch.command, launch.args);
        let vault = tempfile::tempdir().unwrap();
        std::fs::write(
            vault.path().join("receta.md"),
            "# Receta secreta\n\nIngrediente clave: cardamomo.\n",
        )
        .unwrap();
        let cwd = vault.path().to_string_lossy().into_owned();
        let tools: Vec<ToolServer> = std::env::var("SYNAPSE_MCP_BIN")
            .map(|bin| {
                vec![ToolServer {
                    name: SYNAPSE_TOOLS.into(),
                    http_url: None,
                    http_headers: Default::default(),
                    process: Some(AgentLaunch {
                        command: bin,
                        args: vec!["--mcp".into(), "--vault".into(), cwd.clone()],
                        ..Default::default()
                    }),
                }]
            })
            .unwrap_or_default();
        let events: Arc<StdMutex<Vec<(String, Value)>>> = Arc::default();
        let recorded = events.clone();
        let runner = AgentRunnerImpl::new(Arc::new(move |name, payload| {
            recorded.lock().unwrap().push((name.to_string(), payload));
        }));
        let session = runner
            .start(&agent, launch, &cwd, tools, Some(crate::infrastructure::entrypoint::controller::tauri::agent_controller::session_instructions(&cwd, true)), None, false)
            .await
            .unwrap();
        println!("capacidades: {:?}", session.capabilities);
        println!(
            "modos: {:?} (actual {:?})",
            session.modes.iter().map(|m| &m.id).collect::<Vec<_>>(),
            session.current_mode
        );
        println!(
            "modelos: {:?} (actual {:?})",
            session.config.models.iter().map(|m| &m.id).collect::<Vec<_>>(),
            session.config.current_model
        );

        // Aprueba automáticamente lo que pida, para no bloquear la prueba
        let approver = {
            let runner = runner.clone();
            let events = events.clone();
            let id = session.id.clone();
            tokio::spawn(async move {
                let mut seen = 0;
                loop {
                    let pending: Vec<(String, String)> = events.lock().unwrap()[seen..]
                        .iter()
                        .filter(|(n, _)| n == "acp://permission-request")
                        .map(|(_, p)| {
                            (
                                p["requestId"].as_str().unwrap().to_string(),
                                p["options"][0]["id"].as_str().unwrap_or("").to_string(),
                            )
                        })
                        .collect();
                    seen = events.lock().unwrap().len();
                    for (req, opt) in pending {
                        println!("permiso aprobado: {req}");
                        let _ = runner
                            .respond_permission(
                                &id,
                                &req,
                                PermissionDecision::Selected { option_id: opt },
                            )
                            .await;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                }
            })
        };
        let stop = runner
            .prompt(
                &session.id,
                vec![
                    PromptBlock::Text {
                        text: std::env::var("SYNAPSE_REAL_PROMPT").unwrap_or_else(|_| {
                            "¿Qué ingrediente clave dice la nota adjunta? Responde en una línea.".into()
                        }),
                    },
                    PromptBlock::File {
                        path: format!("{cwd}/receta.md"),
                        name: "receta.md".into(),
                    },
                ],
            )
            .await;
        approver.abort();
        // Copia: el bloqueo no debe seguir vivo durante el `await` de abajo
        let events = events.lock().unwrap().clone();
        let reply: String = events
            .iter()
            .filter(|(n, p)| n == "acp://stream" && p["kind"] == "message")
            .map(|(_, p)| p["text"].as_str().unwrap_or(""))
            .collect();
        let kinds: std::collections::BTreeSet<&str> =
            events.iter().map(|(n, _)| n.as_str()).collect();
        let tools_used: Vec<String> = events
            .iter()
            .filter(|(n, _)| n == "acp://tool-call")
            .filter_map(|(_, p)| p["title"].as_str().map(str::to_string))
            .collect();
        println!(
            "fin: {stop:?}\neventos: {kinds:?}\nherramientas: {tools_used:?}\nrespuesta: {reply}"
        );
        for f in std::fs::read_dir(&cwd).unwrap().flatten() {
            println!("archivo en la bóveda: {}", f.file_name().to_string_lossy());
        }
        runner.stop(&session.id).await.unwrap();
        assert!(stop.is_ok());
        assert!(reply.to_lowercase().contains("cardamomo"));
    }

    #[test]
    fn indica_leer_las_notas_con_el_mcp_de_synapse() {
        let blocks = vec![
            PromptBlock::Text {
                text: "hola".into(),
            },
            PromptBlock::File {
                path: "/b/notas/a.md".into(),
                name: "a.md".into(),
            },
            PromptBlock::Selection {
                path: "/b/c.md".into(),
                text: "x".into(),
                start_line: 3,
                end_line: 5,
            },
        ];
        let hint = synapse_hint(&blocks, "/b", None).unwrap();
        assert!(hint.contains("Active vault in `synapse_instance`: `b`"));
        assert!(hint.contains("`notas/a.md`"));
        assert!(hint.contains("`c.md` (lines 3-5)"));
        assert!(hint.contains("read_note"));
        assert!(synapse_hint(&blocks[..1], "/b", None).is_none());

        // Una carpeta adjunta se lista, no se lee como nota
        let folder = PromptBlock::File {
            path: "/b/notas".into(),
            name: "notas/".into(),
        };
        let only = synapse_hint(std::slice::from_ref(&folder), "/b", None).unwrap();
        assert!(only.contains("`notas`") && only.contains("list_folder_contents"));
        assert!(!only.contains("read_note"));
        let both = synapse_hint(&[blocks[1].clone(), folder], "/b", None).unwrap();
        assert!(both.contains("read_note") && both.contains("list_folder_contents"));
    }

    #[test]
    fn resuelve_referencias_de_boveda_en_el_texto() {
        use crate::application::service::vault_catalog::VaultRef;
        use std::path::PathBuf;

        struct FakeCatalog(Vec<VaultRef>);
        impl VaultCatalog for FakeCatalog {
            fn list(&self) -> Vec<VaultRef> {
                self.0.clone()
            }
        }

        let catalog = FakeCatalog(vec![
            VaultRef {
                name: "BCP-MAINFRAME".into(),
                path: PathBuf::from("/vaults/BCP-MAINFRAME"),
                open: true,
            },
            VaultRef {
                name: "Mis Notas".into(),
                path: PathBuf::from("/vaults/Mis Notas"),
                open: true,
            },
        ]);
        let blocks = vec![PromptBlock::Text {
            text: "Revisa `@Mis_Notas:/guias/Guía CCE v2.1.pdf`, @BCP-MAINFRAME:/docs/flujo.md y https://ejemplo.com/x.".into(),
        }];
        let hint = synapse_hint(&blocks, "/vaults/BCP-MAINFRAME", Some(&catalog)).unwrap();
        assert!(hint.contains("Active vault in `synapse_instance`: `BCP-MAINFRAME`"));
        assert!(hint.contains("vault `Mis Notas`"));
        assert!(hint.contains("relative_path: \"guias/Guía CCE v2.1.pdf\""));
        assert!(hint.contains("read_pdf_document"));
        assert!(hint.contains("vault: \"Mis Notas\""));
        assert!(hint.contains("active vault `BCP-MAINFRAME`"));
        assert!(hint.contains("relative_path: \"docs/flujo.md\""));
        assert!(!hint.contains("ejemplo.com"));

        // Una referencia a una bóveda inexistente no genera ruido
        let unknown = vec![PromptBlock::Text {
            text: "mira @OtraInexistente:/foo.md".into(),
        }];
        assert!(synapse_hint(&unknown, "/vaults/BCP-MAINFRAME", Some(&catalog)).is_none());
    }
}
