use crate::domain::note::note::Note;
use crate::domain::workspace::workspace_session::{
    OpenTabDto, VaultUiState, WorkspaceOpenTabsState,
};
use compact_str::CompactString;
use dashmap::{DashMap, DashSet};
use nucleo::{Config, Nucleo, Utf32String};
use serde::Serialize;
use serde::ser::{SerializeSeq, Serializer};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use super::matcher::populate_nucleo_from_dashmap;
use super::model::{
    NoteId, NoteMeta, NoteSyncState, VaultFileDto, VaultFileRef, VaultFileStatDto, VaultFileStatRef,
};
use super::storage;
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::infrastructure::entrypoint::subscriber::vault_watcher::VaultFsWatcher;
use crate::infrastructure::repository::pulldown_cmark::note_text_extractor_impl::NoteTextExtractorImpl;

/// Statistics reported during reconciliation.
/// Recibe las rutas añadidas/modificadas y las eliminadas de la bóveda.
pub type VaultChangeListener = Arc<dyn Fn(Vec<String>, Vec<String>) + Send + Sync>;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReconciliationStats {
    pub scanned: usize,
    pub unchanged: usize,
    pub added: usize,
    pub modified: usize,
    pub deleted: usize,
}

/// Navigation and fast in-memory indexing engine with cold cache hydration.
pub struct NavigationEngine {
    pub vault_path: PathBuf,
    pub cache_path: PathBuf,
    pub notes: Arc<DashMap<NoteId, NoteMeta>>,
    pub path_index: Arc<DashMap<CompactString, NoteId>>,
    links: super::links::LinkIndex,
    pub nucleo: Arc<Mutex<Nucleo<NoteId>>>,
    pub dirty_flag: Arc<AtomicBool>,
    pub next_id: Arc<AtomicU32>,
    pub last_mutation: Arc<Mutex<Instant>>,
    pub shutdown_flag: Arc<AtomicBool>,
    pub file_types: SupportedFileTypes,
    pub sidebar_width: Arc<AtomicU32>,
    pub folders: Arc<DashSet<CompactString>>,
    pub expanded_folders: Arc<DashMap<CompactString, bool>>,
    pub locked_files: Arc<DashMap<CompactString, bool>>,
    pub diff_visual_mode: Arc<RwLock<Option<String>>>,
    pub diff_text_mode: Arc<RwLock<Option<String>>>,
    pub fs_watcher: Arc<Mutex<Option<VaultFsWatcher>>>,
    pub on_fs_change: Arc<
        Mutex<Option<crate::infrastructure::entrypoint::subscriber::vault_watcher::ChangeCallback>>,
    >,
    pub change_listeners: Arc<RwLock<Vec<VaultChangeListener>>>,
    /// El explorador muestra los archivos no soportados: el vigilante también avisa de ellos.
    pub show_unsupported: Arc<AtomicBool>,
}

/// El cálculo de posiciones crece con el cuadrado de los nodos (20.000 tardan 3,5 s): por encima de
/// esto las calcula solo la ventana
const MAX_LAYOUT_NODES: usize = 10_000;

/// Ordena los nodos (vienen de un `HashSet`) para que el grafo salga igual cada vez que se abre y
/// da a los enlazados su posición de partida.
fn place_global_graph(
    nodes: &mut [crate::domain::graph::graph::GraphNode],
    edges: &[crate::domain::graph::graph::GraphEdge],
) {
    nodes.sort_unstable_by(|a, b| a.id.cmp(&b.id));
    let linked_ids: std::collections::HashSet<&str> = edges
        .iter()
        .flat_map(|e| [e.source.as_str(), e.target.as_str()])
        .collect();
    if linked_ids.len() > MAX_LAYOUT_NODES {
        return;
    }
    let mut linked = Vec::with_capacity(linked_ids.len());
    let mut index = std::collections::HashMap::with_capacity(linked_ids.len());
    for (i, node) in nodes.iter().enumerate() {
        if linked_ids.contains(node.id.as_str()) {
            index.insert(node.id.as_str(), linked.len());
            linked.push(i);
        }
    }
    // El orden de las aristas también viene de un `HashSet` e influye en el resultado
    let mut links: Vec<(usize, usize)> = edges
        .iter()
        .map(|e| (index[e.source.as_str()], index[e.target.as_str()]))
        .collect();
    links.sort_unstable();
    let positions = super::graph_layout::initial_positions(linked.len(), &links);
    for (i, (x, y)) in linked.into_iter().zip(positions) {
        nodes[i].x = Some(x.round() as i32);
        nodes[i].y = Some(y.round() as i32);
    }
}

impl NavigationEngine {
    /// Step 1: Immediate hydration.
    /// Checks if binary cache exists:
    /// - If exists: Deserializes into DashMap and populates nucleo immediately (<10ms).
    /// - If not exists: Initializes empty DashMap and ready for scanning.
    pub fn new(vault_path: PathBuf, cache_path: PathBuf) -> Self {
        Self::with_file_types(vault_path, cache_path, SupportedFileTypes::default())
    }

    pub fn with_file_types(
        vault_path: PathBuf,
        cache_path: PathBuf,
        file_types: SupportedFileTypes,
    ) -> Self {
        // Use all available CPU threads for nucleo fuzzy searching in large vaults
        let nucleo_threads = std::thread::available_parallelism().map(|n| n.get()).ok();
        let mut nucleo_inst = Nucleo::new(Config::DEFAULT, Arc::new(|| {}), nucleo_threads, 1);

        // Caché anterior (`cache.bin`, sin `is_drawio`): se importa una vez para no perder pestañas
        let legacy_path = cache_path.with_file_name("cache.bin");
        let notes_map = if !cache_path.exists() && legacy_path.exists() {
            match storage::load_legacy_cache_from_disk(&legacy_path, &vault_path) {
                Ok(loaded) => {
                    populate_nucleo_from_dashmap(&loaded, &mut nucleo_inst);
                    loaded
                }
                Err(err) => {
                    eprintln!("[NavigationEngine] Warning: no se pudo importar {legacy_path:?}: {err}");
                    DashMap::new()
                }
            }
        } else if cache_path.exists() {
            match storage::load_cache_from_disk(&cache_path) {
                Ok(loaded) => {
                    populate_nucleo_from_dashmap(&loaded, &mut nucleo_inst);
                    loaded
                }
                Err(err) => {
                    eprintln!(
                        "[NavigationEngine] Warning: Failed to load cache from {:?}: {}",
                        cache_path, err
                    );
                    DashMap::new()
                }
            }
        } else {
            DashMap::new()
        };

        let path_index = DashMap::new();
        let folders = DashSet::new();
        let mut max_id = 0u32;
        for item in notes_map.iter() {
            let id = *item.key();
            if id > max_id {
                max_id = id;
            }
            path_index.insert(item.value().path.clone(), id);

            // Pre-poblar carpetas ancestros a partir de las rutas de las notas en RAM
            let p_str = item.value().path.as_str();
            let mut curr = p_str;
            while let Some((parent, _)) = curr.rsplit_once('/') {
                let parent_clean = parent.trim_matches('/');
                if !parent_clean.is_empty() {
                    folders.insert(CompactString::new(parent_clean));
                }
                curr = parent;
            }
        }

        let mut initial_sidebar_width = 240u32;
        let expanded_folders = DashMap::new();
        let locked_files = DashMap::new();
        let mut initial_diff_visual_mode = None;
        let mut initial_diff_text_mode = None;

        if let Some(parent) = cache_path.parent() {
            let workspace_file = parent.join("workspace.json");
            if workspace_file.exists()
                && let Ok(content) = std::fs::read_to_string(&workspace_file)
                    && let Ok(ui_state) = serde_json::from_str::<VaultUiState>(&content) {
                        if let Some(w) = ui_state.sidebar_width {
                            initial_sidebar_width = w;
                        }
                        for folder in ui_state.expanded_folders {
                            expanded_folders.insert(CompactString::new(folder), true);
                        }
                        for file in ui_state.locked_files {
                            locked_files.insert(CompactString::new(file), true);
                        }
                        initial_diff_visual_mode = ui_state.diff_visual_mode;
                        initial_diff_text_mode = ui_state.diff_text_mode;
                    }
        }

        Self {
            vault_path,
            links: super::links::LinkIndex::new(&cache_path),
            cache_path,
            notes: Arc::new(notes_map),
            path_index: Arc::new(path_index),
            nucleo: Arc::new(Mutex::new(nucleo_inst)),
            dirty_flag: Arc::new(AtomicBool::new(false)),
            next_id: Arc::new(AtomicU32::new(max_id + 1)),
            last_mutation: Arc::new(Mutex::new(Instant::now())),
            shutdown_flag: Arc::new(AtomicBool::new(false)),
            file_types,
            sidebar_width: Arc::new(AtomicU32::new(initial_sidebar_width)),
            folders: Arc::new(folders),
            show_unsupported: Arc::new(AtomicBool::new(false)),
            expanded_folders: Arc::new(expanded_folders),
            locked_files: Arc::new(locked_files),
            diff_visual_mode: Arc::new(RwLock::new(initial_diff_visual_mode)),
            diff_text_mode: Arc::new(RwLock::new(initial_diff_text_mode)),
            fs_watcher: Arc::new(Mutex::new(None)),
            on_fs_change: Arc::new(Mutex::new(None)),
            change_listeners: Arc::new(RwLock::new(Vec::new())),
        }
    }

