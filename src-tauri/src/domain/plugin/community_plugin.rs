use serde::{Deserialize, Serialize};

/// Representa un plugin comunitario publicado en el directorio oficial de Obsidian.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CommunityPlugin {
    pub id: String,
    pub name: String,
    pub author: String,
    pub description: String,
    pub repo: String,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub downloads: Option<u64>,
}

/// Resultado tras la instalación o actualización exitosa de un plugin comunitario.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CommunityPluginInstallResult {
    pub id: String,
    pub version: String,
    pub installed_path: String,
    pub has_styles: bool,
}

/// Información sobre un plugin instalado detectado en el disco de la bóveda.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InstalledPluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    pub dir: String,
    pub has_styles: bool,
    #[serde(default)]
    pub repo: Option<String>,
}

/// Información sobre actualización disponible para un plugin instalado.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PluginUpdateInfo {
    pub id: String,
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub repo: String,
}

/// Listado de archivos y subdirectorios en una ruta física de la bóveda.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultDirectoryList {
    pub files: Vec<String>,
    pub folders: Vec<String>,
}

/// Un nombre que no puede salir de su carpeta: letras, cifras, `-`, `_` y `.` (sin empezar por punto).
fn is_plain_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// El id de un plugin es también el nombre de su carpeta.
pub fn is_valid_plugin_id(id: &str) -> bool {
    is_plain_name(id)
}

/// `propietario/repositorio` de GitHub.
pub fn is_valid_plugin_repo(repo: &str) -> bool {
    repo.split_once('/')
        .is_some_and(|(owner, name)| is_plain_name(owner) && is_plain_name(name))
}

/// Archivo extra que un plugin puede declarar en `synapse.files`: solo `.wasm`, junto a `main.js`.
pub fn is_valid_plugin_file(name: &str) -> bool {
    is_plain_name(name) && name.ends_with(".wasm")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_names_cannot_leave_their_folder() {
        assert!(is_valid_plugin_id("obsidian-excalidraw-plugin"));
        for id in ["", "..", ".git", "../x", "a/b", "a\\b", "C:"] {
            assert!(!is_valid_plugin_id(id), "{id}");
        }
        assert!(is_valid_plugin_repo("zsviczian/obsidian-excalidraw-plugin"));
        for repo in ["repo", "a/b/c", "a/..", "a/b?x=1", "/b"] {
            assert!(!is_valid_plugin_repo(repo), "{repo}");
        }
        assert!(is_valid_plugin_file("backend.wasm"));
        for file in ["main.js", "../backend.wasm", ".wasm"] {
            assert!(!is_valid_plugin_file(file), "{file}");
        }
    }
}
