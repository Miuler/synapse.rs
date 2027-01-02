use crate::domain::mcp::feedback_repository::FeedbackRepository;
use std::io::Write;
use std::path::Path;

#[derive(Clone)]
pub struct FeedbackRepositoryImpl;

impl FeedbackRepository for FeedbackRepositoryImpl {
    fn append(&self, path: &Path, header: &str, entry: &str) -> Result<(), String> {
        (|| -> std::io::Result<()> {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let new = !path.exists();
            let mut f = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)?;
            if new {
                f.write_all(header.as_bytes())?;
            }
            f.write_all(entry.as_bytes())
        })()
        .map_err(|e| e.to_string())
    }
}
