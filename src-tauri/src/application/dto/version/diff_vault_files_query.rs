use std::path::PathBuf;

pub struct DiffVaultFilesQuery {
    /// Bóveda activa.
    pub vault_path: PathBuf,
    pub old_path: String,
    pub new_path: String,
}