    /// Registra quién recibe los cambios de archivos detectados (p. ej. el caso de uso que
    /// mantiene el índice de búsqueda). Se conecta en el arranque (`infrastructure/config`).
    pub fn register_change_listener(&self, listener: VaultChangeListener) {
        if let Ok(mut lock) = self.change_listeners.write() {
            lock.push(listener);
        }
    }

    /// Entrega a los oyentes las rutas añadidas/modificadas y las eliminadas.
    pub fn notify_change(&self, upserted: Vec<String>, removed: Vec<String>) {
        if let Ok(lock) = self.change_listeners.read() {
            for listener in lock.iter() {
                listener(upserted.clone(), removed.clone());
            }
        }
    }

    /// Sets the callback for filesystem change events (e.g. for emitting Tauri events to frontend).
    pub fn set_on_fs_change(
        &self,
        cb: crate::infrastructure::entrypoint::subscriber::vault_watcher::ChangeCallback,
    ) {
        if let Ok(mut lock) = self.on_fs_change.lock() {
            *lock = Some(cb);
        }
    }

    /// Emits a filesystem change event to the frontend from within the process.
    ///
    /// Needed for changes made by the app itself (copy, paste, etc.): once the engine has
    /// already indexed them, the watcher sees identical mtime/size and skips the notification.
    pub fn emit_fs_change(&self, paths: Vec<String>, deleted: Vec<String>) {
        if paths.is_empty() && deleted.is_empty() {
            return;
        }
        if let Ok(guard) = self.on_fs_change.lock()
            && let Some(ref cb) = *guard {
                cb(crate::infrastructure::entrypoint::subscriber::vault_watcher::VaultFsChangeEvent {
                    paths,
                    deleted,
                    untracked: Vec::new(),
                    untracked_deleted: Vec::new(),
                });
            }
    }

    /// Creates and starts the engine with secondary thread reconciliation and persistence debounce.
    pub fn start(vault_path: PathBuf, cache_path: PathBuf) -> Arc<Self> {
        Self::start_with_file_types(vault_path, cache_path, SupportedFileTypes::default())
    }

    pub fn start_with_file_types(
        vault_path: PathBuf,
        cache_path: PathBuf,
        file_types: SupportedFileTypes,
    ) -> Arc<Self> {
        let engine = Arc::new(Self::with_file_types(vault_path, cache_path, file_types));
        engine.start_background_workers();
        engine
    }

    /// Spawns the secondary reconciliation thread, periodic debounce worker, and filesystem watcher.
    pub fn start_background_workers(self: &Arc<Self>) {
        self.spawn_reconciliation();
        self.spawn_debounce_worker(Duration::from_secs(3));
        self.spawn_fs_watcher(Duration::from_millis(250));
    }

    /// Spawns the native filesystem watcher with debounce coalescing and rayon thread pool parsing.
    pub fn spawn_fs_watcher(self: &Arc<Self>, debounce_duration: Duration) {
        match VaultFsWatcher::start(
            self.vault_path.clone(),
            debounce_duration,
            Arc::clone(&self.notes),
            Arc::clone(&self.path_index),
            Arc::clone(&self.folders),
            Arc::clone(&self.nucleo),
            Arc::clone(&self.dirty_flag),
            Arc::clone(&self.last_mutation),
            Arc::clone(&self.next_id),
            self.file_types.clone(),
            Arc::clone(&self.shutdown_flag),
            Arc::clone(&self.on_fs_change),
            Arc::clone(&self.change_listeners),
            Arc::clone(&self.show_unsupported),
        ) {
            Ok(watcher) => {
                if let Ok(mut lock) = self.fs_watcher.lock() {
                    *lock = Some(watcher);
                }
            }
            Err(err) => {
                eprintln!(
                    "[NavigationEngine] Warning: Failed to initialize FS watcher: {}",
                    err
                );
            }
        }
    }

    /// Step 2: Background reconciliation runner using `jwalk::WalkDir`.
    pub fn spawn_reconciliation(self: &Arc<Self>) -> thread::JoinHandle<ReconciliationStats> {
        let engine = Arc::clone(self);
        thread::spawn(move || {
            let stats = engine.reconcile_sync();
            crate::infrastructure::config::memory::release_freed_memory();
            stats
        })
    }

    /// Synchronous reconciliation logic (callable from tests or background threads).
    pub fn reconcile_sync(&self) -> ReconciliationStats {
        let mut stats = ReconciliationStats::default();
        let mut seen_ids = HashSet::new();
        let mut seen_folders = HashSet::new();
        let mut upserted_paths = Vec::new();
        let mut deleted_paths = Vec::new();

        let injector = match self.nucleo.lock() {
            Ok(n) => n.injector(),
            Err(e) => {
                eprintln!("[NavigationEngine] Poisoned nucleo lock: {}", e);
                return stats;
            }
        };

        let ignore_matcher = Arc::new(
            crate::infrastructure::entrypoint::subscriber::vault_watcher::build_vault_ignore_matcher(
                &self.vault_path,
            ),
        );
        let vault_root_for_walk = self.vault_path.clone();
        let matcher_for_walk = Arc::clone(&ignore_matcher);

        // Parallel walk using jwalk, pruning ignored directories immediately
        for entry_res in jwalk::WalkDir::new(&self.vault_path)
            .skip_hidden(true)
            .process_read_dir(move |depth, _path, _state, children| {
                if depth.is_none() {
                    return;
                }
                children.retain(|entry_res| {
                    if let Ok(entry) = entry_res {
                        let name = entry.file_name.to_string_lossy();
                        if crate::infrastructure::entrypoint::subscriber::vault_watcher::is_ignored_dir_or_file(&name) {
                            return false;
                        }
                        if let Ok(rel) = entry.path().strip_prefix(&vault_root_for_walk) {
                            return !matcher_for_walk.should_ignore(rel, entry.file_type.is_dir());
                        }
                        true
                    } else {
                        true
                    }
                });
            })
        {
            let entry = match entry_res {
                Ok(e) => e,
                Err(_) => continue,
            };

            if entry.file_type.is_dir() {
                let path = entry.path();
                if let Ok(rel) = path.strip_prefix(&self.vault_path) {
                    let rel_clean = rel.to_string_lossy().replace('\\', "/").trim_matches('/').to_string();
                    if !rel_clean.is_empty() {
                        let compact = CompactString::new(&rel_clean);
                        seen_folders.insert(compact.clone());
                        self.folders.insert(compact);
                    }
                }
                continue;
            }

            if !entry.file_type.is_file() {
                continue;
            }

            let path = entry.path();
            let file_name = match path.file_name().and_then(|s| s.to_str()) {
                Some(name) => name,
                None => continue,
            };

            // Skip hidden files/directories
            if file_name.starts_with('.') {
                continue;
            }

            // Check if file is supported (md, png, jpg, jpeg, webp, avif, excalidraw, etc.)
            if !self.file_types.is_supported_file(file_name) {
                continue;
            }

            stats.scanned += 1;

            let rel_path_str = match path.strip_prefix(&self.vault_path) {
                Ok(rel) => rel.to_string_lossy().replace('\\', "/"),
                Err(_) => continue,
            };
            let compact_path = CompactString::new(&rel_path_str);

            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };

            let size_bytes = meta.len();
            let mtime_nanos: u128 = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);

