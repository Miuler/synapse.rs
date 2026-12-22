use crate::application::dto::plugin::uninstall_plugin_command::UninstallPluginCommand;
use crate::application::service::community_plugin_downloader::CommunityPluginDownloader;
use crate::domain::plugin::community_plugin::is_valid_plugin_id;

/// Desinstala un plugin comunitario.
#[derive(Clone)]
pub struct UninstallPluginUseCase<A: CommunityPluginDownloader> {
    community_plugin_downloader: A,
}

impl<A: CommunityPluginDownloader> UninstallPluginUseCase<A> {
    pub fn new(community_plugin_downloader: A) -> Self {
        Self {
            community_plugin_downloader,
        }
    }

    pub async fn execute(&self, command: UninstallPluginCommand) -> Result<(), String> {
        let clean_id = command.plugin_id.trim();
        // El id es la carpeta que se borra: no puede apuntar fuera de la de plugins
        if !is_valid_plugin_id(clean_id) {
            return Err(format!("Invalid plugin id: '{clean_id}'"));
        }
        self.community_plugin_downloader
            .uninstall_plugin(&command.vault_path, clean_id)
            .await
    }
}
