use std::path::PathBuf;

/// Rutas renombradas o movidas cuyos enlaces hay que actualizar.
pub struct UpdateLinksCommand {
    pub vault_path: PathBuf,
    /// Pares (ruta vieja, ruta nueva)
    pub moves: Vec<(String, String)>,
    /// Notas que no se tocan (bloqueadas)
    pub excluded: Vec<String>,
}
