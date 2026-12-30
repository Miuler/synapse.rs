use crate::domain::version::commit_context::CommitScope;
use std::path::PathBuf;

pub struct CommitContextQuery {
    /// La bóveda (`Paths`) o la carpeta del repositorio (`Range` y `Merge`).
    pub vault_path: PathBuf,
    pub scope: CommitScope,
    /// Lo que el usuario ya había escrito como mensaje.
    pub draft: String,
}
