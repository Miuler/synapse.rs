use crate::application::integration::service::AgentRunner;
use crate::application::service::conversation_hub::ConversationHub;
use crate::application::service::peer_instances::PeerInstances;
use crate::application::service::vault_catalog::UserPrompter;
use crate::domain::agent::{AgentSession, ConversationQueueStore, NextQueuedTurn, PromptBlock};
use crate::infrastructure::integration::service::acp::AgentRunnerImpl;
use crate::infrastructure::integration::service::peer_instances_impl::PeerInstancesImpl;
use crate::infrastructure::integration::service::vault_access_store::{
    read_vault_access, write_vault_access,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};

/// La ventana no espera al otro agente (encola), pero puede tener que abrir la ventana de otra
/// bóveda y esperar a que arranque.
const TIMEOUT: Duration = Duration::from_secs(60);

type Pending = Arc<Mutex<HashMap<String, mpsc::Sender<Result<Value, String>>>>>;

/// Fábrica asíncrona de sesiones ACP en segundo plano: `(agent_id, cwd, conversation_id) -> AgentSession`.
pub type PeerSessionStarter = Arc<
    dyn Fn(String, String, String) -> Pin<Box<dyn Future<Output = Result<AgentSession, String>> + Send>>
        + Send
        + Sync,
>;

/// Resumen de una conversación abierta en esta ventana, sincronizado desde el frontend para que
/// Rust pueda responder `list` y despachar prompts peer en segundo plano sin despertar al WebView.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredConversation {
    pub id: String,
    pub number: u32,
    pub handle: String,
    pub agent_id: String,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    pub title: String,
    pub status: String,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub incoming_from: Option<String>,
}

/// Decisión de permiso peer guardada en `.synapse/vault-access.json` (para Ajustes).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerDecision {
    pub path: String,
    pub vault: String,
    pub allowed: bool,
}

/// Instantánea del estado de conversaciones y permisos peer sincronizada desde el WebView.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerSyncSnapshot {
    #[serde(default)]
    pub vault_name: Option<String>,
    #[serde(default)]
    pub vault_path: Option<String>,
    #[serde(default)]
    pub default_agent_id: Option<String>,
    #[serde(default)]
    pub default_agent_name: Option<String>,
    #[serde(default)]
    pub conversations: Vec<RegisteredConversation>,
    /// Decisiones heredadas de `localStorage` (se fusionan una sola vez en `.synapse/vault-access.json`).
    #[serde(default)]
    pub accepted_vaults: HashMap<String, bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RemoteReplyTarget {
    remote_path: String,
    remote_conv_id: String,
    from_handle: String,
    from_agent: String,
    from_title: String,
    from_vault: String,
    from_path: String,
    hops: u32,
    /// Evita bucles de reintento cuando el fallback de agente también falla.
    #[serde(default)]
    retried: bool,
}

#[derive(Default)]
struct PeerRegistry {
    synced: bool,
    vault_name: String,
    vault_path: String,
    default_agent_id: Option<String>,
    default_agent_name: Option<String>,
    /// Último agente que completó un turno con éxito (fallback ante sesión expirada).
    last_working_agent: Option<(String, String)>,
    /// Sesiones que fallaron por autenticación (`session_id -> detalle del error`).
    failed_auth_sessions: HashMap<String, String>,
    conversations: Vec<RegisteredConversation>,
    accepted_vaults: BTreeMap<String, bool>,
    peer_threads: BTreeMap<String, String>,
    /// Texto acumulado de respuesta del asistente mientras corre un turno en segundo plano.
    active_output: HashMap<String, String>,
    /// Sesiones que ya tienen un worker de Rust drenando la cola unificada.
    running_workers: HashSet<String>,
}

/// Detecta errores de autenticación / sesión OAuth expirada para saltar esa sesión y reintentar.
fn is_auth_error(err: &str) -> bool {
    let lower = err.to_lowercase();
    lower.contains("authentication")
        || lower.contains("authenticate")
        || lower.contains("oauth")
        || lower.contains("unauthorized")
        || lower.contains("token expired")
        || (lower.contains("login") && lower.contains("time limit"))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WorkingAgentEntry {
    id: String,
    name: String,
}

fn global_working_agents_path() -> std::path::PathBuf {
    crate::infrastructure::repository::file::workspace_registry_repository_impl::WorkspaceRegistryRepositoryImpl::resolve_config_dir()
        .join("working-agents.json")
}

/// Registra un agente que funcionó correctamente en la lista global compartida entre bóvedas.
fn record_global_working_agent(agent_id: &str, agent_name: &str) {
    if agent_id.is_empty() {
        return;
    }
    let path = global_working_agents_path();
    let mut entries: Vec<WorkingAgentEntry> = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    entries.retain(|e| e.id != agent_id);
    entries.insert(
        0,
        WorkingAgentEntry {
            id: agent_id.to_string(),
            name: agent_name.to_string(),
        },
    );
    entries.truncate(10);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(&entries) {
        let _ = std::fs::write(&path, json);
    }
}

/// Lee la lista global de agentes que han funcionado (del más reciente al más antiguo).
fn load_global_working_agents() -> Vec<(String, String)> {
    let path = global_working_agents_path();
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<WorkingAgentEntry>>(&s).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|e| (e.id, e.name))
        .collect()
}

impl PeerRegistry {
    fn summaries_json(&self, queues: &ConversationQueueStore) -> Value {
        let items: Vec<Value> = self
            .conversations
            .iter()
            .map(|c| {
                let mut obj = json!({
                    "handle": c.handle,
                    "agent": c.agent,
                    "title": c.title,
                    "status": c.status,
                    "pending_messages": queues.pending_agent_count(&c.id),
                    "is_you": false,
                    "number": c.number,
                });
                if let Some(ref sid) = c.session_id {
                    obj["session_id"] = json!(sid);
                    if let Some(err) = self.failed_auth_sessions.get(sid) {
                        obj["auth_status"] = json!("expired");
                        obj["last_error"] = json!(err);
                    }
                }
                if let Some(ref model) = c.model {
                    obj["model"] = json!(model);
                }
                if let Some(ref inc) = c.incoming_from {
                    obj["incoming_from"] = json!(inc);
                }
                obj
            })
            .collect();
        Value::Array(items)
    }

