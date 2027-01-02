use crate::domain::graph::graph::{NoteBacklinksReport, VaultGraphData};
use crate::domain::graph::note_graph_repository::NoteGraphRepository;
use crate::infrastructure::navigation::engine::NavigationEngine;
use std::sync::{Arc, Mutex};

/// Enlaces y etiquetas del índice en memoria de la bóveda activa.
#[derive(Clone)]
pub struct NoteGraphRepositoryImpl {
    engine: Arc<Mutex<Option<Arc<NavigationEngine>>>>,
}

impl NoteGraphRepositoryImpl {
    pub fn new(engine: Arc<Mutex<Option<Arc<NavigationEngine>>>>) -> Self {
        Self { engine }
    }

    /// El motor, sin retener el candado mientras se calcula.
    fn engine(&self) -> Result<Option<Arc<NavigationEngine>>, String> {
        Ok(self.engine.lock().map_err(|e| e.to_string())?.clone())
    }
}

impl NoteGraphRepository for NoteGraphRepositoryImpl {
    fn graph(&self, focus: Option<&str>, depth: Option<usize>) -> Result<VaultGraphData, String> {
        Ok(self.engine()?.map(|e| e.get_vault_graph(focus, depth)).unwrap_or_default())
    }

    fn tags(&self) -> Result<Vec<(String, usize)>, String> {
        Ok(self.engine()?.map(|e| e.get_vault_tags()).unwrap_or_default())
    }

    fn notes_by_tag(&self, tag: &str) -> Result<Vec<String>, String> {
        Ok(self.engine()?.map(|e| e.get_notes_by_tag(tag)).unwrap_or_default())
    }

    fn relations(&self, path: &str) -> Result<NoteBacklinksReport, String> {
        Ok(self.engine()?.map(|e| e.get_note_backlinks_and_relations(path)).unwrap_or_default())
    }
}
