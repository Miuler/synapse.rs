use crate::infrastructure::entrypoint::subscriber::vault_watcher::watch;
use crate::infrastructure::config::allowed_paths::AllowedPaths;
use crate::application::dto::search::index_vault_change_command::IndexVaultChangeCommand;
use crate::application::dto::workspace::get_shortcuts_config_query::GetShortcutsConfigQuery;
use crate::application::dto::workspace::get_workspace_registry_query::GetWorkspaceRegistryQuery;
use crate::application::dto::workspace::record_workspace_opened_command::RecordWorkspaceOpenedCommand;
use crate::application::use_cases::appearance::{
    GetDefaultThemeDirUseCase, GetThemeDirsUseCase, ListGlobalThemesUseCase, SaveThemeDirsUseCase,
};
use crate::application::use_cases::note::list_notes_use_case::ListNotesUseCase;
use crate::application::use_cases::note::read_note_use_case::ReadNoteUseCase;
use crate::application::use_cases::note::read_standalone_note_use_case::ReadStandaloneNoteUseCase;
use crate::application::use_cases::note::save_note_use_case::SaveNoteUseCase;
use crate::application::use_cases::note::save_standalone_note_use_case::SaveStandaloneNoteUseCase;
use crate::application::use_cases::plugin::check_plugin_updates_use_case::CheckPluginUpdatesUseCase;
use crate::application::use_cases::plugin::fetch_community_plugins_use_case::FetchCommunityPluginsUseCase;
use crate::application::use_cases::plugin::get_installed_plugins_use_case::GetInstalledPluginsUseCase;
use crate::application::use_cases::plugin::install_plugin_use_case::InstallPluginUseCase;
use crate::application::use_cases::plugin::uninstall_plugin_use_case::UninstallPluginUseCase;
use crate::application::use_cases::search::index_vault_change_use_case::IndexVaultChangeUseCase;
use crate::application::use_cases::search::search_full_text_use_case::SearchFullTextUseCase;
use crate::application::use_cases::graph::get_vault_graph_use_case::GetVaultGraphUseCase;
use crate::application::use_cases::graph::list_tags_use_case::ListTagsUseCase;
use crate::application::use_cases::graph::list_notes_by_tag_use_case::ListNotesByTagUseCase;
use crate::application::use_cases::graph::get_note_relations_use_case::GetNoteRelationsUseCase;
use crate::application::use_cases::session::get_note_view_mode_use_case::GetNoteViewModeUseCase;
use crate::application::use_cases::session::get_open_tabs_use_case::GetOpenTabsUseCase;
use crate::application::use_cases::session::get_recent_notes_use_case::GetRecentNotesUseCase;
use crate::application::use_cases::session::get_vault_ui_state_use_case::GetVaultUiStateUseCase;
use crate::application::use_cases::session::record_note_opened_use_case::RecordNoteOpenedUseCase;
use crate::application::use_cases::session::save_open_tabs_use_case::SaveOpenTabsUseCase;
use crate::application::use_cases::session::save_vault_ui_state_use_case::SaveVaultUiStateUseCase;
use crate::application::use_cases::session::set_note_view_mode_use_case::SetNoteViewModeUseCase;
use crate::application::use_cases::system::open_file_with_default_app_use_case::OpenFileWithDefaultAppUseCase;
use crate::application::use_cases::system::show_item_in_folder_use_case::ShowItemInFolderUseCase;
use crate::application::use_cases::vault_item::copy_vault_items_use_case::CopyVaultItemsUseCase;
use crate::application::use_cases::vault_item::import_external_items_use_case::ImportExternalItemsUseCase;
use crate::application::use_cases::vault_item::create_folder_use_case::CreateFolderUseCase;
use crate::application::use_cases::vault_item::delete_vault_item_use_case::DeleteVaultItemUseCase;
use crate::application::use_cases::vault_item::move_vault_items_use_case::MoveVaultItemsUseCase;
use crate::application::use_cases::vault_item::list_explorer_folder_use_case::ListExplorerFolderUseCase;
use crate::application::use_cases::version::diff_vault_files_use_case::DiffVaultFilesUseCase;
use crate::infrastructure::repository::file::vault_files_repository_impl::VaultFilesRepositoryImpl;
use crate::application::use_cases::vault_item::read_binary_vault_item_use_case::ReadBinaryVaultItemUseCase;
use crate::application::use_cases::vault_item::rename_vault_item_use_case::RenameVaultItemUseCase;
use crate::application::use_cases::vault_item::update_links_use_case::UpdateLinksUseCase;
use crate::application::use_cases::vault_item::write_binary_vault_item_use_case::WriteBinaryVaultItemUseCase;
use crate::application::use_cases::version::checkout_branch_use_case::CheckoutBranchUseCase;
use crate::application::use_cases::version::clone_repository_use_case::CloneRepositoryUseCase;
use crate::application::use_cases::version::create_branch_use_case::CreateBranchUseCase;
use crate::application::use_cases::version::rename_branch_use_case::RenameBranchUseCase;
use crate::application::use_cases::version::get_branches_use_case::GetBranchesUseCase;
use crate::application::use_cases::version::get_commit_details_use_case::GetCommitDetailsUseCase;
use crate::application::use_cases::version::get_repo_log_use_case::GetRepoLogUseCase;
use crate::application::use_cases::version::create_tag_use_case::CreateTagUseCase;
use crate::application::use_cases::version::change_history_use_case::ChangeHistoryUseCase;
use crate::application::use_cases::version::fast_forward_use_case::FastForwardUseCase;
use crate::application::use_cases::version::commit_context_use_case::CommitContextUseCase;
use crate::application::use_cases::version::squash_preview_use_case::SquashPreviewUseCase;
use crate::application::use_cases::version::merge_use_case::MergeUseCase;
use crate::application::use_cases::spreadsheet::read_spreadsheet_use_case::ReadSpreadsheetUseCase;
use crate::infrastructure::repository::file::spreadsheet_reader_impl::SpreadsheetReaderImpl;
use crate::application::use_cases::version::delete_ref_use_case::DeleteRefUseCase;
use crate::application::use_cases::version::get_file_diff_use_case::GetFileDiffUseCase;
use crate::application::use_cases::version::diff_docx_use_case::DiffDocxUseCase;
use crate::application::use_cases::version::get_file_revision_use_case::GetFileRevisionUseCase;
use crate::infrastructure::docx::docx_differ_impl::DocxDifferImpl;
use crate::infrastructure::docx::ooxml_parser::OoxmlParser;
use crate::application::use_cases::version::get_file_version_history_use_case::GetFileVersionHistoryUseCase;
use crate::application::use_cases::version::get_image_diff_use_case::GetImageDiffUseCase;
use crate::application::use_cases::version::get_vault_version_state_use_case::GetVaultVersionStateUseCase;
use crate::application::use_cases::version::push_versions_use_case::PushVersionsUseCase;
use crate::application::use_cases::version::revert_files_use_case::RevertFilesUseCase;
use crate::application::use_cases::version::save_version_use_case::SaveVersionUseCase;
use crate::application::use_cases::version::track_files_use_case::TrackFilesUseCase;
use crate::application::use_cases::version::untrack_files_use_case::UntrackFilesUseCase;
use crate::application::use_cases::workspace::get_shortcuts_config_use_case::GetShortcutsConfigUseCase;
use crate::application::use_cases::workspace::get_workspace_registry_use_case::GetWorkspaceRegistryUseCase;
use crate::application::use_cases::workspace::list_workspaces_use_case::ListWorkspacesUseCase;
use crate::application::use_cases::workspace::record_workspace_opened_use_case::RecordWorkspaceOpenedUseCase;
use crate::application::use_cases::workspace::remove_workspace_use_case::RemoveWorkspaceUseCase;
use crate::application::use_cases::workspace::reorder_pinned_workspaces_use_case::ReorderPinnedWorkspacesUseCase;
use crate::application::use_cases::workspace::save_shortcut_use_case::SaveShortcutUseCase;
use crate::application::use_cases::workspace::toggle_workspace_pin_use_case::ToggleWorkspacePinUseCase;
use crate::domain::config::startup::StartupTarget;
use crate::domain::search::full_text_index::FullTextIndex;
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::infrastructure::entrypoint::mcp::server::{McpBackgroundRuntime, McpContextProvider};
use crate::infrastructure::entrypoint::tauri::dto::{SelectVaultFolderResult, VaultEntryDto};
use crate::infrastructure::navigation::engine::NavigationEngine;
use crate::infrastructure::repository::file::global_theme_repository_impl::GlobalThemeRepositoryImpl;
use crate::infrastructure::repository::file::installed_plugin_repository_impl::InstalledPluginRepositoryImpl;
use crate::infrastructure::repository::file::note_repository_impl::NoteRepositoryImpl;
use crate::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl;
use crate::infrastructure::repository::file::workspace_registry_repository_impl::WorkspaceRegistryRepositoryImpl;
use crate::infrastructure::repository::git::version_control_impl::VersionControlImpl;
use crate::infrastructure::repository::navigation::explorer_folder_repository_impl::ExplorerFolderRepositoryImpl;
use crate::infrastructure::repository::navigation::note_graph_repository_impl::NoteGraphRepositoryImpl;
use crate::infrastructure::repository::navigation::workspace_session_repository_impl::WorkspaceSessionRepositoryImpl;
use crate::infrastructure::repository::tantivy::full_text_index_impl::FullTextIndexImpl;
use crate::infrastructure::search::fts_indexer::FtsIndexer;
use crate::infrastructure::service::http::community_plugin_downloader_impl::CommunityPluginDownloaderImpl;
use crate::infrastructure::service::os::system_shell_impl::SystemShellImpl;

