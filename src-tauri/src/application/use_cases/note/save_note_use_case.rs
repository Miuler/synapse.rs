use crate::application::dto::note::save_note_command::SaveNoteCommand;
use crate::domain::logging::format_utc_timestamp;
use crate::domain::note::frontmatter::NoteFrontmatter;
use crate::domain::note::note::Note;
use crate::domain::note::note_path::NoteRelativePath;
use crate::domain::note::note_repository::NoteRepository;
use std::time::SystemTime;

/// Guarda una nota de la bóveda con su codificación.
#[derive(Clone)]
pub struct SaveNoteUseCase<A: NoteRepository> {
    note_repository: A,
}

impl<A: NoteRepository> SaveNoteUseCase<A> {
    pub fn new(note_repository: A) -> Self {
        Self { note_repository }
    }

    pub fn execute(&self, command: SaveNoteCommand) -> Result<(), String> {
        let relative_path = NoteRelativePath::new(&command.relative_path)?;
        let content = if relative_path.as_str().to_ascii_lowercase().ends_with(".md") {
            let now_iso = format_utc_timestamp(SystemTime::now());
            NoteFrontmatter::ensure_defaults_on_save(&command.content, &command.title, &now_iso)
        } else {
            command.content
        };
        let note = Note::with_encoding(
            relative_path,
            "".to_string(),
            command.title,
            content,
            command.encoding,
        );
        self.note_repository.save_note(&command.vault_path, &note)
    }
}
