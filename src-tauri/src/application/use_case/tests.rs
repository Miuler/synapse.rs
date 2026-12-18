use super::list_agents_use_case::ListAgentsUseCase;
use super::save_agent_profile_use_case::SaveAgentProfileUseCase;
use super::send_agent_prompt_use_case::SendAgentPromptUseCase;
use super::start_agent_session_use_case::StartAgentSessionUseCase;
use crate::application::dto::agent::*;
use crate::application::integration::service::{AgentCatalog, AgentInstaller, AgentRunner};
use crate::domain::agent::*;
use std::sync::{Arc, Mutex};

#[derive(Clone, Default)]
struct InMemoryAgentProfileRepositoryImpl(Arc<Mutex<Vec<AgentProfile>>>);

impl AgentProfileRepository for InMemoryAgentProfileRepositoryImpl {
    fn list(&self) -> Result<Vec<AgentProfile>, String> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn save(&self, profile: AgentProfile) -> Result<(), String> {
        let mut all = self.0.lock().unwrap();
        all.retain(|p| p.id != profile.id);
        all.push(profile);
        Ok(())
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        self.0.lock().unwrap().retain(|p| p.id != id);
        Ok(())
    }
}

#[derive(Clone)]
struct MockAgentCatalogImpl;

impl AgentCatalog for MockAgentCatalogImpl {
    async fn list(&self) -> Result<Vec<AgentProfile>, String> {
        Ok(vec![AgentProfile {
            id: "claude-acp".into(),
            name: "Claude".into(),
            source: AgentSource::Verified,
            description: None,
            version: Some("1.0.0".into()),
            installed: false,
            launch: None,
        }])
    }
}

#[derive(Clone, Default)]
struct MockAgentInstallerImpl(Arc<Mutex<Vec<String>>>);

impl AgentInstaller for MockAgentInstallerImpl {
    async fn ensure_installed(&self, agent_id: &str) -> Result<AgentLaunch, String> {
        self.0.lock().unwrap().push(agent_id.to_string());
        Ok(AgentLaunch {
            command: format!("/agents/{agent_id}"),
            ..Default::default()
        })
    }
}

#[derive(Clone, Default)]
struct MockAgentRunnerImpl(Arc<Mutex<Vec<String>>>);

impl AgentRunner for MockAgentRunnerImpl {
    async fn start(
        &self,
        agent_id: &str,
        launch: AgentLaunch,
        cwd: &str,
        _tools: Vec<ToolServer>,
        _instructions: Option<String>,
        _resume: Option<String>,
        _fork: bool,
    ) -> Result<AgentSession, String> {
        self.0.lock().unwrap().push(launch.command);
        Ok(AgentSession {
            id: "s1".into(),
            agent_id: agent_id.into(),
            cwd: cwd.into(),
            ..Default::default()
        })
    }
    async fn prompt(&self, _session_id: &str, _blocks: Vec<PromptBlock>) -> Result<String, String> {
        Ok("end_turn".into())
    }
    async fn prompt_text(&self, _session_id: &str, _blocks: Vec<PromptBlock>) -> Result<String, String> {
        Ok(String::new())
    }
    async fn cancel(&self, _session_id: &str) -> Result<(), String> {
        Ok(())
    }
    async fn respond_permission(
        &self,
        _s: &str,
        _r: &str,
        _d: PermissionDecision,
    ) -> Result<(), String> {
        Ok(())
    }
    async fn respond_elicitation(
        &self,
        _s: &str,
        _r: &str,
        _d: ElicitationDecision,
    ) -> Result<(), String> {
        Ok(())
    }
    async fn set_title(&self, _s: &str, title: &str) -> Result<String, String> {
        Ok(title.to_string())
    }

    async fn title(&self, _s: &str) -> Result<Option<String>, String> {
        Ok(None)
    }

    async fn set_mode(&self, _s: &str, _m: &str) -> Result<(), String> {
        Ok(())
    }
    async fn set_model(&self, _s: &str, _m: &str) -> Result<(), String> {
        Ok(())
    }
    async fn set_option(
        &self,
        _s: &str,
        _o: &str,
        _v: &str,
    ) -> Result<crate::domain::agent::AgentConfig, String> {
        Ok(Default::default())
    }
    async fn stop(&self, _session_id: &str) -> Result<(), String> {
        Ok(())
    }
    fn set_process_limit(&self, _agent_id: &str, _limit: usize) {}
}

fn custom(id: &str) -> SaveAgentProfileCommand {
    SaveAgentProfileCommand {
        id: id.into(),
        name: "Mío".into(),
        launch: AgentLaunch {
            command: "mi-agente".into(),
            ..Default::default()
        },
    }
}

