use crate::application::dto::graph::list_notes_by_tag_query::ListNotesByTagQuery;
use crate::domain::graph::note_graph_repository::NoteGraphRepository;

/// Rutas de las notas que tienen una etiqueta.
#[derive(Clone)]
pub struct ListNotesByTagUseCase<A: NoteGraphRepository> {
    note_graph_repository: A,
}

impl<A: NoteGraphRepository> ListNotesByTagUseCase<A> {
    pub fn new(note_graph_repository: A) -> Self {
        Self {
            note_graph_repository,
        }
    }

    pub fn execute(&self, query: ListNotesByTagQuery) -> Result<Vec<String>, String> {
        self.note_graph_repository.notes_by_tag(&query.tag)
    }
}