use crate::application::service::conversation_hub::ConversationHub;
use crate::application::service::diagram_renderer::DiagramRenderer;
use crate::application::service::vault_catalog::{UserPrompter, VaultCatalog};
use crate::infrastructure::integration::service::vault_catalog_impl::VaultCatalogImpl;
use crate::infrastructure::integration::service::webview_conversation_hub_impl::WebviewConversationHubImpl;
use crate::infrastructure::entrypoint::mcp::config_tools::ConfigAssistant;
use crate::infrastructure::integration::service::webview_config_window_impl::WebviewConfigWindowImpl;
use crate::infrastructure::integration::service::webview_diagram_renderer_impl::WebviewDiagramRendererImpl;
use crate::infrastructure::integration::service::webview_user_prompter_impl::WebviewUserPrompterImpl;
use dashmap::DashMap;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub struct FullTextComponents {
    pub search_use_case: SearchFullTextUseCase<FullTextIndexImpl>,
    pub index: Arc<FullTextIndexImpl>,
    pub indexer: Arc<FtsIndexer>,
}

pub struct DynamicMcpContextProvider {
    pub active_vault_path: Arc<Mutex<Option<PathBuf>>>,
    pub full_text: Arc<Mutex<Option<Arc<FullTextComponents>>>>,
    pub diagram_renderer: Arc<WebviewDiagramRendererImpl>,
    pub conversation_hub: Arc<WebviewConversationHubImpl>,
    pub user_prompter: Arc<WebviewUserPrompterImpl>,
    pub config_window: Arc<WebviewConfigWindowImpl>,
}

impl McpContextProvider for DynamicMcpContextProvider {
    fn get_context(&self) -> (Option<PathBuf>, Option<Arc<dyn FullTextIndex>>) {
        let vault = self.active_vault_path.lock().ok().and_then(|g| g.clone());
        let fts: Option<Arc<dyn FullTextIndex>> = self.full_text.lock().ok().and_then(|g| {
            g.as_ref()
                .map(|ft| Arc::clone(&ft.index) as Arc<dyn FullTextIndex>)
        });
        (vault, fts)
    }

    fn config_assistant(&self) -> Option<Arc<ConfigAssistant>> {
        Some(Arc::new(ConfigAssistant::new(
            Arc::clone(&self.config_window) as _,
            crate::infrastructure::repository::file::workspace_registry_repository_impl::WorkspaceRegistryRepositoryImpl::resolve_config_dir(),
        )))
    }

    fn diagram_renderer(&self) -> Option<Arc<dyn DiagramRenderer>> {
        Some(Arc::clone(&self.diagram_renderer) as Arc<dyn DiagramRenderer>)
    }

    fn conversation_hub(&self) -> Option<Arc<dyn ConversationHub>> {
        Some(Arc::clone(&self.conversation_hub) as Arc<dyn ConversationHub>)
    }

    fn vault_access(&self) -> (Option<Arc<dyn VaultCatalog>>, Option<Arc<dyn UserPrompter>>) {
        (
            Some(Arc::new(VaultCatalogImpl) as Arc<dyn VaultCatalog>),
            Some(Arc::clone(&self.user_prompter) as Arc<dyn UserPrompter>),
        )
    }
}