            let created_nanos: Option<u128> = meta
                .created()
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos());

            let file_stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Untitled");

            let is_markdown = path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
                .unwrap_or(false);

            if let Some(id_ref) = self.path_index.get(&compact_path) {
                let existing_id = *id_ref.value();
                drop(id_ref);
                seen_ids.insert(existing_id);

                let (
                    is_unchanged,
                    prev_last_opened,
                    prev_is_open,
                    prev_tab_order,
                    prev_is_active,
                    prev_view_mode,
                    prev_sync_state,
                ) = if let Some(existing_meta) = self.notes.get(&existing_id) {
                    (
                        existing_meta.mtime_nanos == mtime_nanos
                            && existing_meta.size_bytes == size_bytes,
                        existing_meta.last_opened_nanos,
                        existing_meta.is_open,
                        existing_meta.tab_order,
                        existing_meta.is_active_tab,
                        existing_meta.view_mode.clone(),
                        existing_meta.sync_state,
                    )
                } else {
                    (false, None, false, None, false, None, NoteSyncState::Local)
                };

                if is_unchanged {
                    stats.unchanged += 1;
                } else {
                    let (title, tags) = if is_markdown {
                        let content = std::fs::read_to_string(&path).unwrap_or_default();
                        let t = Note::title_from_content(&content, file_stem);
                        let raw_tags = crate::domain::graph::tag::Tag::extract_all(&content, &NoteTextExtractorImpl);
                        let compact_tags: Vec<CompactString> = raw_tags.into_iter().map(CompactString::new).collect();
                        (t, compact_tags)
                    } else {
                        (file_name.to_string(), Vec::new())
                    };
                    let compact_title = CompactString::new(&title);

                    let note_meta = NoteMeta {
                        id: existing_id,
                        path: compact_path.clone(),
                        title: compact_title.clone(),
                        tags: tags.clone(),
                        mtime_nanos,
                        size_bytes,
                        created_nanos,
                        last_opened_nanos: prev_last_opened,
                        is_open: prev_is_open,
                        tab_order: prev_tab_order,
                        is_active_tab: prev_is_active,
                        view_mode: prev_view_mode,
                        sync_state: prev_sync_state,
                        is_drawio: crate::infrastructure::search::drawio_extractor::file_has_drawio(&path),
                    };

                    self.notes.insert(existing_id, note_meta);
                    self.mark_dirty();
                    stats.modified += 1;
                    upserted_paths.push(compact_path.to_string());

                    injector.push(existing_id, move |_target, cols| {
                        let tags_len: usize = tags.iter().map(|t| t.len() + 2).sum();
                        let mut s = String::with_capacity(compact_title.len() + 1 + compact_path.len() + tags_len);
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
                // New file discovered
                let new_id = self.next_id.fetch_add(1, Ordering::Relaxed);
                seen_ids.insert(new_id);

                let (title, tags) = if is_markdown {
                    let content = std::fs::read_to_string(&path).unwrap_or_default();
                    let t = Note::title_from_content(&content, file_stem);
                    let raw_tags = crate::domain::graph::tag::Tag::extract_all(&content, &NoteTextExtractorImpl);
                    let compact_tags: Vec<CompactString> = raw_tags.into_iter().map(CompactString::new).collect();
                    (t, compact_tags)
                } else {
                    (file_name.to_string(), Vec::new())
                };
                let compact_title = CompactString::new(&title);

                let note_meta = NoteMeta {
                    id: new_id,
                    path: compact_path.clone(),
                    title: compact_title.clone(),
                    tags: tags.clone(),
                    mtime_nanos,
                    size_bytes,
                    created_nanos,
                    last_opened_nanos: None,
                    is_open: false,
                    tab_order: None,
                    is_active_tab: false,
                    view_mode: Some(CompactString::new("reading")),
                    sync_state: NoteSyncState::Local,
                    is_drawio: crate::infrastructure::search::drawio_extractor::file_has_drawio(&path),
                };

                self.path_index.insert(compact_path.clone(), new_id);
                self.notes.insert(new_id, note_meta);
                self.mark_dirty();
                stats.added += 1;
                upserted_paths.push(compact_path.to_string());

                injector.push(new_id, move |_target, cols| {
                    let tags_len: usize = tags.iter().map(|t| t.len() + 2).sum();
                    let mut s = String::with_capacity(compact_title.len() + 1 + compact_path.len() + tags_len);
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

        // Detect deletions: IDs in DashMap that were not encountered in filesystem walk
        let mut deleted_ids = Vec::new();
        for item in self.notes.iter() {
            let id = *item.key();
            if !seen_ids.contains(&id) {
                deleted_ids.push(id);
            }
        }

        if !deleted_ids.is_empty() {
            for id in &deleted_ids {
                if let Some((_, removed)) = self.notes.remove(id) {
                    self.path_index.remove(&removed.path);
                    self.mark_dirty();
                    stats.deleted += 1;
                    deleted_paths.push(removed.path.to_string());
                }
            }

            // Re-populate nucleo to eliminate removed IDs
            if let Ok(mut nucleo_lock) = self.nucleo.lock() {
                nucleo_lock.restart(false);
                populate_nucleo_from_dashmap(&self.notes, &mut nucleo_lock);
            }
        }

        // Detectar eliminación de carpetas que ya no existen en disco
        self.folders.retain(|f| seen_folders.contains(f));

        // Notificar al frontend: el watcher ignorará estos cambios porque ya quedaron indexados
        self.emit_fs_change(upserted_paths.clone(), deleted_paths.clone());

        if !upserted_paths.is_empty() || !deleted_paths.is_empty() {
            self.notify_change(upserted_paths, deleted_paths);
        }

        stats
    }

    /// Step 3: Debounce persistence worker (3 to 5 seconds of inactivity).
    pub fn spawn_debounce_worker(
        self: &Arc<Self>,
        debounce_duration: Duration,
    ) -> thread::JoinHandle<()> {
        let notes = Arc::clone(&self.notes);
        let cache_path = self.cache_path.clone();
        let dirty_flag = Arc::clone(&self.dirty_flag);
        let last_mutation = Arc::clone(&self.last_mutation);
        let shutdown_flag = Arc::clone(&self.shutdown_flag);

        thread::spawn(move || {
            while !shutdown_flag.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(500));

                if dirty_flag.load(Ordering::Acquire) {
                    let elapsed = last_mutation
                        .lock()
                        .map(|t| t.elapsed())
                        .unwrap_or(Duration::ZERO);

                    if elapsed >= debounce_duration {
                        if let Err(e) = storage::save_cache_to_disk(&cache_path, &notes) {
                            eprintln!("[NavigationEngine] Debounce save failed: {}", e);
                        } else {
                            dirty_flag.store(false, Ordering::Release);
                        }
                    }
                }
            }

            // Flush before thread exit if dirty
            if dirty_flag.load(Ordering::Acquire) {
                let _ = storage::save_cache_to_disk(&cache_path, &notes);
                dirty_flag.store(false, Ordering::Release);
            }
        })
    }

    /// Marks the cache as dirty and records timestamp for debounce timer.
    pub fn mark_dirty(&self) {
        if let Ok(mut t) = self.last_mutation.lock() {
            *t = Instant::now();
        }
        self.dirty_flag.store(true, Ordering::Release);
    }

    /// Explicit save hook for app shutdown or manual flush.
    pub fn save_cache(&self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        storage::save_cache_to_disk(&self.cache_path, &self.notes)?;
        self.save_workspace_ui_disk();
        self.dirty_flag.store(false, Ordering::Release);
        Ok(())
    }

    /// Records that a note was opened (e.g. in an active tab or preview).
    pub fn record_opened(&self, relative_path: &str) {
        let compact_path = CompactString::new(relative_path);
        if let Some(id_ref) = self.path_index.get(&compact_path) {
            let id = *id_ref.value();
            drop(id_ref);
            if let Some(mut meta_entry) = self.notes.get_mut(&id) {
                let now_nanos = SystemTime::now()
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .ok()
                    .map(|d| d.as_nanos())
                    .unwrap_or(0);
                meta_entry.last_opened_nanos = Some(now_nanos);
                self.mark_dirty();
            }
        }
    }

    /// Returns the most recently opened notes (up to limit), ordered by last_opened_nanos descending.
    pub fn get_recent_notes(&self, limit: usize) -> Vec<NoteMeta> {
        let mut recent: Vec<NoteMeta> = self
            .notes
            .iter()
            .filter_map(|item| {
                if item.value().last_opened_nanos.is_some() {
                    Some(item.value().clone())
                } else {
                    None
                }
            })
            .collect();

        recent.sort_by_key(|n| std::cmp::Reverse(n.last_opened_nanos));
        recent.into_iter().take(limit).collect()
    }

    /// Saves the open tabs state, tab order, active tab, and view modes in the DashMap entries.
    pub fn save_open_tabs_state(&self, tabs: &[OpenTabDto], active_path: Option<&str>) {
        let mut open_map = std::collections::HashMap::new();
        for (idx, tab) in tabs.iter().enumerate() {
            open_map.insert(tab.path.as_str(), (idx as u32, tab.view_mode.as_deref()));
        }

        for mut item in self.notes.iter_mut() {
            let note = item.value_mut();
            let path_str = note.path.as_str();
            if let Some(&(order, mode_opt)) = open_map.get(path_str) {
                note.is_open = true;
                note.tab_order = Some(order);
                note.is_active_tab = active_path == Some(path_str);
                let effective_mode = mode_opt.unwrap_or("reading");
                note.view_mode = Some(CompactString::new(effective_mode));
            } else {
                note.is_open = false;
                note.tab_order = None;
                note.is_active_tab = false;
            }
        }
        self.mark_dirty();
    }

    /// Retrieves the restored open tabs state from the DashMap entries.
    pub fn get_open_tabs_state(&self) -> WorkspaceOpenTabsState {
        let mut open_notes: Vec<NoteMeta> = self
            .notes
            .iter()
            .filter(|item| item.value().is_open)
            .map(|item| item.value().clone())
            .collect();

        // Sort by tab_order
        open_notes.sort_by_key(|n| n.tab_order.unwrap_or(u32::MAX));

        let mut active_tab = None;
        let mut open_tabs = Vec::with_capacity(open_notes.len());

        for note in open_notes {
            if note.is_active_tab {
                active_tab = Some(note.path.to_string());
            }
            let mode = note
                .view_mode
                .as_ref()
                .map(|s| s.to_string())
                .unwrap_or_else(|| "reading".to_string());
            open_tabs.push(OpenTabDto {
                path: note.path.to_string(),
                view_mode: Some(mode),
            });
        }

        if active_tab.is_none() && !open_tabs.is_empty() {
            active_tab = Some(open_tabs[0].path.clone());
        }

        WorkspaceOpenTabsState {
            open_tabs,
            active_tab,
        }
    }

    /// Sets view mode for a specific note.
    pub fn set_note_view_mode(&self, relative_path: &str, view_mode: &str) {
        let compact_path = CompactString::new(relative_path);
        if let Some(id_ref) = self.path_index.get(&compact_path) {
            let id = *id_ref.value();
            drop(id_ref);
            if let Some(mut meta_entry) = self.notes.get_mut(&id) {
                meta_entry.view_mode = Some(CompactString::new(view_mode));
                self.mark_dirty();
            }
        }
    }

    /// Gets view mode for a specific note if recorded.
    pub fn get_note_view_mode(&self, relative_path: &str) -> Option<String> {
        let compact_path = CompactString::new(relative_path);
        if let Some(id_ref) = self.path_index.get(&compact_path) {
            let id = *id_ref.value();
            drop(id_ref);
            if let Some(meta_entry) = self.notes.get(&id) {
                return meta_entry.view_mode.as_ref().map(|s| s.to_string());
            }
        }
        None
    }

    /// Retrieves metadata for a single note in O(1) time using path_index.
    pub fn get_note_meta(&self, relative_path: &str) -> Option<VaultFileDto> {
        let compact_path = CompactString::new(relative_path);
        if let Some(id_ref) = self.path_index.get(&compact_path) {
            let id = *id_ref.value();
            drop(id_ref);
            if let Some(entry) = self.notes.get(&id) {
                let meta = entry.value();
                let path = meta.path.to_string();
                let name = path.rsplit('/').next().unwrap_or(&path).to_string();
                let basename = name
                    .rsplit_once('.')
                    .map(|(base, _)| base)
                    .unwrap_or(&name)
                    .to_string();
                let extension = name
                    .rsplit_once('.')
                    .map(|(_, ext)| ext)
                    .unwrap_or("")
                    .to_string();
                let parent = path.rfind('/').map(|index| path[..index].to_string());
                return Some(VaultFileDto {
                    path,
                    name,
                    basename,
                    extension,
                    parent,
                    stat: VaultFileStatDto {
                        ctime: meta.created_nanos.map(|value| value / 1_000_000),
                        mtime: meta.mtime_nanos / 1_000_000,
                        size: meta.size_bytes,
                    },
                    view_mode: meta.view_mode.as_ref().map(|s| s.to_string()),
                    sync_state: Some(meta.sync_state.as_str().to_string()),
                    is_drawio: meta.is_drawio,
                });
            }
        }
        None
    }

    /// Returns a streaming serializer for all vault files directly from DashMap without intermediate Vec allocations.
    pub fn files_stream(self: &Arc<Self>) -> VaultFilesStream {
        VaultFilesStream {
            engine: Arc::clone(self),
        }
    }

    /// Saves workspace UI state (sidebar width, expanded folders, diff preferences) to .synapse/workspace.json on disk.
    pub fn save_workspace_ui_disk(&self) {
        if let Some(parent) = self.cache_path.parent() {
            let _ = std::fs::create_dir_all(parent);
            let workspace_file = parent.join("workspace.json");
            let ui_state = self.get_vault_ui_state();
            if let Ok(json) = serde_json::to_string_pretty(&ui_state) {
                let _ = std::fs::write(&workspace_file, json);
            }
        }
    }

    /// Updates the vault UI state in memory and persists it to .synapse/workspace.json.
    pub fn save_vault_ui_state(
        &self,
        sidebar_width: Option<u32>,
        expanded_folders: Option<Vec<String>>,
        diff_visual_mode: Option<String>,
        diff_text_mode: Option<String>,
        locked_files: Option<Vec<String>>,
    ) {
        if let Some(width) = sidebar_width {
            self.sidebar_width.store(width, Ordering::SeqCst);
        }
        if let Some(folders) = expanded_folders {
            self.expanded_folders.clear();
            for folder in folders {
                self.expanded_folders
                    .insert(CompactString::new(folder), true);
            }
        }
        if let Some(files) = locked_files {
            self.locked_files.clear();
            for file in files {
                self.locked_files.insert(CompactString::new(file), true);
            }
        }
        if let Some(dvm) = diff_visual_mode
            && let Ok(mut lock) = self.diff_visual_mode.write() {
                *lock = Some(dvm);
            }
        if let Some(dtm) = diff_text_mode
            && let Ok(mut lock) = self.diff_text_mode.write() {
                *lock = Some(dtm);
            }
        self.save_workspace_ui_disk();
        self.mark_dirty();
    }

    /// Retrieves the current vault UI state from DashMap, RwLock and atomic state.
    pub fn get_vault_ui_state(&self) -> VaultUiState {
        let width = self.sidebar_width.load(Ordering::SeqCst);
        let mut folders: Vec<String> = self
            .expanded_folders
            .iter()
            .filter(|item| *item.value())
            .map(|item| item.key().to_string())
            .collect();
        folders.sort();
        let mut files: Vec<String> = self
            .locked_files
            .iter()
            .filter(|item| *item.value())
            .map(|item| item.key().to_string())
            .collect();
        files.sort();
        let diff_visual_mode = self.diff_visual_mode.read().ok().and_then(|g| g.clone());
        let diff_text_mode = self.diff_text_mode.read().ok().and_then(|g| g.clone());
        VaultUiState {
            sidebar_width: if width > 0 { Some(width) } else { None },
            expanded_folders: folders,
            diff_visual_mode,
            diff_text_mode,
            locked_files: files,
        }
    }

    /// Orden de las listas sin texto de búsqueda: lo abierto más recientemente primero y,
    /// a igualdad, por nombre de archivo sin distinguir mayúsculas.
    fn sort_recent_then_name(notes: &mut [NoteMeta]) {
        notes.sort_by(|a, b| {
            match (a.last_opened_nanos, b.last_opened_nanos) {
                (Some(ta), Some(tb)) if ta != tb => return tb.cmp(&ta),
                (Some(_), None) => return std::cmp::Ordering::Less,
                (None, Some(_)) => return std::cmp::Ordering::Greater,
                _ => {}
            }
            let name_a = a.path.rsplit('/').next().unwrap_or(a.path.as_str());
            let name_b = b.path.rsplit('/').next().unwrap_or(b.path.as_str());
            name_a.to_lowercase().cmp(&name_b.to_lowercase())
        });
    }

    /// Valor de un token `kind:xxx` (en minúsculas), o `None` si el token no es un filtro de tipo.
    fn kind_filter_value(token: &str) -> Option<String> {
        let (prefix, value) = token.split_at_checked(5)?;
        (prefix.eq_ignore_ascii_case("kind:") && !value.is_empty()).then(|| value.to_lowercase())
    }

    /// Interactive fuzzy search ranked by a composite nucleo score (see `ranking::QuickOpenScorer`):
    /// 1. Fuzzy match quality per field, weighted: file name > title > tags > path.
    ///    Scattered matches are discarded (see `ranking::CohesionFilter`).
    /// 2. Bounded recency bonus, so a recent scattered match never beats a clean unopened one.
    /// 3. Ties: alphabetical order by file name (case-insensitive), then nucleo rank.
    ///
    /// Returns (matches, total_files_count, matched_files_count)
    pub fn search_with_stats(&self, query: &str, limit: usize) -> (Vec<NoteMeta>, usize, usize) {
        let total_files = self.notes.len();
        let trimmed_query = query.trim();
        if trimmed_query.is_empty() {
            let mut all_notes: Vec<NoteMeta> =
                self.notes.iter().map(|item| item.value().clone()).collect();
            Self::sort_recent_then_name(&mut all_notes);
            let matches = all_notes.into_iter().take(limit).collect();
            return (matches, total_files, total_files);
        }

        let mut nucleo = match self.nucleo.lock() {
            Ok(n) => n,
            Err(_) => return (Vec::new(), total_files, 0),
        };

        // Extraer filtros explícitos de etiquetas (tokens que inician con '#') y de tipo (`kind:pdf`)
        // Si el token tras '#' contiene solo números (ej. '#500' en un título), no es una etiqueta, es texto
        let mut tag_filters = Vec::new();
        let mut kind_filters: Vec<String> = Vec::new();
        let mut non_tag_tokens = Vec::new();

        for part in trimmed_query.split_whitespace() {
            if let Some(kind) = Self::kind_filter_value(part) {
                kind_filters.push(kind);
                continue;
            }
            let after_hash = part.trim_start_matches('#');
            let is_tag = part.starts_with('#')
                && part.len() > 1
                && !after_hash.chars().all(|c| c.is_ascii_digit());
            if is_tag {
                let clean = crate::domain::graph::tag::Tag::normalize(part);
                if !clean.is_empty() {
                    tag_filters.push(clean);
                }
            } else if !part.is_empty() {
                non_tag_tokens.push(part);
            }
        }

        // Un `kind:` se cumple si el tipo del archivo empieza por lo escrito (`kind:pd` ya encuentra
        // los PDF); con varios `kind:` basta con que cumpla uno, porque un archivo solo tiene un tipo.
        let passes_kind_filters = |meta: &NoteMeta| {
            kind_filters.is_empty()
                || self
                    .file_types
                    .kind_name(meta.path.as_str())
                    .is_some_and(|kind| kind_filters.iter().any(|kf| kind.starts_with(kf.as_str())))
        };

        // Solo filtro de tipo, sin texto ni etiquetas: se listan los archivos de ese tipo
        if non_tag_tokens.is_empty() && tag_filters.is_empty() {
            let mut of_kind: Vec<NoteMeta> = self
                .notes
                .iter()
                .filter(|item| passes_kind_filters(item.value()))
                .map(|item| item.value().clone())
                .collect();
            Self::sort_recent_then_name(&mut of_kind);
            let matched = of_kind.len();
            let matches = of_kind.into_iter().take(limit).collect();
            return (matches, total_files, matched);
        }

        let effective_search_query = if tag_filters.is_empty() && kind_filters.is_empty() {
            trimmed_query.to_string()
        } else if !non_tag_tokens.is_empty() {
            non_tag_tokens.join(" ")
        } else {
            tag_filters.join(" ")
        };

        nucleo.pattern.reparse(
            0,
            &effective_search_query,
            nucleo::pattern::CaseMatching::Ignore,
            nucleo::pattern::Normalization::Smart,
            false,
        );

        let tick_deadline = std::time::Instant::now();
        let mut nucleo_running = true;
        while nucleo_running {
            nucleo_running = nucleo.tick(15).running;
            if nucleo_running && tick_deadline.elapsed() >= std::time::Duration::from_millis(300) {
                break;
            }
        }
        let snapshot = nucleo.snapshot();
        // Si nucleo no terminó a tiempo o aún no tiene todas las notas inyectadas, se completa con un escaneo lineal
        let nucleo_incomplete = nucleo_running || (snapshot.item_count() as usize) < total_files;
        let tag_only = !tag_filters.is_empty() && non_tag_tokens.is_empty();
        let passes_filters = |meta: &NoteMeta| {
            tag_filters.iter().all(|tf| {
                meta.tags
                    .iter()
                    .any(|t| crate::domain::graph::tag::Tag::matches(t.as_str(), tf))
            }) && passes_kind_filters(meta)
        };

        let mut cohesion = super::ranking::CohesionFilter::new(&effective_search_query);
        let mut candidates = Vec::new();
        let mut seen_candidate_ids = HashSet::new();
        // Se cuentan todas las coincidencias válidas, pero solo se ordenan las 5000 mejores de nucleo
        let mut matched_count = 0;
        for (nucleo_rank, item) in snapshot.matched_items(..).enumerate() {
            let id = *item.data;
            if let Some(meta) = self.notes.get(&id) {
                if !passes_filters(&meta) || !(tag_only || cohesion.accepts(&meta)) {
                    continue;
                }
                matched_count += 1;
                seen_candidate_ids.insert(id);
                if candidates.len() < 5000 {
                    candidates.push((meta.clone(), nucleo_rank));
                }
            }
        }
        drop(nucleo);

        let mut scorer = super::ranking::QuickOpenScorer::new(&effective_search_query);

        if nucleo_incomplete || tag_only {
            for item in self.notes.iter() {
                let id = *item.key();
                if seen_candidate_ids.contains(&id) {
                    continue;
                }
                let meta = item.value();
                if !passes_filters(meta) {
                    continue;
                }
                if tag_only || (scorer.score(meta).is_some() && cohesion.accepts(meta)) {
                    matched_count += 1;
                    seen_candidate_ids.insert(id);
                    candidates.push((meta.clone(), candidates.len()));
                }
            }
        }

        // Puntaje compuesto (ver `ranking.rs`): calidad difusa por campo ponderada + bonus de recencia.
        // Empates: orden alfabético por nombre de archivo, luego por ruta y por último el rank de nucleo.
        let mut candidates: Vec<(u32, String, NoteMeta, usize)> = candidates
            .into_iter()
            .map(|(meta, rank)| {
                let score = scorer.score(&meta).unwrap_or(0);
                let name_lower = meta
                    .path
                    .rsplit('/')
                    .next()
                    .unwrap_or(meta.path.as_str())
                    .to_lowercase();
                (score, name_lower, meta, rank)
            })
            .collect();
        candidates.sort_by(
            |(score_a, name_a, meta_a, rank_a), (score_b, name_b, meta_b, rank_b)| {
                score_b
                    .cmp(score_a)
                    .then_with(|| name_a.cmp(name_b))
                    // Mismo nombre y puntaje (p. ej. a/notas.md y b/notas.md): orden estable por ruta
                    .then_with(|| meta_a.path.cmp(&meta_b.path))
                    .then_with(|| rank_a.cmp(rank_b))
            },
        );

        let matches = candidates
            .into_iter()
            .map(|(_, _, meta, _)| meta)
            .take(limit)
            .collect();
        (matches, total_files, matched_count)
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<NoteMeta> {
        self.search_with_stats(query, limit).0
    }

    /// Requests background threads to terminate.
    pub fn shutdown(&self) {
        self.shutdown_flag.store(true, Ordering::SeqCst);
        if let Ok(mut lock) = self.fs_watcher.lock()
            && let Some(mut watcher) = lock.take() {
                watcher.stop();
            }
        let _ = self.save_cache();
    }
}

impl Drop for NavigationEngine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl NavigationEngine {
    /// Forces reloading metadata into DashMap for given paths (files or directories).
    /// If a path is a directory (or empty string/root), reloads all files in that directory
    /// and its subdirectories, removes deleted files, and updates the nucleo search index.
    pub fn reload_paths(&self, paths: &[String]) -> Result<Vec<String>, String> {
        let mut reloaded_files = std::collections::BTreeSet::new();
        let mut deleted_files = Vec::new();

        let target_paths: Vec<String> = if paths.is_empty() {
            vec![String::new()]
        } else {
            paths.to_vec()
        };

        for raw_path in target_paths {
            let clean_rel = raw_path.trim_matches('/').replace('\\', "/");
            let full_path = if clean_rel.is_empty() || clean_rel == "." {
                self.vault_path.clone()
            } else {
                self.vault_path.join(&clean_rel)
            };

            if !full_path.exists() {
                // If the path does not exist on disk, remove it and any children from DashMap
                let mut deleted_ids = Vec::new();
                for item in self.notes.iter() {
                    let note_path = item.value().path.as_str();
                    let is_match = if clean_rel.is_empty() || clean_rel == "." {
                        true
                    } else {
                        note_path == clean_rel || note_path.starts_with(&format!("{}/", clean_rel))
                    };
                    if is_match {
                        deleted_ids.push(*item.key());
                    }
                }
                for id in deleted_ids {
                    if let Some((_, removed)) = self.notes.remove(&id) {
                        self.path_index.remove(&removed.path);
                        deleted_files.push(removed.path.to_string());
                    }
                }
                // Si la carpeta fue eliminada, removerla y a sus subdirectorios de self.folders
                self.folders.retain(|f| {
                    let f_str = f.as_str();
                    !(f_str == clean_rel || f_str.starts_with(&format!("{}/", clean_rel)))
                });
                continue;
            }

            if full_path.is_dir() {
                let mut files_in_dir = Vec::new();
                collect_supported_files_recursive(&full_path, &self.file_types, &mut files_in_dir);

                let mut seen_in_dir = HashSet::new();
                // Asegurar que esta carpeta esté registrada en self.folders
                if !clean_rel.is_empty() {
                    self.folders.insert(CompactString::new(&clean_rel));
                }
                for p in files_in_dir {
                    let rel_path_str = match p.strip_prefix(&self.vault_path) {
                        Ok(rel) => rel.to_string_lossy().replace('\\', "/"),
                        Err(_) => continue,
                    };

                    self.reload_file_into_dashmap(&p, &rel_path_str);
                    seen_in_dir.insert(rel_path_str.clone());
                    reloaded_files.insert(rel_path_str);
                }

                // Remove deleted files within this directory scope
                let mut deleted_ids = Vec::new();
                for item in self.notes.iter() {
                    let note_path = item.value().path.as_str();
                    let in_scope = if clean_rel.is_empty() || clean_rel == "." {
                        true
                    } else {
                        note_path == clean_rel || note_path.starts_with(&format!("{}/", clean_rel))
                    };
                    if in_scope && !seen_in_dir.contains(note_path) {
                        deleted_ids.push(*item.key());
                    }
                }
                for id in deleted_ids {
                    if let Some((_, removed)) = self.notes.remove(&id) {
                        self.path_index.remove(&removed.path);
                        deleted_files.push(removed.path.to_string());
                    }
                }
            } else if full_path.is_file() {
                let file_name = match full_path.file_name().and_then(|s| s.to_str()) {
                    Some(name) => name,
                    None => continue,
                };
                if !file_name.starts_with('.') && self.file_types.is_supported_file(file_name) {
                    let rel_path_str = match full_path.strip_prefix(&self.vault_path) {
                        Ok(rel) => rel.to_string_lossy().replace('\\', "/"),
                        Err(_) => clean_rel.clone(),
                    };
                    self.reload_file_into_dashmap(&full_path, &rel_path_str);
                    reloaded_files.insert(rel_path_str);
                }
            }
        }

        if let Ok(mut nucleo_lock) = self.nucleo.lock() {
            nucleo_lock.restart(false);
            populate_nucleo_from_dashmap(&self.notes, &mut nucleo_lock);
        }

        let reloaded_list: Vec<String> = reloaded_files.iter().cloned().collect();
        // Notificar al frontend: el watcher ignorará estos cambios porque ya quedaron indexados
        self.emit_fs_change(reloaded_list.clone(), deleted_files.clone());
        if !reloaded_list.is_empty() || !deleted_files.is_empty() {
            self.notify_change(reloaded_list.clone(), deleted_files);
        }

        self.mark_dirty();
        Ok(reloaded_list)
    }

    /// Internal helper to force reload a single file's metadata from disk into DashMap.
    fn reload_file_into_dashmap(&self, path: &std::path::Path, rel_path_str: &str) {
        let meta = match path.metadata() {
            Ok(m) => m,
            Err(_) => return,
        };

        let size_bytes = meta.len();
        let mtime_nanos: u128 = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);

        let created_nanos: Option<u128> = meta
            .created()
            .ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos());

        let file_stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");

        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled");

        let is_markdown = path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
            .unwrap_or(false);

        let (title, tags) = if is_markdown {
            let content = std::fs::read_to_string(path).unwrap_or_default();
            let t = Note::title_from_content(&content, file_stem);
            let raw_tags = crate::domain::graph::tag::Tag::extract_all(&content, &NoteTextExtractorImpl);
            let compact_tags: Vec<CompactString> =
                raw_tags.into_iter().map(CompactString::new).collect();
            (t, compact_tags)
        } else {
            (file_name.to_string(), Vec::new())
        };

        let compact_title = CompactString::new(&title);
        let compact_path = CompactString::new(rel_path_str);

        // Asegurar que las carpetas ancestros queden registradas en self.folders
        let mut curr = rel_path_str;
        while let Some((parent, _)) = curr.rsplit_once('/') {
            let parent_clean = parent.trim_matches('/');
            if !parent_clean.is_empty() {
                self.folders.insert(CompactString::new(parent_clean));
            }
            curr = parent;
        }

        let (note_id, note_meta) = if let Some(id_ref) = self.path_index.get(&compact_path) {
            let existing_id = *id_ref.value();
            drop(id_ref);

            let (
                prev_last_opened,
                prev_is_open,
                prev_tab_order,
                prev_is_active,
                prev_view_mode,
                prev_sync_state,
            ) = {
                let meta_opt = self.notes.get(&existing_id);
                let vals = if let Some(ref existing_meta) = meta_opt {
                    (
                        existing_meta.last_opened_nanos,
                        existing_meta.is_open,
                        existing_meta.tab_order,
                        existing_meta.is_active_tab,
                        existing_meta.view_mode.clone(),
                        existing_meta.sync_state,
                    )
                } else {
                    (None, false, None, false, None, NoteSyncState::Local)
                };
                drop(meta_opt);
                vals
            };

            (
                existing_id,
                NoteMeta {
                    id: existing_id,
                    path: compact_path.clone(),
                    title: compact_title.clone(),
                    tags: tags.clone(),
                    mtime_nanos,
                    size_bytes,
                    created_nanos,
                    last_opened_nanos: prev_last_opened,
                    is_open: prev_is_open,
                    tab_order: prev_tab_order,
                    is_active_tab: prev_is_active,
                    view_mode: prev_view_mode,
                    sync_state: prev_sync_state,
                    is_drawio: crate::infrastructure::search::drawio_extractor::file_has_drawio(path),
                },
            )
        } else {
            let new_id = self.next_id.fetch_add(1, Ordering::Relaxed);
            self.path_index.insert(compact_path.clone(), new_id);
            (
                new_id,
                NoteMeta {
                    id: new_id,
                    path: compact_path.clone(),
                    title: compact_title.clone(),
                    tags: tags.clone(),
                    mtime_nanos,
                    size_bytes,
                    created_nanos,
                    last_opened_nanos: None,
                    is_open: false,
                    tab_order: None,
                    is_active_tab: false,
                    view_mode: Some(CompactString::new("reading")),
                    sync_state: NoteSyncState::Local,
                    is_drawio: crate::infrastructure::search::drawio_extractor::file_has_drawio(path),
                },
            )
        };

        self.notes.insert(note_id, note_meta);
    }

    /// Busca carpetas en memoria aplicando búsqueda difusa o substring, calculando su huella semántica.
    pub fn search_folders(
        &self,
        query: &str,
        limit: usize,
        offset: usize,
    ) -> (Vec<crate::domain::vault::folder::FolderMeta>, usize) {
        let q_clean = query.trim().trim_start_matches('/').to_lowercase();

        // 1. Recolectar todas las carpetas conocidas en orden
        let all_folders: Vec<String> = self.folders.iter().map(|f| f.to_string()).collect();

        // 2. Preparar resumen de archivos para calcular huella semántica
        let all_files_vec: Vec<(String, String, Vec<String>)> = self
            .notes
            .iter()
            .map(|item| {
                let m = item.value();
                let rel = m.path.to_string();
                let title = m.title.to_string();
                let tags: Vec<String> = m.tags.iter().map(|t| t.to_string()).collect();
                (rel, title, tags)
            })
            .collect();

        let files_ref: Vec<(&str, &str, &[String])> = all_files_vec
            .iter()
            .map(|(p, t, tags)| (p.as_str(), t.as_str(), tags.as_slice()))
            .collect();

        // 3. Filtrar y ordenar por relevancia
        let mut matched_folders: Vec<String> = if q_clean.is_empty() {
            all_folders.clone()
        } else {
            all_folders
                .iter()
                .filter(|f| {
                    let f_lower = f.to_lowercase();
                    f_lower.contains(&q_clean)
                })
                .cloned()
                .collect()
        };

        // Ordenar: coincidencia exacta de nombre > contiene en nombre > ruta general
        if !q_clean.is_empty() {
            matched_folders.sort_by(|a, b| {
                let name_a = a.rsplit('/').next().unwrap_or(a).to_lowercase();
                let name_b = b.rsplit('/').next().unwrap_or(b).to_lowercase();
                let exact_a = name_a == q_clean;
                let exact_b = name_b == q_clean;
                if exact_a != exact_b {
                    return if exact_a {
                        std::cmp::Ordering::Less
                    } else {
                        std::cmp::Ordering::Greater
                    };
                }
                let prefix_a = name_a.starts_with(&q_clean);
                let prefix_b = name_b.starts_with(&q_clean);
                if prefix_a != prefix_b {
                    return if prefix_a {
                        std::cmp::Ordering::Less
                    } else {
                        std::cmp::Ordering::Greater
                    };
                }
                a.cmp(b)
            });
        } else {
            matched_folders.sort();
        }

        let total_matched = matched_folders.len();
        let paginated: Vec<crate::domain::vault::folder::FolderMeta> = matched_folders
            .into_iter()
            .skip(offset)
            .take(limit)
            .map(|folder_path| {
                crate::domain::service::folder_summarizer::FolderSummarizer::summarize(
                    &folder_path,
                    &all_folders,
                    &files_ref,
                )
            })
            .collect();

        (paginated, total_matched)
    }

    /// Resuelve la ruta completa de un enlace o WikiLink (`[[...]]`) dentro de la bóveda utilizando el DashMap.
    /// Si el objetivo no incluye extensión, se autocompleta con `.md` para buscarlo.
    /// Retorna la ruta relativa completa normalizada si se encuentra en el DashMap (`self.notes`).
    pub fn resolve_link_path(&self, raw_target: &str) -> Option<String> {
        self.resolve_link_path_with_base(raw_target, None)
    }

    /// Resuelve la ruta completa de un enlace o WikiLink (`[[...]]`) con la regla de `LinkResolver`:
    /// tal cual (relativo a `base_file` o a la raíz), o el único archivo con ese nombre. Si hay varios
    /// con el mismo nombre devuelve `None` (ambiguo: no se elige ninguno).
    pub fn resolve_link_path_with_base(
        &self,
        raw_target: &str,
        base_file: Option<&str>,
    ) -> Option<String> {
        crate::domain::service::link_resolver::LinkResolver::resolve(
            raw_target,
            base_file,
            |path| {
                let id = *self.path_index.get(&CompactString::new(path))?.value();
                self.notes.get(&id).map(|meta| meta.path.to_string())
            },
            |visit| {
                for item in self.notes.iter() {
                    visit(item.value().path.as_str());
                }
            },
        )
    }

    /// Como `resolve_link_path_with_base`, pero distingue «no existe» de «hay varios con ese nombre».
    pub fn resolve_link_detailed_with_base(
        &self,
        raw_target: &str,
        base_file: Option<&str>,
    ) -> crate::domain::service::link_resolver::LinkResolution {
        crate::domain::service::link_resolver::LinkResolver::resolve_detailed(
            raw_target,
            base_file,
            |path| {
                let id = *self.path_index.get(&CompactString::new(path))?.value();
                self.notes.get(&id).map(|meta| meta.path.to_string())
            },
            |visit| {
                for item in self.notes.iter() {
                    visit(item.value().path.as_str());
                }
            },
        )
    }

    /// Resuelve múltiples enlaces simultáneamente utilizando el DashMap.
    pub fn resolve_link_paths(
        &self,
        raw_targets: &[String],
    ) -> std::collections::HashMap<String, String> {
        self.resolve_link_paths_with_base(raw_targets, None)
    }

    /// Resuelve múltiples enlaces simultáneamente considerando la proximidad al archivo base.
    pub fn resolve_link_paths_with_base(
        &self,
        raw_targets: &[String],
        base_file: Option<&str>,
    ) -> std::collections::HashMap<String, String> {
        let mut map = std::collections::HashMap::with_capacity(raw_targets.len());
        for target in raw_targets {
            if let Some(resolved) = self.resolve_link_path_with_base(target, base_file) {
                map.insert(target.clone(), resolved);
            }
        }
        map
    }

    /// Transforma el contenido Markdown sustituyendo las referencias WikiLink `[[...]]`
    /// por enlaces Markdown estándar cuyas rutas son extraídas directamente del DashMap.
    pub fn render_wikilinks_in_markdown(&self, content: &str) -> String {
        self.render_wikilinks_in_markdown_with_base(content, None)
    }

    /// Transforma el contenido Markdown sustituyendo las referencias WikiLink `[[...]]`
    /// con resolución preferencial cercana al archivo base.
    pub fn render_wikilinks_in_markdown_with_base(
        &self,
        content: &str,
        base_file: Option<&str>,
    ) -> String {
        crate::domain::graph::wikilink::WikilinkToken::transform_markdown(content, |target| {
            self.resolve_link_path_with_base(target, base_file)
        })
    }

    /// Construye el grafo de conexiones (Local o Global) con los enlaces en memoria (`LinkIndex`).
    pub fn get_vault_graph(
        &self,
        focus_path: Option<&str>,
        max_depth: Option<usize>,
    ) -> crate::domain::graph::graph::VaultGraphData {
        use crate::domain::graph::graph::{GraphEdge, GraphNode, VaultGraphData};
        use crate::domain::graph::wikilink::LinkTarget;
        use crate::domain::service::link_resolver::{LinkResolution, LinkResolver};
        use rayon::prelude::*;
        use std::collections::{HashMap, HashSet, VecDeque};

        // 1. Rutas por nombre de archivo: un enlace solo puede coincidir con las de su mismo nombre
        let mut by_name: HashMap<String, Vec<CompactString>> = HashMap::with_capacity(self.notes.len());
        let mut node_labels: HashMap<String, String> = HashMap::with_capacity(self.notes.len());
        for item in self.notes.iter() {
            let path = &item.value().path;
            let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
            by_name.entry(name).or_default().push(path.clone());
            node_labels.insert(path.to_string(), item.value().title.to_string());
        }
        let resolve = |target: &str, base: &str| {
            let (wanted, _) = LinkTarget::normalize(target);
            let name = wanted.rsplit('/').next().unwrap_or(&wanted).to_lowercase();
            LinkResolver::resolve_detailed(
                target,
                Some(base),
                |path| self.path_index.contains_key(path).then(|| path.to_string()),
                |visit| by_name.get(&name).into_iter().flatten().for_each(|p| visit(p)),
            )
        };

        // 2. Resolver los enlaces de cada nota (del índice en memoria)
        #[allow(clippy::type_complexity)]
        let extracted_results: Vec<(String, Vec<String>, Vec<(String, String)>)> = self
            .links
            .refresh(&self.vault_path, &self.notes)
            .into_par_iter()
            .map(|(p_str, links)| {
                let mut resolved_links = Vec::new();
                let mut ghosts = Vec::new();
                for link in links {
                    match resolve(&link.target, &p_str) {
                        LinkResolution::Resolved(target) => {
                            // El enlace a una sección (`[[Nota#Título]]`) cuenta como enlace a la nota
                            let target = target.split('#').next().unwrap_or(&target).to_string();
                            if target != p_str {
                                resolved_links.push(target);
                            }
                        }
                        // Ambiguo: no cuenta hasta que se fija
                        LinkResolution::Ambiguous(_) => {}
                        LinkResolution::NotFound => {
                            let (ghost_id, _) = LinkTarget::normalize(&link.target);
                            if !ghost_id.is_empty() && !ghost_id.contains("://") {
                                let name = ghost_id.rsplit('/').next().unwrap_or(&ghost_id);
                                let label = link
                                    .alias
                                    .map(|a| a.to_string())
                                    .unwrap_or_else(|| name.trim_end_matches(".md").to_string());
                                ghosts.push((ghost_id.clone(), label));
                                resolved_links.push(ghost_id);
                            }
                        }
                    }
                }
                (p_str, resolved_links, ghosts)
            })
            .collect();

        let mut outlinks_map: HashMap<String, Vec<String>> =
            HashMap::with_capacity(extracted_results.len());
        let mut ghost_nodes_set: HashSet<String> = HashSet::new();

        for (p_str, resolved_links, ghosts) in extracted_results {
            for (ghost_id, ghost_label) in ghosts {
                ghost_nodes_set.insert(ghost_id.clone());
                node_labels.entry(ghost_id).or_insert(ghost_label);
            }
            if !resolved_links.is_empty() {
                outlinks_map.insert(p_str, resolved_links);
            }
        }

        // Mapa de backlinks: para recorrer en ambos sentidos y para el tamaño de cada nodo
        let mut backlinks_map: HashMap<&str, Vec<&str>> = HashMap::with_capacity(node_labels.len());
        for (src, targets) in &outlinks_map {
            for tgt in targets {
                backlinks_map.entry(tgt).or_default().push(src);
            }
        }

        // Determinar el conjunto de nodos incluidos
        let included_nodes: HashSet<String> = if let Some(focus) =
            focus_path.filter(|f| !f.trim().is_empty())
        {
            let mut clean_focus = focus.trim_start_matches('/').replace('\\', "/");
            // Si la ruta no termina en .md ni otra extensión pero existe como .md, normalizar
            if !self.path_index.contains_key(clean_focus.as_str()) && !clean_focus.contains('.') {
                let with_md = format!("{}.md", clean_focus);
                if self.path_index.contains_key(with_md.as_str()) {
                    clean_focus = with_md;
                }
            }

            let mut visited = HashSet::new();
            let mut queue = VecDeque::new();
            let depth_limit = max_depth.unwrap_or(1);

            queue.push_back((clean_focus.clone(), 0));
            visited.insert(clean_focus);

            while let Some((curr, d)) = queue.pop_front() {
                if d < depth_limit {
                    // Vecinos salientes
                    if let Some(out_edges) = outlinks_map.get(&curr) {
                        for tgt in out_edges {
                            if visited.insert(tgt.clone()) {
                                queue.push_back((tgt.clone(), d + 1));
                            }
                        }
                    }
                    // Vecinos entrantes (backlinks)
                    if let Some(in_edges) = backlinks_map.get(curr.as_str()) {
                        for src in in_edges {
                            if visited.insert(src.to_string()) {
                                queue.push_back((src.to_string(), d + 1));
                            }
                        }
                    }
                }
            }
            visited
        } else {
            // Modo Global: incluir todas las notas registradas en DashMap + nodos fantasma descubiertos
            let mut all: HashSet<String> = self
                .notes
                .iter()
                .map(|item| item.value().path.to_string())
                .collect();
            for ghost in &ghost_nodes_set {
                all.insert(ghost.clone());
            }
            all
        };

        // Construir aristas únicas entre nodos incluidos
        let mut edges_set = HashSet::new();
        let mut edges = Vec::new();

        for src in &included_nodes {
            if let Some(targets) = outlinks_map.get(src) {
                for tgt in targets {
                    if included_nodes.contains(tgt) && edges_set.insert((src.as_str(), tgt.as_str())) {
                        edges.push(GraphEdge {
                            source: src.clone(),
                            target: tgt.clone(),
                        });
                    }
                }
            }
        }

        // Construir lista de nodos
        let mut nodes = Vec::new();
        for id in included_nodes {
            let label = node_labels
                .get(&id)
                .cloned()
                .unwrap_or_else(|| id.rsplit('/').next().unwrap_or(&id).to_string());

            let group = match id.rfind('/') {
                Some(idx) => id[..idx].to_string(),
                None => "root".to_string(),
            };

            let val = backlinks_map.get(id.as_str()).map_or(0, Vec::len) + 1;
            let is_ghost = ghost_nodes_set.contains(&id);
            let note_id = self.path_index.get(id.as_str()).map(|n| *n.value());
            let meta = note_id.and_then(|n| self.notes.get(&n));
            let tags = meta.as_ref().map(|m| m.tags.iter().map(|t| t.to_string()).collect()).unwrap_or_default();
            let mtime_ms = meta.as_ref().map(|m| (m.mtime_nanos / 1_000_000) as u64);

            nodes.push(GraphNode {
                id,
                label,
                group,
                val,
                is_ghost,
                tags,
                mtime_ms,
                x: None,
                y: None,
            });
        }

        if focus_path.is_none_or(|f| f.trim().is_empty()) {
            place_global_graph(&mut nodes, &edges);
        }

        VaultGraphData {
            nodes,
            links: edges,
        }
    }

    /// Obtiene todas las etiquetas (#tags) únicas del vault con su conteo de ocurrencias.
    /// Resuelve directamente desde `self.notes` en memoria RAM (O(N) notas, 0 lecturas a disco).
    pub fn get_vault_tags(&self) -> Vec<(String, usize)> {
        use std::collections::HashMap;

        let mut tag_counts: HashMap<String, usize> = HashMap::new();

        for item in self.notes.iter() {
            let meta = item.value();
            for tag in &meta.tags {
                *tag_counts.entry(tag.to_string()).or_insert(0) += 1;
            }
        }

        let mut list: Vec<(String, usize)> = tag_counts.into_iter().collect();
        // Ordenar por frecuencia descendente, luego alfabético
        list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        list
    }

    /// Obtiene las rutas relativas de todas las notas que contienen una etiqueta específica.
    /// Resuelve directamente desde `self.notes` en memoria RAM con soporte jerárquico.
    pub fn get_notes_by_tag(&self, tag: &str) -> Vec<String> {
        let clean_tag = crate::domain::graph::tag::Tag::normalize(tag);
        let mut matching_paths = Vec::new();

        for item in self.notes.iter() {
            let meta = item.value();
            if meta
                .tags
                .iter()
                .any(|t| crate::domain::graph::tag::Tag::matches(t.as_str(), &clean_tag))
            {
                matching_paths.push(meta.path.to_string());
            }
        }

        matching_paths.sort();
        matching_paths
    }

    /// Obtiene información completa de backlinks, outlinks y menciones no vinculadas para una nota específica.
    pub fn get_note_backlinks_and_relations(
        &self,
        target_path: &str,
    ) -> crate::domain::graph::graph::NoteBacklinksReport {
        use crate::domain::graph::graph::{
            BacklinkItem, NoteBacklinksReport, OutlinkItem, UnlinkedMentionItem,
        };
        use crate::domain::graph::wikilink::WikilinkToken;

        let clean_target = target_path.trim_start_matches('/').replace('\\', "/");
        let target_stem = clean_target
            .rsplit('/')
            .next()
            .and_then(|n| n.rsplit_once('.').map(|(s, _)| s))
            .unwrap_or(&clean_target);

        let mut backlinks = Vec::new();
        let mut outlinks = Vec::new();
        let mut unlinked_mentions = Vec::new();

        for item in self.notes.iter() {
            let meta = item.value();
            let p_str = meta.path.as_str().to_string();
            let is_md = p_str.ends_with(".md") || p_str.ends_with(".markdown");
            if !is_md {
                continue;
            }

            let full = self.vault_path.join(&p_str);
            let content = match std::fs::read_to_string(&full) {
                Ok(c) => c,
                Err(_) => continue,
            };

            let wikilinks = WikilinkToken::extract_all(&content);
            let mut linked_in_this_file = false;

            for wl in &wikilinks {
                use crate::domain::service::link_resolver::LinkResolution;
                let resolution = self.resolve_link_detailed_with_base(&wl.target, Some(&p_str));
                let (resolved, ambiguous) = match resolution {
                    LinkResolution::Resolved(p) => (Some(p.split('#').next().unwrap_or(&p).to_string()), Vec::new()),
                    LinkResolution::Ambiguous(c) => (None, c),
                    LinkResolution::NotFound => (None, Vec::new()),
                };
                // Un enlace ambiguo no cuenta como backlink de ninguno de los candidatos
                let matches_target = resolved.as_deref() == Some(&clean_target);

                if matches_target && p_str != clean_target {
                    linked_in_this_file = true;
                    // Extraer snippet de contexto
                    let snippet = extract_context_snippet(&content, wl.start, wl.end);
                    backlinks.push(BacklinkItem {
                        source_path: p_str.clone(),
                        source_title: meta.title.to_string(),
                        snippet,
                    });
                }

                if p_str == clean_target {
                    outlinks.push(OutlinkItem {
                        target: wl.target.clone(),
                        alias: wl.alias.clone(),
                        resolved_path: resolved,
                        is_embed: wl.is_embed,
                        ambiguous,
                    });
                }
            }

            // Si es otro archivo y no contiene un wikilink hacia target, buscar menciones no vinculadas del título/stem
            if p_str != clean_target && !linked_in_this_file && target_stem.len() >= 3 {
                let lower_content = content.to_lowercase();
                let lower_stem = target_stem.to_lowercase();
                if let Some(pos) = lower_content.find(&lower_stem) {
                    let end_pos = pos + target_stem.len();
                    let snippet = extract_context_snippet(&content, pos, end_pos);
                    unlinked_mentions.push(UnlinkedMentionItem {
                        source_path: p_str,
                        source_title: meta.title.to_string(),
                        snippet,
                    });
                }
            }
        }

        NoteBacklinksReport {
            target_path: clean_target,
            backlinks,
            outlinks,
            unlinked_mentions,
        }
    }
}

fn extract_context_snippet(content: &str, start: usize, end: usize) -> String {
    let window = 60;
    let snippet_start = start.saturating_sub(window);
    let snippet_end = (end + window).min(content.len());

    let mut snippet = String::new();
    if snippet_start > 0 {
        snippet.push_str("...");
    }
    snippet.push_str(&content[snippet_start..snippet_end].replace('\n', " "));
    if snippet_end < content.len() {
        snippet.push_str("...");
    }
    snippet.trim().to_string()
}

fn collect_supported_files_recursive(
    dir: &std::path::Path,
    file_types: &SupportedFileTypes,
    out: &mut Vec<PathBuf>,
) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let file_name = match path.file_name().and_then(|s| s.to_str()) {
                Some(name) => name,
                None => continue,
            };
            if file_name.starts_with('.') {
                continue;
            }
            if let Ok(ft) = entry.file_type() {
                if ft.is_dir() {
                    collect_supported_files_recursive(&path, file_types, out);
                } else if ft.is_file() && file_types.is_supported_file(file_name) {
                    out.push(path);
                }
            }
        }
    }
}

pub struct VaultFilesStream {
    pub engine: Arc<NavigationEngine>,
}

impl Serialize for VaultFilesStream {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let count = self.engine.notes.len();
        let mut seq = serializer.serialize_seq(Some(count))?;
        for entry in self.engine.notes.iter() {
            let meta = entry.value();
            let path = meta.path.as_str();
            let name = path.rsplit('/').next().unwrap_or(path);
            let basename = name.rsplit_once('.').map(|(base, _)| base).unwrap_or(name);
            let extension = name.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("");
            let parent = path.rfind('/').map(|index| &path[..index]);

            let file_ref = VaultFileRef {
                path,
                name,
                basename,
                extension,
                parent,
                stat: VaultFileStatRef {
                    ctime: meta.created_nanos.map(|value| value / 1_000_000),
                    mtime: meta.mtime_nanos / 1_000_000,
                    size: meta.size_bytes,
                },
                view_mode: meta.view_mode.as_deref(),
                sync_state: Some(meta.sync_state.as_str()),
                is_drawio: meta.is_drawio,
            };
            seq.serialize_element(&file_ref)?;
        }
        seq.end()
    }
}
