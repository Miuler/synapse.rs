use crate::domain::config::config::IndexingConfig;
use crate::domain::search::full_text::{FullTextDocument, FullTextIndexStatus};
use crate::domain::search::full_text_index::FullTextIndex;
use crate::domain::search::indexed_document_repository::IndexedDocumentRepository;
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::infrastructure::repository::tantivy::full_text_index_impl::FullTextIndexImpl;
use crate::infrastructure::search::content_extractor;
use rayon::prelude::*;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

/// Cambio pendiente de indexar.
enum IndexChange {
    Upserted(Vec<String>),
    Removed(Vec<String>),
}

enum IndexerCmd {
    Change(IndexChange),
    FullSync,
    Rebuild,
    Pause,
    Resume,
    Shutdown,
}

pub type StatusCallback = Arc<dyn Fn(FullTextIndexStatus) + Send + Sync>;

pub struct FtsIndexer {
    tx: mpsc::Sender<IndexerCmd>,
    worker_handle: Mutex<Option<thread::JoinHandle<()>>>,
    index: Arc<FullTextIndexImpl>,
    pending_count: Arc<AtomicUsize>,
    is_indexing: Arc<AtomicBool>,
    cancel_token: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
    current_file: Arc<Mutex<Option<String>>>,
    total_to_index: Arc<AtomicUsize>,
    indexed_in_batch: Arc<AtomicUsize>,
    recent_files: Arc<Mutex<Vec<String>>>,
    on_status_change: Arc<Mutex<Option<StatusCallback>>>,
}

impl FtsIndexer {
    pub fn start(
        vault_path: PathBuf,
        file_types: SupportedFileTypes,
        index: Arc<FullTextIndexImpl>,
    ) -> Arc<Self> {
        let indexing = crate::domain::config::config::AppConfig::default().indexing;
        Self::start_with_config(vault_path, file_types, indexing, index)
    }

