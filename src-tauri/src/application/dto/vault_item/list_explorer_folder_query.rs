use std::path::PathBuf;

pub struct ListExplorerFolderQuery {
    /// Bóveda activa.
    pub vault_path: PathBuf,
    /// Carpeta que se abre; vacío, la raíz.
    pub parent: String,
    /// Solo lo indica el explorador.
    pub include_unsupported: Option<bool>,
}