    /// Elige el último agente funcional distinto de `exclude_agent_id` para fallback
    /// (primero local, luego la lista global compartida entre bóvedas).
    fn pick_fallback_agent(&self, exclude_agent_id: Option<&str>) -> Option<(String, String)> {
        if let Some((id, name)) = &self.last_working_agent
            && exclude_agent_id != Some(id.as_str())
        {
            return Some((id.clone(), name.clone()));
        }
        if let Some(conv) = self.conversations.iter().rev().find(|c| {
            exclude_agent_id != Some(c.agent_id.as_str())
                && c.session_id
                    .as_deref()
                    .is_none_or(|sid| !self.failed_auth_sessions.contains_key(sid))
        }) {
            return Some((conv.agent_id.clone(), conv.agent.clone()));
        }
        if let Some((id, name)) = load_global_working_agents()
            .into_iter()
            .find(|(id, _)| exclude_agent_id != Some(id.as_str()))
        {
            return Some((id, name));
        }
        if let Some(ref id) = self.default_agent_id
            && exclude_agent_id != Some(id.as_str())
        {
            let name = self
                .default_agent_name
                .clone()
                .unwrap_or_else(|| id.clone());
            return Some((id.clone(), name));
        }
        None
    }

    /// Formatea las conversaciones sanas disponibles para incluirlas como sugerencia en errores.
    fn healthy_alternatives(&self, exclude_session_id: &str) -> String {
        let mut alts = Vec::new();
        for c in &self.conversations {
            let sid = c.session_id.as_deref().unwrap_or("");
            if sid == exclude_session_id || self.failed_auth_sessions.contains_key(sid) {
                continue;
            }
            let prefix = if self.vault_name.is_empty() {
                c.handle.clone()
            } else {
                format!("{}{}", self.vault_name, c.handle)
            };
            if sid.is_empty() {
                alts.push(format!("{prefix} ({})", c.agent));
            } else {
                alts.push(format!("{prefix} ({}, session: {sid})", c.agent));
            }
        }
        alts.join(", ")
    }

    fn next_number(&self) -> u32 {
        self.conversations
            .iter()
            .map(|c| c.number)
            .max()
            .unwrap_or(0)
            + 1
    }
}

/// Formatea un mensaje peer entrante con el mismo estilo que usa `Conversation.deliverNext()`.
fn format_peer_prompt(request: &Value, expects_reply: bool) -> String {
    let from = &request["from"];
    let vault = from.get("vault").and_then(Value::as_str).unwrap_or("");
    let handle = from.get("handle").and_then(Value::as_str).unwrap_or("");
    let agent = from.get("agent").and_then(Value::as_str).unwrap_or("Agent");
    let title = from.get("title").and_then(Value::as_str).unwrap_or("");
    let message = request.get("message").and_then(Value::as_str).unwrap_or("");
    let origin = if vault.is_empty() {
        "another conversation".to_string()
    } else {
        format!("vault «{vault}»")
    };
    let title_part = if title.is_empty() {
        String::new()
    } else {
        format!(" · {title}")
    };
    let note = if expects_reply {
        " · expects_reply=true (Your reply will be sent back automatically when you finish, or use send_to_conversation with expects_reply: false.)\n\n"
    } else {
        "\n\n"
    };
    format!("[Message from {origin} · {agent} ({handle}{title_part})]{note}{message}")
}

/// Envía un aviso de error de vuelta a la conversación remota que originó un `send`.
fn notify_remote_error(vault_name: &str, vault_path: &str, request: &Value, detail: &str) {
    let from = &request["from"];
    let Some(remote_path) = from.get("path").and_then(Value::as_str) else {
        return;
    };
    let Some(remote_conv_id) = from.get("convId").and_then(Value::as_str) else {
        return;
    };
    let hops = request.get("hops").and_then(Value::as_u64).unwrap_or(1) as u32;
    let payload = json!({
        "action": "deliver",
        "to": remote_conv_id,
        "from": {
            "handle": vault_name,
            "agent": "Synapse",
            "title": "",
            "vault": vault_name,
            "path": vault_path,
        },
        "message": format!("[Error from {vault_name}]: {detail}"),
        "hops": hops + 1,
    });
    let remote = remote_path.to_string();
    let _ = std::thread::spawn(move || {
        let _ = PeerInstancesImpl.send(&remote, payload);
    });
}

/// Pregunta a la ventana (evento `mcp://conversations`) y espera su respuesta, que llega con el
/// comando `mcp_conversations_reply`.
///
/// Para mensajería entre instancias (`/peer`):
/// - `ping`: responde directo desde Rust (< 1 ms).
/// - `list`: responde directo desde `PeerRegistry` en Rust si ya está sincronizado.
/// - `send`/`deliver`: gestiona permisos en `.synapse/vault-access.json` (`peer`), crea sesiones
///   ACP en segundo plano si hace falta (`#new`), despacha el turno directo a `AgentRunnerImpl`,
///   reenvía la respuesta automática al emisor y encola eventos UI idempotentes (con `eventId`).
#[derive(Clone)]
pub struct WebviewConversationHubImpl {
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
    pending: Pending,
    inbox: Arc<Mutex<VecDeque<Value>>>,
    registry: Arc<Mutex<PeerRegistry>>,
    queues: Arc<Mutex<Arc<Mutex<ConversationQueueStore>>>>,
    runner: Arc<Mutex<Option<AgentRunnerImpl>>>,
    session_starter: Arc<Mutex<Option<PeerSessionStarter>>>,
    prompter: Arc<Mutex<Option<Arc<dyn UserPrompter>>>>,
    next_id: Arc<AtomicU64>,
    next_event_id: Arc<AtomicU64>,
}

impl WebviewConversationHubImpl {
    pub fn new(app_handle: Arc<Mutex<Option<tauri::AppHandle>>>) -> Self {
        Self {
            app_handle,
            pending: Arc::default(),
            inbox: Arc::default(),
            registry: Arc::default(),
            queues: Arc::new(Mutex::new(Arc::new(Mutex::new(
                ConversationQueueStore::new(),
            )))),
            runner: Arc::default(),
            session_starter: Arc::default(),
            prompter: Arc::default(),
            next_id: Arc::default(),
            next_event_id: Arc::new(AtomicU64::new(1)),
        }
    }

    /// Comparte la cola unificada de mensajes con `AgentState`.
    pub fn attach_queues(&self, queues: Arc<Mutex<ConversationQueueStore>>) {
        if let Ok(mut guard) = self.queues.lock() {
            *guard = queues;
        }
    }

    fn queue_store(&self) -> Arc<Mutex<ConversationQueueStore>> {
        self.queues
            .lock()
            .map(|g| Arc::clone(&g))
            .unwrap_or_else(|_| Arc::new(Mutex::new(ConversationQueueStore::new())))
    }

    /// Conecta el `AgentRunnerImpl` para despachar turnos peer en segundo plano sin despertar el WebView.
    pub fn attach_runner(&self, runner: AgentRunnerImpl) {
        if let Ok(mut guard) = self.runner.lock() {
            *guard = Some(runner);
        }
    }

    /// Conecta la fábrica de sesiones ACP para abrir conversaciones `#new` en segundo plano.
    pub fn attach_session_starter(&self, starter: PeerSessionStarter) {
        if let Ok(mut guard) = self.session_starter.lock() {
            *guard = Some(starter);
        }
    }

