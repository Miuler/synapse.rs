use crate::application::dto::agent::{CancelNoteActionCommand, RunNoteActionCommand};
use crate::application::integration::service::{AgentInstaller, AgentRunner};
use crate::domain::agent::{AgentProfileRepository, PromptBlock};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

/// Modos de agente que no escriben (Claude: `plan`).
const READ_ONLY_MODES: [&str; 3] = ["plan", "read-only", "readonly"];

/// Plantillas de las acciones: secciones `## <id>` de un Markdown; `instructions` es la de la sesión.
#[derive(Debug, Default)]
pub struct NoteActionTemplates(HashMap<String, String>);

impl NoteActionTemplates {
    pub fn parse(source: &str) -> Self {
        let mut map = HashMap::new();
        let mut current: Option<(String, String)> = None;
        for line in source.lines() {
            if let Some(id) = line.strip_prefix("## ") {
                if let Some((k, v)) = current.take() {
                    map.insert(k, v.trim().to_string());
                }
                current = Some((id.trim().to_string(), String::new()));
            } else if let Some((_, body)) = current.as_mut() {
                body.push_str(line);
                body.push('\n');
            }
        }
        if let Some((k, v)) = current {
            map.insert(k, v.trim().to_string());
        }
        Self(map)
    }

    fn get(&self, id: &str) -> Option<&str> {
        self.0.get(id).map(String::as_str)
    }
}

/// Acciones en curso: su sesión interna y las que se cancelaron antes de tenerla.
#[derive(Debug, Default)]
pub struct NoteActionRuns {
    sessions: Mutex<HashMap<String, String>>,
    cancelled: Mutex<HashSet<String>>,
}

impl NoteActionRuns {
    fn take_cancelled(&self, run_id: &str) -> bool {
        self.cancelled.lock().is_ok_and(|mut c| c.remove(run_id))
    }
}

/// Acción de IA sobre una nota: abre una sesión interna (sin herramientas, nunca en la lista de
/// conversaciones), envía la plantilla con el texto, devuelve la respuesta y cierra la sesión. El
/// proceso del agente se comparte con las conversaciones y queda vivo un rato para la siguiente.
#[derive(Clone)]
pub struct RunNoteActionUseCase<R: AgentProfileRepository, I: AgentInstaller, A: AgentRunner> {
    profiles: R,
    installer: I,
    runner: A,
    templates: Arc<NoteActionTemplates>,
    runs: Arc<NoteActionRuns>,
}

impl<R: AgentProfileRepository, I: AgentInstaller, A: AgentRunner> RunNoteActionUseCase<R, I, A> {
    pub fn new(
        profiles: R,
        installer: I,
        runner: A,
        templates: Arc<NoteActionTemplates>,
        runs: Arc<NoteActionRuns>,
    ) -> Self {
        Self {
            profiles,
            installer,
            runner,
            templates,
            runs,
        }
    }

    pub async fn execute(&self, command: RunNoteActionCommand) -> Result<String, String> {
        let template = self
            .templates
            .get(&command.action)
            .filter(|_| command.action != "instructions")
            .ok_or_else(|| format!("unknown note action: {}", command.action))?;
        if command.text.trim().is_empty() {
            return Err("there is no text to work on".into());
        }
        let prompt = template.replace("{{text}}", &command.text);
        let custom = self
            .profiles
            .list()?
            .into_iter()
            .find(|p| p.id == command.agent_id);
        let launch = match custom.and_then(|p| p.launch) {
            Some(launch) => launch,
            None => self.installer.ensure_installed(&command.agent_id).await?,
        };
        let session = self
            .runner
            .start(
                &command.agent_id,
                launch,
                &command.cwd,
                vec![],
                self.templates.get("instructions").map(str::to_string),
                None,
                false,
            )
            .await?;
        if let Ok(mut s) = self.runs.sessions.lock() {
            s.insert(command.run_id.clone(), session.id.clone());
        }
        // Sin MCP no tiene las herramientas de Synapse, pero el agente conserva las suyas (editar,
        // terminal): si ofrece un modo de solo lectura, se usa
        if let Some(mode) = session
            .modes
            .iter()
            .find(|m| READ_ONLY_MODES.contains(&m.id.as_str()))
        {
            let _ = self.runner.set_mode(&session.id, &mode.id).await;
        }
        let result = if self.runs.take_cancelled(&command.run_id) {
            Err("cancelled".to_string())
        } else {
            self.runner
                .prompt_text(&session.id, vec![PromptBlock::Text { text: prompt }])
                .await
        };
        if let Ok(mut s) = self.runs.sessions.lock() {
            s.remove(&command.run_id);
        }
        self.runs.take_cancelled(&command.run_id);
        let _ = self.runner.stop(&session.id).await;
        match result? {
            text if text.is_empty() => Err("the agent returned no text".into()),
            text => Ok(text),
        }
    }
}

/// Cancela una acción de nota en curso; si aún no tiene sesión, no llega a enviarse.
#[derive(Clone)]
pub struct CancelNoteActionUseCase<A: AgentRunner> {
    runner: A,
    runs: Arc<NoteActionRuns>,
}

impl<A: AgentRunner> CancelNoteActionUseCase<A> {
    pub fn new(runner: A, runs: Arc<NoteActionRuns>) -> Self {
        Self { runner, runs }
    }

    pub async fn execute(&self, command: CancelNoteActionCommand) -> Result<(), String> {
        let session = self
            .runs
            .sessions
            .lock()
            .map_err(|e| e.to_string())?
            .get(&command.run_id)
            .cloned();
        match session {
            Some(id) => self.runner.cancel(&id).await,
            None => {
                if let Ok(mut c) = self.runs.cancelled.lock() {
                    c.insert(command.run_id);
                }
                Ok(())
            }
        }
    }
}
