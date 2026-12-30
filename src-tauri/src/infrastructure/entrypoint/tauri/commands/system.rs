use crate::application::dto::system::open_file_with_default_app_command::OpenFileWithDefaultAppCommand;
use crate::application::dto::system::show_item_in_folder_command::ShowItemInFolderCommand;
use crate::domain::config::startup::StartupTarget;
use crate::infrastructure::config::state::AppState;
use crate::infrastructure::service::dbml_renderer;
use crate::infrastructure::service::http::plantuml_client;
use std::path::Path;
use std::sync::Arc;
use tauri::State;

#[tauri::command]
pub async fn fetch_plantuml_svg(
    server: String,
    encoded: String,
) -> Result<plantuml_client::PlantUmlResponse, String> {
    plantuml_client::fetch_svg(&server, &encoded).await
}

#[tauri::command(async)]
pub fn render_dbml_svg(source: String, dark_mode: bool) -> dbml_renderer::DbmlRenderResponse {
    dbml_renderer::render_dbml_svg(&source, dark_mode)
}

#[tauri::command(async)]
pub fn parse_dbml_schema(source: String) -> dbml_renderer::DbmlParseResponse {
    dbml_renderer::parse_dbml_schema(&source)
}

#[tauri::command]
pub fn get_dbml_layout(
    state: State<'_, AppState>,
    path: String,
) -> Result<Option<dbml_renderer::DbmlLayoutState>, String> {
    let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
    let Some(ref vault_path) = *guard else {
        return Ok(None);
    };
    Ok(dbml_renderer::get_dbml_layout(vault_path, &path))
}

#[tauri::command]
pub fn save_dbml_layout(
    state: State<'_, AppState>,
    path: String,
    layout: dbml_renderer::DbmlLayoutState,
) -> Result<(), String> {
    let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
    let Some(ref vault_path) = *guard else {
        return Ok(());
    };
    dbml_renderer::save_dbml_layout(vault_path, &path, layout)
}

#[tauri::command(async)]
pub fn get_app_version() -> String {
    crate::version::VERSION.clone()
}

#[tauri::command]
pub fn toggle_devtools(window: tauri::WebviewWindow) {
    if window.is_devtools_open() {
        window.close_devtools();
    } else {
        window.open_devtools();
    }
}

#[tauri::command]
pub fn open_file_with_default_app(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.check_path(&path)?;
    let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
    let Some(ref vault_path) = *guard else {
        return Err("no vault open".to_string());
    };

    state
        .open_file_with_default_app_use_case
        .execute(OpenFileWithDefaultAppCommand {
            vault_path: vault_path.clone(),
            relative_path: path,
        })
}

#[tauri::command]
pub fn show_item_in_folder(state: State<'_, AppState>, path: String) -> Result<(), String> {
    state.check_path(&path)?;
    let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
    let Some(ref vault_path) = *guard else {
        return Err("no vault open".to_string());
    };

    state
        .show_item_in_folder_use_case
        .execute(ShowItemInFolderCommand {
            vault_path: vault_path.clone(),
            relative_path: path,
        })
}

#[tauri::command]
pub async fn get_system_theme(window: tauri::WebviewWindow) -> String {
    #[cfg(target_os = "linux")]
    {
        let detected = tauri::async_runtime::spawn_blocking(|| -> Option<String> {
            // 1. Try freedesktop portal via busctl (standard Wayland / XDG portal)
            if let Ok(output) = std::process::Command::new("busctl")
                .args([
                    "--user",
                    "call",
                    "org.freedesktop.portal.Desktop",
                    "/org/freedesktop/portal/desktop",
                    "org.freedesktop.portal.Settings",
                    "Read",
                    "ss",
                    "org.freedesktop.appearance",
                    "color-scheme",
                ])
                .output()
                && output.status.success() {
                    let stdout = String::from_utf8_lossy(&output.stdout);
                    if stdout.contains("u 1") {
                        return Some("dark".to_string());
                    } else if stdout.contains("u 2") {
                        return Some("light".to_string());
                    }
                }

            // 2. Try gsettings color-scheme (GNOME / Hyde / desktop interface)
            if let Ok(output) = std::process::Command::new("gsettings")
                .args(["get", "org.gnome.desktop.interface", "color-scheme"])
                .output()
                && output.status.success() {
                    let stdout = String::from_utf8_lossy(&output.stdout)
                        .trim()
                        .to_lowercase();
                    if stdout.contains("dark") {
                        return Some("dark".to_string());
                    } else if stdout.contains("light") {
                        return Some("light".to_string());
                    }
                }

            // 3. Try gsettings gtk-theme
            if let Ok(output) = std::process::Command::new("gsettings")
                .args(["get", "org.gnome.desktop.interface", "gtk-theme"])
                .output()
                && output.status.success() {
                    let theme = String::from_utf8_lossy(&output.stdout)
                        .trim()
                        .to_lowercase();
                    if theme.contains("dark") || theme.contains("black") || theme.contains("night")
                    {
                        return Some("dark".to_string());
                    } else if theme.contains("light") || theme.contains("white") {
                        return Some("light".to_string());
                    }
                }

            None
        })
        .await
        .ok()
        .flatten();

        if let Some(theme) = detected {
            return theme;
        }
    }

    if let Ok(theme) = window.theme() {
        return match theme {
            tauri::Theme::Dark => "dark".to_string(),
            tauri::Theme::Light => "light".to_string(),
            _ => "dark".to_string(),
        };
    }

    "dark".to_string()
}