    /// Conecta el `UserPrompter` para confirmar permisos peer de primera vez sin bloquear `/peer`.
    pub fn attach_prompter(&self, prompter: Arc<dyn UserPrompter>) {
        if let Ok(mut guard) = self.prompter.lock() {
            *guard = Some(prompter);
        }
    }

    /// Actualiza la instantánea de conversaciones y fusiona permisos peer con `.synapse/vault-access.json`.
    pub fn sync_peer_state(&self, snapshot: PeerSyncSnapshot) {
        let vault_path_str = snapshot.vault_path.clone().unwrap_or_default();
        // Leer/fusionar con `.synapse/vault-access.json` fuera del lock de `registry`
        let disk_access = if !vault_path_str.is_empty() {
            let vp = Path::new(&vault_path_str);
            let mut access = read_vault_access(vp);
            let mut changed = false;
            for (k, v) in &snapshot.accepted_vaults {
                if !access.peer.contains_key(k) {
                    access.peer.insert(k.clone(), *v);
                    changed = true;
                }
            }
            if changed {
                write_vault_access(vp, &access);
            }
            Some(access)
        } else {
            None
        };

        let mut to_spawn = Vec::new();
        if let Ok(mut reg) = self.registry.lock() {
            reg.synced = true;
            if let Some(name) = snapshot.vault_name {
                reg.vault_name = name;
            }
            if !vault_path_str.is_empty() {
                reg.vault_path = vault_path_str;
            }
            if snapshot.default_agent_id.is_some() {
                reg.default_agent_id = snapshot.default_agent_id;
            }
            if snapshot.default_agent_name.is_some() {
                reg.default_agent_name = snapshot.default_agent_name;
            }
            reg.conversations = snapshot.conversations;
            if let Some(access) = disk_access {
                reg.accepted_vaults = access.peer;
                reg.peer_threads = access.peer_threads;
            } else {
                reg.accepted_vaults = snapshot.accepted_vaults.into_iter().collect();
            }
            // Si alguna conversación pasó a libre y tenía turnos en cola unificada, arrancar su worker
            let q_arc = self.queue_store();
            let ready_sids: Vec<String> = if let Ok(queues) = q_arc.lock() {
                reg.conversations
                    .iter()
                    .filter(|c| c.status != "busy" && queues.has_pending_turns(&c.id))
                    .filter_map(|c| c.session_id.clone())
                    .collect()
            } else {
                Vec::new()
            };
            for sid in ready_sids {
                if reg.running_workers.insert(sid.clone()) {
                    to_spawn.push(sid);
                }
            }
        }
        if !to_spawn.is_empty() && self.runner.lock().ok().is_some_and(|g| g.is_some()) {
            for sid in to_spawn {
                self.spawn_session_worker(sid);
            }
        }
    }

