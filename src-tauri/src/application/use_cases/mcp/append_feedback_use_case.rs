use crate::application::dto::mcp::append_feedback_command::AppendFeedbackCommand;
use crate::domain::mcp::feedback_repository::FeedbackRepository;

/// Deja un comentario sobre el MCP.
#[derive(Clone)]
pub struct AppendFeedbackUseCase<A: FeedbackRepository> {
    feedback_repository: A,
}

impl<A: FeedbackRepository> AppendFeedbackUseCase<A> {
    pub fn new(feedback_repository: A) -> Self {
        Self {
            feedback_repository,
        }
    }

    pub fn execute(&self, command: AppendFeedbackCommand) -> Result<(), String> {
        self.feedback_repository
            .append(&command.path, &command.header, &command.entry)
    }
}
