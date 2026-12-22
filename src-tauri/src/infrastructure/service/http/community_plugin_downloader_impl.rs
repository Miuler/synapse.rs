use crate::application::service::community_plugin_downloader::CommunityPluginDownloader;
use crate::domain::plugin::community_plugin::{
    CommunityPlugin, CommunityPluginInstallResult, PluginUpdateInfo, is_valid_plugin_file,
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

const COMMUNITY_PLUGINS_URL: &str =
    "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json";
const COMMUNITY_PLUGIN_STATS_URL: &str = "https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugin-stats.json";

#[derive(Debug, Deserialize)]
struct PluginStatItem {
    downloads: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct ManifestVersionExtract {
    version: Option<String>,
}

/// Lo que interesa del `manifest.json` de una versión publicada.
#[derive(Debug, Deserialize)]
struct ReleaseManifest {
    id: String,
    version: String,
    #[serde(default)]
    synapse: SynapseManifest,
}

#[derive(Debug, Default, Deserialize)]
struct SynapseManifest {
    #[serde(default)]
    files: Vec<String>,
}

/// Versión publicada en GitHub: sus archivos salen todos de la misma, nunca de una rama.
#[derive(Debug, Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<ReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct ReleaseAsset {
    name: String,
    browser_download_url: String,
    /// `sha256:<hex>`; GitHub no lo da en los archivos subidos antes de junio de 2025.
    digest: Option<String>,
}

/// Comprueba que los bytes son los que GitHub registró al publicar el archivo.
fn verify_digest(name: &str, digest: Option<&str>, bytes: &[u8]) -> Result<(), String> {
    let Some(expected) = digest.and_then(|d| d.strip_prefix("sha256:")) else {
        tracing::warn!("GitHub no da la huella de «{name}»: se instala sin comprobarla");
        return Ok(());
    };
    let actual: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    if actual.eq_ignore_ascii_case(expected) {
        Ok(())
    } else {
        Err(format!("'{name}' does not match the SHA-256 published on GitHub"))
    }
}

fn parse_version_parts(v: &str) -> Vec<u64> {
    let clean = v.trim().trim_start_matches('v').trim_start_matches('V');
    clean
        .split(['.', '-', '+'])
        .filter_map(|s| s.parse::<u64>().ok())
        .collect()
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    let latest_parts = parse_version_parts(latest);
    let current_parts = parse_version_parts(current);

    if latest_parts.is_empty() || current_parts.is_empty() {
        return latest != current && !latest.is_empty();
    }

    let max_len = latest_parts.len().max(current_parts.len());
    for i in 0..max_len {
        let l = latest_parts.get(i).copied().unwrap_or(0);
        let c = current_parts.get(i).copied().unwrap_or(0);
        if l > c {
            return true;
        } else if l < c {
            return false;
        }
    }
    false
}

fn get_disk_cache_path() -> PathBuf {
    std::env::temp_dir().join("synapse_community_plugins_cache.json")
}

/// Los clones comparten cliente HTTP y caché del catálogo.
#[derive(Clone)]
pub struct CommunityPluginDownloaderImpl {
    client: reqwest::Client,
    #[allow(clippy::type_complexity)]
    cache: Arc<RwLock<Option<(Instant, Vec<CommunityPlugin>)>>>,
}

impl Default for CommunityPluginDownloaderImpl {
    fn default() -> Self {
        Self::new()
    }
}

impl CommunityPluginDownloaderImpl {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .user_agent("Synapse-App/0.1.0 (https://github.com/Miuler/synapse.rs)")
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self {
            client,
            cache: Arc::new(RwLock::new(None)),
        }
    }

    /// Descarga y comprueba un archivo de la versión; `None` si no lo incluye.
    async fn release_file(&self, release: &Release, name: &str) -> Result<Option<Vec<u8>>, String> {
        let Some(asset) = release.assets.iter().find(|a| a.name == name) else {
            return Ok(None);
        };
        let failed = |e: reqwest::Error| format!("Could not download '{name}': {e}");
        let bytes = self
            .client
            .get(&asset.browser_download_url)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(failed)?
            .bytes()
            .await
            .map_err(failed)?
            .to_vec();
        verify_digest(name, asset.digest.as_deref(), &bytes)?;
        Ok(Some(bytes))
    }
}

impl CommunityPluginDownloader for CommunityPluginDownloaderImpl {
    fn fetch_community_plugins(
        &self,
        force_refresh: bool,
    ) -> Pin<Box<dyn Future<Output = Result<Vec<CommunityPlugin>, String>> + Send + '_>> {
        let cache_arc = Arc::clone(&self.cache);
        let client = self.client.clone();