#[tokio::test]
async fn lista_verificados_y_personalizados() {
    let repo = InMemoryAgentProfileRepositoryImpl::default();
    SaveAgentProfileUseCase::new(repo.clone())
        .execute(custom("propio"))
        .unwrap();
    let agents = ListAgentsUseCase::new(MockAgentCatalogImpl, repo)
        .execute(ListAgentsQuery)
        .await
        .unwrap();
    let ids: Vec<_> = agents.iter().map(|a| a.id.as_str()).collect();
    assert_eq!(ids, ["claude-acp", "propio"]);
}

#[tokio::test]
async fn un_verificado_se_instala_antes_de_lanzarse() {
    let installer = MockAgentInstallerImpl::default();
    let runner = MockAgentRunnerImpl::default();
    let session = StartAgentSessionUseCase::new(
        InMemoryAgentProfileRepositoryImpl::default(),
        installer.clone(),
        runner.clone(),
    )
    .execute(StartAgentSessionCommand {
        agent_id: "claude-acp".into(),
        cwd: "/boveda".into(),
        tools: vec![],
        instructions: None,
        resume: None,
        fork: false,
    })
    .await
    .unwrap();
    assert_eq!(session.cwd, "/boveda");
    assert_eq!(*installer.0.lock().unwrap(), ["claude-acp"]);
    assert_eq!(*runner.0.lock().unwrap(), ["/agents/claude-acp"]);
}

#[tokio::test]
async fn un_personalizado_se_lanza_con_su_comando() {
    let repo = InMemoryAgentProfileRepositoryImpl::default();
    SaveAgentProfileUseCase::new(repo.clone())
        .execute(custom("propio"))
        .unwrap();
    let installer = MockAgentInstallerImpl::default();
    let runner = MockAgentRunnerImpl::default();
    StartAgentSessionUseCase::new(repo, installer.clone(), runner.clone())
        .execute(StartAgentSessionCommand {
            agent_id: "propio".into(),
            cwd: "/b".into(),
            tools: vec![],
            instructions: None,
            resume: None,
            fork: false,
        })
        .await
        .unwrap();
    assert!(installer.0.lock().unwrap().is_empty());
    assert_eq!(*runner.0.lock().unwrap(), ["mi-agente"]);
}

#[tokio::test]
async fn rechaza_un_mensaje_vacio() {
    let r = SendAgentPromptUseCase::new(MockAgentRunnerImpl::default())
        .execute(SendAgentPromptCommand {
            session_id: "s1".into(),
            blocks: vec![PromptBlock::Text { text: "  ".into() }],
        })
        .await;
    assert!(r.is_err());
}

/// Runner falso para las acciones de nota: guarda lo que recibe y responde `reply`.
#[derive(Clone)]
struct NoteActionRunnerImpl {
    log: Arc<Mutex<Vec<String>>>,
    reply: Arc<Mutex<Result<String, String>>>,
}

impl NoteActionRunnerImpl {
    fn replying(reply: Result<&str, &str>) -> Self {
        Self {
            log: Arc::default(),
            reply: Arc::new(Mutex::new(reply.map(str::to_string).map_err(str::to_string))),
        }
    }
    fn log(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }
}

impl AgentRunner for NoteActionRunnerImpl {
    async fn start(
        &self,
        agent_id: &str,
        _launch: AgentLaunch,
        cwd: &str,
        tools: Vec<ToolServer>,
        instructions: Option<String>,
        _resume: Option<String>,
        _fork: bool,
    ) -> Result<AgentSession, String> {
        self.log.lock().unwrap().push(format!(
            "start tools={} instructions={}",
            tools.len(),
            instructions.unwrap_or_default().contains("ONLY the resulting text")
        ));
        Ok(AgentSession {
            id: "interna".into(),
            agent_id: agent_id.into(),
            cwd: cwd.into(),
            modes: vec![
                AgentOption { id: "default".into(), name: "default".into(), description: None },
                AgentOption { id: "plan".into(), name: "plan".into(), description: None },
            ],
            ..Default::default()
        })
    }
    async fn prompt(&self, _s: &str, _b: Vec<PromptBlock>) -> Result<String, String> {
        unreachable!("las acciones de nota usan prompt_text")
    }
    async fn prompt_text(&self, session_id: &str, blocks: Vec<PromptBlock>) -> Result<String, String> {
        for b in blocks {
            if let PromptBlock::Text { text } = b {
                self.log.lock().unwrap().push(format!("prompt {session_id}: {text}"));
            }
        }
        self.reply.lock().unwrap().clone()
    }
    async fn cancel(&self, session_id: &str) -> Result<(), String> {
        self.log.lock().unwrap().push(format!("cancel {session_id}"));
        Ok(())
    }
    async fn respond_permission(&self, _s: &str, _r: &str, _d: PermissionDecision) -> Result<(), String> {
        Ok(())
    }
    async fn respond_elicitation(&self, _s: &str, _r: &str, _d: ElicitationDecision) -> Result<(), String> {
        Ok(())
    }
    async fn set_title(&self, _s: &str, title: &str) -> Result<String, String> {
        Ok(title.to_string())
    }
    async fn title(&self, _s: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn set_mode(&self, s: &str, m: &str) -> Result<(), String> {
        self.log.lock().unwrap().push(format!("mode {s} {m}"));
        Ok(())
    }
    async fn set_model(&self, _s: &str, _m: &str) -> Result<(), String> {
        Ok(())
    }
    async fn set_option(&self, _s: &str, _o: &str, _v: &str) -> Result<AgentConfig, String> {
        Ok(Default::default())
    }
    async fn stop(&self, session_id: &str) -> Result<(), String> {
        self.log.lock().unwrap().push(format!("stop {session_id}"));
        Ok(())
    }
    fn set_process_limit(&self, _agent_id: &str, _limit: usize) {}
}

mod note_action {
    use super::*;
    use crate::application::use_case::run_note_action_use_case::*;