    pub fn start_with_config(
        vault_path: PathBuf,
        file_types: SupportedFileTypes,
        indexing: IndexingConfig,
        index: Arc<FullTextIndexImpl>,
    ) -> Arc<Self> {
        let (tx, rx) = mpsc::channel::<IndexerCmd>();

        let pending_count = Arc::new(AtomicUsize::new(0));
        let is_indexing = Arc::new(AtomicBool::new(false));
        let cancel_token = Arc::new(AtomicBool::new(false));
        let paused = Arc::new(AtomicBool::new(false));
        let last_error = Arc::new(Mutex::new(None));
        let current_file = Arc::new(Mutex::new(None));
        let total_to_index = Arc::new(AtomicUsize::new(0));
        let indexed_in_batch = Arc::new(AtomicUsize::new(0));
        let recent_files = Arc::new(Mutex::new(Vec::new()));
        let on_status_change: Arc<Mutex<Option<StatusCallback>>> = Arc::new(Mutex::new(None));

        let worker_vault_path = vault_path;
        let worker_file_types = file_types;
        let worker_indexing = indexing;
        let worker_index = Arc::clone(&index);
        let worker_pending = Arc::clone(&pending_count);
        let worker_is_indexing = Arc::clone(&is_indexing);
        let worker_cancel_token = Arc::clone(&cancel_token);
        let worker_paused = Arc::clone(&paused);
        let worker_last_error = Arc::clone(&last_error);
        let worker_current_file = Arc::clone(&current_file);
        let worker_total_to_index = Arc::clone(&total_to_index);
        let worker_indexed_in_batch = Arc::clone(&indexed_in_batch);
        let worker_recent_files = Arc::clone(&recent_files);
        let worker_on_status_change = Arc::clone(&on_status_change);

        let handle = thread::Builder::new()
            .name("fts-indexer".to_string())
            .spawn(move || {
                let mut pending_upserts = HashSet::new();
                let mut pending_removes = HashSet::new();
                let mut last_activity = Instant::now();
                let debounce_dur = Duration::from_millis(worker_indexing.debounce_ms);

                let notify = {
                    let idx = Arc::clone(&worker_index);
                    let pend = Arc::clone(&worker_pending);
                    let is_idx = Arc::clone(&worker_is_indexing);
                    let err_l = Arc::clone(&worker_last_error);
                    let cur_f = Arc::clone(&worker_current_file);
                    let tot_i = Arc::clone(&worker_total_to_index);
                    let idx_b = Arc::clone(&worker_indexed_in_batch);
                    let rec_f = Arc::clone(&worker_recent_files);
                    let cb_l = Arc::clone(&worker_on_status_change);
                    move || {
                        if let Ok(guard) = cb_l.lock()
                            && let Some(ref cb) = *guard {
                                let status = FullTextIndexStatus {
                                    indexed_docs: idx.num_docs(),
                                    pending: pend.load(Ordering::SeqCst),
                                    is_indexing: is_idx.load(Ordering::SeqCst),
                                    in_memory_fallback: idx.is_in_memory(),
                                    last_error: err_l.lock().ok().and_then(|l| l.clone()),
                                    current_file: cur_f.lock().ok().and_then(|l| l.clone()),
                                    total_to_index: tot_i.load(Ordering::SeqCst),
                                    indexed_in_batch: idx_b.load(Ordering::SeqCst),
                                    recent_files: rec_f.lock().ok().map(|l| l.clone()).unwrap_or_default(),
                                };
                                cb(status);
                            }
                    }
                };

                // Hash del texto indexado de dibujos (Excalidraw): si solo cambian trazos/colores el texto no varía
                let drawing_text_hashes: dashmap::DashMap<String, u64> = dashmap::DashMap::new();

                let process_batch = |upserts: &mut HashSet<String>,
                                     removes: &mut HashSet<String>,
                                     vault: &Path,
                                     ft: &SupportedFileTypes,
                                     indexing: &IndexingConfig,
                                     idx: &FullTextIndexImpl,
                                     cancel: &AtomicBool,
                                     err_lock: &Arc<Mutex<Option<String>>>,
                                     cur_f: &Arc<Mutex<Option<String>>>,
                                     tot_i: &Arc<AtomicUsize>,
                                     idx_b: &Arc<AtomicUsize>,
                                     rec_f: &Arc<Mutex<Vec<String>>>,
                                     notify_fn: &(dyn Fn() + Send + Sync)| {
                    if upserts.is_empty() && removes.is_empty() {
                        return;
                    }

                    if cancel.load(Ordering::Acquire) {
                        if let Err(e) = idx.flush_and_release_writer()
                            && let Ok(mut l) = err_lock.lock()
                        {
                            *l = Some(format!("FTS flush error: {}", e));
                        }
                        return;
                    }

                    // 1. Procesar eliminaciones
                    if !removes.is_empty() {
                        let to_remove: Vec<String> = removes.drain().collect();
                        // Si la ruta eliminada es una carpeta, eliminar todas las notas hijas
                        let mut final_deletions = Vec::new();
                        if let Ok(indexed) = idx.indexed_versions() {
                            for del in &to_remove {
                                final_deletions.push(del.clone());
                                let prefix = format!("{}/", del.trim_end_matches('/'));
                                for path in indexed.keys() {
                                    if path.starts_with(&prefix) {
                                        final_deletions.push(path.clone());
                                    }
                                }
                            }
                        } else {
                            final_deletions = to_remove;
                        }

                        if let Err(e) = idx.delete(&final_deletions)
                            && let Ok(mut l) = err_lock.lock() {
                                *l = Some(format!("FTS delete error: {}", e));
                            }
                    }

                    // 2. Procesar inserciones / modificaciones concurrentemente
                    if !upserts.is_empty() && !cancel.load(Ordering::Acquire) {
                        let targets: Vec<String> = upserts.drain().collect();
                        let targets_len = targets.len();
                        tot_i.store(targets_len, Ordering::SeqCst);
                        idx_b.store(0, Ordering::SeqCst);
                        notify_fn();

                        let docs: Vec<FullTextDocument> = targets
                            .into_par_iter()
                            .filter_map(|rel_str| {
                                if cancel.load(Ordering::Acquire) {
                                    return None;
                                }
                                let abs = vault.join(&rel_str);
                                let meta = fs::metadata(&abs).ok()?;
                                if !meta.is_file() {
                                    return None;
                                }

                                // Un modelo 3D, un vídeo o un audio no tiene texto: no se lee del disco
                                if ft.is_textless_file(&rel_str) {
                                    return None;
                                }

                                // De las imágenes solo pasan las que llevan un diagrama de draw.io
                                if ft.is_image_file(&rel_str)
                                    && !super::drawio_extractor::file_has_drawio(&abs)
                                {
                                    return None;
                                }

                                let bytes = fs::read(&abs).ok()?;
                                let content_extractor::Extracted { kind, title, body, headings, layout, truncated } = content_extractor::extract_document(
                                    Path::new(&rel_str),
                                    &bytes,
                                    ft,
                                    indexing,
                                )?;

                                let count = idx_b.fetch_add(1, Ordering::SeqCst) + 1;
                                if let Ok(mut l) = cur_f.lock() {
                                    *l = Some(rel_str.clone());
                                }
                                if let Ok(mut r) = rec_f.lock()
                                    && !r.contains(&rel_str) {
                                        if r.len() >= 10 {
                                            r.remove(0);
                                        }
                                        r.push(rel_str.clone());
                                    }
                                if count.is_multiple_of(5) || count == targets_len {
                                    notify_fn();
                                }

                                let mtime_nanos = meta
                                    .modified()
                                    .ok()
                                    .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                                    .map(|d| d.as_nanos() as u64)
                                    .unwrap_or(0);

                                if kind == crate::domain::search::full_text::DocumentKind::Excalidraw {
                                    use std::hash::{Hash, Hasher};
                                    let mut h = std::collections::hash_map::DefaultHasher::new();
                                    title.hash(&mut h);
                                    body.hash(&mut h);
                                    let digest = h.finish();
                                    if drawing_text_hashes.insert(rel_str.clone(), digest) == Some(digest) {
                                        return None;
                                    }
                                }

                                Some(FullTextDocument {
                                    path: rel_str,
                                    title,
                                    body,
                                    headings,
                                    kind,
                                    mtime_nanos,
                                    layout,
                                    truncated,
                                })
                            })
                            .collect();

                        if !docs.is_empty()
                            && let Err(e) = idx.upsert(docs)
                                && let Ok(mut l) = err_lock.lock() {
                                    *l = Some(format!("FTS upsert error: {}", e));
                                }
                    }

                    // 3. Commit unificado (si se pausó/canceló, persiste y libera el escritor)
                    let commit_res = if cancel.load(Ordering::Acquire) {
                        idx.flush_and_release_writer()
                    } else {
                        idx.commit()
                    };
                    if let Err(e) = commit_res
                        && let Ok(mut l) = err_lock.lock() {
                            *l = Some(format!("FTS commit error: {}", e));
                        }

                    if let Ok(mut l) = cur_f.lock() {
                        *l = None;
                    }
                    tot_i.store(0, Ordering::SeqCst);
                    idx_b.store(0, Ordering::SeqCst);
                    notify_fn();
                };

                loop {
                    match rx.recv_timeout(Duration::from_millis(100)) {
                        Ok(IndexerCmd::Change(change)) => {
                            worker_is_indexing.store(true, Ordering::SeqCst);
                            match change {
                                IndexChange::Upserted(paths) => {
                                    for p in paths {
                                        pending_upserts.insert(p);
                                    }
                                }
                                IndexChange::Removed(paths) => {
                                    for p in &paths {
                                        pending_upserts.remove(p);
                                    }
                                    for p in paths {
                                        pending_removes.insert(p);
                                    }
                                }
                            }
                            last_activity = Instant::now();
                            worker_pending
                                .store(pending_upserts.len() + pending_removes.len(), Ordering::SeqCst);
                            notify();
                        }
                        Ok(IndexerCmd::FullSync) => {
                            if worker_paused.load(Ordering::Acquire) {
                                continue;
                            }
                            worker_is_indexing.store(true, Ordering::SeqCst);
                            notify();
                            perform_full_sync(
                                &worker_vault_path,
                                &worker_file_types,
                                &worker_indexing,
                                &worker_index,
                                &worker_cancel_token,
                                &worker_last_error,
                                &worker_current_file,
                                &worker_total_to_index,
                                &worker_indexed_in_batch,
                                &worker_recent_files,
                                &notify,
                            );
                            worker_is_indexing.store(false, Ordering::SeqCst);
                            worker_pending.store(0, Ordering::SeqCst);
                            notify();
                        }
                        Ok(IndexerCmd::Rebuild) => {
                            if worker_paused.load(Ordering::Acquire) {
                                continue;
                            }
                            worker_is_indexing.store(true, Ordering::SeqCst);
                            notify();
                            let _ = worker_index.delete_all();
                            let _ = worker_index.commit();
                            perform_full_sync(
                                &worker_vault_path,
                                &worker_file_types,
                                &worker_indexing,
                                &worker_index,
                                &worker_cancel_token,
                                &worker_last_error,
                                &worker_current_file,
                                &worker_total_to_index,
                                &worker_indexed_in_batch,
                                &worker_recent_files,
                                &notify,
                            );
                            worker_is_indexing.store(false, Ordering::SeqCst);
                            worker_pending.store(0, Ordering::SeqCst);
                            notify();
                        }
                        Ok(IndexerCmd::Pause) => {
                            if let Err(e) = worker_index.flush_and_release_writer()
                                && let Ok(mut l) = worker_last_error.lock()
                            {
                                *l = Some(format!("FTS pause flush error: {}", e));
                            }
                            worker_is_indexing.store(false, Ordering::SeqCst);
                            notify();
                        }
                        Ok(IndexerCmd::Resume) => {
                            if worker_paused.load(Ordering::Acquire) {
                                continue;
                            }
                            worker_is_indexing.store(true, Ordering::SeqCst);
                            notify();
                            perform_full_sync(
                                &worker_vault_path,
                                &worker_file_types,
                                &worker_indexing,
                                &worker_index,
                                &worker_cancel_token,
                                &worker_last_error,
                                &worker_current_file,
                                &worker_total_to_index,
                                &worker_indexed_in_batch,
                                &worker_recent_files,
                                &notify,
                            );
                            worker_is_indexing.store(false, Ordering::SeqCst);
                            worker_pending.store(
                                pending_upserts.len() + pending_removes.len(),
                                Ordering::SeqCst,
                            );
                            notify();
                        }
                        Ok(IndexerCmd::Shutdown) => {
                            // Flush final antes de salir y liberar descriptores explícitamente
                            if !worker_cancel_token.load(Ordering::Acquire) {
                                process_batch(
                                    &mut pending_upserts,
                                    &mut pending_removes,
                                    &worker_vault_path,
                                    &worker_file_types,
                                    &worker_indexing,
                                    &worker_index,
                                    &worker_cancel_token,
                                    &worker_last_error,
                                    &worker_current_file,
                                    &worker_total_to_index,
                                    &worker_indexed_in_batch,
                                    &worker_recent_files,
                                    &notify,
                                );
                            }
                            let _ = worker_index.flush_and_release_writer();
                            break;
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            if !worker_paused.load(Ordering::Acquire)
                                && (!pending_upserts.is_empty() || !pending_removes.is_empty())
                                && last_activity.elapsed() >= debounce_dur
                            {
                                process_batch(
                                    &mut pending_upserts,
                                    &mut pending_removes,
                                    &worker_vault_path,
                                    &worker_file_types,
                                    &worker_indexing,
                                    &worker_index,
                                    &worker_cancel_token,
                                    &worker_last_error,
                                    &worker_current_file,
                                    &worker_total_to_index,
                                    &worker_indexed_in_batch,
                                    &worker_recent_files,
                                    &notify,
                                );
                                worker_is_indexing.store(false, Ordering::SeqCst);
                                worker_pending.store(0, Ordering::SeqCst);
                                notify();
                            }
                        }
                        Err(mpsc::RecvTimeoutError::Disconnected) => {
                            let _ = worker_index.flush_and_release_writer();
                            break;
                        }
                    }
                }
            })
            .expect("Fallo al iniciar hilo fts-indexer");

        let indexer = Arc::new(Self {
            tx,
            worker_handle: Mutex::new(Some(handle)),
            index,
            pending_count,
            is_indexing,
            cancel_token,
            paused,
            last_error,
            current_file,
            total_to_index,
            indexed_in_batch,
            recent_files,
            on_status_change,
        });

        // Disparar sincronización inicial en segundo plano
        let _ = indexer.tx.send(IndexerCmd::FullSync);

        indexer
    }

