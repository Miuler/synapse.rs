use crate::application::dto::version::rename_branch_command::RenameBranchCommand;
use crate::domain::version::version_control::VersionControl;

/// Renombra una rama local.
#[derive(Clone)]
pub struct RenameBranchUseCase<A: VersionControl> {
    version_control: A,
}

impl<A: VersionControl> RenameBranchUseCase<A> {
    pub fn new(version_control: A) -> Self {
        Self { version_control }
    }

    pub fn execute(&self, command: RenameBranchCommand) -> Result<String, String> {
        self.version_control.rename_branch(
            &command.vault_path,
            &command.old_name,
            &command.new_name,
        )
    }
}
