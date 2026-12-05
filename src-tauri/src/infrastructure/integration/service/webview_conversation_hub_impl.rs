use crate::application::integration::service::AgentRunner;
use crate::application::service::conversation_hub::ConversationHub;
use crate::application::service::peer_instances::PeerInstances;
use crate::domain::agent::PromptBlock;
use crate::infrastructure::integration::service::acp::AgentRunnerImpl;
use crate::infrastructure::integration::service::peer_instances_impl::PeerInstancesImpl;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::Emitter;

/// La ventana no espera al otro agente (encola), pero puede tener que abrir la ventana de otra
/// bóveda y esperar a que arranque.
const TIMEOUT: Duration = Duration::from_secs(60);

type Pending = Arc<Mutex<HashMap<String, mpsc::Sender<Result<Value, String>>>>>;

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

/// Instantánea del estado de conversaciones y permisos peer sincronizada desde el WebView.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerSyncSnapshot {
    #[serde(default)]
    pub vault_name: Option<String>,
    #[serde(default)]
    pub vault_path: Option<String>,
    #[serde(default)]
    pub conversations: Vec<RegisteredConversation>,
    #[serde(default)]
    pub accepted_vaults: HashMap<String, bool>,
}

#[derive(Debug, Clone)]
struct RemoteReplyTarget {
    remote_path: String,
    remote_conv_id: String,
    from_handle: String,
    from_agent: String,
    from_title: String,
    from_vault: String,
    from_path: String,
    hops: u32,
}

#[derive(Debug, Clone)]
struct BackendPeerTurn {
    prompt: String,
    reply_to: Option<RemoteReplyTarget>,
}

#[derive(Default)]
struct PeerRegistry {
    synced: bool,
    vault_name: String,
    vault_path: String,
    conversations: Vec<RegisteredConversation>,
    accepted_vaults: HashMap<String, bool>,
    /// Texto acumulado de respuesta del asistente mientras corre un turno peer en segundo plano.
    active_output: HashMap<String, String>,
    /// Cola de turnos peer pendientes por `session_id`.
    pending_turns: HashMap<String, VecDeque<BackendPeerTurn>>,
    /// Sesiones que ya tienen un worker de Rust drenando `pending_turns`.
    running_workers: HashSet<String>,
}