#[tauri::command]
pub fn open_tab_in_new_window(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    title: Option<String>,
) -> Result<(), String> {
    let window_title = title.unwrap_or_else(|| {
        Path::new(&path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Synapse")
            .to_string()
    });

    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let window_label = format!("win_{}", timestamp);

    // Registrar en detached_tabs para que la ventana sepa qué archivo cargar
    if let Ok(mut map) = state.detached_tabs.lock() {
        map.insert(window_label.clone(), path);
    }

    let builder = tauri::WebviewWindowBuilder::new(&app, &window_label, tauri::WebviewUrl::default())
        .title(format!("Synapse - {}", window_title))
        .inner_size(900.0, 700.0)
        .resizable(true)
        .center();
    #[cfg(target_os = "macos")]
    let builder = builder
        .decorations(true)
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);

    let win = builder
        .build()
        .map_err(|e| format!("Failed to create new window: {}", e))?;
    crate::attach_web_process_recovery(&win);

    let tabs_map = Arc::clone(&state.detached_tabs);
    let label_for_event = window_label.clone();
    win.on_window_event(move |event| {
        if let tauri::WindowEvent::Destroyed = event
            && let Ok(mut map) = tabs_map.lock() {
                map.remove(&label_for_event);
            }
    });

    Ok(())
}

#[tauri::command]
pub fn get_detached_window_tab(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let guard = state.detached_tabs.lock().map_err(|e| e.to_string())?;
    Ok(guard.get(window.label()).cloned())
}

#[tauri::command(async)]
pub fn get_startup_target(state: State<'_, AppState>) -> Result<Option<StartupTarget>, String> {
    let mut guard = state.startup_target.lock().map_err(|e| e.to_string())?;
    Ok(guard.take())
}

#[tauri::command]
pub async fn select_standalone_file(state: State<'_, AppState>) -> Result<Option<String>, String> {
    #[cfg(feature = "desktop")]
    {
        let file = rfd::AsyncFileDialog::new()
            .set_title("Open file")
            .add_filter(
                "Supported files (*.md, *.mermaid, *.excalidraw, *.canvas)",
                &["md", "markdown", "mermaid", "mmd", "excalidraw", "canvas", "json"],
            )
            .add_filter("Markdown (*.md, *.markdown)", &["md", "markdown"])
            .add_filter("Mermaid diagrams (*.mermaid, *.mmd)", &["mermaid", "mmd"])
            .add_filter(
                "Excalidraw drawings (*.excalidraw, *.excalidraw.md, *.excalidraw.json)",
                &["excalidraw", "json", "md"],
            )
            .add_filter("All files (*.*)", &["*"])
            .pick_file()
            .await;

        if let Some(handle) = file {
            let path = handle.path().to_string_lossy().to_string();
            state.grant_file(handle.path());
            Ok(Some(path))
        } else {
            Ok(None)
        }
    }
    #[cfg(not(feature = "desktop"))]
    {
        let _ = state;
        Ok(None)
    }
}

