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

mod note_ai {
    use super::*;
    use crate::application::use_case::build_note_ai_prompt_use_case::*;
    use crate::application::use_case::start_note_ai_session_use_case::*;

    const TEMPLATES: &str = include_str!("../../../prompts/note-actions.md");

    fn templates() -> Arc<NoteActionTemplates> {
        Arc::new(NoteActionTemplates::parse(TEMPLATES))
    }

    /// Runner falso: anota con qué se abre la sesión y qué modo se pide; ofrece `default` y `plan`.
    #[derive(Clone, Default)]
    struct NoteAiRunnerImpl(Arc<Mutex<Vec<String>>>);

    impl AgentRunner for NoteAiRunnerImpl {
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
            self.0.lock().unwrap().push(format!(
                "start tools={} instructions={}",
                tools.len(),
                instructions.unwrap_or_default().contains("ONLY the resulting text")
            ));
            let mode = |id: &str| AgentOption { id: id.into(), name: id.into(), description: None };
            Ok(AgentSession {
                id: "nota".into(),
                agent_id: agent_id.into(),
                cwd: cwd.into(),
                modes: vec![mode("default"), mode("plan")],
                current_mode: Some("default".into()),
                ..Default::default()
            })
        }
        async fn prompt(&self, _s: &str, _b: Vec<PromptBlock>) -> Result<String, String> {
            Ok("end_turn".into())
        }
        async fn cancel(&self, _s: &str) -> Result<(), String> {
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
            self.0.lock().unwrap().push(format!("mode {s} {m}"));
            Ok(())
        }
        async fn set_model(&self, _s: &str, _m: &str) -> Result<(), String> {
            Ok(())
        }
        async fn set_option(&self, _s: &str, _o: &str, _v: &str) -> Result<AgentConfig, String> {
            Ok(Default::default())
        }
        async fn stop(&self, _s: &str) -> Result<(), String> {
            Ok(())
        }
        fn set_process_limit(&self, _agent_id: &str, _limit: usize) {}
    }

    #[tokio::test]
    async fn abre_la_sesion_sin_herramientas_con_indicaciones_y_en_modo_de_solo_lectura() {
        let runner = NoteAiRunnerImpl::default();
        let session = StartNoteAiSessionUseCase::new(
            InMemoryAgentProfileRepositoryImpl::default(),
            MockAgentInstallerImpl::default(),
            runner.clone(),
            templates(),
        )
        .execute(StartNoteAiSessionCommand {
            agent_id: "claude-acp".into(),
            cwd: "/boveda".into(),
        })
        .await
        .unwrap();
        assert_eq!(session.current_mode.as_deref(), Some("plan"));
        assert_eq!(
            *runner.0.lock().unwrap(),
            ["start tools=0 instructions=true", "mode nota plan"]
        );
    }

    #[test]
    fn rellena_la_plantilla_y_rechaza_acciones_desconocidas_o_texto_vacio() {
        let uc = BuildNoteAiPromptUseCase::new(templates());
        let query = |action: &str, text: &str| BuildNoteAiPromptQuery {
            action: action.into(),
            text: text.into(),
        };
        let prompt = uc.execute(query("summarize", "Un párrafo largo.")).unwrap();
        assert!(prompt.starts_with("Summarize"));
        assert!(prompt.ends_with("Un párrafo largo."));
        assert!(uc.execute(query("translate", "hola")).is_err());
        assert!(uc.execute(query("instructions", "hola")).is_err());
        assert!(uc.execute(query("fix", "   ")).is_err());
    }
}