    pub fn set_on_status_change(&self, cb: StatusCallback) {
        if let Ok(mut lock) = self.on_status_change.lock() {
            *lock = Some(cb);
        }
    }

    pub fn status(&self) -> FullTextIndexStatus {
        FullTextIndexStatus {
            indexed_docs: self.index.num_docs(),
            pending: self.pending_count.load(Ordering::SeqCst),
            is_indexing: self.is_indexing.load(Ordering::SeqCst),
            in_memory_fallback: self.index.is_in_memory(),
            last_error: self.last_error.lock().ok().and_then(|l| l.clone()),
            current_file: self.current_file.lock().ok().and_then(|l| l.clone()),
            total_to_index: self.total_to_index.load(Ordering::SeqCst),
            indexed_in_batch: self.indexed_in_batch.load(Ordering::SeqCst),
            recent_files: self
                .recent_files
                .lock()
                .ok()
                .map(|l| l.clone())
                .unwrap_or_default(),
        }
    }

    pub fn rebuild(&self) -> Result<(), String> {
        self.tx
            .send(IndexerCmd::Rebuild)
            .map_err(|e| format!("Failed to request index rebuild: {}", e))
    }

    /// Pausa la indexación de forma segura: activa la bandera de parada para interrumpir
    /// entre documentos, persiste inmediatamente el estado en disco y libera los descriptores
    /// del `IndexWriter` mediante `drop`.
    pub fn pause(&self) -> Result<(), String> {
        self.paused.store(true, Ordering::Release);
        self.cancel_token.store(true, Ordering::Release);
        self.tx
            .send(IndexerCmd::Pause)
            .map_err(|e| format!("Failed to pause indexer: {}", e))
    }