    /// Lista las decisiones peer guardadas en `.synapse/vault-access.json` para la bóveda activa.
    pub fn peer_decisions(&self) -> Vec<PeerDecision> {
        let vault_path = self
            .registry
            .lock()
            .ok()
            .map(|r| r.vault_path.clone())
            .unwrap_or_default();
        let map = if !vault_path.is_empty() {
            read_vault_access(Path::new(&vault_path)).peer
        } else {
            self.registry
                .lock()
                .ok()
                .map(|r| r.accepted_vaults.clone())
                .unwrap_or_default()
        };
        let mut out: Vec<PeerDecision> = map
            .into_iter()
            .map(|(path, allowed)| {
                let vault = Path::new(&path)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| path.clone());
                PeerDecision {
                    path,
                    vault,
                    allowed,
                }
            })
            .collect();
        out.sort_by_key(|a| a.vault.to_lowercase());
        out
    }

    /// Olvida la decisión peer sobre `target_path` en disco y en memoria.
    pub fn forget_peer_decision(&self, target_path: &str) {
        let vault_path = if let Ok(mut reg) = self.registry.lock() {
            reg.accepted_vaults.remove(target_path);
            reg.vault_path.clone()
        } else {
            return;
        };
        if !vault_path.is_empty() {
            let vp = Path::new(&vault_path);
            let mut access = read_vault_access(vp);
            if access.peer.remove(target_path).is_some() {
                write_vault_access(vp, &access);
            }
        }
    }

    /// Encola un evento UI en `inbox` asignándole un `eventId` monotónico para idempotencia.
    fn push_ui_event(&self, mut event: Value) {
        let id = self.next_event_id.fetch_add(1, Ordering::Relaxed);
        if let Some(obj) = event.as_object_mut() {
            obj.insert("eventId".into(), json!(id));
        }
        if let Ok(mut q) = self.inbox.lock() {
            q.push_back(event);
        }
        let handle = self.app_handle.lock().ok().and_then(|g| g.clone());
        if let Some(h) = handle {
            let _ = h.emit("mcp://peer-inbox", json!({}));
        }
    }

    fn emit_notification(&self, level: &str, title: &str, detail: Option<&str>, source: &str) {
        let handle = self.app_handle.lock().ok().and_then(|g| g.clone());
        if let Some(h) = handle {
            let _ = h.emit(
                "app://notification",
                json!({
                    "level": level,
                    "title": title,
                    "detail": detail,
                    "source": source,
                }),
            );
        }
    }

    /// Observa eventos ACP (`acp://stream`, `acp://status`) para capturar respuestas de turnos
    /// peer en segundo plano y disparar turnos encolados cuando una sesión queda libre.
    pub fn on_agent_event(&self, name: &str, payload: &Value) {
        let Some(sid) = payload.get("sessionId").and_then(Value::as_str) else {
            return;
        };
        match name {
            "acp://stream" => {
                if payload.get("kind").and_then(Value::as_str) == Some("message")
                    && let Some(text) = payload.get("text").and_then(Value::as_str)
                    && let Ok(mut reg) = self.registry.lock()
                {
                    if let Some(buf) = reg.active_output.get_mut(sid) {
                        buf.push_str(text);
                    }
                    if !text.is_empty()
                        && let Some(conv) = reg
                            .conversations
                            .iter()
                            .find(|c| c.session_id.as_deref() == Some(sid))
                        && reg.last_working_agent.as_ref().map(|(id, _)| id.as_str())
                            != Some(conv.agent_id.as_str())
                    {
                        let pair = (conv.agent_id.clone(), conv.agent.clone());
                        reg.last_working_agent = Some(pair.clone());
                        drop(reg);
                        record_global_working_agent(&pair.0, &pair.1);
                    }
                }
            }
            "acp://tool-call" => {
                // Reiniciar el buffer al invocar herramientas para enviar solo la respuesta final,
                // sin narración intermedia de búsquedas o lecturas.
                if let Ok(mut reg) = self.registry.lock()
                    && let Some(buf) = reg.active_output.get_mut(sid)
                {
                    buf.clear();
                }
            }
            "acp://status" => {
                let state = payload
                    .get("state")
                    .and_then(Value::as_str)
                    .unwrap_or("idle");
                let q_arc = self.queue_store();
                let should_spawn = if let Ok(mut reg) = self.registry.lock() {
                    let mut conv_id = None;
                    if let Some(c) = reg
                        .conversations
                        .iter_mut()
                        .find(|c| c.session_id.as_deref() == Some(sid))
                    {
                        c.status = if state == "busy" {
                            "busy".into()
                        } else {
                            "ready".into()
                        };
                        conv_id = Some(c.id.clone());
                    }
                    let free = state != "busy";
                    let has_pending = conv_id.as_deref().is_some_and(|cid| {
                        q_arc
                            .lock()
                            .ok()
                            .is_some_and(|q| q.has_pending_turns(cid))
                    });
                    if free && has_pending && !reg.running_workers.contains(sid) {
                        reg.running_workers.insert(sid.to_string());
                        true
                    } else {
                        false
                    }
                } else {
                    false
                };
                if should_spawn {
                    self.spawn_session_worker(sid.to_string());
                }
            }
            _ => {}
        }
    }

    /// Enriquece un request peer saliente a nivel de protocolo (sin intervención del agente):
    /// - Adjunta siempre `from.sessionId` de la conversación emisora si existe.
    /// - Si es un `send` sin `#n` ni `fresh` desde una conversación abierta por `target_vault`,
    ///   adjunta `replyToConvId` con el ID de la conversación original para responder al hilo correcto.
    pub fn enrich_outgoing_peer_request(&self, target_vault: &str, request: &mut Value) {
        let Some(from_conv_id) = request
            .get("from")
            .and_then(|f| f.get("convId"))
            .and_then(Value::as_str)
            .map(str::to_string)
        else {
            return;
        };
        let Ok(reg) = self.registry.lock() else {
            return;
        };
        if let Some(sid) = reg
            .conversations
            .iter()
            .find(|c| c.id == from_conv_id)
            .and_then(|c| c.session_id.clone())
            && let Some(from_obj) = request.get_mut("from").and_then(Value::as_object_mut)
        {
            from_obj.insert("sessionId".into(), json!(sid));
        }

        let is_send = request.get("action").and_then(Value::as_str) == Some("send");
        let has_explicit_to = request.get("to").is_some_and(|v| !v.is_null());
        let fresh = request
            .get("fresh")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if is_send && !has_explicit_to && !fresh {
            let prefix = format!("{target_vault}|");
            if let Some(remote_conv_id) = reg.peer_threads.iter().find_map(|(k, local_id)| {
                if local_id == &from_conv_id {
                    k.strip_prefix(&prefix).map(str::to_string)
                } else {
                    None
                }
            }) && let Some(obj) = request.as_object_mut()
            {
                obj.insert("replyToConvId".into(), json!(remote_conv_id));
            }
        }
    }

    /// Extrae todos los mensajes peer pendientes en orden FIFO para que el WebView los procese.
    pub fn drain_peer_inbox(&self) -> Vec<Value> {
        self.inbox
            .lock()
            .map(|mut q| q.drain(..).collect())
            .unwrap_or_default()
    }

    /// Resuelve destino + encola turno en una conversación con `session_id` ya activo,
    /// o arranca una conversación nueva en background si `session_starter` está disponible.
    fn dispatch_authorized_send(&self, request: Value) -> Result<Value, String> {
        // 1. Buscar si ya hay conversación viva (por número o por hilo guardado)
        let existing = {
            let reg = self.registry.lock().map_err(|e| e.to_string())?;
            let fresh = request.get("fresh").and_then(Value::as_bool).unwrap_or(false);
            let target = if let Some(num) = request.get("to").and_then(Value::as_u64) {
                reg.conversations
                    .iter()
                    .find(|c| c.number == num as u32)
                    .cloned()
            } else if !fresh {
                let by_reply_id = request
                    .get("replyToConvId")
                    .and_then(Value::as_str)
                    .and_then(|cid| reg.conversations.iter().find(|c| c.id == cid))
                    .cloned();
                if by_reply_id.is_some() {
                    by_reply_id
                } else {
                    let from_path = request["from"].get("path").and_then(Value::as_str).unwrap_or("");
                    let from_conv = request["from"].get("convId").and_then(Value::as_str).unwrap_or("");
                    let thread_key = format!("{from_path}|{from_conv}");
                    reg.peer_threads
                        .get(&thread_key)
                        .and_then(|cid| reg.conversations.iter().find(|c| c.id == *cid))
                        .cloned()
                }
            } else {
                None
            };
            target.and_then(|c| {
                let sid = c.session_id.clone()?;
                // Si el llamador no pidió explícitamente un `#N` y la sesión falló por auth,
                // la saltamos para crear una nueva con un agente sano.
                if request.get("to").and_then(Value::as_u64).is_none()
                    && reg.failed_auth_sessions.contains_key(&sid)
                {
                    return None;
                }
                Some((c, sid))
            })
        };

        if let Some((target, session_id)) = existing {
            return self.enqueue_on_session("send", target, session_id, &request);
        }

        // 2. Si no hay sesión activa y el destino pedía un número específico que no existe -> error
        if let Some(num) = request.get("to").and_then(Value::as_u64) {
            return Err(format!("Conversation #{num} is not open"));
        }

        // 3. Crear nueva conversación + sesión ACP en segundo plano sin bloquear el HTTP `/peer`
        let has_starter = self.session_starter.lock().ok().is_some_and(|g| g.is_some());
        if !has_starter {
            // Fallback al WebView (Fase 1)
            self.push_ui_event(request);
            return Ok(json!({ "status": "queued", "to": "" }));
        }

        let (vault_name, number) = {
            let reg = self.registry.lock().map_err(|e| e.to_string())?;
            (reg.vault_name.clone(), reg.next_number())
        };
        let to_label = if vault_name.is_empty() {
            format!("#{number}")
        } else {
            format!("{vault_name}#{number}")
        };
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(err) = hub.start_background_conversation_and_send(request.clone()).await {
                hub.emit_notification(
                    "error",
                    "Failed to start peer conversation",
                    Some(&err),
                    "peer",
                );
                let (vname, vpath) = hub
                    .registry
                    .lock()
                    .ok()
                    .map(|r| (r.vault_name.clone(), r.vault_path.clone()))
                    .unwrap_or_default();
                notify_remote_error(&vname, &vpath, &request, &err);
            }
        });
        Ok(json!({ "status": "queued", "to": to_label }))
    }

    async fn start_background_conversation_and_send(&self, request: Value) -> Result<(), String> {
        let starter = self
            .session_starter
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .ok_or("Session starter not available")?;
        let (agent_id, agent_name, cwd, vault_name, number) = {
            let reg = self.registry.lock().map_err(|e| e.to_string())?;
            let override_id = request.get("overrideAgentId").and_then(Value::as_str);
            let override_name = request.get("overrideAgentName").and_then(Value::as_str);
            let (agent_id, agent_name) = if let Some(id) = override_id {
                (id.to_string(), override_name.unwrap_or(id).to_string())
            } else if let Some(pair) = reg.pick_fallback_agent(None) {
                pair
            } else {
                let id = reg
                    .default_agent_id
                    .clone()
                    .ok_or("No default agent configured in target vault")?;
                let name = reg
                    .default_agent_name
                    .clone()
                    .unwrap_or_else(|| id.clone());
                (id, name)
            };
            if reg.vault_path.is_empty() {
                return Err("Target vault has no active path".into());
            }
            (
                agent_id,
                agent_name,
                reg.vault_path.clone(),
                reg.vault_name.clone(),
                reg.next_number(),
            )
        };

        let conv_id = format!(
            "peer-{}-{}",
            std::process::id(),
            self.next_id.fetch_add(1, Ordering::Relaxed)
        );
        let session = starter(agent_id.clone(), cwd.clone(), conv_id.clone()).await?;
        let handle = format!("#{number}");
        let from = &request["from"];
        let from_vault = from.get("vault").and_then(Value::as_str).unwrap_or("");
        let from_handle = from.get("handle").and_then(Value::as_str).unwrap_or("");
        let from_title = from.get("title").and_then(Value::as_str).unwrap_or("");
        let from_path = from.get("path").and_then(Value::as_str).unwrap_or("");
        let from_conv_id = from.get("convId").and_then(Value::as_str).unwrap_or("");

        let new_conv = RegisteredConversation {
            id: conv_id.clone(),
            number,
            handle: handle.clone(),
            agent_id: agent_id.clone(),
            agent: agent_name,
            model: session.config.current_model.clone(),
            title: if from_title.is_empty() {
                format!("{from_vault}{from_handle}")
            } else {
                from_title.to_string()
            },
            status: "ready".into(),
            session_id: Some(session.id.clone()),
            incoming_from: Some(format!("{from_vault}{from_handle}")),
        };

        // Registrar conversación e hilo en memoria + disco (sin mantener lock durante I/O)
        let thread_key = format!("{from_path}|{from_conv_id}");
        if let Ok(mut reg) = self.registry.lock() {
            reg.conversations.push(new_conv.clone());
            if !from_path.is_empty() && !from_conv_id.is_empty() {
                reg.peer_threads.insert(thread_key.clone(), conv_id.clone());
            }
        }
        if !from_path.is_empty() && !from_conv_id.is_empty() {
            let vp = Path::new(&cwd);
            let mut access = read_vault_access(vp);
            access.peer_threads.insert(thread_key, conv_id.clone());
            write_vault_access(vp, &access);
        }

        // Encolar evento UI idempotente para que el WebView adopte la conversación ya viva
        self.push_ui_event(json!({
            "uiAction": "attach_conversation",
            "convId": conv_id,
            "number": number,
            "agentId": agent_id,
            "session": session,
            "incoming": {
                "vault": from_vault,
                "handle": from_handle,
                "title": from_title,
            },
            "from": from,
            "message": request.get("message").and_then(Value::as_str).unwrap_or(""),
            "vaultName": vault_name,
        }));

        // Despachar el turno directamente al runner en segundo plano
        let sid = new_conv.session_id.clone().unwrap_or_default();
        self.enqueue_on_session_without_ui("send", new_conv, sid, &request)?;
        Ok(())
    }

    fn enqueue_on_session(
        &self,
        action: &str,
        target: RegisteredConversation,
        session_id: String,
        request: &Value,
    ) -> Result<Value, String> {
        let res = self.enqueue_on_session_without_ui(action, target, session_id, request)?;
        let mut ui_notice = request.clone();
        if let Some(obj) = ui_notice.as_object_mut() {
            obj.insert("handledInBackend".into(), json!(true));
        }
        self.push_ui_event(ui_notice);
        Ok(res)
    }

    fn enqueue_on_session_without_ui(
        &self,
        action: &str,
        target: RegisteredConversation,
        session_id: String,
        request: &Value,
    ) -> Result<Value, String> {
        let expects_reply = action == "send"
            && request
                .get("expectsReply")
                .and_then(Value::as_bool)
                .unwrap_or(false);

        let (should_spawn, is_busy, to_label) = {
            let mut reg = self.registry.lock().map_err(|e| e.to_string())?;
            let reply_to = if expects_reply {
                let from = &request["from"];
                let remote_path = from
                    .get("path")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let remote_conv_id = from
                    .get("convId")
                    .and_then(Value::as_str)
                    .map(str::to_string);
                let hops = request.get("hops").and_then(Value::as_u64).unwrap_or(1) as u32;
                let retried = request
                    .get("retried")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                match (remote_path, remote_conv_id) {
                    (Some(rp), Some(rc)) => Some(RemoteReplyTarget {
                        remote_path: rp,
                        remote_conv_id: rc,
                        from_handle: target.handle.clone(),
                        from_agent: target.agent.clone(),
                        from_title: target.title.clone(),
                        from_vault: reg.vault_name.clone(),
                        from_path: reg.vault_path.clone(),
                        hops,
                        retried,
                    }),
                    _ => None,
                }
            } else {
                None
            };

            let prompt = format_peer_prompt(request, expects_reply);
            let reply_payload = reply_to.and_then(|r| serde_json::to_value(r).ok());
            let is_busy = target.status == "busy" || reg.running_workers.contains(&session_id);
            let q_arc = self.queue_store();
            if let Ok(mut queues) = q_arc.lock() {
                queues.enqueue_agent_turn(&target.id, prompt, reply_payload);
            }
            let should_spawn = !is_busy && reg.running_workers.insert(session_id.clone());
            let to_label = if reg.vault_name.is_empty() {
                target.handle.clone()
            } else {
                format!("{}{}", reg.vault_name, target.handle)
            };
            (should_spawn, is_busy, to_label)
        };

        if should_spawn {
            self.spawn_session_worker(session_id);
        }

        let status = if is_busy { "queued" } else { "delivered" };
        Ok(if action == "send" {
            json!({ "status": status, "to": to_label })
        } else {
            json!({ "status": status })
        })
    }

    /// Intenta despachar `send`/`deliver` directamente en Rust contra `AgentRunnerImpl`.
    fn try_dispatch_in_backend(&self, action: &str, request: &Value) -> Option<Result<Value, String>> {
        let has_runner = self.runner.lock().ok().is_some_and(|g| g.is_some());
        if !has_runner {
            return None;
        }
        let synced = self.registry.lock().ok().is_some_and(|r| r.synced);
        if !synced {
            return None;
        }

        if action == "deliver" {
            let conv_id = request.get("to").and_then(Value::as_str)?;
            let found = {
                let reg = self.registry.lock().ok()?;
                reg.conversations
                    .iter()
                    .find(|c| c.id == conv_id)
                    .and_then(|c| c.session_id.clone().map(|sid| (c.clone(), sid)))
            }?;
            return Some(self.enqueue_on_session("deliver", found.0, found.1, request));
        }

        // `send`: verificar permiso peer en `.synapse/vault-access.json` / memoria
        let from_path = request
            .get("from")
            .and_then(|f| f.get("path"))
            .and_then(Value::as_str)?;
        let from_vault = request
            .get("from")
            .and_then(|f| f.get("vault"))
            .and_then(Value::as_str)
            .unwrap_or(from_path);
        let (perm, vault_name, vault_path) = {
            let reg = self.registry.lock().ok()?;
            (
                reg.accepted_vaults.get(from_path).copied(),
                reg.vault_name.clone(),
                reg.vault_path.clone(),
            )
        };

        match perm {
            Some(false) => Some(Err(format!(
                "Vault «{vault_name}» declined conversations from this vault"
            ))),
            Some(true) => Some(self.dispatch_authorized_send(request.clone())),
            None => {
                // Primera vez: responder 200 OK al instante y pedir confirmación en segundo plano
                let prompter = self.prompter.lock().ok().and_then(|g| g.clone())?;
                let hub = self.clone();
                let req_owned = request.clone();
                let from_path_owned = from_path.to_string();
                let from_vault_owned = from_vault.to_string();
                let vault_name_owned = vault_name.clone();
                let vault_path_owned = vault_path.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let allowed = prompter
                        .confirm(
                            "Incoming conversation from another vault",
                            &format!(
                                "An agent from «{from_vault_owned}» wants to send messages to «{vault_name_owned}». Allow?"
                            ),
                        )
                        .unwrap_or(false);
                    if !vault_path_owned.is_empty() {
                        let vp = Path::new(&vault_path_owned);
                        let mut access = read_vault_access(vp);
                        access.peer.insert(from_path_owned.clone(), allowed);
                        write_vault_access(vp, &access);
                    }
                    if let Ok(mut reg) = hub.registry.lock() {
                        reg.accepted_vaults.insert(from_path_owned, allowed);
                    }
                    if allowed {
                        if let Err(e) = hub.dispatch_authorized_send(req_owned.clone()) {
                            notify_remote_error(&vault_name_owned, &vault_path_owned, &req_owned, &e);
                        }
                    } else {
                        notify_remote_error(
                            &vault_name_owned,
                            &vault_path_owned,
                            &req_owned,
                            &format!("Vault «{vault_name_owned}» declined conversations"),
                        );
                    }
                });
                let to_suffix = request
                    .get("to")
                    .and_then(Value::as_u64)
                    .map(|n| format!("#{n}"))
                    .unwrap_or_default();
                let to_label = if vault_name.is_empty() {
                    to_suffix
                } else {
                    format!("{vault_name}{to_suffix}")
                };
                Some(Ok(json!({ "status": "queued", "to": to_label })))
            }
        }
    }

    /// Ejecuta en segundo plano los turnos pendientes de `session_id` desde la cola unificada (`User > Agent`).
    fn spawn_session_worker(&self, session_id: String) {
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            let q_arc = hub.queue_store();
            loop {
                let next_turn = {
                    let Ok(mut reg) = hub.registry.lock() else {
                        return;
                    };
                    let conv_id = reg
                        .conversations
                        .iter()
                        .find(|c| c.session_id.as_deref() == Some(session_id.as_str()))
                        .map(|c| c.id.clone());
                    let popped = conv_id.as_deref().and_then(|cid| {
                        q_arc.lock().ok().and_then(|mut q| {
                            let item = q.pop_next_turn(cid)?;
                            let remaining_user = q.list(cid);
                            Some((cid.to_string(), item, remaining_user))
                        })
                    });
                    match popped {
                        Some((cid, item, remaining_user)) => {
                            reg.active_output.insert(session_id.clone(), String::new());
                            if let Some(c) = reg
                                .conversations
                                .iter_mut()
                                .find(|c| c.session_id.as_deref() == Some(session_id.as_str()))
                            {
                                c.status = "busy".into();
                            }
                            if let Ok(guard) = hub.app_handle.lock()
                                && let Some(app) = guard.as_ref()
                            {
                                let _ = app.emit(
                                    "agent://session-status",
                                    json!({ "sessionId": session_id, "status": "busy" }),
                                );
                            }
                            (cid, item, remaining_user)
                        }
                        None => {
                            reg.running_workers.remove(&session_id);
                            if let Some(c) = reg
                                .conversations
                                .iter_mut()
                                .find(|c| c.session_id.as_deref() == Some(session_id.as_str()))
                            {
                                c.status = "ready".into();
                            }
                            if let Ok(guard) = hub.app_handle.lock()
                                && let Some(app) = guard.as_ref()
                            {
                                let _ = app.emit(
                                    "agent://session-status",
                                    json!({ "sessionId": session_id, "status": "ready" }),
                                );
                            }
                            return;
                        }
                    }
                };

                let (conv_id, item, remaining_user) = next_turn;
                let (prompt_text, reply_to) = match item {
                    NextQueuedTurn::User(msg) => {
                        if let Ok(guard) = hub.app_handle.lock()
                            && let Some(app) = guard.as_ref()
                        {
                            let _ = app.emit(
                                "agent://queue-changed",
                                json!({ "conversationId": conv_id, "queue": remaining_user }),
                            );
                        }
                        (msg.prompt.unwrap_or(msg.text), None)
                    }
                    NextQueuedTurn::Agent(turn) => {
                        let target = turn
                            .payload
                            .and_then(|v| serde_json::from_value::<RemoteReplyTarget>(v).ok());
                        (turn.prompt, target)
                    }
                };

                let runner = hub.runner.lock().ok().and_then(|g| g.clone());
                let Some(runner) = runner else {
                    if let Ok(mut reg) = hub.registry.lock() {
                        reg.active_output.remove(&session_id);
                        reg.running_workers.remove(&session_id);
                        if let Some(c) = reg
                            .conversations
                            .iter_mut()
                            .find(|c| c.session_id.as_deref() == Some(session_id.as_str()))
                        {
                            c.status = "ready".into();
                        }
                    }
                    if let Ok(guard) = hub.app_handle.lock()
                        && let Some(app) = guard.as_ref()
                    {
                        let _ = app.emit(
                            "agent://session-status",
                            json!({ "sessionId": session_id, "status": "ready" }),
                        );
                    }
                    return;
                };

                let prompt_res = runner
                    .prompt(
                        &session_id,
                        vec![PromptBlock::Text {
                            text: prompt_text.clone(),
                        }],
                    )
                    .await;

                let captured = hub
                    .registry
                    .lock()
                    .ok()
                    .and_then(|mut reg| reg.active_output.remove(&session_id))
                    .unwrap_or_default();

                // Registrar éxito o error de autenticación para futuros enrutamientos y fallback
                let mut fallback_agent: Option<(String, String)> = None;
                let mut alternatives = String::new();
                if let Ok(mut reg) = hub.registry.lock() {
                    let failed_agent_id = reg
                        .conversations
                        .iter()
                        .find(|c| c.session_id.as_deref() == Some(session_id.as_str()))
                        .map(|c| (c.agent_id.clone(), c.agent.clone()));
                    match &prompt_res {
                        Ok(_) => {
                            reg.failed_auth_sessions.remove(&session_id);
                            if let Some((id, name)) = failed_agent_id {
                                record_global_working_agent(&id, &name);
                                reg.last_working_agent = Some((id, name));
                            }
                        }
                        Err(e) => {
                            if is_auth_error(e) {
                                reg.failed_auth_sessions.insert(session_id.clone(), e.clone());
                                fallback_agent = reg.pick_fallback_agent(
                                    failed_agent_id.as_ref().map(|(id, _)| id.as_str()),
                                );
                            }
                            alternatives = reg.healthy_alternatives(&session_id);
                        }
                    }
                }

                if let Some(target) = reply_to {
                    // Si falló por autenticación y tenemos otro agente funcional, crear una nueva
                    // conversación con ese agente y reenviar el mensaje automáticamente.
                    if let Err(ref e) = prompt_res
                        && is_auth_error(e)
                        && !target.retried
                        && let Some((fb_id, fb_name)) = fallback_agent
                    {
                        let retry_req = json!({
                            "action": "send",
                            "from": {
                                "vault": "",
                                "handle": "",
                                "agent": "",
                                "title": target.from_title,
                                "path": target.remote_path,
                                "convId": target.remote_conv_id,
                            },
                            "message": prompt_text,
                            "expectsReply": true,
                            "hops": target.hops,
                            "retried": true,
                            "overrideAgentId": fb_id,
                            "overrideAgentName": fb_name,
                        });
                        if hub
                            .start_background_conversation_and_send(retry_req)
                            .await
                            .is_ok()
                        {
                            continue;
                        }
                    }

                    let reply_text = match prompt_res {
                        Ok(_) if !captured.trim().is_empty() => captured,
                        Ok(_) => "(Agent completed the turn with no text output.)".into(),
                        Err(e) => {
                            hub.emit_notification(
                                "error",
                                "Peer agent turn failed",
                                Some(&e),
                                "peer",
                            );
                            let mut msg = format!(
                                "[Error in {}{} ({}, session: {})]: {e}",
                                target.from_vault, target.from_handle, target.from_agent, session_id
                            );
                            if !alternatives.is_empty() {
                                msg.push_str(&format!("\nAvailable conversations: {alternatives}"));
                            }
                            msg
                        }
                    };
                    let payload = json!({
                        "action": "deliver",
                        "to": target.remote_conv_id,
                        "from": {
                            "handle": target.from_handle,
                            "agent": target.from_agent,
                            "title": target.from_title,
                            "vault": target.from_vault,
                            "path": target.from_path,
                        },
                        "message": reply_text,
                        "hops": target.hops + 1,
                    });
                    let remote_path = target.remote_path;
                    let hub_notify = hub.clone();
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        if let Err(err) = PeerInstancesImpl.send(&remote_path, payload) {
                            super::acp::debug_log::log_value(
                                "peer-deliver-error",
                                json!({ "to": remote_path, "error": err }),
                            );
                            hub_notify.emit_notification(
                                "error",
                                "Failed to deliver reply to remote vault",
                                Some(&format!("{remote_path}: {err}")),
                                "peer",
                            );
                        }
                    })
                    .await;
                } else if let Err(e) = prompt_res {
                    hub.emit_notification(
                        "error",
                        "Background agent turn failed",
                        Some(&e),
                        "peer",
                    );
                }
            }
        });
    }

    /// Respuesta de la ventana a una petición; las que ya no se esperan se ignoran.
    pub fn resolve(&self, request_id: &str, result: Result<Value, String>) {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut p| p.remove(request_id));
        if let Some(tx) = sender {
            let _ = tx.send(result);
        }
    }

    fn ask(&self, payload: Value) -> Result<Value, String> {
        let handle = self
            .app_handle
            .lock()
            .ok()
            .and_then(|h| h.clone())
            .ok_or("Synapse window is not available")?;
        let id = format!("c{}", self.next_id.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = mpsc::channel();
        self.pending
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id.clone(), tx);
        let mut payload = payload;
        payload["requestId"] = json!(id);
        if let Err(e) = handle.emit("mcp://conversations", payload) {
            self.resolve(&id, Err(e.to_string()));
        }
        let result = rx
            .recv_timeout(TIMEOUT)
            .unwrap_or_else(|_| Err("Synapse window did not respond in time".into()));
        if let Ok(mut p) = self.pending.lock() {
            p.remove(&id);
        }
        result
    }
}

