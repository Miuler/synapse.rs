use compact_str::CompactString;
use dashmap::{DashMap, DashSet};
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use nucleo::{Nucleo, Utf32String};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant, SystemTime};

use crate::domain::note::note::Note;
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::infrastructure::navigation::engine::VaultChangeListener;
use crate::infrastructure::navigation::matcher::populate_nucleo_from_dashmap;
use crate::infrastructure::navigation::model::{NoteId, NoteMeta, NoteSyncState};
use crate::infrastructure::repository::pulldown_cmark::note_text_extractor_impl::NoteTextExtractorImpl;
use std::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultFsChangeEvent {
    pub paths: Vec<String>,
    pub deleted: Vec<String>,
    /// Creados o modificados que no se indexan: carpetas (acaban en `/`) y, solo si el explorador
    /// los muestra, archivos no soportados.
    #[serde(default)]
    pub untracked: Vec<String>,
    /// Borrados que no estaban en el índice.
    #[serde(default)]
    pub untracked_deleted: Vec<String>,
}

pub type ChangeCallback = Arc<dyn Fn(VaultFsChangeEvent) + Send + Sync>;

#[derive(Debug)]
pub struct ParsedFileMeta {
    pub compact_path: CompactString,
    pub compact_title: CompactString,
    pub tags: Vec<CompactString>,
    pub mtime_nanos: u128,
    pub size_bytes: u64,
    pub created_nanos: Option<u128>,
    /// Imagen (PNG/SVG) con un diagrama de draw.io dentro.
    pub is_drawio: bool,
}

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

/// Processes a batch of filesystem paths using Rayon for concurrent metadata parsing and index updates.
#[allow(clippy::too_many_arguments)]
/// Desde este tamaño, al terminar el lote se devuelve al sistema la memoria liberada.
const LARGE_BATCH_PATHS: usize = 200;

