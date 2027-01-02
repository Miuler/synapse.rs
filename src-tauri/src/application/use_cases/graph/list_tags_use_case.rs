use crate::application::dto::graph::list_tags_query::ListTagsQuery;
use crate::domain::graph::note_graph_repository::NoteGraphRepository;

/// Etiquetas de la bóveda con las veces que aparece cada una.
#[derive(Clone)]
pub struct ListTagsUseCase<A: NoteGraphRepository> {
    note_graph_repository: A,
}

impl<A: NoteGraphRepository> ListTagsUseCase<A> {
    pub fn new(note_graph_repository: A) -> Self {
        Self {
            note_graph_repository,
        }
    }

    pub fn execute(&self, _query: ListTagsQuery) -> Result<Vec<(String, usize)>, String> {
        self.note_graph_repository.tags()
    }
}