impl ConversationHub for WebviewConversationHubImpl {
    fn list(&self, caller: Option<&str>) -> Result<Value, String> {
        self.ask(json!({"action": "list", "caller": caller}))
    }

    fn send(
        &self,
        caller: Option<&str>,
        to: &str,
        message: &str,
        expects_reply: bool,
    ) -> Result<Value, String> {
        self.ask(json!({
            "action": "send",
            "caller": caller,
            "to": to,
            "message": message,
            "expectsReply": expects_reply,
        }))
    }

    fn replies(&self) -> Result<Value, String> {
        self.ask(json!({"action": "replies"}))
    }

    fn peer(&self, request: Value) -> Result<Value, String> {
        let action = request.get("action").and_then(Value::as_str).unwrap_or("");
        if action == "ping" {
            return Ok(json!([]));
        }
        if action == "focus" {
            if let Ok(guard) = self.app_handle.lock()
                && let Some(app) = guard.as_ref()
                && let Some(win) = app.get_webview_window("main")
            {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            return Ok(json!({ "status": "focused" }));
        }
        if action == "list"
            && let Ok(reg) = self.registry.lock()
            && reg.synced
        {
            let q_arc = self.queue_store();
            let summary = q_arc
                .lock()
                .ok()
                .map(|q| reg.summaries_json(&q))
                .unwrap_or_else(|| json!([]));
            return Ok(summary);
        }
        if action == "send" || action == "deliver" {
            if let Some(res) = self.try_dispatch_in_backend(action, &request) {
                return res;
            }
            let is_send = action == "send";
            let has_handle = self.app_handle.lock().ok().is_some_and(|h| h.is_some());
            if !has_handle {
                return Err("Synapse window is not available".into());
            }
            let to_suffix = request
                .get("to")
                .and_then(Value::as_u64)
                .map(|n| format!("#{n}"))
                .unwrap_or_default();
            self.push_ui_event(request);
            return Ok(if is_send {
                json!({ "status": "queued", "to": to_suffix })
            } else {
                json!({ "status": "queued" })
            });
        }
        self.ask(json!({"action": "peer", "request": request}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_responde_inmediato_sin_webview() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        let res = hub.peer(json!({"action": "ping"})).unwrap();
        assert_eq!(res, json!([]));
    }

    #[test]
    fn list_responde_desde_registro_rust_sin_webview() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.sync_peer_state(PeerSyncSnapshot {
            vault_name: Some("MisNotas".into()),
            vault_path: None,
            default_agent_id: None,
            default_agent_name: None,
            conversations: vec![RegisteredConversation {
                id: "conv-3".into(),
                number: 3,
                handle: "#3".into(),
                agent_id: "claude".into(),
                agent: "Claude Code".into(),
                model: Some("sonnet".into()),
                title: "Formatear Palabras".into(),
                status: "ready".into(),
                session_id: Some("sess-3".into()),
                incoming_from: None,
            }],
            accepted_vaults: HashMap::new(),
        });
        let res = hub.peer(json!({"action": "list"})).unwrap();
        let arr = res.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["handle"], "#3");
        assert_eq!(arr[0]["title"], "Formatear Palabras");
        assert_eq!(arr[0]["status"], "ready");
    }

    #[test]
    fn send_sin_ventana_falla_sin_encolar() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        let err = hub
            .peer(json!({"action": "send", "to": 3, "message": "hola"}))
            .unwrap_err();
        assert!(err.contains("not available"));
        assert!(hub.drain_peer_inbox().is_empty());
    }