pub struct AppState {
    pub get_vault_graph_use_case: GetVaultGraphUseCase<NoteGraphRepositoryImpl>,
    pub list_tags_use_case: ListTagsUseCase<NoteGraphRepositoryImpl>,
    pub list_notes_by_tag_use_case: ListNotesByTagUseCase<NoteGraphRepositoryImpl>,
    pub get_note_relations_use_case: GetNoteRelationsUseCase<NoteGraphRepositoryImpl>,
    pub list_explorer_folder_use_case: ListExplorerFolderUseCase<ExplorerFolderRepositoryImpl>,
    pub diff_vault_files_use_case: DiffVaultFilesUseCase<VaultFilesRepositoryImpl>,
    pub record_note_opened_use_case: RecordNoteOpenedUseCase<WorkspaceSessionRepositoryImpl>,
    pub get_recent_notes_use_case: GetRecentNotesUseCase<WorkspaceSessionRepositoryImpl>,
    pub save_open_tabs_use_case: SaveOpenTabsUseCase<WorkspaceSessionRepositoryImpl>,
    pub get_open_tabs_use_case: GetOpenTabsUseCase<WorkspaceSessionRepositoryImpl>,
    pub set_note_view_mode_use_case: SetNoteViewModeUseCase<WorkspaceSessionRepositoryImpl>,
    pub get_note_view_mode_use_case: GetNoteViewModeUseCase<WorkspaceSessionRepositoryImpl>,
    pub save_vault_ui_state_use_case: SaveVaultUiStateUseCase<WorkspaceSessionRepositoryImpl>,
    pub get_vault_ui_state_use_case: GetVaultUiStateUseCase<WorkspaceSessionRepositoryImpl>,
    pub delete_vault_item_use_case: DeleteVaultItemUseCase<VaultItemRepositoryImpl>,
    pub rename_vault_item_use_case:
        RenameVaultItemUseCase<VaultItemRepositoryImpl, VersionControlImpl>,
    pub move_vault_items_use_case:
        MoveVaultItemsUseCase<VaultItemRepositoryImpl, VersionControlImpl>,
    pub update_links_use_case: UpdateLinksUseCase<NoteRepositoryImpl>,
    pub copy_vault_items_use_case: CopyVaultItemsUseCase<VaultItemRepositoryImpl>,
    pub import_external_items_use_case: ImportExternalItemsUseCase<VaultItemRepositoryImpl>,
    pub read_binary_vault_item_use_case: ReadBinaryVaultItemUseCase<VaultItemRepositoryImpl>,
    pub write_binary_vault_item_use_case: WriteBinaryVaultItemUseCase<VaultItemRepositoryImpl>,
    pub create_folder_use_case: CreateFolderUseCase<VaultItemRepositoryImpl>,
    pub get_vault_version_state_use_case: GetVaultVersionStateUseCase<VersionControlImpl>,
    pub track_files_use_case: TrackFilesUseCase<VersionControlImpl>,
    pub revert_files_use_case: RevertFilesUseCase<VersionControlImpl>,
    pub untrack_files_use_case: UntrackFilesUseCase<VersionControlImpl>,
    pub save_version_use_case: SaveVersionUseCase<VersionControlImpl>,
    pub get_file_diff_use_case: GetFileDiffUseCase<VersionControlImpl>,
    pub get_file_revision_use_case: GetFileRevisionUseCase<VersionControlImpl>,
    pub diff_docx_use_case: DiffDocxUseCase<VersionControlImpl, VaultItemRepositoryImpl, OoxmlParser, DocxDifferImpl>,
    pub get_image_diff_use_case: GetImageDiffUseCase<VersionControlImpl>,
    pub get_file_version_history_use_case: GetFileVersionHistoryUseCase<VersionControlImpl>,
    pub get_branches_use_case: GetBranchesUseCase<VersionControlImpl>,
    pub get_repo_log_use_case: GetRepoLogUseCase<VersionControlImpl>,
    pub get_commit_details_use_case: GetCommitDetailsUseCase<VersionControlImpl>,
    pub create_tag_use_case: CreateTagUseCase<VersionControlImpl>,
    pub fast_forward_use_case: FastForwardUseCase<VersionControlImpl>,
    pub change_history_use_case: ChangeHistoryUseCase<VersionControlImpl>,
    pub commit_context_use_case: CommitContextUseCase<VersionControlImpl>,
    pub squash_preview_use_case: SquashPreviewUseCase<VersionControlImpl>,
    pub merge_use_case: MergeUseCase<VersionControlImpl>,
    pub read_spreadsheet_use_case: ReadSpreadsheetUseCase<SpreadsheetReaderImpl>,
    pub delete_ref_use_case: DeleteRefUseCase<VersionControlImpl>,
    pub checkout_branch_use_case: CheckoutBranchUseCase<VersionControlImpl>,
    pub create_branch_use_case: CreateBranchUseCase<VersionControlImpl>,
    pub rename_branch_use_case: RenameBranchUseCase<VersionControlImpl>,
    pub clone_repository_use_case: CloneRepositoryUseCase<VersionControlImpl>,
    pub push_versions_use_case: PushVersionsUseCase<VersionControlImpl>,
    pub open_file_with_default_app_use_case: OpenFileWithDefaultAppUseCase<SystemShellImpl>,
    pub show_item_in_folder_use_case: ShowItemInFolderUseCase<SystemShellImpl>,
    pub active_vault_path: Arc<Mutex<Option<PathBuf>>>,
    pub file_types: SupportedFileTypes,
    pub list_notes_use_case: ListNotesUseCase<NoteRepositoryImpl>,
    pub read_note_use_case: ReadNoteUseCase<NoteRepositoryImpl>,
    pub save_note_use_case: SaveNoteUseCase<NoteRepositoryImpl>,
    pub read_standalone_note_use_case: ReadStandaloneNoteUseCase<NoteRepositoryImpl>,
    pub save_standalone_note_use_case: SaveStandaloneNoteUseCase<NoteRepositoryImpl>,
    pub get_workspace_registry_use_case:
        GetWorkspaceRegistryUseCase<WorkspaceRegistryRepositoryImpl>,
    pub list_workspaces_use_case: ListWorkspacesUseCase<WorkspaceRegistryRepositoryImpl>,
    pub record_workspace_opened_use_case:
        RecordWorkspaceOpenedUseCase<WorkspaceRegistryRepositoryImpl>,
    pub toggle_workspace_pin_use_case: ToggleWorkspacePinUseCase<WorkspaceRegistryRepositoryImpl>,
    pub reorder_pinned_workspaces_use_case:
        ReorderPinnedWorkspacesUseCase<WorkspaceRegistryRepositoryImpl>,
    pub remove_workspace_use_case: RemoveWorkspaceUseCase<WorkspaceRegistryRepositoryImpl>,
    pub get_shortcuts_config_use_case: GetShortcutsConfigUseCase<WorkspaceRegistryRepositoryImpl>,
    pub save_shortcut_use_case: SaveShortcutUseCase<WorkspaceRegistryRepositoryImpl>,
    pub get_default_theme_dir_use_case: GetDefaultThemeDirUseCase<GlobalThemeRepositoryImpl>,
    pub get_theme_dirs_use_case: GetThemeDirsUseCase<GlobalThemeRepositoryImpl>,
    pub save_theme_dirs_use_case: SaveThemeDirsUseCase<GlobalThemeRepositoryImpl>,
    pub list_global_themes_use_case: ListGlobalThemesUseCase<GlobalThemeRepositoryImpl>,
    pub fetch_community_plugins_use_case:
        FetchCommunityPluginsUseCase<CommunityPluginDownloaderImpl>,
    pub get_installed_plugins_use_case: GetInstalledPluginsUseCase<InstalledPluginRepositoryImpl>,
    pub check_plugin_updates_use_case: CheckPluginUpdatesUseCase<CommunityPluginDownloaderImpl>,
    pub install_plugin_use_case: InstallPluginUseCase<CommunityPluginDownloaderImpl>,
    pub uninstall_plugin_use_case: UninstallPluginUseCase<CommunityPluginDownloaderImpl>,
    pub navigation_engine: Arc<Mutex<Option<Arc<NavigationEngine>>>>,
    /// Las escrituras de la bóveda van de una en una: fuera del hilo principal podrían solaparse.
    pub write_lock: Arc<Mutex<()>>,
    pub full_text: Arc<Mutex<Option<Arc<FullTextComponents>>>>,
    pub app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
    pub detached_tabs: Arc<Mutex<HashMap<String, String>>>,
    pub startup_target: Arc<Mutex<Option<StartupTarget>>>,
    /// Rutas que la persona eligió: lo único fuera de la bóveda que la interfaz puede leer o escribir.
    pub allowed_paths: Arc<AllowedPaths>,
    pub mcp_runtime: Arc<McpBackgroundRuntime>,
    /// Proporción (porcentaje) del panel de código en los visores de diagramas, por archivo. Solo en memoria.
    pub diagram_split_ratios: Arc<DashMap<String, f32>>,
    /// Dibujo de diagramas para el MCP: la ventana responde con `mcp_diagram_rendered`.
    pub diagram_renderer: Arc<WebviewDiagramRendererImpl>,
    /// Conversaciones de agentes para el MCP: la ventana responde con `mcp_conversations_reply`.
    pub conversation_hub: Arc<WebviewConversationHubImpl>,
    /// Preguntas al usuario desde el MCP: la ventana responde con `mcp_confirm_reply`.
    pub user_prompter: Arc<WebviewUserPrompterImpl>,
    /// La configuración abierta en la ventana (`mcp_config_draft`), para las herramientas `config_`.
    pub config_window: Arc<WebviewConfigWindowImpl>,
}

