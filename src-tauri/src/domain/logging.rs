use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

pub const MIN_LOG_FILE_SIZE_MB: u32 = 1;
pub const MAX_LOG_FILE_SIZE_MB: u32 = 100;
pub const DEFAULT_LOG_FILE_SIZE_MB: u32 = 5;

pub const MIN_LOG_FILES: u32 = 1;
pub const MAX_LOG_FILES: u32 = 20;
pub const DEFAULT_LOG_FILES: u32 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Error,
    Warn,
    Info,
    Debug,
    Trace,
}

impl Default for LogLevel {
    fn default() -> Self {
        if cfg!(debug_assertions) {
            Self::Debug
        } else {
            Self::Info
        }
    }
}

impl LogLevel {
    pub fn to_level_filter(self) -> log::LevelFilter {
        match self {
            Self::Error => log::LevelFilter::Error,
            Self::Warn => log::LevelFilter::Warn,
            Self::Info => log::LevelFilter::Info,
            Self::Debug => log::LevelFilter::Debug,
            Self::Trace => log::LevelFilter::Trace,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogConfig {
    #[serde(default)]
    pub level: LogLevel,
    #[serde(default = "default_max_file_size_mb")]
    pub max_file_size_mb: u32,
    #[serde(default = "default_max_files")]
    pub max_files: u32,
}

fn default_max_file_size_mb() -> u32 {
    DEFAULT_LOG_FILE_SIZE_MB
}

fn default_max_files() -> u32 {
    DEFAULT_LOG_FILES
}

impl Default for LogConfig {
    fn default() -> Self {
        Self {
            level: LogLevel::default(),
            max_file_size_mb: DEFAULT_LOG_FILE_SIZE_MB,
            max_files: DEFAULT_LOG_FILES,
        }
    }
}

impl LogConfig {
    pub fn sanitized(mut self) -> Self {
        self.max_file_size_mb = self
            .max_file_size_mb
            .clamp(MIN_LOG_FILE_SIZE_MB, MAX_LOG_FILE_SIZE_MB);
        self.max_files = self.max_files.clamp(MIN_LOG_FILES, MAX_LOG_FILES);
        self
    }

    pub fn max_file_size_bytes(&self) -> u128 {
        (self.max_file_size_mb as u128) * 1024 * 1024
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub ts: String,
    pub level: String,
    pub target: String,
    pub msg: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogReadResult {
    pub entries: Vec<LogEntry>,
    pub log_dir: String,
    pub total_bytes: u64,
    pub files: Vec<String>,
}

/// Formatea un `SystemTime` como ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SS.sssZ`) sin dependencias externas.
pub fn format_utc_timestamp(now: SystemTime) -> String {
    let dur = now.duration_since(UNIX_EPOCH).unwrap_or_default();
    let total_secs = dur.as_secs();
    let millis = dur.subsec_millis();

    let days = (total_secs / 86_400) as i64;
    let secs_of_day = total_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let min = (secs_of_day % 3_600) / 60;
    let sec = secs_of_day % 60;

    // Algoritmo de Howard Hinnant para convertir días desde 1970-01-01 a (año, mes, día)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}.{millis:03}Z")
}

/// Serializa un registro de log en una única línea JSONL.
pub fn format_jsonl_record(ts: &str, level: &str, target: &str, msg: &str) -> String {
    serde_json::json!({
        "ts": ts,
        "level": level,
        "target": target,
        "msg": msg,
    })
    .to_string()
}

/// Parsea una línea JSONL en `LogEntry`. Si no es JSON válido pero no está vacía,
/// la preserva como entrada `INFO` para no perder líneas heredadas.
pub fn parse_jsonl_line(line: &str) -> Option<LogEntry> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(entry) = serde_json::from_str::<LogEntry>(trimmed) {
        return Some(entry);
    }
    Some(LogEntry {
        ts: String::new(),
        level: "INFO".to_string(),
        target: "raw".to_string(),
        msg: trimmed.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn sanitize_clamps_bounds() {
        let cfg = LogConfig {
            level: LogLevel::Warn,
            max_file_size_mb: 0,
            max_files: 999,
        }
        .sanitized();
        assert_eq!(cfg.max_file_size_mb, MIN_LOG_FILE_SIZE_MB);
        assert_eq!(cfg.max_files, MAX_LOG_FILES);
        assert_eq!(cfg.level, LogLevel::Warn);
    }

    #[test]
    fn format_and_parse_jsonl_roundtrip() {
        let ts = format_utc_timestamp(UNIX_EPOCH + Duration::from_millis(1_700_000_000_123));
        assert_eq!(ts, "2023-11-14T22:13:20.123Z");

        let line = format_jsonl_record(&ts, "ERROR", "synapsers::file_ops", "line1\nline2");
        assert!(!line.contains('\n'));
        let parsed = parse_jsonl_line(&line).expect("debe parsear JSONL");
        assert_eq!(parsed.ts, ts);
        assert_eq!(parsed.level, "ERROR");
        assert_eq!(parsed.target, "synapsers::file_ops");
        assert_eq!(parsed.msg, "line1\nline2");
    }

    #[test]
    fn parse_empty_line_returns_none() {
        assert!(parse_jsonl_line("   \n").is_none());
    }
}
