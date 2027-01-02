use compact_str::CompactString;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub type NoteId = u32;

/// Estado de sincronización del archivo (Local, Ghost/Remoto, Cached, Pinned).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum NoteSyncState {
    #[default]
    Local, // Presente físicamente en el disco local
    Ghost,  // Solo metadatos (en la nube / placeholder sin descargar)
    Cached, // Descargado temporalmente en caché local (desalojable por LRU)
    Pinned, // Fijado explícitamente para permanencia offline
}

impl NoteSyncState {
    pub fn as_str(&self) -> &'static str {
        match self {
            NoteSyncState::Local => "local",
            NoteSyncState::Ghost => "ghost",
            NoteSyncState::Cached => "cached",
            NoteSyncState::Pinned => "pinned",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct NoteMeta {
    pub id: NoteId,
    pub path: CompactString,  // Ruta relativa normalizada
    pub title: CompactString, // Título derivado del H1 o nombre de archivo
    #[serde(default)]
    pub tags: Vec<CompactString>, // Tags normalizados (YAML frontmatter + hashtags inline)
    pub mtime_nanos: u128,    // Timestamp de modificación en nanosegundos (cuándo se editó)
    pub size_bytes: u64,      // Tamaño en bytes para detección rápida de cambios
    #[serde(default)]
    pub created_nanos: Option<u128>, // Timestamp de creación (cuándo se creó en el filesystem)
    #[serde(default)]
    pub last_opened_nanos: Option<u128>, // Timestamp de cuándo se abrió en un tab para ver
    #[serde(default)]
    pub is_open: bool, // Si el archivo estaba abierto en una pestaña (open tab)
    #[serde(default)]
    pub tab_order: Option<u32>, // Orden de la pestaña abierta
    #[serde(default)]
    pub is_active_tab: bool, // Si era la pestaña activa seleccionada en pantalla
    #[serde(default)]
    pub view_mode: Option<CompactString>, // Modo del archivo ("reading", "live", "source")
    #[serde(default)]
    pub sync_state: NoteSyncState, // Estado de sincronización (Local por defecto)
    #[serde(default)]
    pub is_drawio: bool, // Imagen (PNG/SVG) con un diagrama de draw.io dentro
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultFileStatDto {
    pub ctime: Option<u128>,
    pub mtime: u128,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultFileDto {
    pub path: String,
    pub name: String,
    pub basename: String,
    pub extension: String,
    pub parent: Option<String>,
    pub stat: VaultFileStatDto,
    #[serde(default)]
    pub view_mode: Option<String>,
    #[serde(default)]
    pub sync_state: Option<String>,
    /// Imagen con un diagrama de draw.io dentro.
    #[serde(default)]
    pub is_drawio: bool,
}

#[derive(Serialize)]
pub struct VaultFileStatRef {
    pub ctime: Option<u128>,
    pub mtime: u128,
    pub size: u64,
}

#[derive(Serialize)]
pub struct VaultFileRef<'a> {
    pub path: &'a str,
    pub name: &'a str,
    pub basename: &'a str,
    pub extension: &'a str,
    pub parent: Option<&'a str>,
    pub stat: VaultFileStatRef,
    pub view_mode: Option<&'a str>,
    pub sync_state: Option<&'a str>,
    /// Imagen con un diagrama de draw.io dentro (solo se envía si es `true`).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_drawio: bool,
}

/// Archivos de la bóveda que cambiaron, como se avisa a la ventana.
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
