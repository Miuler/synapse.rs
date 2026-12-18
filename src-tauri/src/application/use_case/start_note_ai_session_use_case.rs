use super::build_note_ai_prompt_use_case::NoteActionTemplates;
use crate::application::dto::agent::StartNoteAiSessionCommand;
use crate::application::integration::service::{AgentInstaller, AgentRunner};
use crate::domain::agent::{AgentProfileRepository, AgentSession};
use std::sync::Arc;

/// Modos de agente que no escriben (Claude: `plan`).
const READ_ONLY_MODES: [&str; 3] = ["plan", "read-only", "readonly"];

/// Abre la sesión del chat de IA de la nota: sin el MCP de Synapse, con las indicaciones de las
/// plantillas y, si el agente lo ofrece, en un modo de solo lectura (sus herramientas propias de
/// editar o de terminal no se le pueden quitar). Cada acción abre una sesión nueva.
#[derive(Clone)]
pub struct StartNoteAiSessionUseCase<R: AgentProfileRepository, I: AgentInstaller, A: AgentRunner> {
    profiles: R,
    installer: I,
    runner: A,
    templates: Arc<NoteActionTemplates>,
}

impl<R: AgentProfileRepository, I: AgentInstaller, A: AgentRunner>
    StartNoteAiSessionUseCase<R, I, A>
{
    pub fn new(profiles: R, installer: I, runner: A, templates: Arc<NoteActionTemplates>) -> Self {
        Self {
            profiles,
            installer,
            runner,
            templates,
        }
    }

    pub async fn execute(&self, command: StartNoteAiSessionCommand) -> Result<AgentSession, String> {
        let custom = self
            .profiles
            .list()?
            .into_iter()
            .find(|p| p.id == command.agent_id);
        let launch = match custom.and_then(|p| p.launch) {
            Some(launch) => launch,
            None => self.installer.ensure_installed(&command.agent_id).await?,
        };
        let mut session = self
            .runner
            .start(
                &command.agent_id,
                launch,
                &command.cwd,
                vec![],
                self.templates.instructions(),
                None,
                false,
            )
            .await?;
        let read_only = session
            .modes
            .iter()
            .find(|m| READ_ONLY_MODES.contains(&m.id.as_str()))
            .map(|m| m.id.clone());
        if let Some(mode) = read_only
            && self.runner.set_mode(&session.id, &mode).await.is_ok()
        {
            session.current_mode = Some(mode);
        }
        Ok(session)
    }
}
