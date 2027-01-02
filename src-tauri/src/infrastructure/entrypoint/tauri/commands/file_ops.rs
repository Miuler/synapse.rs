use crate::application::dto::vault_item::copy_vault_items_command::CopyVaultItemsCommand;
use crate::application::dto::vault_item::import_external_items_command::ImportExternalItemsCommand;
use crate::application::dto::vault_item::create_folder_command::CreateFolderCommand;
use crate::application::dto::vault_item::delete_vault_item_command::DeleteVaultItemCommand;
use crate::application::dto::vault_item::move_vault_items_command::MoveVaultItemsCommand;
use crate::application::dto::vault_item::read_binary_vault_item_query::ReadBinaryVaultItemQuery;
use crate::application::dto::vault_item::rename_vault_item_command::RenameVaultItemCommand;
use crate::application::dto::vault_item::update_links_command::UpdateLinksCommand;
use crate::application::dto::vault_item::write_binary_vault_item_command::WriteBinaryVaultItemCommand;
use super::vault::active_vault;
use crate::domain::graph::wikilink::AssetPath;
use crate::infrastructure::config::state::AppState;
use tauri::State;

#[tauri::command(async)]
pub fn delete_vault_item(state: State<'_, AppState>, relative_path: String) -> Result<(), String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let vault_path = active_vault(&state)?;

    state
        .delete_vault_item_use_case
        .execute(DeleteVaultItemCommand {
            vault_path,
            relative_path,
        })?;

    if let Ok(guard) = state.navigation_engine.lock()
        && let Some(ref engine) = *guard {
            engine.spawn_reconciliation();
        }

    Ok(())
}

#[tauri::command(async)]
pub fn rename_vault_item(
    state: State<'_, AppState>,
    relative_path: String,
    new_name: String,
) -> Result<String, String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let vault_path = {
        let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        match *guard {
            Some(ref path) => path.clone(),
            None => return Err("no vault open".to_string()),
        }
    };

    let renamed_path = state
        .rename_vault_item_use_case
        .execute(RenameVaultItemCommand {
            vault_path,
            relative_path,
            new_name,
        })?;
    if let Ok(guard) = state.navigation_engine.lock()
        && let Some(ref engine) = *guard {
            engine.spawn_reconciliation();
        }
    Ok(renamed_path)
}

/// Elemento movido: ruta relativa de origen y de destino.
#[derive(serde::Serialize)]
pub struct MovedItem {
    pub from: String,
    pub to: String,
}

/// Mueve los elementos indicados a `dest_dir`. Si estaban versionados, deja el movimiento
/// preparado en el índice de Git (rename). Retorna los pares origen/destino realmente movidos.
#[tauri::command(async)]
pub fn move_vault_items(
    state: State<'_, AppState>,
    paths: Vec<String>,
    dest_dir: String,
) -> Result<Vec<MovedItem>, String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let vault_path = {
        let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        match *guard {
            Some(ref p) => p.clone(),
            None => return Err("no vault open".to_string()),
        }
    };

    let result = state
        .move_vault_items_use_case
        .execute(MoveVaultItemsCommand {
            vault_path,
            paths,
            dest_dir,
        });
    let moved: Vec<MovedItem> = result?
        .into_iter()
        .map(|m| MovedItem {
            from: m.from,
            to: m.to,
        })
        .collect();

    if !moved.is_empty()
        && let Ok(guard) = state.navigation_engine.lock()
            && let Some(ref engine) = *guard {
                engine.spawn_reconciliation();
            }
    Ok(moved)
}

/// Actualiza los enlaces de las notas tras renombrar o mover. Devuelve las notas modificadas.
// async: recorre todas las notas de la bóveda
#[tauri::command(async)]
pub fn update_links_after_rename(
    state: State<'_, AppState>,
    moves: Vec<(String, String)>,
    excluded: Vec<String>,
) -> Result<Vec<String>, String> {
    let vault_path = {
        let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        match *guard {
            Some(ref p) => p.clone(),
            None => return Err("no vault open".to_string()),
        }
    };

    let updated = state.update_links_use_case.execute(UpdateLinksCommand {
        vault_path,
        moves,
        excluded,
    })?;

    if !updated.is_empty()
        && let Ok(guard) = state.navigation_engine.lock()
            && let Some(ref engine) = *guard {
                engine.spawn_reconciliation();
            }
    Ok(updated)
}