pub fn open_vault_components(
    vault_path: PathBuf,
    file_types: SupportedFileTypes,
    app_handle: Arc<Mutex<Option<tauri::AppHandle>>>,
) -> (Arc<NavigationEngine>, Arc<FullTextComponents>) {
    let cache_path = vault_path.join(".synapse").join("cache-v2.bin");
    let engine =
        NavigationEngine::start_with_file_types(vault_path.clone(), cache_path, file_types.clone());

    let handle_for_fs = Arc::clone(&app_handle);
    if let Ok(guard) = app_handle.lock()
        && let Some(ref handle) = *guard {
            use tauri::Manager;
            let _ = handle
                .asset_protocol_scope()
                .allow_directory(&vault_path, true);
        }
    engine.set_on_fs_change(Arc::new(move |evt| {
        if let Ok(guard) = handle_for_fs.lock()
            && let Some(ref handle) = *guard {
                use tauri::Emitter;
                let _ = handle.emit("vault:files-changed", &evt);
            }
    }));
    watch(&engine, std::time::Duration::from_millis(250));

    let fts_dir = vault_path.join(".synapse").join("fts");
    let tantivy_index = match FullTextIndexImpl::open_or_create(&fts_dir) {
        Ok(idx) => Arc::new(idx),
        Err(e) => {
            tracing::warn!(
                "No se pudo abrir índice FTS en disco ({}), usando fallback en RAM",
                e
            );
            Arc::new(FullTextIndexImpl::in_memory().expect("Fallo al crear índice FTS en RAM"))
        }
    };

    // `index.md` OKF en cada carpeta, mantenido al indexar (solo se escribe si cambia).
    // `SYNAPSE_OKF_INDEX=0` lo desactiva (las e2e lo apagan salvo la suya)
    if std::env::var("SYNAPSE_OKF_INDEX").as_deref() != Ok("0") {
        let okf_indexer = crate::infrastructure::okf::OkfIndexer::start(vault_path.clone(), Arc::clone(&engine.notes));
        engine.register_change_listener(Arc::new(move |upserted, removed| {
            okf_indexer.on_change(&upserted, &removed);
        }));
    }

    let indexer = FtsIndexer::start(vault_path, file_types, Arc::clone(&tantivy_index));
    let handle_for_fts = Arc::clone(&app_handle);
    indexer.set_on_status_change(Arc::new(move |status| {
        if let Ok(guard) = handle_for_fts.lock()
            && let Some(ref handle) = *guard {
                use tauri::Emitter;
                let _ = handle.emit("vault:indexing-status", &status);
            }
    }));
    let index_vault_change = IndexVaultChangeUseCase::new(Arc::clone(&indexer));
    engine.register_change_listener(Arc::new(move |upserted, removed| {
        let _ = index_vault_change.execute(IndexVaultChangeCommand { upserted, removed });
    }));

    let search_use_case = SearchFullTextUseCase::new(Arc::clone(&tantivy_index));
    let full_text = Arc::new(FullTextComponents {
        search_use_case,
        index: tantivy_index,
        indexer,
    });

    (engine, full_text)
}

