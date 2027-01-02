//! Reglas de archivos ignorados de una bóveda: las de serie, `.synapse/ignore.json` y `.gitignore`.
use std::path::{Path, PathBuf};

use crate::domain::config::config::IgnoredConfig;
use crate::domain::config::vault_ignore::{VaultIgnoreConfig, VaultIgnoreMatcher};

pub fn default_ignored_config() -> &'static IgnoredConfig {
    static CONFIG: std::sync::OnceLock<IgnoredConfig> = std::sync::OnceLock::new();
    CONFIG.get_or_init(|| crate::domain::config::config::AppConfig::default().ignored)
}

/// Ruta de configuración de ignorados por bóveda: `<vault>/.synapse/ignore.json`
pub fn vault_ignore_config_path(vault_path: &Path) -> PathBuf {
    vault_path.join(".synapse").join("ignore.json")
}

/// Carga la configuración de archivos ignorados de una bóveda.
pub fn load_vault_ignore_config(vault_path: &Path) -> VaultIgnoreConfig {
    let path = vault_ignore_config_path(vault_path);
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<VaultIgnoreConfig>(&raw).ok())
        .map(VaultIgnoreConfig::normalized)
        .unwrap_or_default()
}

/// Persiste la configuración de archivos ignorados de una bóveda en `.synapse/ignore.json`.
pub fn save_vault_ignore_config(
    vault_path: &Path,
    config: &VaultIgnoreConfig,
) -> Result<VaultIgnoreConfig, String> {
    let normalized = config.clone().normalized();
    let synapse_dir = vault_path.join(".synapse");
    std::fs::create_dir_all(&synapse_dir)
        .map_err(|e| format!("No se pudo crear .synapse: {}", e))?;
    let path = vault_ignore_config_path(vault_path);
    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("No se pudo serializar ignore.json: {}", e))?;
    std::fs::write(&path, json)
        .map_err(|e| format!("No se pudo escribir ignore.json: {}", e))?;
    Ok(normalized)
}

/// Construye el evaluador de ignorados para una bóveda (reglas por defecto + `ignore.json` + `.gitignore`).
pub fn build_vault_ignore_matcher(vault_path: &Path) -> VaultIgnoreMatcher {
    let config = load_vault_ignore_config(vault_path);
    let gitignore_content = if config.respect_gitignore {
        std::fs::read_to_string(vault_path.join(".gitignore")).ok()
    } else {
        None
    };
    VaultIgnoreMatcher::new(
        default_ignored_config().clone(),
        &config,
        gitignore_content.as_deref(),
    )
}

/// Determines if a directory or file name should be completely ignored (build artifacts, dependencies, etc.)
pub fn is_ignored_dir_or_file(name: &str) -> bool {
    default_ignored_config().is_ignored_dir_or_file(name)
}

/// Determines if a path component or name represents a hidden or temporary file that should be ignored.
pub fn should_ignore_path(rel_path: &Path) -> bool {
    default_ignored_config().should_ignore_path(rel_path)
}
