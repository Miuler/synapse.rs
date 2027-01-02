use crate::application::dto::graph::get_vault_graph_query::GetVaultGraphQuery;
use crate::domain::graph::graph::VaultGraphData;
use crate::domain::graph::note_graph_repository::NoteGraphRepository;

/// Grafo de la bóveda, entero o alrededor de una nota.
#[derive(Clone)]
pub struct GetVaultGraphUseCase<A: NoteGraphRepository> {
    note_graph_repository: A,
}

impl<A: NoteGraphRepository> GetVaultGraphUseCase<A> {
    pub fn new(note_graph_repository: A) -> Self {
        Self {
            note_graph_repository,
        }
    }

    pub fn execute(&self, query: GetVaultGraphQuery) -> Result<VaultGraphData, String> {
        self.note_graph_repository.graph(query.focus_path.as_deref(), query.depth)
    }
}
