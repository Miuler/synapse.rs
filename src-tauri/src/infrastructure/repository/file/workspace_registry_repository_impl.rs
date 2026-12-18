use crate::domain::config::config::{AppConfig, ShortcutsConfig};
use crate::domain::vault::file_types::SupportedFileTypes;
use crate::domain::workspace::workspace_registry::{RecentWorkspaceEntry, WorkspaceRegistryConfig};
use crate::domain::workspace::workspace_registry_repository::WorkspaceRegistryRepository;
use crate::infrastructure::entrypoint::subscriber::vault_watcher::{
    is_ignored_dir_or_file, should_ignore_path,
};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone)]
pub struct WorkspaceRegistryRepositoryImpl {
    config_file_path: PathBuf,
    file_types: SupportedFileTypes,
}

impl WorkspaceRegistryRepositoryImpl {
    pub fn new(file_types: SupportedFileTypes) -> Self {
        let config_dir = Self::resolve_config_dir();
        Self {
            config_file_path: config_dir.join("workspaces.json"),
            file_types,
        }
    }

    pub fn with_config_dir(config_dir: PathBuf, file_types: SupportedFileTypes) -> Self {
        Self {
            config_file_path: config_dir.join("workspaces.json"),
            file_types,
        }
    }

    pub fn resolve_config_dir() -> PathBuf {
        // Carpeta de configuración propia (pruebas, perfiles aislados): no toca la del usuario
        if let Ok(dir) = std::env::var("SYNAPSE_CONFIG_DIR") {
            let trimmed = dir.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            let trimmed = home.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed).join(".config").join("synapsers");
            }
        }
        if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            let trimmed = xdg.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed).join("synapsers");
            }
        }
        if let Ok(userprofile) = std::env::var("USERPROFILE") {
            let trimmed = userprofile.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed).join(".config").join("synapsers");
            }
        }
        PathBuf::from(".config").join("synapsers")
    }

    pub fn format_display_path(path: &Path) -> String {
        let raw = path.to_string_lossy().to_string();
        if let Ok(home) = std::env::var("HOME") {
            let clean_home = home.trim_end_matches('/');
            if !clean_home.is_empty() {
                if raw == clean_home {
                    return "~".to_string();
                }
                let prefix = format!("{}/", clean_home);
                if let Some(rest) = raw.strip_prefix(&prefix) {
                    return format!("~/{}", rest);
                }
            }
        }
        raw
    }

    pub fn extract_workspace_name(path: &Path) -> String {
        path.file_name()
            .and_then(|n| n.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("Workspace")
            .to_string()
    }

    pub fn detect_git_metadata(path: &Path) -> (bool, Option<String>) {
        if !path.is_dir() {
            return (false, None);
        }
        match gix::discover(path) {
            Ok(repo) => {
                let branch = repo
                    .head_name()
                    .ok()
                    .flatten()
                    .map(|n| n.shorten().to_string());
                (true, branch)
            }
            Err(_) => (false, None),
        }
    }

    pub fn count_supported_notes(&self, path: &Path) -> usize {
        if !path.is_dir() {
            return 0;
        }
        let file_types = &self.file_types;
        let mut count = 0usize;
        for entry_res in jwalk::WalkDir::new(path)
            .skip_hidden(true)
            .process_read_dir(|depth, _dir, _state, children| {
                if depth.is_none() {
                    return;
                }
                children.retain(|res| {
                    res.as_ref()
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
                    let abs = entry.path();
                    if let Ok(rel) = abs.strip_prefix(path)
                        && !should_ignore_path(rel) {
                            let file_name = entry.file_name.to_string_lossy();
                            if file_types.is_supported_file(&file_name) {
                                count += 1;
                            }
                        }
                }
        }
        count
    }

    fn ensure_dir_exists(&self) -> Result<(), String> {
        if let Some(parent) = self.config_file_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Could not create config directory {:?}: {}",
                    parent, e
                )
            })?;
        }
        Ok(())
    }

    fn normalize_path(path_str: &str) -> String {
        let p = PathBuf::from(path_str.trim());
        if let Ok(canon) = std::fs::canonicalize(&p) {
            crate::domain::graph::wikilink::AssetPath::simplify_windows_path(&canon.to_string_lossy())
        } else {
            p.to_string_lossy().trim_end_matches('/').to_string()
        }
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64
    }

    pub fn default_shortcuts_jsonc_template() -> &'static str {
        r#"{
  // ============================================================================
  // Configuración de Atajos de Teclado (Shortcuts) de Synapse.rs
  // Formato: JSONC (soporta comentarios // y /* */)
  // Puedes personalizar cualquier combinación de teclas aquí.
  // Para asignar varios atajos a una misma acción, sepáralos con comas: "Alt+1, Ctrl+B"
  // ============================================================================

  // Atajos de la Pantalla de Bienvenida (Workspaces Recientes)
  "welcome": {
    // Crear un nuevo directorio de Workspace
    "new_workspace": "Ctrl+Shift+N",
    // Abrir carpeta local existente como Workspace
    "open_folder": "Ctrl+Shift+O",
    // Clonar un repositorio Git como Workspace
    "clone_git": "Ctrl+Shift+G",
    // Enfocar el buscador de Workspaces recientes
    "search_workspaces": "Ctrl+F"
  },

  // Atajos del Espacio de Trabajo y Editor
  "workspace": {
    // Buscar y abrir archivo rápidamente por nombre (Quick Open)
    "quick_open": "Ctrl+O",
    // Abrir la paleta de comandos
    "command_palette": "Ctrl+P",
    // Crear nueva nota Markdown en la bóveda activa
    "new_file": "Ctrl+N",
    // Abrir una nueva pestaña vacía
    "new_tab": "Ctrl+T",
    // Guardar / Grabar el archivo activo
    "save_file": "Ctrl+S",
    // Cerrar la pestaña activa
    "close_tab": "Ctrl+W, Ctrl+F4",
    // Dividir el panel verticalmente (Split View)
    "split_view": "Ctrl+\\",
    // Mostrar u ocultar el explorador lateral de archivos
    "toggle_sidebar": "Alt+1, Ctrl+B",
    // Mostrar u ocultar el panel del agente
    "toggle_agent": "Alt+2",
    // Ubicar el archivo activo en el árbol del explorador
    "locate_active_file": "Ctrl+Alt+1, Alt+L",
    // Buscar en el contenido de las notas (Full-Text Search)
    "search_fulltext": "Ctrl+Shift+F",
    // Abrir otra carpeta o bóveda
    "open_vault_folder": "Ctrl+Shift+O",
    // Recargar el archivo activo desde el disco
    "reload_active_file": "Ctrl+R",
    // Recargar toda la bóveda y sus metadatos
    "reload_vault": "Ctrl+Shift+R",
    // Navegar atrás en el historial de pestañas
    "nav_back": "Alt+ArrowLeft",
    // Navegar adelante en el historial de pestañas
    "nav_forward": "Alt+ArrowRight",
    // Alternar entre tema Claro y Oscuro
    "toggle_theme": "Ctrl+Shift+T",
    // Abrir la lista de temas para cambiar directo
    "pick_theme": "Ctrl+`",
    // Abrir o cerrar herramientas de desarrollo (DevTools)
    "toggle_devtools": "F12, Ctrl+Shift+I",
    // Abrir o cerrar el índice de la nota (títulos) o de un YAML/JSON (claves)
    "toggle_outline": "Ctrl+F12",
    // Cambiar a la pestaña siguiente
    "next_tab": "Ctrl+PageDown, Ctrl+Tab",
    // Cambiar a la pestaña anterior
    "prev_tab": "Ctrl+PageUp, Ctrl+Shift+Tab",
    // Pestaña siguiente y anterior solo cuando no se está escribiendo (al escribir saltan palabras)
    "next_tab_outside_text": "Ctrl+ArrowRight",
    "prev_tab_outside_text": "Ctrl+ArrowLeft",
    // Alternar entre modo Edición y modo Lectura de la nota activa
    "toggle_edit_mode": "F2, Alt+E",
    // Enviar commits locales al repositorio remoto (Git Push)
    "git_push": "Ctrl+Shift+K",
    // Aumentar el tamaño del texto en el editor y la previsualización
    "zoom_in": "Ctrl++, Ctrl+=",
    // Reducir el tamaño del texto en el editor y la previsualización
    "zoom_out": "Ctrl+-",
    // Restablecer el tamaño del texto al valor por defecto
    "zoom_reset": "Ctrl+0",
    // Marcar o desmarcar la casilla de tarea (- [ ] / - [x]) de la línea del cursor en el editor
    "toggle_task": "Ctrl+Enter",
    // Abrir el menú de acciones de IA de la nota activa (resumir, extraer acuerdos o tareas)
    "note_ai": "Ctrl+Alt+I"
  }
}
"#
    }

    fn shortcuts_file_path(&self) -> PathBuf {
        self.config_file_path
            .parent()
            .map(|p| p.join("shortcuts.jsonc"))
            .unwrap_or_else(|| PathBuf::from("shortcuts.jsonc"))
    }
}

