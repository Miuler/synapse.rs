use crate::application::dto::note::save_standalone_note_command::SaveStandaloneNoteCommand;
use crate::domain::logging::format_utc_timestamp;
use crate::domain::note::frontmatter::NoteFrontmatter;
use crate::domain::note::note::Note;
use crate::domain::note::note_path::NoteRelativePath;
use crate::domain::note::note_repository::NoteRepository;
use std::time::SystemTime;

/// Guarda un archivo suelto, fuera de una bóveda.
#[derive(Clone)]
pub struct SaveStandaloneNoteUseCase<A: NoteRepository> {
    note_repository: A,
}

impl<A: NoteRepository> SaveStandaloneNoteUseCase<A> {
    pub fn new(note_repository: A) -> Self {
        Self { note_repository }
    }

    pub fn execute(&self, command: SaveStandaloneNoteCommand) -> Result<(), String> {
        let abs_path_str = command.path.to_string_lossy().to_string();
        let relative_path = NoteRelativePath::from_absolute_path(&abs_path_str)?;
        let content = if command
            .path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
        {
            let now_iso = format_utc_timestamp(SystemTime::now());
            NoteFrontmatter::ensure_defaults_on_save(&command.content, &command.title, &now_iso)
        } else {
            command.content
        };
        let note = Note::with_encoding(
            relative_path,
            abs_path_str,
            command.title,
            content,
            command.encoding,
        );
        self.note_repository
            .save_standalone_file(&command.path, &note)
    }
}
