//! Comandos Tauri puente para lógica de dominio migrada a Rust (tableros, plugins, atajos, OKF).

use crate::domain::board::query_sync::{
    BoardFilter, FieldConflict, detect_field_conflicts, matches_filters,
};
use crate::domain::config::shortcuts::{find_shortcut_conflicts, normalize_shortcut};
use crate::domain::okf::index_actions::{remove_index_entry, upsert_index_entry};
use crate::domain::plugin::registry::CommunityPluginManifest;
use serde_json::Value;
use std::collections::HashMap;

#[tauri::command]
pub fn board_detect_field_conflicts(
    base: HashMap<String, Value>,
    local: HashMap<String, Value>,
    remote: HashMap<String, Value>,
    fields: Vec<String>,
) -> Vec<FieldConflict> {
    let field_refs: Vec<&str> = fields.iter().map(String::as_str).collect();
    detect_field_conflicts(&base, &local, &remote, &field_refs)
}

#[tauri::command]
pub fn board_matches_filters(
    row: HashMap<String, Value>,
    filters: Vec<BoardFilter>,
) -> bool {
    matches_filters(&row, &filters)
}

#[tauri::command]
pub fn plugin_validate_manifest(manifest: CommunityPluginManifest) -> Result<(), String> {
    manifest.validate()
}

#[tauri::command]
pub fn shortcuts_normalize(raw: String) -> String {
    normalize_shortcut(&raw)
}

#[tauri::command]
pub fn shortcuts_find_conflicts(
    bindings: HashMap<String, String>,
) -> HashMap<String, Vec<String>> {
    find_shortcut_conflicts(&bindings)
}

#[tauri::command]
pub fn okf_upsert_index_entry(content: String, entry_line: String) -> String {
    upsert_index_entry(&content, &entry_line)
}

#[tauri::command]
pub fn okf_remove_index_entry(content: String, entry_line: String) -> String {
    remove_index_entry(&content, &entry_line)
}
