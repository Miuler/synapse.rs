use crate::application::dto::vault_item::update_links_command::UpdateLinksCommand;
use crate::domain::note::note_repository::NoteRepository;
use crate::domain::service::link_retargeter::LinkRetargeter;
use crate::domain::vault::file_types::SupportedFileTypes;

/// Tras renombrar o mover, actualiza los enlaces de las notas que apuntaban a las rutas viejas.
#[derive(Clone)]
pub struct UpdateLinksUseCase<N: NoteRepository> {
    note_repository: N,
}

impl<N: NoteRepository> UpdateLinksUseCase<N> {
    pub fn new(note_repository: N) -> Self {
        Self { note_repository }
    }

    /// Devuelve las rutas de las notas modificadas.
    pub fn execute(&self, command: UpdateLinksCommand) -> Result<Vec<String>, String> {
        let vault = &command.vault_path;
        let file_types = SupportedFileTypes::default();
        let notes = self.note_repository.list_notes(vault, &file_types.all_extensions())?;
        let files: Vec<String> = notes.iter().map(|n| n.relative_path.as_str().to_string()).collect();
        let retargeter = LinkRetargeter::new(&command.moves, &files);

        let mut updated = Vec::new();
        for listed in notes {
            let path = listed.relative_path.as_str().to_string();
            if !file_types.is_markdown_file(&path) || command.excluded.contains(&path) {
                continue;
            }
            let Ok(mut note) = self.note_repository.read_note(vault, &listed.relative_path) else {
                continue;
            };
            if let Some(content) = retargeter.apply(&note.content, &path) {
                note.content = content;
                match self.note_repository.save_note(vault, &note) {
                    Ok(()) => updated.push(path),
                    Err(err) => tracing::warn!("[update_links] {path}: {err}"),
                }
            }
        }
        Ok(updated)
    }
}
