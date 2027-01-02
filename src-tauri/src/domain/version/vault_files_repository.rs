use crate::domain::version::version::FileDiff;
use std::path::Path;

/// Comparación de archivos de la bóveda sin Git.
pub trait VaultFilesRepository: Send + Sync {
    /// Texto de un archivo; falla si está fuera de la bóveda o no es de texto.
    fn read_text(&self, vault_path: &Path, path: &str) -> Result<String, String>;
    /// Diff unificado entre dos contenidos.
    fn diff(
        &self,
        old_path: String,
        new_path: String,
        old_content: String,
        new_content: String,
    ) -> FileDiff;
}
