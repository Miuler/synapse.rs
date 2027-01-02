use std::path::Path;

/// Carpeta o archivo hijo directo de una carpeta, como lo muestra el explorador.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExplorerEntry {
    pub name: String,
    pub relative_path: String,
    pub is_folder: bool,
    pub title: Option<String>,
    pub sync_state: Option<String>,
}

/// Contenido de las carpetas de la bóveda abierta.
pub trait ExplorerFolderRepository: Send + Sync {
    /// Hijos directos de `parent` (vacío: la raíz). `include_unsupported`, si viene, queda
    /// recordado para que el vigilante avise también de esos archivos.
    fn children(
        &self,
        vault_path: &Path,
        parent: &str,
        include_unsupported: Option<bool>,
    ) -> Result<Vec<ExplorerEntry>, String>;
}
