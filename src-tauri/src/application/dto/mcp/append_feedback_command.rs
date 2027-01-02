use std::path::PathBuf;

pub struct AppendFeedbackCommand {
    pub path: PathBuf,
    /// Comienzo del archivo cuando todavía no existe.
    pub header: String,
    pub entry: String,
}