#[allow(clippy::too_many_arguments)]
pub fn process_paths_batch(
    vault_path: &Path,
    file_types: &SupportedFileTypes,
    notes: &Arc<DashMap<NoteId, NoteMeta>>,
    path_index: &Arc<DashMap<CompactString, NoteId>>,
    folders: &Arc<DashSet<CompactString>>,
    nucleo: &Arc<Mutex<Nucleo<NoteId>>>,
    dirty_flag: &Arc<AtomicBool>,
    last_mutation: &Arc<Mutex<Instant>>,
    next_id: &Arc<AtomicU32>,
    on_change: &Arc<Mutex<Option<ChangeCallback>>>,
    observers: &Arc<RwLock<Vec<VaultChangeListener>>>,
    show_unsupported: &AtomicBool,
    paths: Vec<PathBuf>,
) {
    if paths.is_empty() {
        return;
    }
    let large_batch = paths.len() >= LARGE_BATCH_PATHS;
    let ignore_matcher = build_vault_ignore_matcher(vault_path);
    let show_unsupported = show_unsupported.load(Ordering::Relaxed);

    let mut existing_paths = HashSet::new();
    let mut deleted_paths = HashSet::new();
    let mut untracked = Vec::new();
    let mut untracked_deleted = Vec::new();

    for abs_path in paths {
        let Ok(rel_path) = abs_path.strip_prefix(vault_path) else {
            continue;
        };

        if ignore_matcher.should_ignore(rel_path, abs_path.is_dir()) {
            continue;
        }

        if abs_path.exists() {
            if abs_path.is_dir() {
                let rel_str = rel_path
                    .to_string_lossy()
                    .replace('\\', "/")
                    .trim_matches('/')
                    .to_string();
                if !rel_str.is_empty() {
                    folders.insert(CompactString::new(&rel_str));
                    untracked.push(format!("{rel_str}/"));
                }
                // Check if this directory is already known in our index.
                // If it already has notes indexed under this directory prefix, DO NOT re-walk it.
                // This completely prevents infinite inotify IN_OPEN feedback loops on existing directories!
                let dir_prefix = if rel_str.is_empty() {
                    String::new()
                } else {
                    format!("{}/", rel_str.trim_end_matches('/'))
                };

                let is_already_known = !dir_prefix.is_empty()
                    && notes
                        .iter()
                        .any(|item| item.value().path.starts_with(&dir_prefix));

                if !is_already_known && !rel_str.is_empty() {
                    for entry_res in jwalk::WalkDir::new(abs_path)
                        .skip_hidden(true)
                        .process_read_dir(|depth, _path, _state, children| {
                            if depth.is_none() {
                                return;
                            }
                            children.retain(|entry_res| {
                                entry_res
                                    .as_ref()
                                    .map(|e| {
                                        let name = e.file_name.to_string_lossy();
                                        !is_ignored_dir_or_file(&name)
                                    })
                                    .unwrap_or(false)
                            });
                        })
                    {
                        if let Ok(entry) = entry_res
                            && entry.file_type.is_file() {
                                let entry_path = entry.path();
                                if let Ok(sub_rel) = entry_path.strip_prefix(vault_path)
                                    && !should_ignore_path(sub_rel)
                                        && let Some(name) =
                                            entry_path.file_name().and_then(|s| s.to_str())
                                            && file_types.is_supported_file(name) {
                                                existing_paths.insert(entry_path);
                                            }
                            }
                    }
                }
            } else if abs_path.is_file() {
                let supported = abs_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|name| file_types.is_supported_file(name));
                if supported {
                    existing_paths.insert(abs_path.clone());
                } else if show_unsupported {
                    untracked.push(rel_path.to_string_lossy().replace('\\', "/"));
                }
            }
        } else {
            // Path does not exist on disk: either a deleted file or a deleted directory
            let rel_str = rel_path.to_string_lossy().replace('\\', "/");
            let compact_del = CompactString::new(&rel_str);
            // Only consider it a deleted path if it was actually tracked in path_index
            // or is a directory prefix of tracked notes / folders.
            if path_index.contains_key(&compact_del) {
                deleted_paths.insert(rel_str);
            } else if folders.contains(&compact_del) {
                folders.remove(&compact_del);
                untracked_deleted.push(rel_str.clone());
                deleted_paths.insert(rel_str);
            } else {
                let dir_prefix = format!("{}/", rel_str);
                let is_tracked_dir = notes
                    .iter()
                    .any(|item| item.value().path.starts_with(&dir_prefix));
                if is_tracked_dir {
                    deleted_paths.insert(rel_str);
                } else if show_unsupported {
                    untracked_deleted.push(rel_str);
                }
            }
        }
    }

    let existing_vec: Vec<PathBuf> = existing_paths.into_iter().collect();

    // Concurrently parse metadata and markdown titles using rayon thread pool
    let parsed_items: Vec<ParsedFileMeta> = existing_vec
        .into_par_iter()
        .filter_map(|abs_path| {
            let meta = std::fs::metadata(&abs_path).ok()?;
            if !meta.is_file() {
                return None;
            }

            let rel_path_buf = abs_path.strip_prefix(vault_path).ok()?;
            let rel_str = rel_path_buf.to_string_lossy().replace('\\', "/");
            let compact_path = CompactString::new(&rel_str);

            let size_bytes = meta.len();
            let mtime_nanos = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let created_nanos = meta
                .created()
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos());

            // Avoid redundant disk read/parse if mtime and size are identical
            if let Some(id_ref) = path_index.get(&compact_path) {
                let id = *id_ref.value();
                drop(id_ref);
                if let Some(existing) = notes.get(&id)
                    && existing.mtime_nanos == mtime_nanos && existing.size_bytes == size_bytes {
                        return None;
                    }
            }

            let file_stem = abs_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Untitled");

            let is_markdown = abs_path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
                .unwrap_or(false);

            let (title, tags) = if is_markdown {
                let content = std::fs::read_to_string(&abs_path).unwrap_or_default();
                let t = Note::title_from_content(&content, file_stem);
                let raw_tags = crate::domain::graph::tag::Tag::extract_all(&content, &NoteTextExtractorImpl);
                let compact_tags: Vec<CompactString> =
                    raw_tags.into_iter().map(CompactString::new).collect();
                (t, compact_tags)
            } else {
                (
                    abs_path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or(file_stem)
                        .to_string(),
                    Vec::new(),
                )
            };

            Some(ParsedFileMeta {
                compact_path,
                compact_title: CompactString::new(title),
                tags,
                mtime_nanos,
                size_bytes,
                created_nanos,
                is_drawio: crate::infrastructure::search::drawio_extractor::file_has_drawio(&abs_path),
            })
        })
        .collect();

    let mut modified_or_added = false;
    let injector = nucleo.lock().ok().map(|n| n.injector());

    for item in &parsed_items {
        if let Some(id_ref) = path_index.get(&item.compact_path) {
            let existing_id = *id_ref.value();
            drop(id_ref);

            let (
                prev_last_opened,
                prev_is_open,
                prev_tab_order,
                prev_is_active,
                prev_view_mode,
                prev_sync_state,
            ) = if let Some(existing) = notes.get(&existing_id) {
                (
                    existing.last_opened_nanos,
                    existing.is_open,
                    existing.tab_order,
                    existing.is_active_tab,
                    existing.view_mode.clone(),
                    existing.sync_state,
                )
            } else {
                (None, false, None, false, None, NoteSyncState::Local)
            };

            let updated_meta = NoteMeta {
                id: existing_id,
                path: item.compact_path.clone(),
                title: item.compact_title.clone(),
                tags: item.tags.clone(),
                mtime_nanos: item.mtime_nanos,
                size_bytes: item.size_bytes,
                created_nanos: item.created_nanos,
                last_opened_nanos: prev_last_opened,
                is_open: prev_is_open,
                tab_order: prev_tab_order,
                is_active_tab: prev_is_active,
                view_mode: prev_view_mode,
                sync_state: prev_sync_state,
                is_drawio: item.is_drawio,
            };

            notes.insert(existing_id, updated_meta);
            modified_or_added = true;

            if let Some(ref inj) = injector {
                let compact_title = item.compact_title.clone();
                let compact_path = item.compact_path.clone();
                let tags = item.tags.clone();
                inj.push(existing_id, move |_target, cols| {
                    let tags_len: usize = tags.iter().map(|t| t.len() + 2).sum();
                    let mut s = String::with_capacity(
                        compact_title.len() + 1 + compact_path.len() + tags_len,
                    );
                    s.push_str(compact_title.as_str());
                    if compact_title.as_str() != compact_path.as_str() {
                        s.push(' ');
                        s.push_str(compact_path.as_str());
                    }
                    for tag in &tags {
                        s.push(' ');
                        s.push('#');
                        s.push_str(tag.as_str());
                        s.push(' ');
                        s.push_str(tag.as_str());
                    }
                    cols[0] = Utf32String::from(s.as_str());
                });
            }
        } else {
            let new_id = next_id.fetch_add(1, Ordering::Relaxed);
            let new_meta = NoteMeta {
                id: new_id,
                path: item.compact_path.clone(),
                title: item.compact_title.clone(),
                tags: item.tags.clone(),
                mtime_nanos: item.mtime_nanos,
                size_bytes: item.size_bytes,
                created_nanos: item.created_nanos,
                last_opened_nanos: None,
                is_open: false,
                tab_order: None,
                is_active_tab: false,
                view_mode: Some(CompactString::new("reading")),
                sync_state: NoteSyncState::Local,
                is_drawio: item.is_drawio,
            };

            path_index.insert(item.compact_path.clone(), new_id);
            notes.insert(new_id, new_meta);
            modified_or_added = true;

            if let Some(ref inj) = injector {
                let compact_title = item.compact_title.clone();
                let compact_path = item.compact_path.clone();
                let tags = item.tags.clone();
                inj.push(new_id, move |_target, cols| {
                    let tags_len: usize = tags.iter().map(|t| t.len() + 2).sum();
                    let mut s = String::with_capacity(
                        compact_title.len() + 1 + compact_path.len() + tags_len,
                    );
                    s.push_str(compact_title.as_str());
                    if compact_title.as_str() != compact_path.as_str() {
                        s.push(' ');
                        s.push_str(compact_path.as_str());
                    }
                    for tag in &tags {
                        s.push(' ');
                        s.push('#');
                        s.push_str(tag.as_str());
                        s.push(' ');
                        s.push_str(tag.as_str());
                    }
                    cols[0] = Utf32String::from(s.as_str());
                });
            }
        }
    }

    let mut deleted_ids = Vec::new();
    for del_path in &deleted_paths {
        let compact_del = CompactString::new(del_path);
        if let Some(id_ref) = path_index.get(&compact_del) {
            deleted_ids.push(*id_ref.value());
        }

        // Also check if del_path is a directory prefix
        let dir_prefix = format!("{}/", del_path);
        for item in notes.iter() {
            if item.value().path.starts_with(&dir_prefix) {
                deleted_ids.push(*item.key());
            }
        }
    }

    if !deleted_ids.is_empty() {
        for id in &deleted_ids {
            if let Some((_, removed)) = notes.remove(id) {
                path_index.remove(&removed.path);
            }
        }

        if let Ok(mut nucleo_lock) = nucleo.lock() {
            nucleo_lock.restart(false);
            populate_nucleo_from_dashmap(notes, &mut nucleo_lock);
        }
    }

    if modified_or_added || !deleted_ids.is_empty() {
        if let Ok(mut t) = last_mutation.lock() {
            *t = Instant::now();
        }
        dirty_flag.store(true, Ordering::Release);

        let modified_paths: Vec<String> = parsed_items
            .into_iter()
            .map(|p| p.compact_path.to_string())
            .collect();
        let deleted_paths_list: Vec<String> = deleted_paths.into_iter().collect();

        if let Ok(guard) = on_change.lock()
            && let Some(ref cb) = *guard {
                cb(VaultFsChangeEvent {
                    paths: modified_paths.clone(),
                    deleted: deleted_paths_list.clone(),
                    untracked,
                    untracked_deleted,
                });
            }

        if (!modified_paths.is_empty() || !deleted_paths_list.is_empty())
            && let Ok(lock) = observers.read() {
                for listener in lock.iter() {
                    listener(modified_paths.clone(), deleted_paths_list.clone());
                }
            }
    } else if (!untracked.is_empty() || !untracked_deleted.is_empty())
        && let Ok(guard) = on_change.lock()
        && let Some(ref cb) = *guard
    {
        // El índice no cambia, pero el explorador puede estar mostrando esas carpetas
        cb(VaultFsChangeEvent {
            paths: Vec::new(),
            deleted: Vec::new(),
            untracked,
            untracked_deleted,
        });
    }

    // Los lotes grandes (p. ej. el escaneo inicial) reservan mucha memoria temporal.
    if large_batch {
        crate::infrastructure::config::memory::release_freed_memory();
    }
}

