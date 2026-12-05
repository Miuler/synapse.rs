//! Almacén único de permisos entre bóvedas en `<vault>/.synapse/vault-access.json`:
//! lectura (`consult`), escritura (`write`), conversación entre agentes (`peer`) e hilos (`peer_threads`).
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct VaultAccess {
    #[serde(default)]
    pub consult: BTreeMap<String, bool>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub write: BTreeMap<String, bool>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub peer: BTreeMap<String, bool>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub peer_threads: BTreeMap<String, String>,
}

pub fn vault_access_path(vault: &Path) -> PathBuf {
    vault.join(".synapse").join("vault-access.json")
}

pub fn read_vault_access(vault: &Path) -> VaultAccess {
    std::fs::read_to_string(vault_access_path(vault))
        .ok()
        .and_then(|s| serde_json::from_str::<VaultAccess>(&s).ok())
        .unwrap_or_default()
}

pub fn write_vault_access(vault: &Path, access: &VaultAccess) {
    let path = vault_access_path(vault);
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(text) = serde_json::to_string_pretty(access) {
        let _ = std::fs::write(path, text);
    }
}