        Box::pin(async move {
            let cache_file = get_disk_cache_path();

            // Si no se fuerza recarga, intentar leer de memoria primero
            if !force_refresh {
                if let Ok(guard) = cache_arc.read()
                    && let Some((instant, ref list)) = *guard
                {
                    // Caché en memoria válida por 6 horas
                    if instant.elapsed() < Duration::from_secs(3600 * 6) {
                        return Ok(list.clone());
                    }
                }

                // Fallback a caché en disco persistente
                if cache_file.exists()
                    && let Ok(bytes) = fs::read(&cache_file)
                    && let Ok(cached_plugins) =
                        serde_json::from_slice::<Vec<CommunityPlugin>>(&bytes)
                    && !cached_plugins.is_empty()
                {
                    if let Ok(mut guard) = cache_arc.write() {
                        *guard = Some((Instant::now(), cached_plugins.clone()));
                    }
                    return Ok(cached_plugins);
                }
            }

            // 1. Descargar catálogo de plugins desde GitHub
            let res = client
                .get(COMMUNITY_PLUGINS_URL)
                .send()
                .await
                .map_err(|e| format!("Connection error fetching plugins catalog: {e}"))?;

            if !res.status().is_success() {
                // Si falla la red pero tenemos caché en disco previa, devolverla como salvaguarda
                if cache_file.exists()
                    && let Ok(bytes) = fs::read(&cache_file)
                    && let Ok(cached_plugins) =
                        serde_json::from_slice::<Vec<CommunityPlugin>>(&bytes)
                    && !cached_plugins.is_empty()
                {
                    return Ok(cached_plugins);
                }
                return Err(format!(
                    "Failed GitHub response fetching catalog: HTTP {}",
                    res.status()
                ));
            }

            let mut plugins: Vec<CommunityPlugin> = res
                .json()
                .await
                .map_err(|e| format!("Failed to decode plugins catalog: {e}"))?;

            // 2. Descargar estadísticas de descargas de forma opcional
            if let Ok(stats_res) = client.get(COMMUNITY_PLUGIN_STATS_URL).send().await
                && stats_res.status().is_success()
                && let Ok(stats) = stats_res.json::<HashMap<String, PluginStatItem>>().await
            {
                for p in plugins.iter_mut() {
                    if let Some(st) = stats.get(&p.id) {
                        p.downloads = st.downloads;
                    }
                }
            }

            // Ordenar por popularidad (más descargas primero)
            plugins.sort_by_key(|p| std::cmp::Reverse(p.downloads.unwrap_or(0)));

            // Actualizar caché en memoria
            if let Ok(mut guard) = cache_arc.write() {
                *guard = Some((Instant::now(), plugins.clone()));
            }

            // Actualizar caché en disco
            if let Ok(serialized) = serde_json::to_vec(&plugins) {
                let _ = fs::write(&cache_file, serialized);
            }

            Ok(plugins)
        })
    }

    fn install_plugin<'a>(
        &'a self,
        vault_path: &'a Path,
        plugin_id: &'a str,
        repo: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<CommunityPluginInstallResult, String>> + Send + 'a>>
    {
        Box::pin(async move {
            let failed = |e: reqwest::Error| format!("Could not read the latest release of {repo}: {e}");
            let release: Release = self
                .client
                .get(format!("https://api.github.com/repos/{repo}/releases/latest"))
                .send()
                .await
                .and_then(reqwest::Response::error_for_status)
                .map_err(failed)?
                .json()
                .await
                .map_err(failed)?;
            let missing = |name: &str| format!("Release {} of {repo} has no '{name}'", release.tag_name);

            // Todo se descarga y comprueba antes de tocar lo instalado
            let manifest_bytes = self
                .release_file(&release, "manifest.json")
                .await?
                .ok_or_else(|| missing("manifest.json"))?;
            let manifest: ReleaseManifest = serde_json::from_slice(&manifest_bytes)
                .map_err(|e| format!("Invalid manifest.json in {repo}: {e}"))?;
            if manifest.id != plugin_id {
                return Err(format!("{repo} publishes the plugin '{}', not '{plugin_id}'", manifest.id));
            }
            let main = self
                .release_file(&release, "main.js")
                .await?
                .ok_or_else(|| missing("main.js"))?;
            let styles = self.release_file(&release, "styles.css").await?;
            let has_styles = styles.is_some();

            let mut files = vec![("manifest.json".to_string(), manifest_bytes), ("main.js".to_string(), main)];
            files.extend(styles.map(|bytes| ("styles.css".to_string(), bytes)));
            for name in manifest.synapse.files {
                if !is_valid_plugin_file(&name) {
                    return Err(format!("Plugin file not allowed: '{name}'"));
                }
                let bytes = self.release_file(&release, &name).await?.ok_or_else(|| missing(&name))?;
                files.push((name, bytes));
            }

            let target_dir = vault_path.join(".synapse").join("plugins").join(plugin_id);
            fs::create_dir_all(&target_dir).map_err(|e| {
                format!("Could not create plugin directory at '{}': {e}", target_dir.display())
            })?;
            if !has_styles {
                // Los de la versión anterior ya no valen
                let _ = fs::remove_file(target_dir.join("styles.css"));
            }
            for (name, bytes) in files {
                fs::write(target_dir.join(&name), bytes).map_err(|e| format!("Failed to write '{name}' to disk: {e}"))?;
            }

            Ok(CommunityPluginInstallResult {
                id: plugin_id.to_string(),
                version: manifest.version,
                installed_path: target_dir.to_string_lossy().to_string(),
                has_styles,
            })
        })
    }

    fn uninstall_plugin<'a>(
        &'a self,
        vault_path: &'a Path,
        plugin_id: &'a str,
    ) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            let synapse_plugin_dir = vault_path.join(".synapse").join("plugins").join(plugin_id);
            if !synapse_plugin_dir.exists() {
                return Err(format!(
                    "Plugin '{plugin_id}' not found in .synapse/plugins"
                ));
            }

            fs::remove_dir_all(&synapse_plugin_dir).map_err(|e| {
                format!(
                    "Failed to delete plugin from '{}': {e}",
                    synapse_plugin_dir.display()
                )
            })?;

            Ok(())
        })
    }

    fn check_plugin_updates<'a>(
        &'a self,
        plugins: &'a [(String, String, String)],
    ) -> Pin<Box<dyn Future<Output = Result<Vec<PluginUpdateInfo>, String>> + Send + 'a>> {
        Box::pin(async move {
            let mut results = Vec::new();

            for (id, current_version, repo) in plugins {
                let manifest_urls = [
                    // La misma versión que se instalaría
                    format!("https://github.com/{repo}/releases/latest/download/manifest.json"),
                    format!("https://raw.githubusercontent.com/{repo}/HEAD/manifest.json"),
                    format!("https://raw.githubusercontent.com/{repo}/master/manifest.json"),
                    format!("https://raw.githubusercontent.com/{repo}/main/manifest.json"),
                ];

                let mut latest_version = current_version.clone();
                for url in &manifest_urls {
                    if let Ok(res) = self
                        .client
                        .get(url)
                        .timeout(Duration::from_secs(6))
                        .send()
                        .await
                        && res.status().is_success()
                        && let Ok(parsed) = res.json::<ManifestVersionExtract>().await
                        && let Some(v) = parsed.version
                    {
                        latest_version = v;
                        break;
                    }
                }

                let has_update = is_newer_version(&latest_version, current_version);
                results.push(PluginUpdateInfo {
                    id: id.clone(),
                    current_version: current_version.clone(),
                    latest_version,
                    has_update,
                    repo: repo.clone(),
                });
            }

            Ok(results)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_files_that_do_not_match_the_published_digest() {
        // sha256("hola")
        let digest = "sha256:b221d9dbb083a7f33428d7c2a3c3198ae925614d70210e28716ccaa7cd4ddb79";
        assert!(verify_digest("main.js", Some(digest), b"hola").is_ok());
        assert!(verify_digest("main.js", Some(digest), b"otra cosa").is_err());
        assert!(verify_digest("main.js", None, b"hola").is_ok());
    }

    /// Descarga de verdad: `cargo test --lib -- --ignored installs_from_github`
    #[tokio::test]
    #[ignore = "usa la red"]
    async fn installs_from_github() {
        let vault = tempfile::tempdir().unwrap();
        let result = CommunityPluginDownloaderImpl::new()
            .install_plugin(vault.path(), "obsidian-excalidraw-plugin", "zsviczian/obsidian-excalidraw-plugin")
            .await
            .unwrap();
        assert!(result.has_styles);
        assert!(vault.path().join(".synapse/plugins/obsidian-excalidraw-plugin/main.js").is_file());
    }

    #[test]
    fn test_is_newer_version_comparisons() {
        assert!(is_newer_version("1.2.0", "1.1.9"));
        assert!(is_newer_version("2.0.0", "1.99.99"));
        assert!(is_newer_version("1.10.0", "1.9.0"));
        assert!(is_newer_version("v1.2.3", "1.2.2"));
        assert!(is_newer_version("1.2.3-beta.2", "1.2.2"));

        assert!(!is_newer_version("1.2.0", "1.2.0"));
        assert!(!is_newer_version("1.1.9", "1.2.0"));
        assert!(!is_newer_version("0.9.0", "1.0.0"));
    }
}