    /// Reanuda la indexación tras una pausa, retomando los documentos pendientes.
    pub fn resume(&self) -> Result<(), String> {
        self.cancel_token.store(false, Ordering::Release);
        self.paused.store(false, Ordering::Release);
        self.tx
            .send(IndexerCmd::Resume)
            .map_err(|e| format!("Failed to resume indexer: {}", e))
    }

    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::Acquire)
    }

    /// Detiene el hilo de indexación de forma síncrona y segura: activa la bandera de parada,
    /// persiste el estado en disco, libera los descriptores del `IndexWriter` y espera a que
    /// el hilo termine. Es idempotente.
    pub fn shutdown(&self) {
        self.cancel_token.store(true, Ordering::Release);
        self.paused.store(true, Ordering::Release);
        let _ = self.tx.send(IndexerCmd::Shutdown);
        if let Ok(mut lock) = self.worker_handle.lock()
            && let Some(handle) = lock.take()
        {
            let _ = handle.join();
        }
    }
}

impl IndexedDocumentRepository for FtsIndexer {
    fn schedule_upsert(&self, paths: Vec<String>) {
        let _ = self
            .tx
            .send(IndexerCmd::Change(IndexChange::Upserted(paths)));
    }

    fn schedule_removal(&self, paths: Vec<String>) {
        let _ = self
            .tx
            .send(IndexerCmd::Change(IndexChange::Removed(paths)));
    }
}

