use crate::application::service::conversation_hub::ConversationHub;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::Emitter;

/// La ventana no espera al otro agente (encola), pero puede tener que abrir la ventana de otra
/// bóveda y esperar a que arranque.
const TIMEOUT: Duration = Duration::from_secs(60);

type Pending = Arc<Mutex<HashMap<String, mpsc::Sender<Result<Value, String>>>>>;

/// Pregunta a la ventana (evento `mcp://conversations`) y espera su respuesta, que llega con el
/// comando `mcp_conversations_reply`. Para mensajes entrantes de otras instancias (`send`/`deliver`)
/// usa un buzón en memoria (`inbox`) y responde al instante sin bloquear esperando al WebView.
#[derive(Clone)]
pub struct WebviewConversationHubImpl {
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
    pending: Pending,
    inbox: Arc<Mutex<VecDeque<Value>>>,
    next_id: Arc<AtomicU64>,
}

impl WebviewConversationHubImpl {
    pub fn new(app_handle: Arc<Mutex<Option<tauri::AppHandle>>>) -> Self {
        Self {
            app_handle,
            pending: Arc::default(),
            inbox: Arc::default(),
            next_id: Arc::default(),
        }
    }

    /// Extrae todos los mensajes peer pendientes en orden FIFO para que el WebView los procese.
    pub fn drain_peer_inbox(&self) -> Vec<Value> {
        self.inbox
            .lock()
            .map(|mut q| q.drain(..).collect())
            .unwrap_or_default()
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
        // `send` y `deliver`: encolar en memoria y responder al instante (< 1 ms) para no depender
        // de que el WebView esté despierto ni sufrir timeouts si hay un diálogo de confirmación abierto
        if action == "send" || action == "deliver" {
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
    fn send_sin_ventana_falla_sin_encolar() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        let err = hub
            .peer(json!({"action": "send", "to": 3, "message": "hola"}))
            .unwrap_err();
        assert!(err.contains("not available"));
        assert!(hub.drain_peer_inbox().is_empty());
    }

    #[test]
    fn drain_devuelve_mensajes_en_orden_fifo_y_vacia_el_buzon() {
        let hub = WebviewConversationHubImpl::new(Arc::new(Mutex::new(None)));
        hub.inbox.lock().unwrap().push_back(json!({"action": "send", "id": 1}));
        hub.inbox.lock().unwrap().push_back(json!({"action": "deliver", "id": 2}));
        let drained = hub.drain_peer_inbox();
        assert_eq!(drained.len(), 2);
        assert_eq!(drained[0]["id"], 1);
        assert_eq!(drained[1]["id"], 2);
        assert!(hub.drain_peer_inbox().is_empty());
    }
}