impl PeerRegistry {
    fn summaries_json(&self) -> Value {
        let items: Vec<Value> = self
            .conversations
            .iter()
            .map(|c| {
                let mut obj = json!({
                    "handle": c.handle,
                    "agent": c.agent,
                    "title": c.title,
                    "status": c.status,
                    "pending_messages": c
                        .session_id
                        .as_ref()
                        .and_then(|sid| self.pending_turns.get(sid))
                        .map_or(0, VecDeque::len),
                    "is_you": false,
                    "number": c.number,
                });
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
        " (Your reply will be sent back automatically when you finish.)\n\n"
    } else {
        "\n\n"
    };
    format!("[Message from {origin} · {agent} ({handle}{title_part})]{note}{message}")
}

/// Pregunta a la ventana (evento `mcp://conversations`) y espera su respuesta, que llega con el
/// comando `mcp_conversations_reply`.
///
/// Para mensajería entre instancias (`/peer`):
/// - `ping`: responde directo desde Rust (< 1 ms).
/// - `list`: responde directo desde `PeerRegistry` en Rust si ya está sincronizado.
/// - `send`/`deliver`: si la conversación destino ya tiene sesión ACP activa y permiso concedido,
///   despacha el turno directamente a `AgentRunnerImpl` en segundo plano (y envía la respuesta
///   automática de vuelta al terminar) aunque el WebView esté dormido; si no, encola en `inbox`
///   y responde `200 OK` al instante para que el WebView lo drene al despertar.
#[derive(Clone)]
pub struct WebviewConversationHubImpl {
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
    pending: Pending,
    inbox: Arc<Mutex<VecDeque<Value>>>,
    registry: Arc<Mutex<PeerRegistry>>,
    runner: Arc<Mutex<Option<AgentRunnerImpl>>>,
    next_id: Arc<AtomicU64>,
}

impl WebviewConversationHubImpl {
    pub fn new(app_handle: Arc<Mutex<Option<tauri::AppHandle>>>) -> Self {
        Self {
            app_handle,
            pending: Arc::default(),
            inbox: Arc::default(),
            registry: Arc::default(),
            runner: Arc::default(),
            next_id: Arc::default(),
        }
    }

    /// Conecta el `AgentRunnerImpl` para despachar turnos peer en segundo plano sin despertar el WebView.
    pub fn attach_runner(&self, runner: AgentRunnerImpl) {
        if let Ok(mut guard) = self.runner.lock() {
            *guard = Some(runner);
        }
    }

    /// Actualiza la instantánea de conversaciones y permisos peer sincronizada desde el WebView.
    pub fn sync_peer_state(&self, snapshot: PeerSyncSnapshot) {
        if let Ok(mut reg) = self.registry.lock() {
            reg.synced = true;
            if let Some(name) = snapshot.vault_name {
                reg.vault_name = name;
            }
            if let Some(path) = snapshot.vault_path {
                reg.vault_path = path;
            }
            reg.conversations = snapshot.conversations;
            reg.accepted_vaults = snapshot.accepted_vaults;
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
                    && let Some(buf) = reg.active_output.get_mut(sid)
                {
                    buf.push_str(text);
                }
            }
            "acp://status" => {
                let state = payload
                    .get("state")
                    .and_then(Value::as_str)
                    .unwrap_or("idle");
                let should_spawn = if let Ok(mut reg) = self.registry.lock() {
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
                    }
                    let free = state != "busy";
                    let has_pending = reg
                        .pending_turns
                        .get(sid)
                        .is_some_and(|q| !q.is_empty());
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

    /// Extrae todos los mensajes peer pendientes en orden FIFO para que el WebView los procese.
    pub fn drain_peer_inbox(&self) -> Vec<Value> {
        self.inbox
            .lock()
            .map(|mut q| q.drain(..).collect())
            .unwrap_or_default()
    }

    /// Intenta despachar `send`/`deliver` directamente en Rust contra `AgentRunnerImpl`.
    /// Devuelve `None` si el pedido requiere al WebView (ej. primer permiso `askConfirm` o abrir
    /// conversación nueva/del historial), para que caiga al buzón `PeerInbox`.
    fn try_dispatch_in_backend(&self, action: &str, request: &Value) -> Option<Result<Value, String>> {
        let has_runner = self.runner.lock().ok().is_some_and(|g| g.is_some());
        if !has_runner {
            return None;
        }
        let mut reg = self.registry.lock().ok()?;
        if !reg.synced {
            return None;
        }

        let target = if action == "deliver" {
            let conv_id = request.get("to").and_then(Value::as_str)?;
            reg.conversations.iter().find(|c| c.id == conv_id)?.clone()
        } else {
            // `send`: requiere permiso previo confirmado y número de conversación con sesión activa
            let from_path = request
                .get("from")
                .and_then(|f| f.get("path"))
                .and_then(Value::as_str)?;
            match reg.accepted_vaults.get(from_path).copied() {
                Some(false) => {
                    return Some(Err(format!(
                        "Vault «{}» declined conversations from this vault",
                        reg.vault_name
                    )));
                }
                None => return None, // Primera vez: el WebView debe mostrar `askConfirm`
                Some(true) => {}
            }
            let num = request.get("to").and_then(Value::as_u64)? as u32;
            reg.conversations.iter().find(|c| c.number == num)?.clone()
        };

        let session_id = target.session_id.clone()?;
        let expects_reply = action == "send"
            && request
                .get("expectsReply")
                .and_then(Value::as_bool)
                .unwrap_or(false);
        let reply_to = if expects_reply {
            let from = &request["from"];
            let remote_path = from.get("path").and_then(Value::as_str).map(str::to_string)?;
            let remote_conv_id = from
                .get("convId")
                .and_then(Value::as_str)
                .map(str::to_string)?;
            let hops = request.get("hops").and_then(Value::as_u64).unwrap_or(1) as u32;
            Some(RemoteReplyTarget {
                remote_path,
                remote_conv_id,
                from_handle: target.handle.clone(),
                from_agent: target.agent.clone(),
                from_title: target.title.clone(),
                from_vault: reg.vault_name.clone(),
                from_path: reg.vault_path.clone(),
                hops,
            })
        } else {
            None
        };

        let turn = BackendPeerTurn {
            prompt: format_peer_prompt(request, expects_reply),
            reply_to,
        };
        let is_busy = target.status == "busy" || reg.running_workers.contains(&session_id);
        reg.pending_turns
            .entry(session_id.clone())
            .or_default()
            .push_back(turn);

        let should_spawn = !is_busy && reg.running_workers.insert(session_id.clone());
        let to_label = if reg.vault_name.is_empty() {
            target.handle.clone()
        } else {
            format!("{}{}", reg.vault_name, target.handle)
        };
        drop(reg);

        if should_spawn {
            self.spawn_session_worker(session_id);
        }

        // Avisar al WebView solo para pintar la burbuja en el chat (sin volver a enviar el prompt)
        let mut ui_notice = request.clone();
        if let Some(obj) = ui_notice.as_object_mut() {
            obj.insert("handledInBackend".into(), json!(true));
        }
        if let Ok(mut q) = self.inbox.lock() {
            q.push_back(ui_notice);
        }
        if let Ok(guard) = self.app_handle.lock()
            && let Some(ref handle) = *guard
        {
            let _ = handle.emit("mcp://peer-inbox", json!({}));
        }

        let status = if is_busy { "queued" } else { "delivered" };
        Some(Ok(if action == "send" {
            json!({ "status": status, "to": to_label })
        } else {
            json!({ "status": status })
        }))
    }

    /// Ejecuta en segundo plano los turnos peer pendientes de `session_id` y envía respuestas remotas.
    fn spawn_session_worker(&self, session_id: String) {
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let next_turn = {
                    let Ok(mut reg) = hub.registry.lock() else {
                        return;
                    };
                    let turn = reg
                        .pending_turns
                        .get_mut(&session_id)
                        .and_then(VecDeque::pop_front);
                    match turn {
                        Some(t) => {
                            reg.active_output.insert(session_id.clone(), String::new());
                            if let Some(c) = reg
                                .conversations
                                .iter_mut()
                                .find(|c| c.session_id.as_deref() == Some(session_id.as_str()))
                            {
                                c.status = "busy".into();
                            }
                            t
                        }
                        None => {
                            reg.running_workers.remove(&session_id);
                            return;
                        }
                    }
                };

                let runner = hub.runner.lock().ok().and_then(|g| g.clone());
                let Some(runner) = runner else {
                    if let Ok(mut reg) = hub.registry.lock() {
                        reg.active_output.remove(&session_id);
                        reg.running_workers.remove(&session_id);
                    }
                    return;
                };

                let prompt_res = runner
                    .prompt(
                        &session_id,
                        vec![PromptBlock::Text {
                            text: next_turn.prompt,
                        }],
                    )
                    .await;

                let captured = hub
                    .registry
                    .lock()
                    .ok()
                    .and_then(|mut reg| reg.active_output.remove(&session_id))
                    .unwrap_or_default();

                if let Some(target) = next_turn.reply_to {
                    let reply_text = match prompt_res {
                        Ok(_) if !captured.trim().is_empty() => captured,
                        Ok(_) => "(Agent completed the turn with no text output.)".into(),
                        Err(e) => format!("[Error in {}]: {e}", target.from_vault),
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
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        let _ = PeerInstancesImpl.send(&remote_path, payload);
                    })
                    .await;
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
        // `ping`: basta con que el proceso de la instancia esté vivo; no hace falta despertar el WebView
        if action == "ping" {
            return Ok(json!([]));
        }
        // `list`: si Rust ya tiene la instantánea de conversaciones, responde al instante sin WebView
        if action == "list"
            && let Ok(reg) = self.registry.lock()
            && reg.synced
        {
            return Ok(reg.summaries_json());
        }
        // `send` y `deliver`: intentar ejecución 100% en segundo plano en Rust si la sesión está activa;
        // si requiere WebView (permiso nuevo o abrir conversación), encolar en `inbox` con ACK inmediato.
        if action == "send" || action == "deliver" {
            if let Some(res) = self.try_dispatch_in_backend(action, &request) {
                return res;
            }
            let is_send = action == "send";
            let handle = self
                .app_handle
                .lock()
                .ok()
                .and_then(|h| h.clone())
                .ok_or("Synapse window is not available")?;
            let to_suffix = request
                .get("to")
                .and_then(Value::as_u64)
                .map(|n| format!("#{n}"))
                .unwrap_or_default();
            self.inbox
                .lock()
                .map_err(|e| e.to_string())?
                .push_back(request);
            let _ = handle.emit("mcp://peer-inbox", json!({}));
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
            vault_path: Some("/vaults/MisNotas".into()),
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
            vault_path: Some("/vaults/MisNotas".into()),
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
            hub.registry.lock().unwrap().active_output.get("sess-3").map(String::as_str),
            Some("Hola mundo")
        );
    }

    #[test]
    fn drain_devuelve_mensajes_en_orden_fifo_y_vacia_el_buzon() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.inbox
            .lock()
            .unwrap()
            .push_back(json!({"action": "send", "id": 1}));
        hub.inbox
            .lock()
            .unwrap()
            .push_back(json!({"action": "deliver", "id": 2}));
        let drained = hub.drain_peer_inbox();
        assert_eq!(drained.len(), 2);
        assert_eq!(drained[0]["id"], 1);
        assert_eq!(drained[1]["id"], 2);
        assert!(hub.drain_peer_inbox().is_empty());
    }
}
