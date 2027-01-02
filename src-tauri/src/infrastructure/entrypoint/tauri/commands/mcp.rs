use crate::application::dto::issue::source_draft::SourceDraft;
use crate::domain::mcp::mcp::McpPortRegistry;
use crate::infrastructure::config::state::AppState;
use crate::infrastructure::entrypoint::mcp::dto::McpRuntimeStatus;
use crate::infrastructure::repository::file::mcp_port_registry;
use tauri::State;

#[tauri::command(async)]
pub fn get_mcp_server_status(state: State<'_, AppState>) -> Result<McpRuntimeStatus, String> {
    Ok(state.mcp_runtime.get_status())
}

#[tauri::command(async)]
pub fn get_mcp_port_registry() -> Result<McpPortRegistry, String> {
    Ok(mcp_port_registry::read_global_registry())
}

#[tauri::command]
pub fn toggle_mcp_server(state: State<'_, AppState>) -> Result<McpRuntimeStatus, String> {
    state.mcp_runtime.toggle()
}

#[tauri::command]
pub fn start_mcp_server(state: State<'_, AppState>) -> Result<McpRuntimeStatus, String> {
    state.mcp_runtime.start()
}

#[tauri::command]
pub fn stop_mcp_server(state: State<'_, AppState>) -> Result<McpRuntimeStatus, String> {
    state.mcp_runtime.disable()
}

/// Respuesta de la ventana a `mcp://render-diagram`: la imagen en base64 o el error.
#[tauri::command]
pub fn mcp_diagram_rendered(
    state: State<'_, AppState>,
    request_id: String,
    data: Option<String>,
    mime_type: Option<String>,
    error: Option<String>,
) {
    use crate::application::service::diagram_renderer::RenderedImage;
    let result = match (data, error) {
        (Some(data_base64), None) => Ok(RenderedImage {
            mime_type: mime_type.unwrap_or_else(|| "image/png".into()),
            data_base64,
        }),
        (_, err) => Err(err.unwrap_or_else(|| "The window did not return the image".into())),
    };
    state.diagram_renderer.resolve(&request_id, result);
}

/// La configuración que el usuario tiene abierta, cada vez que cambia; `null` al cerrarla.
#[tauri::command]
pub fn mcp_config_draft(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    draft: Option<SourceDraft>,
) {
    state.config_window.set(window.label(), draft);
}

/// Respuesta de la ventana a `mcp://config-change`: el borrador como quedó, o el motivo.
#[tauri::command]
pub fn mcp_config_changed(
    state: State<'_, AppState>,
    request_id: String,
    draft: Option<SourceDraft>,
    error: Option<String>,
) {
    let reply = match (draft, error) {
        (Some(draft), None) => Ok(draft),
        (_, error) => Err(error.unwrap_or_else(|| "The window did not apply the change".into())),
    };
    state.config_window.changed(&request_id, reply);
}

/// Respuesta de la ventana a `mcp://conversations`.
#[tauri::command]
pub fn mcp_conversations_reply(
    state: State<'_, AppState>,
    request_id: String,
    result: Option<serde_json::Value>,
    error: Option<String>,
) {
    let outcome = match (result, error) {
        (_, Some(e)) => Err(e),
        (Some(v), None) => Ok(v),
        (None, None) => Err("The window did not respond".into()),
    };
    state.conversation_hub.resolve(&request_id, outcome);
}

/// Respuesta del usuario a `mcp://confirm`.
#[tauri::command]
pub fn mcp_confirm_reply(state: State<'_, AppState>, request_id: String, allowed: bool) {
    state.user_prompter.resolve(&request_id, allowed);
}

/// Conversaciones de agentes de las otras instancias de Synapse abiertas.
#[tauri::command(async)]
pub fn peer_list(request: serde_json::Value) -> Vec<serde_json::Value> {
    use crate::application::service::peer_instances::PeerInstances;
    crate::infrastructure::integration::service::peer_instances_impl::PeerInstancesImpl
        .broadcast(request)
}

/// Pedido a la instancia de otra bóveda (entregar un mensaje o una respuesta).
#[tauri::command(async)]
pub fn peer_send(
    state: State<'_, AppState>,
    vault: String,
    mut request: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use crate::application::service::peer_instances::PeerInstances;
    state
        .conversation_hub
        .enrich_outgoing_peer_request(&vault, &mut request);
    crate::infrastructure::integration::service::peer_instances_impl::PeerInstancesImpl
        .send(&vault, request)
}

/// Enfoca una instancia ya abierta de `vault_path` si está viva; devuelve `true` si respondió.
#[tauri::command(async)]
pub fn focus_existing_vault_instance(vault_path: String) -> Result<bool, String> {
    crate::infrastructure::integration::service::peer_instances_impl::focus_vault(&vault_path)
}

/// Limpia del registro global cualquier entrada huérfana para `vault_path`.
#[tauri::command]
pub fn force_unlock_vault_instance(vault_path: String) {
    crate::infrastructure::integration::service::peer_instances_impl::force_unlock_vault(&vault_path);
}

/// Extrae los mensajes peer encolados en memoria para que el WebView los procese en orden FIFO.
#[tauri::command]
pub fn peer_inbox_drain(state: State<'_, AppState>) -> Vec<serde_json::Value> {
    state.conversation_hub.drain_peer_inbox()
}

/// Sincroniza el estado de conversaciones activas y permisos peer desde el WebView hacia Rust.
#[tauri::command]
pub fn peer_sync_state(
    state: State<'_, AppState>,
    snapshot: crate::infrastructure::integration::service::webview_conversation_hub_impl::PeerSyncSnapshot,
) {
    state.conversation_hub.sync_peer_state(snapshot);
}

/// Lista las decisiones de permiso peer guardadas en `.synapse/vault-access.json`.
#[tauri::command]
pub fn peer_decisions(
    state: State<'_, AppState>,
) -> Vec<crate::infrastructure::integration::service::webview_conversation_hub_impl::PeerDecision> {
    state.conversation_hub.peer_decisions()
}

/// Olvida el permiso peer de una bóveda en `.synapse/vault-access.json`.
#[tauri::command]
pub fn peer_forget_decision(state: State<'_, AppState>, path: String) {
    state.conversation_hub.forget_peer_decision(&path);
}

/// Nombre y ruta de la bóveda de esta instancia (para presentarse ante las demás).
#[tauri::command]
pub fn peer_identity(state: State<'_, AppState>) -> Option<serde_json::Value> {
    let path = state.active_vault_path.lock().ok()?.clone()?;
    let path = path.canonicalize().unwrap_or(path);
    Some(serde_json::json!({
        "vault": path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        "path": path.to_string_lossy(),
    }))
}
