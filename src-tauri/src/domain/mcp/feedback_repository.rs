use std::path::Path;

/// Archivo donde se van dejando los comentarios sobre el MCP.
pub trait FeedbackRepository: Send + Sync {
    /// Añade `entry` al final; si el archivo es nuevo, lo empieza con `header`.
    fn append(&self, path: &Path, header: &str, entry: &str) -> Result<(), String>;
}

impl<T: FeedbackRepository + ?Sized> FeedbackRepository for &T {
    fn append(&self, path: &Path, header: &str, entry: &str) -> Result<(), String> {
        (**self).append(path, header, entry)
    }
}
