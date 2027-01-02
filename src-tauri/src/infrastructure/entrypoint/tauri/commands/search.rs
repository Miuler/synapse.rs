use crate::domain::search::full_text::{FullTextIndexStatus, FullTextSearchResponse};
use crate::domain::search::note_search_repository::{NoteSearchRepository, SearchResult};
use crate::infrastructure::config::state::AppState;
use crate::infrastructure::entrypoint::tauri::dto::QuickOpenSearchResult;
use crate::infrastructure::repository::nucleo::note_search_repository_impl::NoteSearchRepositoryImpl;
use std::collections::HashMap;
use tauri::State;

#[tauri::command(async)]
pub fn search_items_command(query: String, items: Vec<String>) -> Vec<SearchResult> {
    let search_service = NoteSearchRepositoryImpl::new();
    search_service.search_items(&query, &items)
}

#[tauri::command]
pub async fn search_notes_command(
    state: State<'_, AppState>,
    query: String,
) -> Result<QuickOpenSearchResult, String> {
    let engine = {
        let guard = state.navigation_engine.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let Some(engine) = engine else {
        return Ok(QuickOpenSearchResult {
            results: Vec::new(),
            folders: Vec::new(),
            total_files: 0,
            matched_files: 0,
        });
    };

    tauri::async_runtime::spawn_blocking(move || {
        let (matches, total_files, matched_files) = engine.search_with_stats(&query, 50);
        let recent_notes = engine.get_recent_notes(15);
        let recent_set: std::collections::HashSet<compact_str::CompactString> =
            recent_notes.into_iter().map(|n| n.path).collect();

        let results = matches
            .into_iter()
            .enumerate()
            .map(|(idx, m)| {
                let is_recent = recent_set.contains(&m.path);
                let tags = if !m.tags.is_empty() {
                    Some(m.tags.iter().map(|t| t.to_string()).collect())
                } else {
                    None
                };
                SearchResult {
                    text: m.title.to_string(),
                    score: (1000_u32).saturating_sub(idx as u32 * 10),
                    match_indices: Vec::new(),
                    note_path: Some(m.path.to_string()),
                    is_recent: Some(is_recent),
                    last_opened_nanos: m.last_opened_nanos,
                    tags,
                }
            })
            .collect();
        let (folders, _) = if !query.trim().is_empty() {
            engine.search_folders(&query, 10, 0)
        } else {
            (Vec::new(), 0)
        };

        Ok(QuickOpenSearchResult {
            results,
            folders,
            total_files,
            matched_files,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn full_text_search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<FullTextSearchResponse, String> {
    let ft_components = {
        let guard = state.full_text.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let Some(ft_components) = ft_components else {
        return Ok(FullTextSearchResponse {
            hits: Vec::new(),
            total_hits: 0,
            elapsed_ms: 0.0,
            status: FullTextIndexStatus::default(),
        });
    };

    let start = std::time::Instant::now();
    

    tauri::async_runtime::spawn_blocking(move || {
        let (hits, total_hits) = ft_components.search_use_case.execute(
            crate::application::dto::search::search_full_text_query::SearchFullTextQuery {
                text: query,
                limit,
            },
        )?;
        let status = ft_components.indexer.status();
        let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
        Ok(FullTextSearchResponse {
            hits,
            total_hits,
            elapsed_ms,
            status,
        })
    })
    .await
    .map_err(|e| format!("Search task error: {}", e))?
}

#[tauri::command(async)]
pub fn get_full_text_index_status(
    state: State<'_, AppState>,
) -> Result<FullTextIndexStatus, String> {
    let guard = state.full_text.lock().map_err(|e| e.to_string())?;
    let Some(ref ft_components) = *guard else {
        return Ok(FullTextIndexStatus::default());
    };
    Ok(ft_components.indexer.status())
}

#[tauri::command]
pub fn rebuild_full_text_index(state: State<'_, AppState>) -> Result<(), String> {
    let guard = state.full_text.lock().map_err(|e| e.to_string())?;
    let Some(ref ft_components) = *guard else {
        return Ok(());
    };
    ft_components.indexer.rebuild()
}

#[tauri::command(async)]
pub fn resolve_vault_link(
    state: State<'_, AppState>,
    link: String,
    base_file: Option<String>,
) -> Result<Option<String>, String> {
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(None);
    };
    Ok(engine.resolve_link_path_with_base(&link, base_file.as_deref()))
}

/// Resultado de resolver un enlace: `resolved` (con `path`), `ambiguous` (con `candidates`) o `missing`.
#[derive(serde::Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum LinkResolutionDto {
    Resolved { path: String },
    Ambiguous { candidates: Vec<String> },
    Missing,
}

/// Resuelve un enlace distinguiendo «no existe» de «hay varios archivos con ese nombre».
#[tauri::command(async)]
pub fn resolve_vault_link_detailed(
    state: State<'_, AppState>,
    link: String,
    base_file: Option<String>,
) -> Result<LinkResolutionDto, String> {
    use crate::domain::service::link_resolver::LinkResolution;
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(LinkResolutionDto::Missing);
    };
    Ok(match engine.resolve_link_detailed_with_base(&link, base_file.as_deref()) {
        LinkResolution::Resolved(path) => LinkResolutionDto::Resolved { path },
        LinkResolution::Ambiguous(candidates) => LinkResolutionDto::Ambiguous { candidates },
        LinkResolution::NotFound => LinkResolutionDto::Missing,
    })
}

#[tauri::command(async)]
pub fn resolve_vault_links(
    state: State<'_, AppState>,
    links: Vec<String>,
    base_file: Option<String>,
) -> Result<HashMap<String, String>, String> {
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(HashMap::new());
    };
    Ok(engine.resolve_link_paths_with_base(&links, base_file.as_deref()))
}

#[tauri::command(async)]
pub fn render_markdown_wikilinks(
    state: State<'_, AppState>,
    content: String,
    base_file: Option<String>,
) -> Result<String, String> {
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(content);
    };
    Ok(engine.render_wikilinks_in_markdown_with_base(&content, base_file.as_deref()))
}

#[tauri::command(async)]
pub fn get_vault_graph(
    state: State<'_, AppState>,
    focus_path: Option<String>,
    depth: Option<usize>,
) -> Result<crate::domain::graph::graph::VaultGraphData, String> {
    // Sin retener el candado mientras se calcula
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(crate::domain::graph::graph::VaultGraphData::default());
    };
    Ok(engine.get_vault_graph(focus_path.as_deref(), depth))
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct TagCountItem {
    pub tag: String,
    pub count: usize,
}

#[tauri::command(async)]
pub fn get_vault_tags(state: State<'_, AppState>) -> Result<Vec<TagCountItem>, String> {
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(Vec::new());
    };
    let tags = engine.get_vault_tags();
    Ok(tags
        .into_iter()
        .map(|(tag, count)| TagCountItem { tag, count })
        .collect())
}

#[tauri::command(async)]
pub fn get_notes_by_tag(state: State<'_, AppState>, tag: String) -> Result<Vec<String>, String> {
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(Vec::new());
    };
    Ok(engine.get_notes_by_tag(&tag))
}

#[tauri::command]
pub async fn search_folders_command(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<Vec<crate::domain::vault::folder::FolderMeta>, String> {
    let engine = {
        let guard = state.navigation_engine.lock().map_err(|e| e.to_string())?;
        guard.clone()
    };
    let Some(engine) = engine else {
        return Ok(Vec::new());
    };

    let lim = limit.unwrap_or(20);
    let off = offset.unwrap_or(0);

    tauri::async_runtime::spawn_blocking(move || {
        let (folders, _) = engine.search_folders(&query, lim, off);
        Ok(folders)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn get_note_backlinks_and_relations(
    state: State<'_, AppState>,
    target_path: String,
) -> Result<crate::domain::graph::graph::NoteBacklinksReport, String> {
    let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
    let Some(engine) = engine else {
        return Ok(crate::domain::graph::graph::NoteBacklinksReport::default());
    };
    Ok(engine.get_note_backlinks_and_relations(&target_path))
}
