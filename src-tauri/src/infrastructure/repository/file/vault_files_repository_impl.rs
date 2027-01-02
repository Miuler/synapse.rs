use crate::domain::version::vault_files_repository::VaultFilesRepository;
use crate::domain::version::version::FileDiff;
use std::path::Path;

/// Lee los archivos del disco y los compara.
#[derive(Clone)]
pub struct VaultFilesRepositoryImpl;

impl VaultFilesRepository for VaultFilesRepositoryImpl {
    fn read_text(&self, vault_path: &Path, path: &str) -> Result<String, String> {
        read_vault_text(vault_path, path)
    }

    fn diff(
        &self,
        old_path: String,
        new_path: String,
        old_content: String,
        new_content: String,
    ) -> FileDiff {
        build_files_diff(old_path, new_path, old_content, new_content)
    }
}

fn read_vault_text(vault_path: &Path, path: &str) -> Result<String, String> {
    let vault = vault_path.canonicalize().map_err(|e| e.to_string())?;
    let file = vault
        .join(path)
        .canonicalize()
        .map_err(|e| format!("Could not open {}: {}", path, e))?;
    if !file.starts_with(&vault) {
        return Err(format!("{}: path outside the vault", path));
    }
    std::fs::read_to_string(&file)
        .map_err(|_| format!("{}: not a text file and cannot be compared", path))
}

pub fn build_files_diff(
    old_path: String,
    new_path: String,
    old_content: String,
    new_content: String,
) -> FileDiff {
    let unified = similar::TextDiff::from_lines(&old_content, &new_content)
        .unified_diff()
        .header(&format!("a/{}", old_path), &format!("b/{}", new_path))
        .to_string();
    let diff = if unified.is_empty() {
        unified
    } else {
        format!("diff --git a/{} b/{}\n{}", old_path, new_path, unified)
    };
    FileDiff {
        only_staged: false,
        path: new_path.clone(),
        is_staged: false,
        old_file_name: old_path,
        new_file_name: new_path,
        old_content,
        new_content,
        diff,
    }
}
