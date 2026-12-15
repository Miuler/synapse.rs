use crate::domain::note::frontmatter::NoteFrontmatter;
use crate::domain::note::note_path::NoteRelativePath;
use serde::{Deserialize, Serialize};

fn default_encoding() -> String {
    "UTF-8".to_string()
}

/// Entidad Note que representa una nota dentro del dominio.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub relative_path: NoteRelativePath,
    pub abs_path: String,
    pub title: String,
    pub content: String,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub view_mode: Option<String>,
    #[serde(default)]
    pub frontmatter: Option<NoteFrontmatter>,
}

impl Note {
    /// Título de una nota: el `title` del frontmatter; si no, el nombre del archivo sin extensión.
    pub fn title_from_content(content: &str, file_stem: &str) -> String {
        // Si contiene frontmatter YAML con propiedad title, priorizarla
        let (fm, _) = crate::domain::note::frontmatter::NoteFrontmatter::parse(content);
        if let Some(fm) = fm
            && let Some(explicit_title) = fm.title
        {
            let trimmed = explicit_title.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        file_stem.to_string()
    }

    pub fn new(
        relative_path: NoteRelativePath,
        abs_path: String,
        title: String,
        content: String,
    ) -> Self {
        Self {
            relative_path,
            abs_path,
            title,
            content,
            encoding: "UTF-8".to_string(),
            view_mode: None,
            frontmatter: None,
        }
    }

    pub fn with_encoding(
        relative_path: NoteRelativePath,
        abs_path: String,
        title: String,
        content: String,
        encoding: String,
    ) -> Self {
        Self {
            relative_path,
            abs_path,
            title,
            content,
            encoding,
            view_mode: None,
            frontmatter: None,
        }
    }

    pub fn with_frontmatter(mut self, frontmatter: Option<NoteFrontmatter>) -> Self {
        self.frontmatter = frontmatter;
        self
    }
}
