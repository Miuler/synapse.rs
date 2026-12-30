//! Enlaces salientes de cada nota en memoria, para armar el grafo sin releer la bóveda.
//!
//! No hay que avisar de los cambios: cada entrada recuerda la fecha y el tamaño del archivo del que
//! salió y solo se relee si ya no coinciden con `NoteMeta` (que el vigilante mantiene al día). Se
//! guarda el destino tal como está escrito, sin resolver: a qué archivo apunta depende de los demás.
use super::model::{NoteId, NoteMeta};
use super::storage;
use crate::domain::graph::wikilink::WikilinkToken;
use compact_str::CompactString;
use dashmap::DashMap;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RawLink {
    pub target: CompactString,
    pub alias: Option<CompactString>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
struct NoteLinks {
    mtime_nanos: u128,
    size_bytes: u64,
    links: Vec<RawLink>,
}

pub struct LinkIndex {
    /// Archivo propio: `postcard` no admite añadir campos a la caché de notas.
    file: PathBuf,
    /// Se carga del disco la primera vez que se usa.
    entries: OnceLock<DashMap<CompactString, NoteLinks>>,
}

impl LinkIndex {
    pub fn new(notes_cache: &Path) -> Self {
        Self { file: notes_cache.with_file_name("links-v1.bin"), entries: OnceLock::new() }
    }

    /// Enlaces de las notas Markdown indexadas; lee del disco solo las nuevas o modificadas.
    pub fn refresh(&self, vault: &Path, notes: &DashMap<NoteId, NoteMeta>) -> Vec<(String, Vec<RawLink>)> {
        let entries = self.entries.get_or_init(|| {
            storage::load_map(&self.file).unwrap_or_default()
        });
        let markdown: Vec<(CompactString, u128, u64)> = notes
            .iter()
            .filter(|n| n.path.ends_with(".md") || n.path.ends_with(".markdown"))
            .map(|n| (n.path.clone(), n.mtime_nanos, n.size_bytes))
            .collect();
        let changed = AtomicBool::new(false);

        let result: Vec<(String, Vec<RawLink>)> = markdown
            .par_iter()
            .map(|(path, mtime_nanos, size_bytes)| {
                if let Some(e) = entries.get(path)
                    && e.mtime_nanos == *mtime_nanos
                    && e.size_bytes == *size_bytes
                {
                    return (path.to_string(), e.links.clone());
                }
                // Si no se puede leer no se guarda: se reintenta la próxima vez
                let Ok(content) = std::fs::read_to_string(vault.join(path.as_str())) else {
                    return (path.to_string(), Vec::new());
                };
                let links: Vec<RawLink> = WikilinkToken::extract_all(&content)
                    .into_iter()
                    .map(|w| RawLink { target: w.target.into(), alias: w.alias.map(Into::into) })
                    .collect();
                entries.insert(
                    path.clone(),
                    NoteLinks { mtime_nanos: *mtime_nanos, size_bytes: *size_bytes, links: links.clone() },
                );
                changed.store(true, Ordering::Relaxed);
                (path.to_string(), links)
            })
            .collect();

        if entries.len() > markdown.len() {
            let alive: std::collections::HashSet<&CompactString> = markdown.iter().map(|(p, ..)| p).collect();
            entries.retain(|p, _| alive.contains(p));
            changed.store(true, Ordering::Relaxed);
        }
        if changed.into_inner()
            && let Err(e) = storage::save_map(&self.file, entries)
        {
            log::warn!("No se pudo guardar el índice de enlaces: {e}");
        }
        result
    }
}
