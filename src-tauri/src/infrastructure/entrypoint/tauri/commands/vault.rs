use crate::domain::note::note::Note;
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::infrastructure::config::state::AppState;
use crate::infrastructure::entrypoint::tauri::dto::{
    VaultEntryDto, VaultEntryNode, VaultFileDto, VaultFilesResponse,
};
use crate::infrastructure::navigation::engine::NavigationEngine;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::State;

#[tauri::command(async)]
pub fn get_supported_file_types(state: State<'_, AppState>) -> SupportedFileTypes {
    state.file_types.clone()
}

#[tauri::command(async)]
pub fn get_vault_notes(state: State<'_, AppState>) -> Result<Vec<VaultEntryDto>, String> {
    let vault_path = state.active_vault_path.lock().map_err(|e| e.to_string())?.clone();
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let (Some(vault_path), Some(engine)) = (vault_path, engine) else {
        return Ok(Vec::new());
    };
    Ok(VaultEntryDto::list(&vault_path, &engine, true))
}

/// Los elementos de `paths` tal como están en el índice; los que ya no existen no vuelven.
#[tauri::command(async)]
pub fn get_vault_entries(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<VaultEntryDto>, String> {
    let vault_path = state.active_vault_path.lock().map_err(|e| e.to_string())?.clone();
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let (Some(vault_path), Some(engine)) = (vault_path, engine) else {
        return Ok(Vec::new());
    };
    Ok(paths
        .iter()
        .filter_map(|path| {
            // El id se copia antes de consultar `notes`: no retener dos referencias de DashMap
            let id = engine.path_index.get(path.as_str()).map(|id| *id.value())?;
            let meta = engine.notes.get(&id)?;
            Some(VaultEntryDto::from_meta(&vault_path, &meta, true))
        })
        .collect())
}

#[tauri::command(async)]
pub fn get_vault_files(state: State<'_, AppState>) -> Result<VaultFilesResponse, String> {
    let engine_guard = state.navigation_engine.lock().map_err(|e| e.to_string())?;
    Ok(VaultFilesResponse {
        engine: engine_guard.as_ref().map(Arc::clone),
    })
}

#[tauri::command(async)]
pub fn get_note_meta(
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<Option<VaultFileDto>, String> {
    let engine_guard = state.navigation_engine.lock().map_err(|e| e.to_string())?;
    let Some(engine) = engine_guard.as_ref() else {
        return Ok(None);
    };

    Ok(engine.get_note_meta(&relative_path))
}

#[tauri::command(async)]
pub fn get_vault_directory_children(
    state: State<'_, AppState>,
    parent_path: Option<String>,
    include_unsupported: Option<bool>,
) -> Result<Vec<VaultEntryNode>, String> {
    // Se clonan para no retener los candados mientras se recorren las notas y se lee el disco
    let Some(vault_path) = state
        .active_vault_path
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
    else {
        return Ok(Vec::new());
    };
    let Some(engine) = state
        .navigation_engine
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
    else {
        return Ok(Vec::new());
    };

    // Solo el explorador lo indica, y vuelve a pedir las carpetas al cambiarlo o al abrir otra bóveda
    if let Some(show) = include_unsupported {
        engine
            .show_unsupported
            .store(show, std::sync::atomic::Ordering::Relaxed);
    }

    Ok(directory_children(
        &vault_path,
        &engine,
        &state.file_types,
        parent_path.as_deref().unwrap_or_default(),
        include_unsupported.unwrap_or(false),
    ))
}

/// Carpetas y archivos que son hijos directos de `parent` (vacío: la raíz de la bóveda).
pub fn directory_children(
    vault_path: &Path,
    engine: &NavigationEngine,
    file_types: &SupportedFileTypes,
    parent: &str,
    include_unsupported: bool,
) -> Vec<VaultEntryNode> {
    let ignore_matcher =
        crate::infrastructure::entrypoint::subscriber::vault_watcher::build_vault_ignore_matcher(
            vault_path,
        );

    let clean_parent = parent.trim_matches('/').replace('\\', "/");

    let mut folders: BTreeSet<String> = BTreeSet::new();
    let mut files: BTreeMap<String, VaultEntryNode> = BTreeMap::new();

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
                VaultEntryNode {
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
            if crate::infrastructure::entrypoint::subscriber::vault_watcher::is_ignored_dir_or_file(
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
                if ignore_matcher.should_ignore(std::path::Path::new(&full_rel), ft.is_dir()) {
                    continue;
                }
                if ft.is_dir() {
                    folders.insert(full_rel);
                } else if ft.is_file()
                    && (include_unsupported || file_types.is_supported_file(&file_name))
                {
                    files
                        .entry(full_rel.clone())
                        .or_insert_with(|| VaultEntryNode {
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
        result.push(VaultEntryNode {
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

#[tauri::command(async)]
pub fn get_active_vault_path(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let vault_path = state.active_vault_path.lock().map_err(|e| e.to_string())?;
    Ok(vault_path.as_ref().map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command(async)]
pub fn read_note_content(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<Note, String> {
    let p = Path::new(&relative_path);
    let vault_path_opt = {
        let vault_guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        vault_guard.clone()
    };

    // Modo Archivo Puntual: si la ruta es absoluta o no hay ninguna bóveda activa
    if p.is_absolute() || vault_path_opt.is_none() {
        if !state.allowed_paths.allows(vault_path_opt.as_deref(), p) {
            return Err(format!("Unauthorized path: {relative_path}"));
        }
        return state.read_standalone_note_use_case.execute(
            crate::application::dto::note::read_standalone_note_query::ReadStandaloneNoteQuery {
                path: p.to_path_buf(),
            },
        );
    }

    let Some(vault_path) = vault_path_opt else {
        return Err("no vault open".to_string());
    };
    let note_res = state.read_note_use_case.execute(
        crate::application::dto::note::read_note_query::ReadNoteQuery {
            vault_path: vault_path.clone(),
            relative_path: relative_path.clone(),
        },
    );
    let mut note = match note_res {
        Ok(n) => n,
        Err(err) => {
            // Si el archivo no existe en disco pero está indexado como Ghost en el engine,
            // devolvemos una nota placeholder vacía en modo lectura para visualización.
            if let Ok(guard) = state.navigation_engine.lock() {
                if let Some(ref engine) = *guard {
                    if let Some(meta) = engine.get_note_meta(&relative_path) {
                        if meta.sync_state.as_deref() == Some("ghost") {
                            let note_rel = crate::domain::note::note_path::NoteRelativePath::new(
                                &relative_path,
                            )
                            .map_err(|e| e.to_string())?;
                            let abs = vault_path
                                .join(&relative_path)
                                .to_string_lossy()
                                .to_string();
                            Note {
                                relative_path: note_rel,
                                abs_path: abs,
                                title: meta.basename.clone(),
                                content: String::new(),
                                view_mode: meta.view_mode.clone(),
                                encoding: "UTF-8".to_string(),
                                frontmatter: None,
                            }
                        } else {
                            return Err(err);
                        }
                    } else {
                        return Err(err);
                    }
                } else {
                    return Err(err);
                }
            } else {
                return Err(err);
            }
        }
    };
    // Leer no es abrir: la interfaz lee notas también por dentro (caché de metadatos al cambiar en
    // disco, tableros...). Lo abierto lo anota la pestaña con `record_note_opened`.
    if let Ok(view_mode) = state.get_note_view_mode_use_case.execute(
        crate::application::dto::session::get_note_view_mode_query::GetNoteViewModeQuery {
            relative_path: relative_path.clone(),
        },
    ) {
        note.view_mode = view_mode;
    }
    Ok(note)
}

#[tauri::command(async)]
pub fn save_note_content(
    state: State<'_, AppState>,
    relative_path: String,
    title: String,
    content: String,
    encoding: Option<String>,
) -> Result<(), String> {
    let p = Path::new(&relative_path);
    let enc = encoding.unwrap_or_else(|| "UTF-8".to_string());
    let vault_path_opt = {
        let vault_guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        vault_guard.clone()
    };

    // Modo Archivo Puntual: si la ruta es absoluta o no hay ninguna bóveda activa
    if p.is_absolute() || vault_path_opt.is_none() {
        if !state.allowed_paths.allows(vault_path_opt.as_deref(), p) {
            return Err(format!("Unauthorized path: {relative_path}"));
        }
        return state.save_standalone_note_use_case.execute(crate::application::dto::note::save_standalone_note_command::SaveStandaloneNoteCommand {
            path: p.to_path_buf(),
            title,
            content,
            encoding: enc,
        });
    }

    let Some(vault_path) = vault_path_opt else {
        return Err("no vault open".to_string());
    };
    // El watcher del sistema de archivos detecta el cambio; no hace falta recorrer toda la bóveda en cada guardado
    state.save_note_use_case.execute(
        crate::application::dto::note::save_note_command::SaveNoteCommand {
            vault_path,
            relative_path,
            title,
            content,
            encoding: enc,
        },
    )
}

#[tauri::command]
pub async fn set_active_vault_path(
    state: State<'_, AppState>,
    new_path: String,
) -> Result<(), String> {
    let path = PathBuf::from(&new_path);
    let target_dir = if path.is_dir() {
        path
    } else if path.is_file() {
        path.parent().map(|p| p.to_path_buf()).unwrap_or(path)
    } else {
        path
    };

    if !target_dir.exists() || !target_dir.is_dir() {
        let _ = state.remove_workspace_use_case.execute(
            crate::application::dto::workspace::remove_workspace_command::RemoveWorkspaceCommand {
                path: new_path.clone(),
            },
        );
        return Err("invalid or nonexistent vault path".to_string());
    }

    // Impedir abrir la misma bóveda en dos instancias simultáneas: si otra instancia viva ya la tiene abierta, la enfocamos y denegamos la apertura aquí.
    let target_str = target_dir.to_string_lossy().to_string();
    let already_open = tokio::task::spawn_blocking(move || {
        crate::infrastructure::integration::service::peer_instances_impl::focus_vault(&target_str)
            .unwrap_or(false)
    })
    .await
    .unwrap_or(false);
    if already_open {
        return Err("VAULT_ALREADY_OPEN: This vault is already open in another Synapse window.".to_string());
    }

    // La ruta llega de la interfaz: si no es una bóveda conocida, lo confirma la persona
    let known = state.is_known_vault(&target_dir);
    #[cfg(not(feature = "desktop"))]
    if !known {
        return Err("unauthorized vault".to_string());
    }
    let synapse_dir = target_dir.join(".synapse");
    #[cfg(feature = "desktop")]
    if !known && synapse_dir.exists() {
        crate::infrastructure::config::allowed_paths::confirm_native(
            "Open vault",
            format!(
                "Open this folder as a vault?\n{}\n\nSynapse will be able to read and modify its files.",
                target_dir.display()
            ),
        )
        .await?;
    }
    if !synapse_dir.exists() {
        #[cfg(feature = "desktop")]
        {
            let confirmed = rfd::AsyncMessageDialog::new()
                .set_title("Vault Warning")
                .set_description(format!(
                    "Selected directory:\n{}\n\nDoes not contain a '.synapse' folder.\nOpen it as a vault? All files and notes inside will be indexed.",
                    target_dir.display()
                ))
                .set_buttons(rfd::MessageButtons::YesNo)
                .show()
                .await;

            if confirmed != rfd::MessageDialogResult::Yes {
                return Err("vault open cancelled by user".to_string());
            }
        }

        if let Err(e) = std::fs::create_dir_all(&synapse_dir) {
            return Err(format!("Could not create .synapse directory: {}", e));
        }
    }

    let _ = state.activate_vault(target_dir, None)?;
    Ok(())
}

#[tauri::command(async)]
pub fn get_vault_files_count(state: State<'_, AppState>) -> Result<usize, String> {
    let guard = state.navigation_engine.lock().map_err(|e| e.to_string())?;
    let Some(ref engine) = *guard else {
        return Ok(0);
    };
    Ok(engine.notes.len())
}

pub(super) fn active_vault(state: &State<'_, AppState>) -> Result<PathBuf, String> {
    state
        .active_vault_path
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or_else(|| "no vault open".to_string())
}

/// Abre una hoja de cálculo de la bóveda (`.xlsx`, `.xls`, `.ods`…): la lista de sus hojas.
#[tauri::command]
pub async fn spreadsheet_open(
    state: State<'_, AppState>,
    path: String,
) -> Result<crate::domain::spreadsheet::WorkbookInfo, String> {
    state.check_path(&path)?;
    let vault_path = active_vault(&state)?;
    let use_case = state.read_spreadsheet_use_case.clone();
    tauri::async_runtime::spawn_blocking(move || use_case.open(&vault_path, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// Forma de una hoja (filas, columnas, combinadas, medidas), sin las celdas.
#[tauri::command]
pub async fn spreadsheet_layout(
    state: State<'_, AppState>,
    path: String,
    sheet: usize,
) -> Result<crate::domain::spreadsheet::SheetLayout, String> {
    state.check_path(&path)?;
    let vault_path = active_vault(&state)?;
    let use_case = state.read_spreadsheet_use_case.clone();
    tauri::async_runtime::spawn_blocking(move || use_case.layout(&vault_path, &path, sheet))
        .await
        .map_err(|e| e.to_string())?
}

/// Celdas de un tramo de filas (`from_row..=to_row`, 1-based) de una hoja.
#[tauri::command]
pub async fn spreadsheet_cells(
    state: State<'_, AppState>,
    path: String,
    sheet: usize,
    from_row: u32,
    to_row: u32,
) -> Result<crate::domain::spreadsheet::CellBlock, String> {
    state.check_path(&path)?;
    let vault_path = active_vault(&state)?;
    let use_case = state.read_spreadsheet_use_case.clone();
    tauri::async_runtime::spawn_blocking(move || use_case.cells(&vault_path, &path, sheet, from_row, to_row))
        .await
        .map_err(|e| e.to_string())?
}

/// Celdas de un libro que contienen `text`.
#[tauri::command]
pub async fn spreadsheet_find(
    state: State<'_, AppState>,
    path: String,
    text: String,
    hidden_sheets: bool,
    formulas: bool,
) -> Result<crate::domain::spreadsheet::SheetMatches, String> {
    state.check_path(&path)?;
    let vault_path = active_vault(&state)?;
    let use_case = state.read_spreadsheet_use_case.clone();
    tauri::async_runtime::spawn_blocking(move || use_case.find(&vault_path, &path, text, hidden_sheets, formulas))
        .await
        .map_err(|e| e.to_string())?
}

/// Obtiene la configuración de archivos/carpetas ignorados de la bóveda activa.
#[tauri::command]
pub async fn get_vault_ignore_config(
    state: State<'_, AppState>,
) -> Result<crate::domain::config::VaultIgnoreConfig, String> {
    let vault_path = active_vault(&state)?;
    Ok(crate::infrastructure::entrypoint::subscriber::vault_watcher::load_vault_ignore_config(&vault_path))
}

fn trigger_vault_rescan(state: &AppState) {
    let nav_engine = state.navigation_engine.lock().ok().and_then(|g| g.clone());
    if let Some(engine) = nav_engine {
        tauri::async_runtime::spawn_blocking(move || {
            let _ = engine.reconcile_sync();
        });
    }
}

/// Guarda la configuración de archivos/carpetas ignorados de la bóveda activa y re-escanea el índice.
#[tauri::command]
pub async fn save_vault_ignore_config(
    state: State<'_, AppState>,
    config: crate::domain::config::VaultIgnoreConfig,
) -> Result<crate::domain::config::VaultIgnoreConfig, String> {
    let vault_path = active_vault(&state)?;
    let saved = crate::infrastructure::entrypoint::subscriber::vault_watcher::save_vault_ignore_config(
        &vault_path,
        &config,
    )?;
    trigger_vault_rescan(&state);
    Ok(saved)
}

/// Agrega una ruta o patrón a la lista de ignorados de la bóveda activa y re-escanea el índice.
#[tauri::command]
pub async fn add_vault_ignore_pattern(
    state: State<'_, AppState>,
    pattern: String,
) -> Result<crate::domain::config::VaultIgnoreConfig, String> {
    let vault_path = active_vault(&state)?;
    let mut cfg =
        crate::infrastructure::entrypoint::subscriber::vault_watcher::load_vault_ignore_config(
            &vault_path,
        );
    cfg.add_pattern(&pattern);
    let saved = crate::infrastructure::entrypoint::subscriber::vault_watcher::save_vault_ignore_config(
        &vault_path,
        &cfg,
    )?;
    trigger_vault_rescan(&state);
    Ok(saved)
}