/// Fin (exclusivo) de la cadena JSON que empieza en `start` (en la comilla de apertura).
fn json_string_end(text: &str, start: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut i = start + 1;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'"' => return Some(i + 1),
            _ => i += 1,
        }
    }
    None
}

/// Salta espacios y comentarios `//` y `/* */` desde `i`.
fn skip_jsonc_trivia(text: &str, mut i: usize) -> usize {
    let bytes = text.as_bytes();
    loop {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if text[i..].starts_with("//") {
            i = text[i..].find('\n').map_or(text.len(), |n| i + n);
        } else if text[i..].starts_with("/*") {
            i = text[i + 2..]
                .find("*/")
                .map_or(text.len(), |n| i + 2 + n + 2);
        } else {
            return i;
        }
    }
}

/// Busca la clave `key` dentro del objeto que empieza en `from` (su `{`), ignorando objetos
/// anidados, cadenas y comentarios. Devuelve la posición del valor.
fn find_jsonc_key_value(text: &str, from: usize, key: &str) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut depth = 0usize;
    let mut i = from;
    while i < bytes.len() {
        i = skip_jsonc_trivia(text, i);
        if i >= bytes.len() {
            break;
        }
        match bytes[i] {
            b'{' | b'[' => {
                depth += 1;
                i += 1;
            }
            b'}' | b']' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return None;
                }
                i += 1;
            }
            b'"' => {
                let end = json_string_end(text, i)?;
                let is_key = text[skip_jsonc_trivia(text, end)..].starts_with(':');
                if depth == 1 && is_key && &text[i + 1..end - 1] == key {
                    let colon = skip_jsonc_trivia(text, end);
                    return Some(skip_jsonc_trivia(text, colon + 1));
                }
                i = end;
            }
            _ => i += 1,
        }
    }
    None
}

