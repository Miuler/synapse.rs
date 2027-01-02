use crate::application::dto::vault_item::list_explorer_folder_query::ListExplorerFolderQuery;
use crate::domain::vault::explorer_folder_repository::{ExplorerEntry, ExplorerFolderRepository};

/// Hijos directos de una carpeta para el explorador.
#[derive(Clone)]
pub struct ListExplorerFolderUseCase<A: ExplorerFolderRepository> {
    explorer_folder_repository: A,
}

impl<A: ExplorerFolderRepository> ListExplorerFolderUseCase<A> {
    pub fn new(explorer_folder_repository: A) -> Self {
        Self {
            explorer_folder_repository,
        }
    }

    pub fn execute(&self, query: ListExplorerFolderQuery) -> Result<Vec<ExplorerEntry>, String> {
        self.explorer_folder_repository.children(
            &query.vault_path,
            &query.parent,
            query.include_unsupported,
        )
    }
}