    const TEMPLATES: &str = include_str!("../../../prompts/note-actions.md");

    fn use_case(
        runner: NoteActionRunnerImpl,
        runs: Arc<NoteActionRuns>,
    ) -> RunNoteActionUseCase<InMemoryAgentProfileRepositoryImpl, MockAgentInstallerImpl, NoteActionRunnerImpl>
    {
        RunNoteActionUseCase::new(
            InMemoryAgentProfileRepositoryImpl::default(),
            MockAgentInstallerImpl::default(),
            runner,
            Arc::new(NoteActionTemplates::parse(TEMPLATES)),
            runs,
        )
    }

    fn command(action: &str, text: &str) -> RunNoteActionCommand {
        RunNoteActionCommand {
            run_id: "r1".into(),
            agent_id: "claude-acp".into(),
            cwd: "/boveda".into(),
            action: action.into(),
            text: text.into(),
        }
    }

    #[tokio::test]
    async fn resume_en_una_sesion_interna_sin_herramientas_y_la_cierra() {
        let runner = NoteActionRunnerImpl::replying(Ok("Resumen."));
        let out = use_case(runner.clone(), Arc::default())
            .execute(command("summarize", "Un párrafo largo."))
            .await
            .unwrap();
        assert_eq!(out, "Resumen.");
        let log = runner.log();
        assert_eq!(log[0], "start tools=0 instructions=true");
        assert_eq!(log[1], "mode interna plan");
        assert!(log[2].starts_with("prompt interna: Summarize"));
        assert!(log[2].ends_with("Un párrafo largo."));
        assert_eq!(log.last().unwrap(), "stop interna");
    }

    #[tokio::test]
    async fn rechaza_acciones_desconocidas_y_texto_vacio_sin_abrir_sesion() {
        let runner = NoteActionRunnerImpl::replying(Ok("x"));
        let uc = use_case(runner.clone(), Arc::default());
        assert!(uc.execute(command("translate", "hola")).await.is_err());
        assert!(uc.execute(command("instructions", "hola")).await.is_err());
        assert!(uc.execute(command("fix", "   ")).await.is_err());
        assert!(runner.log().is_empty());
    }

    #[tokio::test]
    async fn cierra_la_sesion_aunque_el_agente_falle_o_no_responda_nada() {
        let runner = NoteActionRunnerImpl::replying(Err("cancelled"));
        let err = use_case(runner.clone(), Arc::default())
            .execute(command("fix", "hola"))
            .await
            .unwrap_err();
        assert_eq!(err, "cancelled");
        assert_eq!(runner.log().last().unwrap(), "stop interna");

        let runner = NoteActionRunnerImpl::replying(Ok(""));
        assert!(use_case(runner.clone(), Arc::default()).execute(command("fix", "hola")).await.is_err());
        assert_eq!(runner.log().last().unwrap(), "stop interna");
    }

    #[tokio::test]
    async fn cancelar_antes_de_tener_sesion_evita_enviar_el_prompt() {
        let runner = NoteActionRunnerImpl::replying(Ok("x"));
        let runs: Arc<NoteActionRuns> = Arc::default();
        CancelNoteActionUseCase::new(runner.clone(), runs.clone())
            .execute(CancelNoteActionCommand { run_id: "r1".into() })
            .await
            .unwrap();
        let err = use_case(runner.clone(), runs).execute(command("fix", "hola")).await.unwrap_err();
        assert_eq!(err, "cancelled");
        assert!(!runner.log().iter().any(|l| l.starts_with("prompt")));
        assert_eq!(runner.log().last().unwrap(), "stop interna");
    }
}