/// Reemplaza (o añade) `section.action` en un JSONC conservando el resto del texto.
pub(crate) fn set_jsonc_shortcut(
    raw: &str,
    section: &str,
    action: &str,
    value: &str,
) -> Result<String, String> {
    let root = skip_jsonc_trivia(raw, 0);
    if !raw[root..].starts_with('{') {
        return Err("shortcuts.jsonc does not contain an object".to_string());
    }
    let section_start = find_jsonc_key_value(raw, root, section)
        .filter(|&p| raw[p..].starts_with('{'))
        .ok_or_else(|| format!("shortcuts.jsonc does not have section \"{section}\""))?;
    let encoded = serde_json::to_string(value).map_err(|e| e.to_string())?;

    if let Some(value_start) = find_jsonc_key_value(raw, section_start, action) {
        if !raw[value_start..].starts_with('"') {
            return Err(format!("Shortcut \"{action}\" is not a string"));
        }
        let value_end = json_string_end(raw, value_start)
            .ok_or_else(|| "Unterminated string in shortcuts.jsonc".to_string())?;
        return Ok(format!(
            "{}{}{}",
            &raw[..value_start],
            encoded,
            &raw[value_end..]
        ));
    }

    let line_start = raw[..section_start].rfind('\n').map_or(0, |n| n + 1);
    let indent: String = raw[line_start..]
        .chars()
        .take_while(|c| *c == ' ' || *c == '\t')
        .collect();
    let encoded_key = serde_json::to_string(action).map_err(|e| e.to_string())?;
    Ok(format!(
        "{}\n{indent}  {encoded_key}: {encoded},{}",
        &raw[..section_start + 1],
        &raw[section_start + 1..]
    ))
}