/// Pega (copia) los elementos indicados dentro de `dest_dir`.
/// Retorna las rutas relativas de los nuevos elementos creados.
#[tauri::command(async)]
pub fn copy_vault_items(
    state: State<'_, AppState>,
    paths: Vec<String>,
    dest_dir: String,
) -> Result<Vec<String>, String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let vault_path = {
        let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        match *guard {
            Some(ref p) => p.clone(),
            None => return Err("no vault open".to_string()),
        }
    };

    let created = state
        .copy_vault_items_use_case
        .execute(CopyVaultItemsCommand {
            vault_path,
            paths,
            dest_dir,
        })?;

    if let Ok(guard) = state.navigation_engine.lock()
        && let Some(ref engine) = *guard {
            let _ = engine.reload_paths(&created);
        }

    Ok(created)
}

/// Pega en `dest_dir` archivos o carpetas de fuera de la bóveda (rutas absolutas).
/// Retorna las rutas relativas de los nuevos elementos creados.
// async: copiar una carpeta grande no debe congelar la ventana
#[tauri::command(async)]
pub fn import_external_items(
    state: State<'_, AppState>,
    paths: Vec<String>,
    dest_dir: String,
) -> Result<Vec<String>, String> {
    // Solo lo que la persona copió o soltó: si no, la interfaz podría traerse cualquier archivo del disco
    let dropped = |p: &String| state.allowed_paths.was_dropped(std::path::Path::new(p));
    if !paths.iter().all(dropped) {
        let copied = read_system_clipboard_files()?;
        if let Some(p) = paths.iter().find(|p| !copied.contains(p)) {
            return Err(format!("Not in clipboard: {p}"));
        }
    }
    let vault_path = {
        let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
        match *guard {
            Some(ref p) => p.clone(),
            None => return Err("no vault open".to_string()),
        }
    };

    let created = state
        .import_external_items_use_case
        .execute(ImportExternalItemsCommand {
            vault_path,
            paths: paths.into_iter().map(std::path::PathBuf::from).collect(),
            dest_dir,
        })?;

    if let Ok(guard) = state.navigation_engine.lock()
        && let Some(ref engine) = *guard {
            let _ = engine.reload_paths(&created);
        }

    Ok(created)
}

/// Pone archivos (rutas absolutas) en el portapapeles del sistema, como un explorador de archivos:
/// se pueden pegar en otra instancia, en el explorador del sistema o en otras aplicaciones.
// async: fuera del hilo principal (en X11 leer el portapapeles puede esperar a su dueño)
#[tauri::command(async)]
pub fn copy_files_to_system_clipboard(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<(), String> {
    for p in &paths {
        state.check_path(p)?;
    }
    #[cfg(feature = "desktop")]
    {
        let mut guard = system_clipboard()?;
        let clipboard = guard.as_mut().ok_or("Portapapeles del sistema no disponible")?;
        clipboard.set().file_list(&paths).map_err(|e| e.to_string())
    }
    #[cfg(not(feature = "desktop"))]
    {
        let _ = paths;
        Err("Portapapeles de archivos solo disponible en escritorio".to_string())
    }
}

/// Archivos (rutas absolutas) que hay en el portapapeles del sistema; vacío si no hay archivos.
// async: fuera del hilo principal (en X11 leer el portapapeles puede esperar a su dueño)
#[tauri::command(async)]
pub fn read_system_clipboard_files() -> Result<Vec<String>, String> {
    #[cfg(feature = "desktop")]
    {
        let mut guard = system_clipboard()?;
        let Some(clipboard) = guard.as_mut() else {
            return Ok(Vec::new());
        };
        Ok(clipboard
            .get()
            .file_list()
            .map(|files| files.into_iter().map(|p| p.to_string_lossy().into_owned()).collect())
            .unwrap_or_default())
    }
    #[cfg(not(feature = "desktop"))]
    {
        Ok(Vec::new())
    }
}

/// El portapapeles se conserva vivo: en Linux lo copiado solo existe mientras su dueño exista.
#[cfg(feature = "desktop")]
fn system_clipboard() -> Result<std::sync::MutexGuard<'static, Option<arboard::Clipboard>>, String> {
    static CLIPBOARD: std::sync::OnceLock<std::sync::Mutex<Option<arboard::Clipboard>>> =
        std::sync::OnceLock::new();
    CLIPBOARD
        .get_or_init(|| std::sync::Mutex::new(arboard::Clipboard::new().ok()))
        .lock()
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn reload_vault_items(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(Vec::new());
    };
    engine.reload_paths(&paths)
}

