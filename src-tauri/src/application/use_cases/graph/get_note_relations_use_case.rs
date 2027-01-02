use crate::application::dto::graph::get_note_relations_query::GetNoteRelationsQuery;
use crate::domain::graph::graph::NoteBacklinksReport;
use crate::domain::graph::note_graph_repository::NoteGraphRepository;

/// Enlaces entrantes, salientes y menciones de una nota.
#[derive(Clone)]
pub struct GetNoteRelationsUseCase<A: NoteGraphRepository> {
    note_graph_repository: A,
}

impl<A: NoteGraphRepository> GetNoteRelationsUseCase<A> {
    pub fn new(note_graph_repository: A) -> Self {
        Self {
            note_graph_repository,
        }
    }

    pub fn execute(&self, query: GetNoteRelationsQuery) -> Result<NoteBacklinksReport, String> {
        self.note_graph_repository.relations(&query.path)
    }
}