pub fn parse_startup_args(args: &[String]) -> Option<StartupTarget> {
    if args.len() <= 1 {
        return None;
    }

    let mut iter = args.iter().skip(1);
    while let Some(arg) = iter.next() {
        if arg == "--file" || arg == "-f" {
            if let Some(target) = iter.next() {
                let p = Path::new(target);
                let resolved = if p.is_relative() {
                    std::env::current_dir()
                        .map(|cwd| cwd.join(p))
                        .unwrap_or_else(|_| p.to_path_buf())
                } else {
                    p.to_path_buf()
                };
                let canonical = resolved.canonicalize().unwrap_or(resolved);
                return Some(StartupTarget::Standalone(
                    crate::domain::graph::wikilink::AssetPath::simplify_windows_path(&canonical.to_string_lossy()),
                ));
            }
        } else if arg == "--vault" || arg == "-v" {
            if let Some(target) = iter.next() {
                let p = Path::new(target);
                let resolved = if p.is_relative() {
                    std::env::current_dir()
                        .map(|cwd| cwd.join(p))
                        .unwrap_or_else(|_| p.to_path_buf())
                } else {
                    p.to_path_buf()
                };
                let canonical = resolved.canonicalize().unwrap_or(resolved);
                return Some(StartupTarget::Vault(
                    crate::domain::graph::wikilink::AssetPath::simplify_windows_path(&canonical.to_string_lossy()),
                ));
            }
        } else if !arg.starts_with('-') {
            let p = Path::new(arg);
            let resolved = if p.is_relative() {
                std::env::current_dir()
                    .map(|cwd| cwd.join(p))
                    .unwrap_or_else(|_| p.to_path_buf())
            } else {
                p.to_path_buf()
            };
            let canonical = resolved.canonicalize().unwrap_or(resolved);
            if canonical.is_dir() {
                return Some(StartupTarget::Vault(
                    crate::domain::graph::wikilink::AssetPath::simplify_windows_path(&canonical.to_string_lossy()),
                ));
            } else {
                return Some(StartupTarget::Standalone(
                    crate::domain::graph::wikilink::AssetPath::simplify_windows_path(&canonical.to_string_lossy()),
                ));
            }
        }
    }

    None
}

/// Abre una dirección web (`http`, `https`) o de correo (`mailto`) en el programa del sistema.
/// El webview no sigue los enlaces con `target="_blank"` (Tauri los rechaza): pasan por aquí.
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let url = external_url(&url)?;

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url.as_str()]);
        c
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut c = std::process::Command::new("open");
        c.arg(url.as_str());
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url.as_str());
        c
    };

    command.spawn().map(|_| ()).map_err(|e| format!("open url: {e}"))
}

/// La dirección, si es de un esquema que se abre fuera; cualquier otro (`file:`, `javascript:`...) se rechaza.
fn external_url(raw: &str) -> Result<tauri::Url, String> {
    let url = tauri::Url::parse(raw.trim()).map_err(|e| format!("bad url: {e}"))?;
    match url.scheme() {
        "http" | "https" | "mailto" => Ok(url),
        other => Err(format!("scheme not allowed: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solo_abre_web_y_correo() {
        assert!(external_url("https://dev.azure.com/org/Demo/_workitems/edit/1").is_ok());
        assert!(external_url("http://ejemplo.invalid").is_ok());
        assert!(external_url("mailto:ana@ejemplo.invalid").is_ok());
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "notas/a.md", "ssh://host"] {
            assert!(external_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn test_parse_startup_args() {
        let temp_dir = std::env::temp_dir().join("synapse_startup_test");
        let _ = std::fs::remove_dir_all(&temp_dir);
        std::fs::create_dir_all(&temp_dir).unwrap();

        let file_path = temp_dir.join("note.md");
        std::fs::write(&file_path, "# Hola").unwrap();

        // 1. Sin argumentos
        let args_empty = vec!["synapsers".to_string()];
        assert_eq!(parse_startup_args(&args_empty), None);

        // 2. Argumento posicional de archivo existente
        let args_file = vec![
            "synapsers".to_string(),
            file_path.to_str().unwrap().to_string(),
        ];
        let target_file = parse_startup_args(&args_file);
        assert!(matches!(target_file, Some(StartupTarget::Standalone(_))));

        // 3. Flag --file
        let args_flag_file = vec![
            "synapsers".to_string(),
            "--file".to_string(),
            file_path.to_str().unwrap().to_string(),
        ];
        let target_flag = parse_startup_args(&args_flag_file);
        assert!(matches!(target_flag, Some(StartupTarget::Standalone(_))));

        // 4. Argumento posicional de directorio existente
        let args_dir = vec![
            "synapsers".to_string(),
            temp_dir.to_str().unwrap().to_string(),
        ];
        let target_dir = parse_startup_args(&args_dir);
        assert!(matches!(target_dir, Some(StartupTarget::Vault(_))));

        // 5. Flag --vault
        let args_flag_vault = vec![
            "synapsers".to_string(),
            "-v".to_string(),
            temp_dir.to_str().unwrap().to_string(),
        ];
        let target_flag_vault = parse_startup_args(&args_flag_vault);
        assert!(matches!(target_flag_vault, Some(StartupTarget::Vault(_))));

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
