use crate::domain::graph::graph::{NoteBacklinksReport, VaultGraphData};

/// Consultas sobre los enlaces y las etiquetas de la bóveda abierta.
pub trait NoteGraphRepository: Send + Sync {
    fn graph(&self, focus: Option<&str>, depth: Option<usize>) -> Result<VaultGraphData, String>;
    fn tags(&self) -> Result<Vec<(String, usize)>, String>;
    fn notes_by_tag(&self, tag: &str) -> Result<Vec<String>, String>;
    fn relations(&self, path: &str) -> Result<NoteBacklinksReport, String>;
}
