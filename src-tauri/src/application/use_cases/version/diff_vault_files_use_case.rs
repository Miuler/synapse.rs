use crate::application::dto::version::diff_vault_files_query::DiffVaultFilesQuery;
use crate::domain::version::vault_files_repository::VaultFilesRepository;
use crate::domain::version::version::FileDiff;

/// Diff de dos archivos de la bóveda.
#[derive(Clone)]
pub struct DiffVaultFilesUseCase<A: VaultFilesRepository> {
    vault_files_repository: A,
}

impl<A: VaultFilesRepository> DiffVaultFilesUseCase<A> {
    pub fn new(vault_files_repository: A) -> Self {
        Self {
            vault_files_repository,
        }
    }

    pub fn execute(&self, query: DiffVaultFilesQuery) -> Result<FileDiff, String> {
        let repository = &self.vault_files_repository;
        let old_content = repository.read_text(&query.vault_path, &query.old_path)?;
        let new_content = repository.read_text(&query.vault_path, &query.new_path)?;
        Ok(repository.diff(query.old_path, query.new_path, old_content, new_content))
    }
}
