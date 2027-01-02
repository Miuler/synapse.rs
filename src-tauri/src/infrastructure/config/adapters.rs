//! Dónde se crean las implementaciones que usan los puntos de entrada (regla 5 de la arquitectura).
use crate::domain::search::full_text_index::FullTextIndex;
use crate::infrastructure::entrypoint::mcp::tool_handler::McpToolHandler;
use crate::infrastructure::integration::service::peer_instances_impl::PeerInstancesImpl;
use crate::infrastructure::repository::file::agent_telemetry_repository_impl::AgentTelemetryRepositoryImpl;
use crate::infrastructure::repository::file::agent_transcript_repository_impl::AgentTranscriptRepositoryImpl;
use crate::infrastructure::repository::file::board_repository_impl::BoardRepositoryImpl;
use crate::infrastructure::repository::file::connection_repository_impl::ConnectionRepositoryImpl;
use crate::infrastructure::repository::file::feedback_repository_impl::FeedbackRepositoryImpl;
use crate::infrastructure::repository::file::note_repository_impl::NoteRepositoryImpl;
use crate::infrastructure::repository::file::pdf_document_repository_impl::PdfDocumentRepositoryImpl;
use crate::infrastructure::repository::file::vault_item_repository_impl::VaultItemRepositoryImpl;
use crate::infrastructure::repository::git::version_control_impl::VersionControlImpl;
use crate::infrastructure::repository::nucleo::note_search_repository_impl::NoteSearchRepositoryImpl;
use crate::infrastructure::repository::pulldown_cmark::note_text_extractor_impl::NoteTextExtractorImpl;
use crate::infrastructure::repository::tantivy::full_text_index_impl::FullTextIndexImpl;
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub fn agent_telemetry() -> AgentTelemetryRepositoryImpl {
    AgentTelemetryRepositoryImpl::default()
}

pub fn board_repository() -> BoardRepositoryImpl {
    BoardRepositoryImpl
}

pub fn connection_repository(config_dir: PathBuf) -> ConnectionRepositoryImpl {
    ConnectionRepositoryImpl::new(config_dir)
}

pub fn note_search_repository() -> NoteSearchRepositoryImpl {
    NoteSearchRepositoryImpl::new()
}

pub fn note_text_extractor() -> NoteTextExtractorImpl {
    NoteTextExtractorImpl
}

pub fn peer_instances() -> PeerInstancesImpl {
    PeerInstancesImpl
}

/// Herramientas MCP de una bóveda; `git` en `false` para quien solo consulta el catálogo.
pub fn mcp_tool_handler<I: FullTextIndex + ?Sized>(
    vault_path: PathBuf,
    full_text_index: Option<Arc<I>>,
    git: bool,
) -> McpToolHandler<NoteRepositoryImpl, I, VersionControlImpl> {
    McpToolHandler::new(
        vault_path,
        NoteRepositoryImpl::new(),
        full_text_index,
        git.then(|| Arc::new(VersionControlImpl)),
        Arc::new(VaultItemRepositoryImpl),
        Arc::new(PdfDocumentRepositoryImpl),
    )
    .with_feedback(Arc::new(FeedbackRepositoryImpl))
    .with_saved_conversations(Arc::new(AgentTranscriptRepositoryImpl))
}

/// Índice de texto de otra bóveda, para consultarlo sin escribir en él.
pub fn read_only_full_text_index(vault_path: &Path) -> Option<Arc<FullTextIndexImpl>> {
    FullTextIndexImpl::open_read_only(&vault_path.join(".synapse").join("fts"))
        .ok()
        .map(Arc::new)
}
