//! Comandos Tauri de los agentes: convierten la entrada en `Command`/`Query` y llaman al caso de uso.

use crate::application::dto::agent::*;
use crate::domain::agent::{
    AgentLaunch, AgentProfile, AgentSession, AgentTranscript, AgentTranscriptSummary,
    ElicitationDecision, IterationTelemetry, PermissionDecision, PromptBlock, ToolServer,
};
use crate::infrastructure::config::agent_state::AgentState;
use crate::infrastructure::config::state::AppState;
use crate::infrastructure::entrypoint::mcp::server::{SESSION_ENV, SESSION_HEADER, session_tokens};
use std::collections::BTreeMap;
use tauri::State;

#[tauri::command]
pub async fn agent_list(state: State<'_, AgentState>) -> Result<Vec<AgentProfile>, String> {
    state.list_agents.execute(ListAgentsQuery).await
}

/// Cuota de la cuenta de un agente; `None` si no se puede saber. `max_age_ms`: hasta cuándo vale la
/// última respuesta.
#[tauri::command]
pub async fn agent_quota(
    state: State<'_, AgentState>,
    agent_id: String,
    max_age_ms: i64,
) -> Result<Option<crate::domain::agent::AgentQuota>, String> {
    state
        .get_agent_quota
        .execute(GetAgentQuotaQuery {
            agent_id,
            max_age_ms,
        })
        .await
}

#[tauri::command]
pub async fn agent_install(state: State<'_, AgentState>, agent_id: String) -> Result<(), String> {
    state
        .install_agent
        .execute(InstallAgentCommand { agent_id })
        .await
}

#[tauri::command]
pub async fn agent_save_profile(
    state: State<'_, AgentState>,
    id: String,
    name: String,
    command: String,
    args: Vec<String>,
    env: BTreeMap<String, String>,
) -> Result<AgentProfile, String> {
    use crate::infrastructure::config::allowed_paths::{confirm_native, describe_launch};
    let launch = AgentLaunch { command, args, env };
    // La interfaz muestra contenido ajeno: qué programa se podrá ejecutar lo confirma la persona
    confirm_native(
        "Save agent",
        format!(
            "Synapse will be able to run this program as an agent:\n\n{}\n\nSave it?",
            describe_launch(&launch)
        ),
    )
    .await?;
    state.save_agent_profile.execute(SaveAgentProfileCommand { id, name, launch })
}

#[tauri::command]
pub fn agent_delete_profile(state: State<'_, AgentState>, id: String) -> Result<(), String> {
    state
        .delete_agent_profile
        .execute(DeleteAgentProfileCommand { id })
}