impl AppState {
    pub fn empty(file_types: SupportedFileTypes, note_repository: NoteRepositoryImpl) -> Self {
        let workspace_registry_repository =
            WorkspaceRegistryRepositoryImpl::new(file_types.clone());
        let community_plugin_downloader = CommunityPluginDownloaderImpl::new();
        // Ensure ~/.config/synapsers/workspaces.json and shortcuts.jsonc exist on startup
        let _ = GetWorkspaceRegistryUseCase::new(workspace_registry_repository.clone())
            .execute(GetWorkspaceRegistryQuery {});
        let _ = GetShortcutsConfigUseCase::new(workspace_registry_repository.clone())
            .execute(GetShortcutsConfigQuery {});

        let active_vault_path = Arc::new(Mutex::new(None));
        let full_text = Arc::new(Mutex::new(None));
        let app_handle: Arc<Mutex<Option<tauri::AppHandle>>> = Arc::new(Mutex::new(None));

        let config_window = Arc::new(WebviewConfigWindowImpl::new(Arc::clone(&app_handle)));
        let diagram_renderer = Arc::new(WebviewDiagramRendererImpl::new(Arc::clone(&app_handle)));
        let conversation_hub = Arc::new(WebviewConversationHubImpl::new(Arc::clone(&app_handle)));
        let user_prompter = Arc::new(WebviewUserPrompterImpl::new(Arc::clone(&app_handle)));
        let mcp_provider = Arc::new(DynamicMcpContextProvider {
            user_prompter: Arc::clone(&user_prompter),
            config_window: Arc::clone(&config_window),
            conversation_hub: Arc::clone(&conversation_hub),
            diagram_renderer: Arc::clone(&diagram_renderer),
            active_vault_path: Arc::clone(&active_vault_path),
            full_text: Arc::clone(&full_text),
        });
        let mcp_runtime = Arc::new(McpBackgroundRuntime::new(mcp_provider));

        let handle_for_mcp = Arc::clone(&app_handle);
        mcp_runtime.set_on_status_change(Arc::new(move |status| {
            let handle_clone = Arc::clone(&handle_for_mcp);
            std::thread::spawn(move || {
                if let Ok(guard) = handle_clone.lock()
                    && let Some(ref handle) = *guard {
                        use tauri::Emitter;
                        let _ = handle.emit("mcp:status-changed", &status);
                    }
            });
        }));

        let navigation_engine = Arc::new(Mutex::new(None));
        let workspace_session_repository =
            WorkspaceSessionRepositoryImpl::new(Arc::clone(&navigation_engine));
        let note_graph_repository = NoteGraphRepositoryImpl::new(Arc::clone(&navigation_engine));
        let explorer_folder_repository =
            ExplorerFolderRepositoryImpl::new(Arc::clone(&navigation_engine), file_types.clone());

        Self {
            active_vault_path,
            file_types,
            list_notes_use_case: ListNotesUseCase::new(note_repository.clone()),
            read_note_use_case: ReadNoteUseCase::new(note_repository.clone()),
            save_note_use_case: SaveNoteUseCase::new(note_repository.clone()),
            read_standalone_note_use_case: ReadStandaloneNoteUseCase::new(note_repository.clone()),
            save_standalone_note_use_case: SaveStandaloneNoteUseCase::new(note_repository.clone()),
            update_links_use_case: UpdateLinksUseCase::new(note_repository.clone()),
            get_workspace_registry_use_case: GetWorkspaceRegistryUseCase::new(
                workspace_registry_repository.clone(),
            ),
            list_workspaces_use_case: ListWorkspacesUseCase::new(
                workspace_registry_repository.clone(),
            ),
            record_workspace_opened_use_case: RecordWorkspaceOpenedUseCase::new(
                workspace_registry_repository.clone(),
            ),
            toggle_workspace_pin_use_case: ToggleWorkspacePinUseCase::new(
                workspace_registry_repository.clone(),
            ),
            reorder_pinned_workspaces_use_case: ReorderPinnedWorkspacesUseCase::new(
                workspace_registry_repository.clone(),
            ),
            remove_workspace_use_case: RemoveWorkspaceUseCase::new(
                workspace_registry_repository.clone(),
            ),
            get_shortcuts_config_use_case: GetShortcutsConfigUseCase::new(
                workspace_registry_repository.clone(),
            ),
            save_shortcut_use_case: SaveShortcutUseCase::new(workspace_registry_repository.clone()),
            get_default_theme_dir_use_case: GetDefaultThemeDirUseCase::new(
                GlobalThemeRepositoryImpl::new(),
            ),
            get_theme_dirs_use_case: GetThemeDirsUseCase::new(GlobalThemeRepositoryImpl::new()),
            save_theme_dirs_use_case: SaveThemeDirsUseCase::new(GlobalThemeRepositoryImpl::new()),
            list_global_themes_use_case: ListGlobalThemesUseCase::new(
                GlobalThemeRepositoryImpl::new(),
            ),
            fetch_community_plugins_use_case: FetchCommunityPluginsUseCase::new(
                community_plugin_downloader.clone(),
            ),
            get_installed_plugins_use_case: GetInstalledPluginsUseCase::new(
                InstalledPluginRepositoryImpl,
            ),
            check_plugin_updates_use_case: CheckPluginUpdatesUseCase::new(
                community_plugin_downloader.clone(),
            ),
            install_plugin_use_case: InstallPluginUseCase::new(community_plugin_downloader.clone()),
            uninstall_plugin_use_case: UninstallPluginUseCase::new(
                community_plugin_downloader.clone(),
            ),
            delete_vault_item_use_case: DeleteVaultItemUseCase::new(VaultItemRepositoryImpl),
            rename_vault_item_use_case: RenameVaultItemUseCase::new(
                VaultItemRepositoryImpl,
                VersionControlImpl,
            ),
            move_vault_items_use_case: MoveVaultItemsUseCase::new(
                VaultItemRepositoryImpl,
                VersionControlImpl,
            ),
            copy_vault_items_use_case: CopyVaultItemsUseCase::new(VaultItemRepositoryImpl),
            import_external_items_use_case: ImportExternalItemsUseCase::new(VaultItemRepositoryImpl),
            read_binary_vault_item_use_case: ReadBinaryVaultItemUseCase::new(
                VaultItemRepositoryImpl,
            ),
            write_binary_vault_item_use_case: WriteBinaryVaultItemUseCase::new(
                VaultItemRepositoryImpl,
            ),
            create_folder_use_case: CreateFolderUseCase::new(VaultItemRepositoryImpl),
            get_vault_version_state_use_case: GetVaultVersionStateUseCase::new(VersionControlImpl),
            track_files_use_case: TrackFilesUseCase::new(VersionControlImpl),
            revert_files_use_case: RevertFilesUseCase::new(VersionControlImpl),
            untrack_files_use_case: UntrackFilesUseCase::new(VersionControlImpl),
            save_version_use_case: SaveVersionUseCase::new(VersionControlImpl),
            get_file_diff_use_case: GetFileDiffUseCase::new(VersionControlImpl),
            get_file_revision_use_case: GetFileRevisionUseCase::new(VersionControlImpl),
            diff_docx_use_case: DiffDocxUseCase::new(VersionControlImpl, VaultItemRepositoryImpl, OoxmlParser, DocxDifferImpl),
            get_image_diff_use_case: GetImageDiffUseCase::new(VersionControlImpl),
            get_file_version_history_use_case: GetFileVersionHistoryUseCase::new(
                VersionControlImpl,
            ),
            get_branches_use_case: GetBranchesUseCase::new(VersionControlImpl),
            get_repo_log_use_case: GetRepoLogUseCase::new(VersionControlImpl),
            get_commit_details_use_case: GetCommitDetailsUseCase::new(VersionControlImpl),
            create_tag_use_case: CreateTagUseCase::new(VersionControlImpl),
            fast_forward_use_case: FastForwardUseCase::new(VersionControlImpl),
            change_history_use_case: ChangeHistoryUseCase::new(VersionControlImpl),
            commit_context_use_case: CommitContextUseCase::new(VersionControlImpl),
            squash_preview_use_case: SquashPreviewUseCase::new(VersionControlImpl),
            merge_use_case: MergeUseCase::new(VersionControlImpl),
            read_spreadsheet_use_case: ReadSpreadsheetUseCase::new(SpreadsheetReaderImpl::new()),
            delete_ref_use_case: DeleteRefUseCase::new(VersionControlImpl),
            checkout_branch_use_case: CheckoutBranchUseCase::new(VersionControlImpl),
            create_branch_use_case: CreateBranchUseCase::new(VersionControlImpl),
            rename_branch_use_case: RenameBranchUseCase::new(VersionControlImpl),
            clone_repository_use_case: CloneRepositoryUseCase::new(VersionControlImpl),
            push_versions_use_case: PushVersionsUseCase::new(VersionControlImpl),
            open_file_with_default_app_use_case: OpenFileWithDefaultAppUseCase::new(
                SystemShellImpl,
            ),
            show_item_in_folder_use_case: ShowItemInFolderUseCase::new(SystemShellImpl),
            get_vault_graph_use_case: GetVaultGraphUseCase::new(note_graph_repository.clone()),
            list_tags_use_case: ListTagsUseCase::new(note_graph_repository.clone()),
            list_notes_by_tag_use_case: ListNotesByTagUseCase::new(note_graph_repository.clone()),
            get_note_relations_use_case: GetNoteRelationsUseCase::new(note_graph_repository.clone()),
            list_explorer_folder_use_case: ListExplorerFolderUseCase::new(explorer_folder_repository),
            diff_vault_files_use_case: DiffVaultFilesUseCase::new(VaultFilesRepositoryImpl),
            record_note_opened_use_case: RecordNoteOpenedUseCase::new(
                workspace_session_repository.clone(),
            ),
            get_recent_notes_use_case: GetRecentNotesUseCase::new(
                workspace_session_repository.clone(),
            ),
            save_open_tabs_use_case: SaveOpenTabsUseCase::new(workspace_session_repository.clone()),
            get_open_tabs_use_case: GetOpenTabsUseCase::new(workspace_session_repository.clone()),
            set_note_view_mode_use_case: SetNoteViewModeUseCase::new(
                workspace_session_repository.clone(),
            ),
            get_note_view_mode_use_case: GetNoteViewModeUseCase::new(
                workspace_session_repository.clone(),
            ),
            save_vault_ui_state_use_case: SaveVaultUiStateUseCase::new(
                workspace_session_repository.clone(),
            ),
            get_vault_ui_state_use_case: GetVaultUiStateUseCase::new(
                workspace_session_repository.clone(),
            ),
            navigation_engine,
            write_lock: Arc::new(Mutex::new(())),
            full_text,
            app_handle,
            detached_tabs: Arc::new(Mutex::new(HashMap::new())),
            startup_target: Arc::new(Mutex::new(None)),
            allowed_paths: Arc::new(AllowedPaths::default()),
            mcp_runtime,
            diagram_split_ratios: Arc::new(DashMap::new()),
            diagram_renderer,
            conversation_hub,
            user_prompter,
            config_window,
        }
    }

