use crate::application::dto::plugin::install_plugin_command::InstallPluginCommand;
use crate::application::service::community_plugin_downloader::CommunityPluginDownloader;
use crate::domain::plugin::community_plugin::{
    CommunityPluginInstallResult, is_valid_plugin_id, is_valid_plugin_repo,
};

/// Instala un plugin comunitario validando su id y su repositorio.
#[derive(Clone)]
pub struct InstallPluginUseCase<A: CommunityPluginDownloader> {
    community_plugin_downloader: A,
}

impl<A: CommunityPluginDownloader> InstallPluginUseCase<A> {
    pub fn new(community_plugin_downloader: A) -> Self {
        Self {
            community_plugin_downloader,
        }
    }

    pub async fn execute(
        &self,
        command: InstallPluginCommand,
    ) -> Result<CommunityPluginInstallResult, String> {
        let clean_id = command.plugin_id.trim();
        let clean_repo = command.repo.trim();

        if !is_valid_plugin_id(clean_id) {
            return Err(format!("Invalid plugin id: '{clean_id}'"));
        }
        if !is_valid_plugin_repo(clean_repo) {
            return Err(format!(
                "Invalid repository: '{clean_repo}'. Expected format 'owner/repo'"
            ));
        }

        self.community_plugin_downloader
            .install_plugin(&command.vault_path, clean_id, clean_repo)
            .await
    }
}
