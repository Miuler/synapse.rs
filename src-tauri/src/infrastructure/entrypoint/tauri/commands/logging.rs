use crate::domain::logging::{LogConfig, LogReadResult};
use crate::infrastructure::logging as log_infra;
use std::fs;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn get_log_config() -> Result<LogConfig, String> {
    Ok(log_infra::load_log_config())
}

#[tauri::command]
pub fn save_log_config(config: LogConfig) -> Result<LogConfig, String> {
    log_infra::save_log_config(config)
}

#[tauri::command]
pub fn read_app_logs(app: AppHandle, limit: Option<usize>) -> Result<LogReadResult, String> {
    let log_dir = app
        .path()
        .app_log_dir()
        .map_err(|e| format!("No se pudo resolver la carpeta de logs: {e}"))?;
    Ok(log_infra::read_logs_from_dir(&log_dir, limit))
}

#[tauri::command]
pub fn clear_app_logs(app: AppHandle) -> Result<(), String> {
    let log_dir = app
        .path()
        .app_log_dir()
        .map_err(|e| format!("No se pudo resolver la carpeta de logs: {e}"))?;
    log_infra::clear_logs_in_dir(&log_dir)
}

#[tauri::command]
pub fn open_logs_folder(app: AppHandle) -> Result<(), String> {
    let log_dir = app
        .path()
        .app_log_dir()
        .map_err(|e| format!("No se pudo resolver la carpeta de logs: {e}"))?;
    fs::create_dir_all(&log_dir)
        .map_err(|e| format!("No se pudo crear la carpeta de logs: {e}"))?;

    #[cfg(target_os = "linux")]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(&log_dir);
        c
    };

    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(&log_dir);
        c
    };

    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        c.arg(&log_dir);
        c
    };

    cmd.spawn()
        .map_err(|e| format!("No se pudo abrir la carpeta de logs: {e}"))?;
    Ok(())
}
