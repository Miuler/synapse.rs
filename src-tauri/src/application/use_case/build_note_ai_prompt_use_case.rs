use crate::application::dto::agent::BuildNoteAiPromptQuery;
use std::collections::HashMap;
use std::sync::Arc;

/// Plantillas de las acciones de IA de la nota: secciones `## <id>` de un Markdown; `instructions`
/// son las indicaciones de su sesión.
#[derive(Debug, Default)]
pub struct NoteActionTemplates(HashMap<String, String>);

impl NoteActionTemplates {
    pub fn parse(source: &str) -> Self {
        let mut map = HashMap::new();
        let mut current: Option<(String, String)> = None;
        for line in source.lines() {
            if let Some(id) = line.strip_prefix("## ") {
                if let Some((k, v)) = current.take() {
                    map.insert(k, v.trim().to_string());
                }
                current = Some((id.trim().to_string(), String::new()));
            } else if let Some((_, body)) = current.as_mut() {
                body.push_str(line);
                body.push('\n');
            }
        }
        if let Some((k, v)) = current {
            map.insert(k, v.trim().to_string());
        }
        Self(map)
    }

    pub fn instructions(&self) -> Option<String> {
        self.0.get("instructions").cloned()
    }
}

/// Mensaje que se envía al agente para una acción sobre un texto de la nota.
#[derive(Clone)]
pub struct BuildNoteAiPromptUseCase {
    templates: Arc<NoteActionTemplates>,
}

impl BuildNoteAiPromptUseCase {
    pub fn new(templates: Arc<NoteActionTemplates>) -> Self {
        Self { templates }
    }

    pub fn execute(&self, query: BuildNoteAiPromptQuery) -> Result<String, String> {
        let template = self
            .templates
            .0
            .get(&query.action)
            .filter(|_| query.action != "instructions")
            .ok_or_else(|| format!("unknown note action: {}", query.action))?;
        if query.text.trim().is_empty() {
            return Err("there is no text to work on".into());
        }
        Ok(template.replace("{{text}}", &query.text))
    }
}