#[tauri::command(async)]
pub fn read_binary_file(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<tauri::ipc::Response, String> {
    let vault_path = active_vault(&state)?;

    state
        .read_binary_vault_item_use_case
        .execute(ReadBinaryVaultItemQuery {
            vault_path,
            relative_path,
        })
        // Bytes tal cual: como `Vec<u8>` viajarían en JSON, número a número
        .map(tauri::ipc::Response::new)
}

/// ¿La imagen `relative_path` (PNG o SVG) lleva un diagrama de draw.io, aunque no se llame `.drawio.png` / `.drawio.svg`?
#[tauri::command(async)]
pub fn is_drawio_image(state: State<'_, AppState>, relative_path: String) -> bool {
    let lower = relative_path.to_lowercase();
    let svg = lower.ends_with(".svg");
    if !svg && !lower.ends_with(".png") {
        return false;
    }
    let Ok(guard) = state.active_vault_path.lock() else {
        return false;
    };
    let Some(vault_path) = guard.clone() else {
        return false;
    };
    drop(guard);
    state
        .read_binary_vault_item_use_case
        .execute(ReadBinaryVaultItemQuery {
            vault_path,
            relative_path,
        })
        .map(|bytes| {
            use crate::domain::vault::drawio_image::{png_has_drawio_diagram, svg_has_drawio_diagram};
            if svg { svg_has_drawio_diagram(&bytes) } else { png_has_drawio_diagram(&bytes) }
        })
        .unwrap_or(false)
}

/// El contenido llega como cuerpo crudo del IPC y la ruta en la cabecera `x-relative-path`,
/// codificada con `%XX` porque las cabeceras solo admiten ASCII.
#[tauri::command(async)]
pub fn write_binary_file(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let header = request
        .headers()
        .get("x-relative-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing x-relative-path header")?;
    let relative_path = AssetPath::percent_decode(header);
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        // Si el webview no admite el protocolo propio, Tauri reenvía los bytes como lista JSON
        tauri::ipc::InvokeBody::Json(value) => {
            serde_json::from_value(value.clone()).map_err(|e| e.to_string())?
        }
    };
    let vault_path = active_vault(&state)?;

    state
        .write_binary_vault_item_use_case
        .execute(WriteBinaryVaultItemCommand {
            vault_path,
            relative_path,
            bytes,
        })?;

    if let Ok(guard) = state.navigation_engine.lock()
        && let Some(ref engine) = *guard {
            engine.spawn_reconciliation();
        }

    Ok(())
}

#[tauri::command(async)]
pub fn create_vault_folder(
    state: State<'_, AppState>,
    relative_path: String,
) -> Result<(), String> {
    let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
    let vault_path = active_vault(&state)?;

    state.create_folder_use_case.execute(CreateFolderCommand {
        vault_path,
        relative_path,
    })?;

    if let Ok(guard) = state.navigation_engine.lock()
        && let Some(ref engine) = *guard {
            engine.spawn_reconciliation();
        }

    Ok(())
}