/// Filesystem watcher backed by native reactive OS notifications (notify v6+)
/// with in-memory coalescing/debouncing and Rayon thread pool for concurrent metadata parsing.
pub struct VaultFsWatcher {
    watcher: Option<RecommendedWatcher>,
    worker_handle: Option<std::thread::JoinHandle<()>>,
}

impl VaultFsWatcher {
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        vault_path: PathBuf,
        debounce_duration: Duration,
        notes: Arc<DashMap<NoteId, NoteMeta>>,
        path_index: Arc<DashMap<CompactString, NoteId>>,
        folders: Arc<DashSet<CompactString>>,
        nucleo: Arc<Mutex<Nucleo<NoteId>>>,
        dirty_flag: Arc<AtomicBool>,
        last_mutation: Arc<Mutex<Instant>>,
        next_id: Arc<AtomicU32>,
        file_types: SupportedFileTypes,
        shutdown_flag: Arc<AtomicBool>,
        on_change: Arc<Mutex<Option<ChangeCallback>>>,
        observers: Arc<RwLock<Vec<VaultChangeListener>>>,
        show_unsupported: Arc<AtomicBool>,
    ) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let (tx, rx) = mpsc::channel::<PathBuf>();
        let filter_vault_path = vault_path.clone();

        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| match res {
                Ok(event) => {
                    // Strictly ignore access/read/open/close-nowrite events
                    match event.kind {
                        EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => {}
                        _ => return,
                    }

                    for path in event.paths {
                        if let Ok(rel) = path.strip_prefix(&filter_vault_path)
                            && !should_ignore_path(rel) {
                                let _ = tx.send(path);
                            }
                    }
                }
                Err(err) => {
                    eprintln!("[VaultFsWatcher] notify error: {:?}", err);
                }
            },
            Config::default(),
        )?;

        watcher.watch(&vault_path, RecursiveMode::Recursive)?;

        // Immediately unwatch all ignored directory trees (.git, .obsidian, .synapse, node_modules, target, etc.)
        // so the OS kernel never delivers inotify open/access/modify events for background tool/editor operations.
        let ignored_roots = Arc::new(Mutex::new(Vec::new()));
        let roots_collector = Arc::clone(&ignored_roots);

        for _ in jwalk::WalkDir::new(&vault_path)
            .skip_hidden(false)
            .process_read_dir(move |depth, _path, _state, children| {
                if depth.is_none() {
                    return;
                }
                let mut ignored = Vec::new();
                children.retain(|e| {
                    if let Ok(entry) = e {
                        let name = entry.file_name.to_string_lossy();
                        if is_ignored_dir_or_file(&name) {
                            if entry.file_type.is_dir() {
                                ignored.push(entry.path());
                            }
                            false
                        } else {
                            true
                        }
                    } else {
                        true
                    }
                });
                if !ignored.is_empty()
                    && let Ok(mut lock) = roots_collector.lock() {
                        lock.extend(ignored);
                    }
            })
        {}

        if let Ok(lock) = ignored_roots.lock() {
            for dir in lock.iter() {
                let _ = watcher.unwatch(dir);
            }
        }

        let worker_vault_path = vault_path;
        let worker_shutdown = Arc::clone(&shutdown_flag);
        let worker_on_change = Arc::clone(&on_change);
        let worker_observers = Arc::clone(&observers);

        let worker_handle = std::thread::Builder::new()
            .name("vault-fs-parser".to_string())
            .spawn(move || {
                let mut pending_paths = HashSet::new();

                loop {
                    if worker_shutdown.load(Ordering::Relaxed) {
                        break;
                    }

                    if pending_paths.is_empty() {
                        match rx.recv_timeout(Duration::from_millis(200)) {
                            Ok(path) => {
                                pending_paths.insert(path);
                            }
                            Err(mpsc::RecvTimeoutError::Timeout) => {
                                continue;
                            }
                            Err(mpsc::RecvTimeoutError::Disconnected) => {
                                break;
                            }
                        }
                    }

                    // Coalesce events within the debounce window
                    let deadline = Instant::now() + debounce_duration;
                    while let Some(time_left) = deadline.checked_duration_since(Instant::now()) {
                        if time_left.is_zero() {
                            break;
                        }
                        match rx.recv_timeout(time_left) {
                            Ok(path) => {
                                pending_paths.insert(path);
                            }
                            Err(mpsc::RecvTimeoutError::Timeout) => {
                                break;
                            }
                            Err(mpsc::RecvTimeoutError::Disconnected) => {
                                break;
                            }
                        }
                    }

                    if !pending_paths.is_empty() {
                        let paths_to_process: Vec<PathBuf> = pending_paths.drain().collect();
                        process_paths_batch(
                            &worker_vault_path,
                            &file_types,
                            &notes,
                            &path_index,
                            &folders,
                            &nucleo,
                            &dirty_flag,
                            &last_mutation,
                            &next_id,
                            &worker_on_change,
                            &worker_observers,
                            &show_unsupported,
                            paths_to_process,
                        );
                    }
                }
            })?;

        Ok(Self {
            watcher: Some(watcher),
            worker_handle: Some(worker_handle),
        })
    }

    pub fn stop(&mut self) {
        self.watcher.take();
        if let Some(handle) = self.worker_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for VaultFsWatcher {
    fn drop(&mut self) {
        self.stop();
    }
}