    pub fn new(
        initial_vault_path: PathBuf,
        file_types: SupportedFileTypes,
        note_repository: NoteRepositoryImpl,
    ) -> Self {
        let app_handle: Arc<Mutex<Option<tauri::AppHandle>>> = Arc::new(Mutex::new(None));
        let workspace_registry_repository =
            WorkspaceRegistryRepositoryImpl::new(file_types.clone());
        let community_plugin_downloader = CommunityPluginDownloaderImpl::new();
        let (engine, full_text_comps) = open_vault_components(
            initial_vault_path.clone(),
            file_types.clone(),
            Arc::clone(&app_handle),
        );

        let active_vault_path = Arc::new(Mutex::new(Some(initial_vault_path.clone())));
        let full_text = Arc::new(Mutex::new(Some(full_text_comps)));

        let config_window = Arc::new(WebviewConfigWindowImpl::new(Arc::clone(&app_handle)));
        let diagram_renderer = Arc::new(WebviewDiagramRendererImpl::new(Arc::clone(&app_handle)));
        let conversation_hub = Arc::new(WebviewConversationHubImpl::new(Arc::clone(&app_handle)));
        let user_prompter = Arc::new(WebviewUserPrompterImpl::new(Arc::clone(&app_handle)));
        let mcp_provider = Arc::new(DynamicMcpContextProvider {
            user_prompter: Arc::clone(&user_prompter),
            config_window: Arc::clone(&config_window),
            conversation_hub: Arc::clone(&conversation_hub),
            diagram_renderer: Arc::clone(&diagram_renderer),
            active_vault_path: Arc::clone(&active_vault_path),
            full_text: Arc::clone(&full_text),
        });
        let mcp_runtime = Arc::new(McpBackgroundRuntime::new(mcp_provider));

        let handle_for_mcp = Arc::clone(&app_handle);
        mcp_runtime.set_on_status_change(Arc::new(move |status| {
            let handle_clone = Arc::clone(&handle_for_mcp);
            std::thread::spawn(move || {
                if let Ok(guard) = handle_clone.lock()
                    && let Some(ref handle) = *guard {
                        use tauri::Emitter;
                        let _ = handle.emit("mcp:status-changed", &status);
                    }
            });
        }));

        mcp_runtime.sync_for_vault(&initial_vault_path);

        let navigation_engine = Arc::new(Mutex::new(Some(engine)));
        let workspace_session_repository =
            WorkspaceSessionRepositoryImpl::new(Arc::clone(&navigation_engine));
        let note_graph_repository = NoteGraphRepositoryImpl::new(Arc::clone(&navigation_engine));
        let explorer_folder_repository =
            ExplorerFolderRepositoryImpl::new(Arc::clone(&navigation_engine), file_types.clone());

        Self {
            active_vault_path,
            file_types,
            list_notes_use_case: ListNotesUseCase::new(note_repository.clone()),
            read_note_use_case: ReadNoteUseCase::new(note_repository.clone()),
            save_note_use_case: SaveNoteUseCase::new(note_repository.clone()),
            read_standalone_note_use_case: ReadStandaloneNoteUseCase::new(note_repository.clone()),
            save_standalone_note_use_case: SaveStandaloneNoteUseCase::new(note_repository.clone()),
            update_links_use_case: UpdateLinksUseCase::new(note_repository.clone()),
            get_workspace_registry_use_case: GetWorkspaceRegistryUseCase::new(
                workspace_registry_repository.clone(),
            ),
            list_workspaces_use_case: ListWorkspacesUseCase::new(
                workspace_registry_repository.clone(),
            ),
            record_workspace_opened_use_case: RecordWorkspaceOpenedUseCase::new(
                workspace_registry_repository.clone(),
            ),
            toggle_workspace_pin_use_case: ToggleWorkspacePinUseCase::new(
                workspace_registry_repository.clone(),
            ),
            reorder_pinned_workspaces_use_case: ReorderPinnedWorkspacesUseCase::new(
                workspace_registry_repository.clone(),
            ),
            remove_workspace_use_case: RemoveWorkspaceUseCase::new(
                workspace_registry_repository.clone(),
            ),
            get_shortcuts_config_use_case: GetShortcutsConfigUseCase::new(
                workspace_registry_repository.clone(),
            ),
            save_shortcut_use_case: SaveShortcutUseCase::new(workspace_registry_repository.clone()),
            get_default_theme_dir_use_case: GetDefaultThemeDirUseCase::new(
                GlobalThemeRepositoryImpl::new(),
            ),
            get_theme_dirs_use_case: GetThemeDirsUseCase::new(GlobalThemeRepositoryImpl::new()),
            save_theme_dirs_use_case: SaveThemeDirsUseCase::new(GlobalThemeRepositoryImpl::new()),
            list_global_themes_use_case: ListGlobalThemesUseCase::new(
                GlobalThemeRepositoryImpl::new(),
            ),
            fetch_community_plugins_use_case: FetchCommunityPluginsUseCase::new(
                community_plugin_downloader.clone(),
            ),
            get_installed_plugins_use_case: GetInstalledPluginsUseCase::new(
                InstalledPluginRepositoryImpl,
            ),
            check_plugin_updates_use_case: CheckPluginUpdatesUseCase::new(
                community_plugin_downloader.clone(),
            ),
            install_plugin_use_case: InstallPluginUseCase::new(community_plugin_downloader.clone()),
            uninstall_plugin_use_case: UninstallPluginUseCase::new(
                community_plugin_downloader.clone(),
            ),
            delete_vault_item_use_case: DeleteVaultItemUseCase::new(VaultItemRepositoryImpl),
            rename_vault_item_use_case: RenameVaultItemUseCase::new(
                VaultItemRepositoryImpl,
                VersionControlImpl,
            ),
            move_vault_items_use_case: MoveVaultItemsUseCase::new(
                VaultItemRepositoryImpl,
                VersionControlImpl,
            ),
            copy_vault_items_use_case: CopyVaultItemsUseCase::new(VaultItemRepositoryImpl),
            import_external_items_use_case: ImportExternalItemsUseCase::new(VaultItemRepositoryImpl),
            read_binary_vault_item_use_case: ReadBinaryVaultItemUseCase::new(
                VaultItemRepositoryImpl,
            ),
            write_binary_vault_item_use_case: WriteBinaryVaultItemUseCase::new(
                VaultItemRepositoryImpl,
            ),
            create_folder_use_case: CreateFolderUseCase::new(VaultItemRepositoryImpl),
            get_vault_version_state_use_case: GetVaultVersionStateUseCase::new(VersionControlImpl),
            track_files_use_case: TrackFilesUseCase::new(VersionControlImpl),
            revert_files_use_case: RevertFilesUseCase::new(VersionControlImpl),
            untrack_files_use_case: UntrackFilesUseCase::new(VersionControlImpl),
            save_version_use_case: SaveVersionUseCase::new(VersionControlImpl),
            get_file_diff_use_case: GetFileDiffUseCase::new(VersionControlImpl),
            get_file_revision_use_case: GetFileRevisionUseCase::new(VersionControlImpl),
            diff_docx_use_case: DiffDocxUseCase::new(VersionControlImpl, VaultItemRepositoryImpl, OoxmlParser, DocxDifferImpl),
            get_image_diff_use_case: GetImageDiffUseCase::new(VersionControlImpl),
            get_file_version_history_use_case: GetFileVersionHistoryUseCase::new(
                VersionControlImpl,
            ),
            get_branches_use_case: GetBranchesUseCase::new(VersionControlImpl),
            get_repo_log_use_case: GetRepoLogUseCase::new(VersionControlImpl),
            get_commit_details_use_case: GetCommitDetailsUseCase::new(VersionControlImpl),
            create_tag_use_case: CreateTagUseCase::new(VersionControlImpl),
            fast_forward_use_case: FastForwardUseCase::new(VersionControlImpl),
            change_history_use_case: ChangeHistoryUseCase::new(VersionControlImpl),
            commit_context_use_case: CommitContextUseCase::new(VersionControlImpl),
            squash_preview_use_case: SquashPreviewUseCase::new(VersionControlImpl),
            merge_use_case: MergeUseCase::new(VersionControlImpl),
            read_spreadsheet_use_case: ReadSpreadsheetUseCase::new(SpreadsheetReaderImpl::new()),
            delete_ref_use_case: DeleteRefUseCase::new(VersionControlImpl),
            checkout_branch_use_case: CheckoutBranchUseCase::new(VersionControlImpl),
            create_branch_use_case: CreateBranchUseCase::new(VersionControlImpl),
            rename_branch_use_case: RenameBranchUseCase::new(VersionControlImpl),
            clone_repository_use_case: CloneRepositoryUseCase::new(VersionControlImpl),
            push_versions_use_case: PushVersionsUseCase::new(VersionControlImpl),
            open_file_with_default_app_use_case: OpenFileWithDefaultAppUseCase::new(
                SystemShellImpl,
            ),
            show_item_in_folder_use_case: ShowItemInFolderUseCase::new(SystemShellImpl),
            get_vault_graph_use_case: GetVaultGraphUseCase::new(note_graph_repository.clone()),
            list_tags_use_case: ListTagsUseCase::new(note_graph_repository.clone()),
            list_notes_by_tag_use_case: ListNotesByTagUseCase::new(note_graph_repository.clone()),
            get_note_relations_use_case: GetNoteRelationsUseCase::new(note_graph_repository.clone()),
            list_explorer_folder_use_case: ListExplorerFolderUseCase::new(explorer_folder_repository),
            diff_vault_files_use_case: DiffVaultFilesUseCase::new(VaultFilesRepositoryImpl),
            record_note_opened_use_case: RecordNoteOpenedUseCase::new(
                workspace_session_repository.clone(),
            ),
            get_recent_notes_use_case: GetRecentNotesUseCase::new(
                workspace_session_repository.clone(),
            ),
            save_open_tabs_use_case: SaveOpenTabsUseCase::new(workspace_session_repository.clone()),
            get_open_tabs_use_case: GetOpenTabsUseCase::new(workspace_session_repository.clone()),
            set_note_view_mode_use_case: SetNoteViewModeUseCase::new(
                workspace_session_repository.clone(),
            ),
            get_note_view_mode_use_case: GetNoteViewModeUseCase::new(
                workspace_session_repository.clone(),
            ),
            save_vault_ui_state_use_case: SaveVaultUiStateUseCase::new(
                workspace_session_repository.clone(),
            ),
            get_vault_ui_state_use_case: GetVaultUiStateUseCase::new(
                workspace_session_repository.clone(),
            ),
            navigation_engine,
            write_lock: Arc::new(Mutex::new(())),
            full_text,
            app_handle,
            detached_tabs: Arc::new(Mutex::new(HashMap::new())),
            startup_target: Arc::new(Mutex::new(None)),
            allowed_paths: Arc::new(AllowedPaths::default()),
            mcp_runtime,
            diagram_split_ratios: Arc::new(DashMap::new()),
            diagram_renderer,
            conversation_hub,
            user_prompter,
            config_window,
        }
    }