/// El MCP de Synapse para el agente: siempre el de la instancia abierta (comparte índice y estado
/// con la ventana). Se arranca si estaba apagado. Los agentes con MCP por HTTP se conectan directo;
/// los que solo usan stdio, a través de `synapsers --mcp-proxy <url>`, que reenvía a la misma instancia.
/// Devuelve también el token de sesión que abre las herramientas privadas.
pub(crate) fn synapse_tools(
    app: &AppState,
    conversation: Option<&str>,
    vault: Option<&str>,
) -> Result<(Vec<ToolServer>, String), String> {
    let status = app
        .mcp_runtime
        .start()
        .map_err(|e| format!("Failed to start Synapse MCP: {e}"))?;
    if !status.running {
        return Err("could not start Synapse MCP".into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let token = session_tokens().issue(conversation);
    let tools = tool_servers(&status.endpoint, conversation, vault, &exe.to_string_lossy(), &token);
    Ok((tools, token))
}

/// Codifica un valor para usarlo en un parámetro de query HTTP (`%XX`).
fn encode_query_value(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// El token va en una cabecera o en el entorno del puente: nunca en la URL ni en los argumentos.
fn tool_servers(
    endpoint: &str,
    conversation: Option<&str>,
    vault: Option<&str>,
    exe: &str,
    token: &str,
) -> Vec<ToolServer> {
    // Cada conversación usa su propia URL del MCP, atada a su id y a su bóveda de origen
    let mut params = Vec::new();
    if let Some(conv) = conversation
        .filter(|c| !c.is_empty() && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'))
    {
        params.push(format!("conv={conv}"));
    }
    if let Some(v) = vault.map(str::trim).filter(|v| !v.is_empty()) {
        params.push(format!("vault={}", encode_query_value(v)));
    }
    let url = if params.is_empty() {
        endpoint.to_string()
    } else {
        format!("{endpoint}?{}", params.join("&"))
    };
    vec![ToolServer {
        name: crate::infrastructure::integration::service::acp::agent_runner_impl::SYNAPSE_TOOLS
            .into(),
        http_url: Some(url.clone()),
        http_headers: BTreeMap::from([(SESSION_HEADER.into(), token.into())]),
        process: Some(AgentLaunch {
            command: exe.into(),
            args: vec!["--mcp-proxy".into(), url],
            env: BTreeMap::from([(SESSION_ENV.into(), token.into())]),
        }),
    }]
}

/// Indicaciones de inicio: el agente trabaja con el MCP de esta instancia de Synapse y, si el
/// modo feedback está activo, anota lo que le falte al MCP.
pub(crate) fn session_instructions(cwd: &str, feedback: bool) -> String {
    let name = crate::infrastructure::integration::service::acp::agent_runner_impl::SYNAPSE_TOOLS;
    let vault_name = std::path::Path::new(cwd)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .unwrap_or(cwd);
    let mut text = format!(
        "[Synapse] Estás trabajando dentro de Synapse, una app de notas, sobre la bóveda activa \
         «{vault_name}» (tu carpeta de trabajo y bóveda por defecto de `{name}`). El servidor MCP \
         `{name}` es el de esta misma ventana de Synapse: úsalo siempre para la bóveda y no otros \
         servidores MCP que también se llamen «synapse» (pueden apuntar a otra bóveda o a otra \
         instancia).\n\
         - Para leer notas usa `read_note` (primero `mode: \"outline_only\"` en notas largas), \
         `search_notes`, `full_text_search`, `search_in_note`, `list_folder_contents` y \
         `get_backlinks_and_relations`.\n\
         - Para crear, editar, mover o borrar notas usa `write_note`, `patch_note`, \
         `append_to_note`, `update_note_metadata`, `move_notes` y `delete_note`, no la escritura \
         directa de archivos: así Synapse mantiene su índice, sus enlaces y sus metadatos al día.\n\
         - Usa la escritura directa de archivos solo si `{name}` no puede hacer lo que necesitas.\n\
         - En el panel puede haber otras conversaciones con agentes (#1, #2…). Si el usuario te pide \
         preguntarle o avisarle algo a otra, usa `list_conversations` y `send_to_conversation` de \
         `{name}`; es asíncrono: si preguntas, su respuesta te llegará después como un mensaje nuevo. \
         Cuando recibas un mensaje de otra conversación con `expects_reply=true`, Synapse enviará \
         automáticamente tu respuesta final al remitente al terminar el turno (no llames a \
         `send_to_conversation` para responderle ni reenvíes turnos posteriores del usuario local \
         salvo que te lo pida explícitamente).\n\
         - Si lo que necesitas está en otra bóveda del usuario (por ejemplo, documentación de otro \
         sistema), usa `list_vaults` y pasa `vault` a las herramientas de lectura (`search_notes`, \
         `read_note`, `list_conversations`…). Es solo lectura y la primera vez el usuario debe permitirlo. \
         Si necesitas hablar con el agente de una bóveda cerrada (`open: false`), usa `open_vault` \
         (pide confirmación al usuario) y luego `send_to_conversation`.\n\
         - Para el historial de Git de un archivo usa `git_file_history`; para saber qué cambió \
         entre dos commits, `git_diff_revisions` (y `render_diagram` con `revision` si es una \
         imagen o un diagrama); para leerlo como era en un commit, `git_read_revision`."
    );
    if feedback {
        text.push_str(&format!(
            "\n- Modo feedback activo: cada vez que a `{name}` le falte algo para completar la tarea \
             (una herramienta, un parámetro, un formato), regístralo con su herramienta \
             `report_feedback` antes de usar una alternativa."
        ));
    }
    text
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agent_start_session(
    state: State<'_, AgentState>,
    app: State<'_, AppState>,
    agent_id: String,
    cwd: String,
    feedback: Option<bool>,
    resume: Option<String>,
    fork: Option<bool>,
    conversation_id: Option<String>,
) -> Result<AgentSession, String> {
    let (tools, token) = synapse_tools(&app, conversation_id.as_deref(), Some(&cwd))?;
    let instructions = Some(session_instructions(
        &cwd,
        feedback.unwrap_or(false) && cfg!(feature = "develop"),
    ));
    let started = state
        .start_agent_session
        .execute(StartAgentSessionCommand {
            agent_id,
            cwd,
            tools,
            instructions,
            resume,
            fork: fork.unwrap_or(false),
        })
        .await;
    match &started {
        Ok(session) => session_tokens().bind(&token, &session.id),
        Err(_) => session_tokens().revoke(&token),
    }
    started
}

/// Sesión del chat de IA de la nota (una por acción): sin el MCP de Synapse ni token de sesión, y
/// la interfaz no la lista entre las conversaciones.
#[tauri::command]
pub async fn note_ai_start_session(
    state: State<'_, AgentState>,
    agent_id: String,
    cwd: String,
) -> Result<AgentSession, String> {
    state
        .start_note_ai_session
        .execute(StartNoteAiSessionCommand { agent_id, cwd })
        .await
}

/// Mensaje para el agente de una acción de IA sobre el texto de la nota (plantilla rellena).
#[tauri::command]
pub fn note_ai_prompt(
    state: State<'_, AgentState>,
    action: String,
    text: String,
) -> Result<String, String> {
    state
        .build_note_ai_prompt
        .execute(BuildNoteAiPromptQuery { action, text })
}

#[tauri::command]
pub async fn agent_send_prompt(
    state: State<'_, AgentState>,
    session_id: String,
    blocks: Vec<PromptBlock>,
) -> Result<String, String> {
    state
        .send_agent_prompt
        .execute(SendAgentPromptCommand { session_id, blocks })
        .await
}

/// Renombra la sesión en el agente y devuelve el nombre que quedó.
#[tauri::command]
pub async fn agent_set_title(
    state: State<'_, AgentState>,
    session_id: String,
    title: String,
) -> Result<String, String> {
    state
        .rename_agent_session
        .execute(RenameAgentSessionCommand { session_id, title })
        .await
}

#[tauri::command]
pub async fn agent_session_title(
    state: State<'_, AgentState>,
    session_id: String,
) -> Result<Option<String>, String> {
    state
        .get_agent_session_title
        .execute(GetAgentSessionTitleQuery { session_id })
        .await
}

#[tauri::command]
pub async fn agent_set_mode(
    state: State<'_, AgentState>,
    session_id: String,
    mode_id: String,
) -> Result<(), String> {
    state
        .change_agent_mode
        .execute(ChangeAgentModeCommand {
            session_id,
            mode_id,
        })
        .await
}

#[tauri::command]
pub async fn agent_set_model(
    state: State<'_, AgentState>,
    session_id: String,
    model_id: String,
) -> Result<(), String> {
    state
        .change_agent_model
        .execute(ChangeAgentModelCommand {
            session_id,
            model_id,
        })
        .await
}

#[tauri::command]
pub async fn agent_set_option(
    state: State<'_, AgentState>,
    session_id: String,
    option_id: String,
    value: String,
) -> Result<crate::domain::agent::AgentConfig, String> {
    state
        .change_agent_option
        .execute(ChangeAgentOptionCommand {
            session_id,
            option_id,
            value,
        })
        .await
}

#[tauri::command]
pub async fn agent_cancel_prompt(
    state: State<'_, AgentState>,
    session_id: String,
) -> Result<(), String> {
    state
        .cancel_agent_prompt
        .execute(CancelAgentPromptCommand { session_id })
        .await
}

/// `option_id` vacío o ausente equivale a cancelar.
#[tauri::command]
pub async fn agent_respond_permission(
    state: State<'_, AgentState>,
    session_id: String,
    request_id: String,
    option_id: Option<String>,
) -> Result<(), String> {
    let decision = match option_id.filter(|o| !o.is_empty()) {
        Some(option_id) => PermissionDecision::Selected { option_id },
        None => PermissionDecision::Cancelled,
    };
    state
        .respond_permission
        .execute(RespondPermissionCommand {
            session_id,
            request_id,
            decision,
        })
        .await
}

/// Responde una solicitud de elicitación ACP (`accept` con contenido opcional, `decline` o `cancel`).
#[tauri::command]
pub async fn agent_respond_elicitation(
    state: State<'_, AgentState>,
    session_id: String,
    request_id: String,
    action: String,
    content: Option<serde_json::Value>,
) -> Result<(), String> {
    let decision = match action.as_str() {
        "accept" => ElicitationDecision::Accept { content },
        "decline" => ElicitationDecision::Decline,
        "cancel" => ElicitationDecision::Cancel,
        other => return Err(format!("Invalid elicitation action: {other}")),
    };
    state
        .respond_elicitation
        .execute(RespondElicitationCommand {
            session_id,
            request_id,
            decision,
        })
        .await
}

#[tauri::command]
pub async fn agent_stop_session(
    state: State<'_, AgentState>,
    session_id: String,
) -> Result<(), String> {
    session_tokens().revoke_session(&session_id);
    state
        .stop_agent_session
        .execute(StopAgentSessionCommand { session_id })
        .await
}

#[tauri::command(async)]
pub fn agent_save_transcript(
    state: State<'_, AgentState>,
    transcript: AgentTranscript,
) -> Result<(), String> {
    state
        .save_agent_transcript
        .execute(SaveAgentTranscriptCommand { transcript })
}

#[derive(serde::Deserialize)]
pub struct RecordIterationPayload {
    pub cwd: String,
    pub conversation_id: String,
    pub agent_id: String,
    pub agent_name: String,
    pub acp_session_id: Option<String>,
    pub iteration: IterationTelemetry,
}

#[tauri::command]
pub fn agent_record_iteration(
    state: State<'_, AgentState>,
    payload: RecordIterationPayload,
) -> Result<(), String> {
    state
        .record_agent_iteration
        .execute(RecordAgentIterationCommand {
            cwd: payload.cwd,
            conversation_id: payload.conversation_id,
            agent_id: payload.agent_id,
            agent_name: payload.agent_name,
            acp_session_id: payload.acp_session_id,
            iteration: payload.iteration,
        })
}

#[tauri::command(async)]
pub fn agent_list_transcripts(
    state: State<'_, AgentState>,
    cwd: String,
) -> Result<Vec<AgentTranscriptSummary>, String> {
    state
        .list_agent_transcripts
        .execute(ListAgentTranscriptsQuery { cwd })
}

#[tauri::command(async)]
pub fn agent_load_transcript(
    state: State<'_, AgentState>,
    cwd: String,
    id: String,
) -> Result<AgentTranscript, String> {
    state
        .load_agent_transcript
        .execute(LoadAgentTranscriptQuery { cwd, id })
}

#[tauri::command(async)]
pub fn agent_delete_transcript(
    state: State<'_, AgentState>,
    cwd: String,
    id: String,
) -> Result<(), String> {
    state
        .delete_agent_transcript
        .execute(DeleteAgentTranscriptCommand { cwd, id })
}

#[tauri::command]
pub fn agent_open_transcript(
    state: State<'_, AgentState>,
    cwd: String,
    id: String,
) -> Result<(), String> {
    state
        .open_agent_transcript
        .execute(OpenAgentTranscriptCommand { cwd, id })
}

#[tauri::command(async)]
pub fn agent_delete_all_transcripts(
    state: State<'_, AgentState>,
    cwd: String,
) -> Result<(), String> {
    state
        .delete_all_agent_transcripts
        .execute(DeleteAllAgentTranscriptsCommand { cwd })
}

/// Si esta compilación incluye el modo feedback del MCP (feature `develop`).
#[tauri::command]
pub fn agent_feedback_available() -> bool {
    cfg!(feature = "develop")
}

/// Registro de depuración de ACP (Ajustes → Agentes de IA): activa o desactiva y devuelve el archivo.
#[tauri::command]
pub fn agent_set_debug_log(enabled: bool) -> String {
    use crate::infrastructure::integration::service::acp::debug_log;
    debug_log::set_enabled(enabled);
    debug_log::path().to_string_lossy().into_owned()
}

/// Conversaciones que comparte un proceso del agente (Ajustes → Agentes de IA).
#[tauri::command]
pub fn agent_set_process_limit(state: State<'_, AgentState>, agent_id: String, limit: usize) {
    if let Ok(mut pool) = state.process_pool.lock() {
        pool.set_limit(agent_id.clone(), limit);
    }
    state
        .set_agent_process_limit
        .execute(SetAgentProcessLimitCommand { agent_id, limit });
}

#[tauri::command]
pub fn agent_queue_enqueue(
    state: State<'_, AgentState>,
    conversation_id: String,
    text: String,
    prompt: Option<String>,
    mentions: Option<Vec<serde_json::Value>>,
) -> Result<crate::domain::agent::QueuedMessage, String> {
    let mut queues = state.message_queues.lock().map_err(|e| e.to_string())?;
    Ok(queues.enqueue(&conversation_id, text, prompt, mentions))
}

#[tauri::command]
pub fn agent_queue_unqueue(
    state: State<'_, AgentState>,
    conversation_id: String,
    id: u64,
) -> Result<Option<crate::domain::agent::QueuedMessage>, String> {
    let mut queues = state.message_queues.lock().map_err(|e| e.to_string())?;
    Ok(queues.unqueue(&conversation_id, id))
}

#[tauri::command]
pub fn agent_queue_pop(
    state: State<'_, AgentState>,
    conversation_id: String,
) -> Result<Option<crate::domain::agent::QueuedMessage>, String> {
    let mut queues = state.message_queues.lock().map_err(|e| e.to_string())?;
    Ok(queues.pop_next(&conversation_id))
}

#[tauri::command]
pub fn agent_queue_take(
    state: State<'_, AgentState>,
    conversation_id: String,
) -> Result<Vec<crate::domain::agent::QueuedMessage>, String> {
    let mut queues = state.message_queues.lock().map_err(|e| e.to_string())?;
    Ok(queues.take_all(&conversation_id))
}

#[tauri::command]
pub fn agent_queue_list(
    state: State<'_, AgentState>,
    conversation_id: String,
) -> Result<Vec<crate::domain::agent::QueuedMessage>, String> {
    let queues = state.message_queues.lock().map_err(|e| e.to_string())?;
    Ok(queues.list(&conversation_id))
}

#[tauri::command]
pub fn agent_build_aside_prompt(
    items: Vec<crate::domain::agent::ChatItem>,
    question: String,
) -> String {
    let inherited = crate::domain::agent::build_inherited_items(&items);
    crate::domain::agent::build_aside_prompt(&inherited, &question)
}

#[tauri::command]
pub fn agent_set_quota_minutes(state: State<'_, AgentState>, minutes: u64) -> Result<u64, String> {
    let mut cache = state.quota_cache.lock().map_err(|e| e.to_string())?;
    cache.set_quota_minutes(minutes);
    Ok(cache.quota_minutes())
}

#[tauri::command]
pub fn agent_get_cached_quota(
    state: State<'_, AgentState>,
    agent_id: String,
    manual_click: bool,
) -> Result<Option<crate::domain::agent::AgentQuota>, String> {
    let cache = state.quota_cache.lock().map_err(|e| e.to_string())?;
    Ok(cache.get_fresh(&agent_id, manual_click).cloned())
}

#[tauri::command]
pub fn agent_process_eviction_candidates(
    state: State<'_, AgentState>,
    agent_id: String,
) -> Result<Vec<String>, String> {
    let pool = state.process_pool.lock().map_err(|e| e.to_string())?;
    Ok(pool.eviction_candidates(&agent_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn el_token_no_va_en_la_url_ni_en_los_argumentos() {
        let tools = tool_servers(
            "http://127.0.0.1:4700/mcp",
            Some("conv-1"),
            Some("/tmp/mi bóveda"),
            "/bin/synapsers",
            "secreto",
        );
        let server = &tools[0];
        let process = server.process.as_ref().unwrap();
        assert!(server.http_url.as_ref().unwrap().contains("conv=conv-1"));
        assert!(server.http_url.as_ref().unwrap().contains("vault=%2Ftmp%2Fmi%20b%C3%B3veda"));
        assert!(!server.http_url.as_ref().unwrap().contains("secreto"));
        assert!(!process.command.contains("secreto"));
        assert!(process.args.iter().all(|arg| !arg.contains("secreto")));
        assert_eq!(server.http_headers[SESSION_HEADER], "secreto");
        assert_eq!(process.env[SESSION_ENV], "secreto");
    }
}
