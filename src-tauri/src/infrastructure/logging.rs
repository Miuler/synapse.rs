use crate::domain::logging::{
    format_jsonl_record, format_utc_timestamp, parse_jsonl_line, LogConfig, LogEntry, LogReadResult,
};
use crate::infrastructure::repository::file::workspace_registry_repository_impl::WorkspaceRegistryRepositoryImpl;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;
use tauri::plugin::TauriPlugin;
use tauri::Runtime;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

const LOG_CONFIG_FILE: &str = "logging.json";
pub const LOG_FILE_NAME: &str = "synapsers.jsonl";
const DEFAULT_READ_LIMIT: usize = 2_000;

fn config_file_path() -> PathBuf {
    WorkspaceRegistryRepositoryImpl::resolve_config_dir().join(LOG_CONFIG_FILE)
}

pub fn load_log_config() -> LogConfig {
    let path = config_file_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return LogConfig::default();
    };
    serde_json::from_str::<LogConfig>(&raw)
        .map(LogConfig::sanitized)
        .unwrap_or_default()
}

pub fn save_log_config(config: LogConfig) -> Result<LogConfig, String> {
    let sanitized = config.sanitized();
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("No se pudo crear directorio de configuración: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&sanitized)
        .map_err(|e| format!("No se pudo serializar la configuración de logs: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("No se pudo guardar logging.json: {e}"))?;

    // Aplica el nivel en caliente sin requerir reinicio
    log::set_max_level(sanitized.level.to_level_filter());
    Ok(sanitized)
}

pub fn build_log_plugin<R: Runtime>(cfg: &LogConfig) -> TauriPlugin<R> {
    let mut targets = vec![Target::new(TargetKind::LogDir {
        file_name: Some(LOG_FILE_NAME.to_string()),
    })];
    if cfg!(debug_assertions) {
        targets.push(Target::new(TargetKind::Stdout));
        targets.push(Target::new(TargetKind::Webview));
    }

    let rotation = if cfg.max_files <= 1 {
        RotationStrategy::KeepOne
    } else {
        RotationStrategy::KeepSome(cfg.max_files as usize)
    };

    tauri_plugin_log::Builder::default()
        .targets(targets)
        .level(cfg.level.to_level_filter())
        .max_file_size(cfg.max_file_size_bytes())
        .rotation_strategy(rotation)
        .format(|out, message, record| {
            let ts = format_utc_timestamp(SystemTime::now());
            let line = format_jsonl_record(
                &ts,
                record.level().as_str(),
                record.target(),
                &message.to_string(),
            );
            out.finish(format_args!("{line}"));
        })
        .build()
}

fn collect_log_files(log_dir: &Path) -> Vec<PathBuf> {
    let Ok(read_dir) = fs::read_dir(log_dir) else {
        return Vec::new();
    };
    let mut files: Vec<(SystemTime, PathBuf)> = read_dir
        .flatten()
        .map(|entry| entry.path())
        .filter(|p| {
            p.is_file()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.ends_with(".jsonl") || n.ends_with(".log"))
        })
        .map(|p| {
            let mtime = fs::metadata(&p)
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            (mtime, p)
        })
        .collect();
    // Más antiguo primero para que las entradas queden en orden cronológico y podamos tomar las últimas `limit`
    files.sort_by_key(|(mtime, _)| *mtime);
    files.into_iter().map(|(_, p)| p).collect()
}

pub fn read_logs_from_dir(log_dir: &Path, limit: Option<usize>) -> LogReadResult {
    let max_entries = limit.unwrap_or(DEFAULT_READ_LIMIT).clamp(1, 20_000);
    let paths = collect_log_files(log_dir);
    let mut total_bytes: u64 = 0;
    let mut file_names = Vec::with_capacity(paths.len());
    let mut entries: Vec<LogEntry> = Vec::new();

    for path in &paths {
        if let Ok(meta) = fs::metadata(path) {
            total_bytes = total_bytes.saturating_add(meta.len());
        }
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            file_names.push(name.to_string());
        }
        if let Ok(content) = fs::read_to_string(path) {
            for line in content.lines() {
                if let Some(entry) = parse_jsonl_line(line) {
                    entries.push(entry);
                }
            }
        }
    }

    if entries.len() > max_entries {
        let start = entries.len() - max_entries;
        entries.drain(0..start);
    }
    // Más recientes arriba para la grilla
    entries.reverse();

    LogReadResult {
        entries,
        log_dir: log_dir.to_string_lossy().to_string(),
        total_bytes,
        files: file_names,
    }
}

pub fn clear_logs_in_dir(log_dir: &Path) -> Result<(), String> {
    for path in collect_log_files(log_dir) {
        // Truncar el archivo activo evita romper descriptores abiertos por tauri-plugin-log
        if path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n == LOG_FILE_NAME)
        {
            fs::write(&path, "").map_err(|e| format!("No se pudo limpiar {}: {e}", path.display()))?;
        } else {
            let _ = fs::remove_file(&path);
        }
    }
    Ok(())
}