    /// ¿Puede la interfaz usar esta ruta absoluta? (elegida por la persona o dentro de la bóveda)
    pub fn allows_path(&self, path: &Path) -> bool {
        let vault = self.active_vault_path.lock().ok().and_then(|g| g.clone());
        self.allowed_paths.allows(vault.as_deref(), path)
    }

    /// Error si una ruta de la interfaz (relativa a la bóveda o absoluta) se sale de lo autorizado.
    pub fn check_path(&self, path: &str) -> Result<(), String> {
        let vault = self.active_vault_path.lock().ok().and_then(|g| g.clone());
        let p = Path::new(path);
        let abs = match vault {
            Some(ref v) if !p.is_absolute() => v.join(p),
            _ => p.to_path_buf(),
        };
        if self.allowed_paths.allows(vault.as_deref(), &abs) {
            Ok(())
        } else {
            Err(format!("Unauthorized path: {path}"))
        }
    }

    /// Deja que el webview muestre un archivo ya autorizado (`asset:`).
    pub fn allow_asset(&self, path: &Path) {
        if let Ok(guard) = self.app_handle.lock()
            && let Some(ref handle) = *guard {
                use tauri::Manager;
                let scope = handle.asset_protocol_scope();
                if !scope.is_allowed(path) {
                    let _ = scope.allow_file(path);
                }
            }
    }