    #[test]
    fn send_denegado_por_permiso_se_rechaza_desde_rust() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.attach_runner(AgentRunnerImpl::new(Arc::new(|_, _| {})));
        hub.sync_peer_state(PeerSyncSnapshot {
            vault_name: Some("MisNotas".into()),
            vault_path: None,
            default_agent_id: None,
            default_agent_name: None,
            conversations: vec![RegisteredConversation {
                id: "conv-3".into(),
                number: 3,
                handle: "#3".into(),
                agent_id: "claude".into(),
                agent: "Claude Code".into(),
                model: None,
                title: "Test".into(),
                status: "ready".into(),
                session_id: Some("sess-3".into()),
                incoming_from: None,
            }],
            accepted_vaults: HashMap::from([("/vaults/BCP".into(), false)]),
        });
        let err = hub
            .peer(json!({
                "action": "send",
                "to": 3,
                "from": { "path": "/vaults/BCP", "vault": "BCP", "handle": "#1" },
                "message": "hola"
            }))
            .unwrap_err();
        assert!(err.contains("declined"));
    }

    #[test]
    fn permisos_peer_se_fusionan_y_olvidan_en_vault_access_json() {
        let tmp = tempfile::tempdir().unwrap();
        let vault_path = tmp.path().to_string_lossy().into_owned();
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.sync_peer_state(PeerSyncSnapshot {
            vault_name: Some("MisNotas".into()),
            vault_path: Some(vault_path.clone()),
            default_agent_id: None,
            default_agent_name: None,
            conversations: vec![],
            accepted_vaults: HashMap::from([("/vaults/BCP-MAINFRAME".into(), true)]),
        });
        let decisions = hub.peer_decisions();
        assert_eq!(decisions.len(), 1);
        assert_eq!(decisions[0].vault, "BCP-MAINFRAME");
        assert!(decisions[0].allowed);
        assert!(tmp.path().join(".synapse/vault-access.json").exists());

        hub.forget_peer_decision("/vaults/BCP-MAINFRAME");
        assert!(hub.peer_decisions().is_empty());
        assert!(read_vault_access(tmp.path()).peer.is_empty());
    }

    #[test]
    fn push_ui_event_asigna_event_ids_monotonicos() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.push_ui_event(json!({"action": "send"}));
        hub.push_ui_event(json!({"action": "deliver"}));
        let drained = hub.drain_peer_inbox();
        assert_eq!(drained.len(), 2);
        assert_eq!(drained[0]["eventId"], 1);
        assert_eq!(drained[1]["eventId"], 2);
    }

    #[test]
    fn stream_acumula_texto_de_turno_activo_en_rust() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.registry
            .lock()
            .unwrap()
            .active_output
            .insert("sess-3".into(), String::new());
        hub.on_agent_event(
            "acp://stream",
            &json!({"sessionId": "sess-3", "kind": "message", "text": "Hola "}),
        );
        hub.on_agent_event(
            "acp://stream",
            &json!({"sessionId": "sess-3", "kind": "message", "text": "mundo"}),
        );
        assert_eq!(
            hub.registry
                .lock()
                .unwrap()
                .active_output
                .get("sess-3")
                .map(String::as_str),
            Some("Hola mundo")
        );
    }

    #[test]
    fn enrich_outgoing_adjunta_session_id_y_reply_to_conv_id() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.sync_peer_state(PeerSyncSnapshot {
            vault_name: Some("BCP-MAINFRAME".into()),
            vault_path: None,
            default_agent_id: None,
            default_agent_name: None,
            conversations: vec![RegisteredConversation {
                id: "peer-555-0".into(),
                number: 4,
                handle: "#4".into(),
                agent_id: "agy".into(),
                agent: "Google Antigravity".into(),
                model: None,
                title: "Validar".into(),
                status: "ready".into(),
                session_id: Some("sess-mainframe-4".into()),
                incoming_from: Some("emisor#2".into()),
            }],
            accepted_vaults: HashMap::new(),
        });
        hub.registry
            .lock()
            .unwrap()
            .peer_threads
            .insert("/vaults/emisor|orig-conv-2".into(), "peer-555-0".into());

        let mut req = json!({
            "action": "send",
            "from": { "convId": "peer-555-0", "handle": "#4" },
            "to": null,
            "fresh": false,
            "message": "Confirmado"
        });
        hub.enrich_outgoing_peer_request("/vaults/emisor", &mut req);

        assert_eq!(req["from"]["sessionId"], "sess-mainframe-4");
        assert_eq!(req["replyToConvId"], "orig-conv-2");
    }
}