impl WorkspaceRegistryRepository for WorkspaceRegistryRepositoryImpl {
    fn load_registry(&self) -> Result<WorkspaceRegistryConfig, String> {
        self.ensure_dir_exists()?;
        if !self.config_file_path.exists() {
            let default_cfg = WorkspaceRegistryConfig::default();
            self.save_registry(&default_cfg)?;
            return Ok(default_cfg);
        }

        let raw = std::fs::read_to_string(&self.config_file_path).map_err(|e| {
            format!(
                "Failed to read workspace registry {:?}: {}",
                self.config_file_path, e
            )
        })?;

        if raw.trim().is_empty() {
            return Ok(WorkspaceRegistryConfig::default());
        }

        let mut cfg = serde_json::from_str::<WorkspaceRegistryConfig>(&raw).map_err(|e| {
            format!(
                "Failed to deserialize workspace registry {:?}: {}",
                self.config_file_path, e
            )
        })?;
        // Versiones anteriores guardaban `\\?\C:\…` en Windows: se pasa a la forma normal, sin duplicar
        let simplify = crate::domain::graph::wikilink::AssetPath::simplify_windows_path;
        for w in &mut cfg.workspaces {
            w.path = simplify(&w.path);
            w.display_path = simplify(&w.display_path);
        }
        let mut seen = std::collections::HashSet::new();
        cfg.workspaces.retain(|w| seen.insert(w.path.clone()));
        cfg.last_active_workspace = cfg.last_active_workspace.map(|p| simplify(&p));
        Ok(cfg)
    }

    fn save_registry(&self, config: &WorkspaceRegistryConfig) -> Result<(), String> {
        self.ensure_dir_exists()?;
        let json = serde_json::to_string_pretty(config)
            .map_err(|e| format!("Failed to serialize workspace registry: {}", e))?;
        std::fs::write(&self.config_file_path, json).map_err(|e| {
            format!(
                "Failed to save workspace registry at {:?}: {}",
                self.config_file_path, e
            )
        })
    }

    fn record_workspace_opened(
        &self,
        path: &str,
        notes_count: Option<usize>,
        git_branch: Option<String>,
        is_git_repo: Option<bool>,
    ) -> Result<RecentWorkspaceEntry, String> {
        let clean_path = Self::normalize_path(path);
        let path_buf = PathBuf::from(&clean_path);
        let exists = path_buf.is_dir();

        let mut cfg = self.load_registry().unwrap_or_default();

        let existing_entry = cfg.workspaces.iter().find(|w| w.path == clean_path);
        let existing_pinned = existing_entry.map(|w| w.pinned).unwrap_or(false);
        let existing_pinned_order = existing_entry.and_then(|w| w.pinned_order);
        let existing_notes = existing_entry.map(|w| w.notes_count);

        let computed_notes = notes_count
            .or(existing_notes)
            .unwrap_or_else(|| self.count_supported_notes(&path_buf));

        let (detected_is_git, detected_branch) = if is_git_repo.is_some() || git_branch.is_some() {
            (is_git_repo.unwrap_or(git_branch.is_some()), git_branch)
        } else {
            Self::detect_git_metadata(&path_buf)
        };

        let entry = RecentWorkspaceEntry {
            path: clean_path.clone(),
            display_path: Self::format_display_path(&path_buf),
            name: Self::extract_workspace_name(&path_buf),
            last_opened_ms: Self::now_ms(),
            pinned: existing_pinned,
            pinned_order: existing_pinned_order,
            notes_count: computed_notes,
            git_branch: detected_branch,
            is_git_repo: detected_is_git,
            exists,
        };

        cfg.workspaces.retain(|w| w.path != clean_path);
        cfg.workspaces.insert(0, entry.clone());
        cfg.last_active_workspace = Some(clean_path);

        self.save_registry(&cfg)?;
        Ok(entry)
    }

    fn toggle_pin(&self, path: &str) -> Result<Vec<RecentWorkspaceEntry>, String> {
        let clean_path = Self::normalize_path(path);
        let mut cfg = self.load_registry().unwrap_or_default();
        let next_order = cfg
            .workspaces
            .iter()
            .filter(|x| x.pinned)
            .filter_map(|x| x.pinned_order)
            .max()
            .map(|m| m + 1)
            .unwrap_or(0);

        for w in cfg.workspaces.iter_mut() {
            if w.path == clean_path || w.path == path {
                w.pinned = !w.pinned;
                w.pinned_order = if w.pinned { Some(next_order) } else { None };
                break;
            }
        }

        self.save_registry(&cfg)?;
        self.list_workspaces()
    }

