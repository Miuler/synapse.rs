use std::path::PathBuf;

/// Una bóveda que el usuario tiene (abierta en una ventana o entre sus recientes).
#[derive(Debug, Clone, PartialEq)]
pub struct VaultRef {
    pub name: String,
    pub path: PathBuf,
    /// Abierta ahora en alguna ventana de Synapse.
    pub open: bool,
}

/// Bóvedas del usuario que un agente puede consultar desde otra bóveda.
pub trait VaultCatalog: Send + Sync {
    fn list(&self) -> Vec<VaultRef>;

    /// Despierta una bóveda cerrada abriéndola en una nueva ventana de Synapse.
    fn open(&self, _path: &std::path::Path) -> Result<(), String> {
        Err("Opening vaults is not supported in this mode".into())
    }
}

/// Pregunta al usuario y devuelve su respuesta (por ejemplo, si una bóveda puede consultar otra).
pub trait UserPrompter: Send + Sync {
    fn confirm(&self, title: &str, message: &str) -> Result<bool, String>;
}