    /// La persona eligió este archivo suelto (diálogo o línea de comandos).
    pub fn grant_file(&self, path: &Path) {
        self.allowed_paths.grant_file(path);
        self.allow_asset(path);
    }

    /// Bóveda ya abierta en esta sesión o de la lista de recientes (la escribe solo Rust).
    pub fn is_known_vault(&self, path: &Path) -> bool {
        self.allowed_paths.has_vault(path)
            || self
                .list_workspaces_use_case
                .execute(crate::application::dto::workspace::list_workspaces_query::ListWorkspacesQuery {})
                .is_ok_and(|all| {
                    let real = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
                    all.iter().any(|w| {
                        let w = Path::new(&w.path);
                        w.canonicalize().unwrap_or_else(|_| w.to_path_buf()) == real
                    })
                })
    }

    pub fn activate_vault(
        &self,
        path: PathBuf,
        is_git: Option<bool>,
    ) -> Result<SelectVaultFolderResult, String> {
        // `C:\…` y no `\\?\C:\…`: la misma bóveda debe tener una sola forma en toda la app
        let path = PathBuf::from(crate::domain::graph::wikilink::AssetPath::simplify_windows_path(&path.to_string_lossy()));
        let folder_path_str = path.to_string_lossy().to_string();
        self.diagram_split_ratios.clear();
        self.allowed_paths.grant_vault(&path);

        {
            let mut vault_path = self.active_vault_path.lock().map_err(|e| e.to_string())?;
            *vault_path = Some(path.clone());
        }

        let (new_engine, new_ft) = open_vault_components(
            path.clone(),
            self.file_types.clone(),
            Arc::clone(&self.app_handle),
        );
        if let Ok(mut engine_lock) = self.navigation_engine.lock() {
            *engine_lock = Some(new_engine.clone());
        }
        if let Ok(mut ft_lock) = self.full_text.lock() {
            *ft_lock = Some(new_ft);
        }

        let notes = VaultEntryDto::list(&path, &new_engine, false);

        // Sincronizar servidor MCP con la configuración específica de esta bóveda
        self.mcp_runtime.sync_for_vault(&path);

        let _ = self
            .record_workspace_opened_use_case
            .execute(RecordWorkspaceOpenedCommand {
                path: folder_path_str.clone(),
                notes_count: Some(notes.len()),
                git_branch: None,
                is_git_repo: is_git,
            });

        Ok(SelectVaultFolderResult {
            folder_path: folder_path_str,
            notes,
        })
    }
}