    fn reorder_pinned_workspaces(
        &self,
        paths: &[String],
    ) -> Result<Vec<RecentWorkspaceEntry>, String> {
        let mut cfg = self.load_registry().unwrap_or_default();
        let normalized: Vec<(String, &str)> = paths
            .iter()
            .map(|p| (Self::normalize_path(p), p.as_str()))
            .collect();

        let mut assigned = vec![false; cfg.workspaces.len()];
        for (idx, (clean_target, raw_target)) in normalized.iter().enumerate() {
            for (w_idx, w) in cfg.workspaces.iter_mut().enumerate() {
                if w.pinned && (w.path == *clean_target || w.path == *raw_target) {
                    w.pinned_order = Some(idx as u32);
                    assigned[w_idx] = true;
                    break;
                }
            }
        }

        let mut next_order = normalized.len() as u32;
        for (w_idx, w) in cfg.workspaces.iter_mut().enumerate() {
            if w.pinned && !assigned[w_idx] {
                w.pinned_order = Some(next_order);
                next_order += 1;
            }
        }

        self.save_registry(&cfg)?;
        self.list_workspaces()
    }

    fn remove_workspace(&self, path: &str) -> Result<Vec<RecentWorkspaceEntry>, String> {
        let clean_path = Self::normalize_path(path);
        let mut cfg = self.load_registry().unwrap_or_default();

        cfg.workspaces
            .retain(|w| w.path != clean_path && w.path != path);
        if cfg.last_active_workspace.as_deref() == Some(&clean_path)
            || cfg.last_active_workspace.as_deref() == Some(path)
        {
            cfg.last_active_workspace = cfg.workspaces.first().map(|w| w.path.clone());
        }

        self.save_registry(&cfg)?;
        self.list_workspaces()
    }

    fn list_workspaces(&self) -> Result<Vec<RecentWorkspaceEntry>, String> {
        let mut cfg = self.load_registry().unwrap_or_default();
        let mut changed = false;

        // Limpiar automáticamente de la lista aquellos workspaces cuyas carpetas ya no existan en disco
        let initial_len = cfg.workspaces.len();
        cfg.workspaces.retain(|w| {
            let p = PathBuf::from(&w.path);
            p.is_dir()
        });
        if cfg.workspaces.len() != initial_len {
            changed = true;
            if let Some(ref last) = cfg.last_active_workspace
                && !cfg.workspaces.iter().any(|w| &w.path == last) {
                    cfg.last_active_workspace = cfg.workspaces.first().map(|w| w.path.clone());
                }
        }

        for w in cfg.workspaces.iter_mut() {
            let p = PathBuf::from(&w.path);
            let exists = p.is_dir();
            if w.exists != exists {
                w.exists = exists;
                changed = true;
            }
            let display = Self::format_display_path(&p);
            if w.display_path != display {
                w.display_path = display;
                changed = true;
            }
            if exists {
                let (is_git, branch) = Self::detect_git_metadata(&p);
                if is_git
                    && (!w.is_git_repo || (branch.is_some() && w.git_branch != branch)) {
                        w.is_git_repo = true;
                        w.git_branch = branch;
                        changed = true;
                    }
                if w.notes_count == 0 {
                    let c = self.count_supported_notes(&p);
                    if c > 0 {
                        w.notes_count = c;
                        changed = true;
                    }
                }
            }
        }

        if changed {
            let _ = self.save_registry(&cfg);
        }

        Ok(cfg.workspaces)
    }

    fn load_shortcuts_config(&self) -> Result<ShortcutsConfig, String> {
        self.ensure_dir_exists()?;
        let shortcuts_path = self.shortcuts_file_path();

        if !shortcuts_path.exists() {
            let _ = std::fs::write(&shortcuts_path, Self::default_shortcuts_jsonc_template());
        }

        if let Ok(raw) = std::fs::read_to_string(&shortcuts_path)
            && !raw.trim().is_empty()
                && let Ok(parsed) = serde_json_lenient::from_str::<ShortcutsConfig>(&raw) {
                    return Ok(parsed);
                }

        Ok(AppConfig::default().shortcuts)
    }

