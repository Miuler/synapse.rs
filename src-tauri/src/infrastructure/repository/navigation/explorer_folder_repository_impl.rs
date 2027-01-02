use crate::domain::vault::explorer_folder_repository::{ExplorerEntry, ExplorerFolderRepository};
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::infrastructure::navigation::engine::NavigationEngine;
use crate::infrastructure::repository::file::vault_ignore_store::{
    build_vault_ignore_matcher, is_ignored_dir_or_file,
};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

/// Carpetas del explorador: el índice en memoria más lo que hay en el disco (carpetas vacías y
/// archivos sin indexar).
#[derive(Clone)]
pub struct ExplorerFolderRepositoryImpl {
    engine: Arc<Mutex<Option<Arc<NavigationEngine>>>>,
    file_types: SupportedFileTypes,
}

impl ExplorerFolderRepositoryImpl {
    pub fn new(
        engine: Arc<Mutex<Option<Arc<NavigationEngine>>>>,
        file_types: SupportedFileTypes,
    ) -> Self {
        Self { engine, file_types }
    }
}

impl ExplorerFolderRepository for ExplorerFolderRepositoryImpl {
    fn children(
        &self,
        vault_path: &Path,
        parent: &str,
        include_unsupported: Option<bool>,
    ) -> Result<Vec<ExplorerEntry>, String> {
        // Se clona para no retener el candado mientras se recorren las notas y se lee el disco
        let Some(engine) = self.engine.lock().map_err(|e| e.to_string())?.clone() else {
            return Ok(Vec::new());
        };
        // El explorador vuelve a pedir las carpetas al cambiarlo o al abrir otra bóveda
        if let Some(show) = include_unsupported {
            engine.show_unsupported.store(show, Ordering::Relaxed);
        }
        Ok(directory_children(
            vault_path,
            &engine,
            &self.file_types,
            parent,
            include_unsupported.unwrap_or(false),
        ))
    }
}

fn directory_children(
    vault_path: &Path,
    engine: &NavigationEngine,
    file_types: &SupportedFileTypes,
    parent: &str,
    include_unsupported: bool,
) -> Vec<ExplorerEntry> {
    let ignore_matcher =
        build_vault_ignore_matcher(
            vault_path,
        );

    let clean_parent = parent.trim_matches('/').replace('\\', "/");

    let mut folders: BTreeSet<String> = BTreeSet::new();
    let mut files: BTreeMap<String, ExplorerEntry> = BTreeMap::new();

    let prefix = if clean_parent.is_empty() {
        String::new()
    } else {
        format!("{}/", clean_parent)
    };

    for item in engine.notes.iter() {
        let rel_path = item.value().path.as_str();
        let Some(sub) = rel_path.strip_prefix(&prefix) else {
            continue;
        };
        if let Some((folder, _)) = sub.split_once('/') {
            let full = &rel_path[..prefix.len() + folder.len()];
            if !folders.contains(full) {
                folders.insert(full.to_string());
            }
        } else if !ignore_matcher.should_ignore(Path::new(rel_path), false) {
            files.insert(
                rel_path.to_string(),
                ExplorerEntry {
                    name: sub.to_string(),
                    relative_path: rel_path.to_string(),
                    is_folder: false,
                    title: Some(item.value().title.to_string()),
                    sync_state: Some(item.value().sync_state.as_str().to_string()),
                },
            );
        }
    }
    // Cada carpeta se revisa una sola vez
    folders.retain(|f| !ignore_matcher.should_ignore(Path::new(f), true));

    // Inspect the immediate directory on disk to include empty directories
    let disk_dir = if clean_parent.is_empty() {
        vault_path.to_path_buf()
    } else {
        vault_path.join(&clean_parent)
    };

    if let Ok(entries) = std::fs::read_dir(&disk_dir) {
        for entry in entries.flatten() {
            let file_name = entry.file_name().to_string_lossy().to_string();
            if is_ignored_dir_or_file(
                &file_name,
            ) {
                continue; // Skip hidden dirs and build/dependency folders
            }
            if let Ok(ft) = entry.file_type() {
                let full_rel = if clean_parent.is_empty() {
                    file_name.clone()
                } else {
                    format!("{}/{}", clean_parent, file_name)
                };
                if ignore_matcher.should_ignore(Path::new(&full_rel), ft.is_dir()) {
                    continue;
                }
                if ft.is_dir() {
                    folders.insert(full_rel);
                } else if ft.is_file()
                    && (include_unsupported || file_types.is_supported_file(&file_name))
                {
                    files
                        .entry(full_rel.clone())
                        .or_insert_with(|| ExplorerEntry {
                            name: file_name,
                            relative_path: full_rel,
                            is_folder: false,
                            title: None,
                            sync_state: Some("local".to_string()),
                        });
                }
            }
        }
    }

    let mut result = Vec::new();
    for folder_rel in folders {
        let name = folder_rel
            .split('/')
            .next_back()
            .unwrap_or(&folder_rel)
            .to_string();
        result.push(ExplorerEntry {
            name,
            relative_path: folder_rel,
            is_folder: true,
            title: None,
            sync_state: None,
        });
    }

    for (_, file_node) in files {
        result.push(file_node);
    }

    result
}