impl Drop for FtsIndexer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[allow(clippy::too_many_arguments)]
fn perform_full_sync(
    vault_path: &Path,
    file_types: &SupportedFileTypes,
    indexing: &IndexingConfig,
    index: &FullTextIndexImpl,
    cancel_token: &AtomicBool,
    error_lock: &Arc<Mutex<Option<String>>>,
    cur_f: &Arc<Mutex<Option<String>>>,
    tot_i: &Arc<AtomicUsize>,
    idx_b: &Arc<AtomicUsize>,
    rec_f: &Arc<Mutex<Vec<String>>>,
    notify_fn: &(dyn Fn() + Send + Sync),
) {
    if cancel_token.load(Ordering::Acquire) {
        let _ = index.flush_and_release_writer();
        return;
    }

    let indexed = match index.indexed_versions() {
        Ok(v) => v,
        Err(e) => {
            if let Ok(mut l) = error_lock.lock() {
                *l = Some(format!("Failed to read indexed versions: {}", e));
            }
            return;
        }
    };

    let mut seen_paths = HashSet::new();
    let mut to_index_paths = Vec::new();

    let ignore_matcher = Arc::new(
        crate::infrastructure::entrypoint::subscriber::vault_watcher::build_vault_ignore_matcher(
            vault_path,
        ),
    );
    let vault_root_for_walk = vault_path.to_path_buf();
    let matcher_for_walk = Arc::clone(&ignore_matcher);

    for entry_res in jwalk::WalkDir::new(vault_path)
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
        if cancel_token.load(Ordering::Acquire) {
            let _ = index.flush_and_release_writer();
            return;
        }

        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };

        if !entry.file_type.is_file() {
            continue;
        }

        let abs_path = entry.path();
        let file_name = match abs_path.file_name().and_then(|s| s.to_str()) {
            Some(n) => n,
            None => continue,
        };

        if file_name.starts_with('.')
            || !file_types.is_supported_file(file_name)
            || file_types.is_textless_file(file_name)
            || (file_types.is_image_file(file_name)
                && !super::drawio_extractor::file_has_drawio(&abs_path))
        {
            continue;
        }

        let rel_path_str = match abs_path.strip_prefix(vault_path) {
            Ok(rel) => rel.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };

        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };

        let mtime_nanos: u64 = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);

        seen_paths.insert(rel_path_str.clone());

        let needs_indexing = match indexed.get(&rel_path_str) {
            Some(&existing_mtime) => existing_mtime != mtime_nanos,
            None => true,
        };

        if needs_indexing {
            to_index_paths.push((rel_path_str, mtime_nanos));
        }
    }

    // 1. Eliminar documentos que ya no existen en el disco
    let to_delete: Vec<String> = indexed
        .keys()
        .filter(|p| !seen_paths.contains(*p))
        .cloned()
        .collect();

    if !to_delete.is_empty()
        && let Err(e) = index.delete(&to_delete)
        && let Ok(mut l) = error_lock.lock()
    {
        *l = Some(format!("Sync delete error: {}", e));
    }

    // 2. Indexar archivos nuevos o modificados en paralelo con rayon
    if !to_index_paths.is_empty() && !cancel_token.load(Ordering::Acquire) {
        let total = to_index_paths.len();
        tot_i.store(total, Ordering::SeqCst);
        idx_b.store(0, Ordering::SeqCst);
        notify_fn();

        let docs: Vec<FullTextDocument> = to_index_paths
            .into_par_iter()
            .filter_map(|(rel_str, mtime_nanos)| {
                if cancel_token.load(Ordering::Acquire) {
                    return None;
                }
                let abs = vault_path.join(&rel_str);
                let bytes = fs::read(&abs).ok()?;
                let content_extractor::Extracted {
                    kind,
                    title,
                    body,
                    headings,
                    layout,
                    truncated,
                } = content_extractor::extract_document(
                    Path::new(&rel_str),
                    &bytes,
                    file_types,
                    indexing,
                )?;

                let count = idx_b.fetch_add(1, Ordering::SeqCst) + 1;
                if let Ok(mut l) = cur_f.lock() {
                    *l = Some(rel_str.clone());
                }
                if let Ok(mut r) = rec_f.lock()
                    && !r.contains(&rel_str)
                {
                    if r.len() >= 10 {
                        r.remove(0);
                    }
                    r.push(rel_str.clone());
                }
                if count.is_multiple_of(5) || count == total {
                    notify_fn();
                }

                Some(FullTextDocument {
                    path: rel_str,
                    title,
                    body,
                    headings,
                    kind,
                    mtime_nanos,
                    layout,
                    truncated,
                })
            })
            .collect();

        if !docs.is_empty()
            && let Err(e) = index.upsert(docs)
            && let Ok(mut l) = error_lock.lock()
        {
            *l = Some(format!("Sync upsert error: {}", e));
        }
    }

    // 3. Commit (si se pausó/canceló, persiste inmediatamente y libera el escritor)
    if cancel_token.load(Ordering::Acquire) {
        let _ = index.flush_and_release_writer();
    } else if !to_delete.is_empty() || seen_paths.len() != indexed.len() {
        let _ = index.commit();
    }

    if let Ok(mut l) = cur_f.lock() {
        *l = None;
    }
    tot_i.store(0, Ordering::SeqCst);
    idx_b.store(0, Ordering::SeqCst);
    notify_fn();
    crate::infrastructure::config::memory::release_freed_memory();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::search::full_text::FullTextQuery;
    use tempfile::tempdir;

    #[test]
    fn pause_persists_state_and_releases_writer_then_resume_continues() {
        let vault_dir = tempdir().unwrap();
        let fts_dir = vault_dir.path().join(".synapse").join("fts");

        fs::write(vault_dir.path().join("nota1.md"), "# Primera\nContenido inicial").unwrap();

        let index = Arc::new(FullTextIndexImpl::open_or_create(&fts_dir).unwrap());
        let indexer = FtsIndexer::start(
            vault_dir.path().to_path_buf(),
            SupportedFileTypes::default(),
            Arc::clone(&index),
        );

        // Esperar a que termine la sincronización inicial
        for _ in 0..100 {
            if !indexer.status().is_indexing && index.num_docs() >= 1 {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(index.num_docs(), 1);
        assert!(index.has_active_writer());

        // Pausar: debe persistir y liberar el IndexWriter mediante drop
        indexer.pause().unwrap();
        assert!(indexer.is_paused());

        for _ in 0..100 {
            if !index.has_active_writer() {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert!(
            !index.has_active_writer(),
            "El IndexWriter debe haberse liberado al pausar"
        );

        // Verificar que el estado persistido es íntegro y buscable
        let (hits, _) = index
            .search(&FullTextQuery {
                text: "Contenido".to_string(),
                limit: 10,
                prefix_last_term: false,
                lines: None,
                exact: Vec::new(),
            })
            .unwrap();
        assert_eq!(hits.len(), 1);

        // Agregar una segunda nota mientras está pausado: no debe indexarse aún
        fs::write(vault_dir.path().join("nota2.md"), "# Segunda\nTexto pausado").unwrap();
        indexer.schedule_upsert(vec!["nota2.md".to_string()]);
        thread::sleep(Duration::from_millis(150));
        assert_eq!(index.num_docs(), 1);
        assert!(!index.has_active_writer());

        // Reanudar: debe re-adquirir el escritor e indexar la nueva nota
        indexer.resume().unwrap();
        assert!(!indexer.is_paused());

        for _ in 0..100 {
            if !indexer.status().is_indexing && index.num_docs() >= 2 {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(index.num_docs(), 2);

        // Al hacer drop del indexador, debe detenerse limpiamente y liberar el escritor
        drop(indexer);
        assert!(!index.has_active_writer());
    }
}