    fn save_shortcut(
        &self,
        section: &str,
        action: &str,
        value: &str,
    ) -> Result<ShortcutsConfig, String> {
        self.load_shortcuts_config()?;
        let path = self.shortcuts_file_path();
        let raw = std::fs::read_to_string(&path)
            .map_err(|e| format!("Could not read {}: {e}", path.display()))?;
        let updated = set_jsonc_shortcut(&raw, section, action, value)?;
        let parsed = serde_json_lenient::from_str::<ShortcutsConfig>(&updated)
            .map_err(|e| format!("Change would make shortcuts.jsonc invalid: {e}"))?;
        std::fs::write(&path, updated)
            .map_err(|e| format!("Could not save {}: {e}", path.display()))?;
        Ok(parsed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn las_rutas_largas_de_windows_guardadas_pasan_a_la_forma_normal() {
        let dir = tempfile::tempdir().unwrap();
        let entry = |path: &str| serde_json::json!({ "path": path, "display_path": path, "name": "b", "last_opened_ms": 1 });
        let json = serde_json::json!({
            "workspaces": [entry(r"\\?\C:\b"), entry(r"C:\b"), entry("/home/x")],
            "last_active_workspace": r"\\?\C:\b",
        });
        std::fs::write(dir.path().join("workspaces.json"), json.to_string()).unwrap();
        let repo = WorkspaceRegistryRepositoryImpl::with_config_dir(dir.path().to_path_buf(), SupportedFileTypes::default());
        let cfg = repo.load_registry().unwrap();
        let paths: Vec<_> = cfg.workspaces.iter().map(|w| w.path.as_str()).collect();
        assert_eq!(paths, [r"C:\b", "/home/x"]);
        assert_eq!(cfg.workspaces[0].display_path, r"C:\b");
        assert_eq!(cfg.last_active_workspace.as_deref(), Some(r"C:\b"));
    }

    #[test]
    fn test_set_jsonc_shortcut_keeps_comments() {
        let raw = "{\n  // Pantalla de bienvenida\n  \"welcome\": {\n    \"open_folder\": \"Ctrl+Shift+O\" // carpeta\n  },\n  \"workspace\": {\n    /* \"quick_open\": \"x\" */\n    \"quick_open\": \"Ctrl+O\",\n    \"close_tab\": \"Ctrl+W\"\n  }\n}\n";
        let updated = set_jsonc_shortcut(raw, "workspace", "quick_open", "Ctrl+O, Alt+O").unwrap();
        assert!(updated.contains("\"quick_open\": \"Ctrl+O, Alt+O\","));
        assert!(updated.contains("/* \"quick_open\": \"x\" */"));
        assert!(updated.contains("// Pantalla de bienvenida"));
        assert!(updated.contains("\"open_folder\": \"Ctrl+Shift+O\" // carpeta"));

        let added = set_jsonc_shortcut(&updated, "workspace", "zoom_in", "Ctrl+=").unwrap();
        assert!(
            added.contains("\"workspace\": {\n    \"zoom_in\": \"Ctrl+=\","),
            "{added}"
        );
        let json: serde_json::Value = serde_json_lenient::from_str(&added).unwrap();
        assert_eq!(json["workspace"]["zoom_in"], "Ctrl+=");
        assert_eq!(json["welcome"]["open_folder"], "Ctrl+Shift+O");

        assert!(set_jsonc_shortcut(raw, "otra", "quick_open", "Ctrl+O").is_err());
    }

    #[test]
    fn test_workspace_registry_crud_and_persistence() {
        let cfg_dir = tempdir().unwrap();
        let ws1_dir = tempdir().unwrap();
        let ws2_dir = tempdir().unwrap();

        // Create some markdown notes in ws1
        let note1 = ws1_dir.path().join("intro.md");
        let mut f1 = File::create(&note1).unwrap();
        writeln!(f1, "# Intro").unwrap();

        let repo = WorkspaceRegistryRepositoryImpl::with_config_dir(
            cfg_dir.path().to_path_buf(),
            SupportedFileTypes::default(),
        );

        // Initial load creates workspaces.json
        let initial = repo.load_registry().unwrap();
        assert!(initial.workspaces.is_empty());
        assert!(cfg_dir.path().join("workspaces.json").exists());

        // Record first workspace
        let ws1_str = ws1_dir.path().to_string_lossy().to_string();
        let entry1 = repo
            .record_workspace_opened(&ws1_str, None, None, None)
            .unwrap();
        assert_eq!(entry1.notes_count, 1);
        assert!(entry1.exists);
        assert!(!entry1.pinned);

        // Record second workspace
        let ws2_str = ws2_dir.path().to_string_lossy().to_string();
        let _entry2 = repo
            .record_workspace_opened(&ws2_str, Some(42), Some("main".to_string()), Some(true))
            .unwrap();

        let list = repo.list_workspaces().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].notes_count, 42);
        assert_eq!(list[0].git_branch, Some("main".to_string()));
        assert!(list[0].is_git_repo);

        // Toggle pin on ws1
        let after_pin = repo.toggle_pin(&ws1_str).unwrap();
        let ws1_after = after_pin.iter().find(|w| w.notes_count == 1).unwrap();
        assert!(ws1_after.pinned);

        // Remove ws2
        let after_remove = repo.remove_workspace(&ws2_str).unwrap();
        assert_eq!(after_remove.len(), 1);
        assert_eq!(after_remove[0].notes_count, 1);

        // Auto-remove non-existent workspace from list
        drop(ws1_dir); // Elimina el directorio de ws1
        let after_auto_clean = repo.list_workspaces().unwrap();
        assert_eq!(after_auto_clean.len(), 0);

        // Verify shortcuts.jsonc creation and JSONC comment support
        let shortcuts = repo.load_shortcuts_config().unwrap();
        assert!(cfg_dir.path().join("shortcuts.jsonc").exists());
        assert_eq!(shortcuts.welcome.new_workspace, "Ctrl+Shift+N");
        assert_eq!(shortcuts.workspace.quick_open, "Ctrl+O");

        // Customize shortcuts.jsonc with comments and verify reload
        let custom_jsonc = r#"{
            // Comentario personalizado
            "welcome": {
                "new_workspace": "Ctrl+Alt+N"
            },
            "workspace": {
                /* Comentario en bloque */
                "quick_open": "Ctrl+K"
            }
        }"#;
        std::fs::write(cfg_dir.path().join("shortcuts.jsonc"), custom_jsonc).unwrap();
        let reloaded = repo.load_shortcuts_config().unwrap();
        assert_eq!(reloaded.welcome.new_workspace, "Ctrl+Alt+N");
        assert_eq!(reloaded.welcome.open_folder, "Ctrl+Shift+O"); // Default preserved
        assert_eq!(reloaded.workspace.quick_open, "Ctrl+K");
    }

    #[test]
    fn test_pinned_order_persistence_and_reorder() {
        let cfg_dir = tempdir().unwrap();
        let ws1_dir = tempdir().unwrap();
        let ws2_dir = tempdir().unwrap();
        let ws3_dir = tempdir().unwrap();

        let repo = WorkspaceRegistryRepositoryImpl::with_config_dir(
            cfg_dir.path().to_path_buf(),
            SupportedFileTypes::default(),
        );

        let ws1 = ws1_dir.path().to_string_lossy().to_string();
        let ws2 = ws2_dir.path().to_string_lossy().to_string();
        let ws3 = ws3_dir.path().to_string_lossy().to_string();

        repo.record_workspace_opened(&ws1, Some(1), None, None).unwrap();
        repo.record_workspace_opened(&ws2, Some(2), None, None).unwrap();
        repo.record_workspace_opened(&ws3, Some(3), None, None).unwrap();

        // Pin ws1 and ws2 -> should get pinned_order 0 and 1
        let list = repo.toggle_pin(&ws1).unwrap();
        assert_eq!(
            list.iter().find(|w| w.notes_count == 1).unwrap().pinned_order,
            Some(0)
        );
        let list = repo.toggle_pin(&ws2).unwrap();
        assert_eq!(
            list.iter().find(|w| w.notes_count == 2).unwrap().pinned_order,
            Some(1)
        );

        // Reorder pinned: [ws2, ws1]
        let reordered = repo
            .reorder_pinned_workspaces(&[ws2.clone(), ws1.clone()])
            .unwrap();
        assert_eq!(
            reordered.iter().find(|w| w.notes_count == 2).unwrap().pinned_order,
            Some(0)
        );
        assert_eq!(
            reordered.iter().find(|w| w.notes_count == 1).unwrap().pinned_order,
            Some(1)
        );

        // Re-opening ws2 preserves pinned and pinned_order
        let reopened = repo
            .record_workspace_opened(&ws2, Some(2), None, None)
            .unwrap();
        assert!(reopened.pinned);
        assert_eq!(reopened.pinned_order, Some(0));

        // Unpinning ws2 clears pinned_order
        let after_unpin = repo.toggle_pin(&ws2).unwrap();
        let ws2_after = after_unpin.iter().find(|w| w.notes_count == 2).unwrap();
        assert!(!ws2_after.pinned);
        assert_eq!(ws2_after.pinned_order, None);
    }
}
