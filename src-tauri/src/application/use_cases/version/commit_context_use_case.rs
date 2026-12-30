use crate::application::dto::version::commit_context_query::CommitContextQuery;
use crate::domain::version::version_control::VersionControl;

/// Texto con todo lo que un agente necesita para redactar el mensaje de un commit.
#[derive(Clone)]
pub struct CommitContextUseCase<A: VersionControl> {
    version_control: A,
}

impl<A: VersionControl> CommitContextUseCase<A> {
    pub fn new(version_control: A) -> Self {
        Self { version_control }
    }

    pub fn execute(&self, query: CommitContextQuery) -> Result<String, String> {
        let context = self.version_control.commit_context(&query.vault_path, &query.scope)?;
        if context.files.is_empty() {
            return Err("no changes to describe".to_string());
        }
        Ok(context.to_prompt(&query.draft))
    }
}
