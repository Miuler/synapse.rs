//! Lo que necesita un agente para redactar el mensaje de un commit, ya calculado: así no tiene que
//! pedir un diff por archivo ni adivinar el estilo del repositorio.

use super::version::CommitFileChange;
use serde::Deserialize;

/// Tope de caracteres de todos los diffs y de cada uno: un `.drawio` o un JSON no agota el resto.
const MAX_DIFF_TOTAL: usize = 60_000;
const MAX_DIFF_FILE: usize = 8_000;
/// Con muchos archivos el tope de cada uno baja, pero no de aquí: menos ya no dice nada.
const MIN_DIFF_FILE: usize = 600;
const MAX_FILES: usize = 200;
const MAX_MESSAGES: usize = 8_000;

/// Qué se va a confirmar.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CommitScope {
    /// Archivos elegidos (relativos a la bóveda), tal como están en disco.
    Paths { paths: Vec<String> },
    /// Commits que un squash une en uno; sin `to`, hasta HEAD.
    Range { from: String, to: Option<String> },
    /// La fusión en curso, ya sin conflictos.
    Merge,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CommitContext {
    pub branch: Option<String>,
    pub files: Vec<CommitFileChange>,
    /// Un diff unificado por archivo.
    pub diffs: Vec<String>,
    /// Mensajes de los commits que se unen o que trae la fusión.
    pub messages: Vec<String>,
    /// Asuntos de los últimos commits: marcan el idioma y el estilo.
    pub recent: Vec<String>,
}

/// Primeros `max` caracteres; si sobra texto, lo dice.
fn clip(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}\n[truncated: {} more characters]", &text[..end], text[end..].chars().count()),
        None => text.trim_end().to_string(),
    }
}

impl CommitContext {
    /// Texto para el agente. `draft` es lo que el usuario ya había escrito.
    pub fn to_prompt(&self, draft: &str) -> String {
        let mut out = Vec::new();
        if let Some(branch) = &self.branch {
            out.push(format!("Branch: {branch}"));
        }
        if !self.recent.is_empty() {
            out.push(format!("Recent commit subjects of this repository:\n- {}", self.recent.join("\n- ")));
        }
        if !draft.trim().is_empty() {
            out.push(format!("Draft written by the user (keep its intent):\n{}", draft.trim()));
        }
        if !self.messages.is_empty() {
            let messages = clip(&self.messages.join("\n---\n"), MAX_MESSAGES);
            out.push(format!("Messages of the commits included:\n{messages}"));
        }
        let mut files: Vec<String> = self
            .files
            .iter()
            .take(MAX_FILES)
            .map(|f| match &f.previous_path {
                Some(old) => format!("{} {old} -> {}", f.change, f.path),
                None => format!("{} {}", f.change, f.path),
            })
            .collect();
        if self.files.len() > MAX_FILES {
            files.push(format!("[{} more files]", self.files.len() - MAX_FILES));
        }
        out.push(format!("Changed files ({}):\n{}", self.files.len(), files.join("\n")));

        let per_file = (MAX_DIFF_TOTAL / self.diffs.len().max(1)).clamp(MIN_DIFF_FILE, MAX_DIFF_FILE);
        let shown = self.diffs.len().min(MAX_DIFF_TOTAL / per_file);
        let mut diffs: Vec<String> = self.diffs[..shown].iter().map(|d| clip(d, per_file)).collect();
        if shown < self.diffs.len() {
            diffs.push(format!("[diffs of {} more files omitted]", self.diffs.len() - shown));
        }
        if !diffs.is_empty() {
            out.push(format!("Diff:\n{}", diffs.join("\n")));
        }
        out.join("\n\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str) -> CommitFileChange {
        CommitFileChange { path: path.into(), change: "M".into(), previous_path: None }
    }

    #[test]
    fn un_diff_enorme_se_recorta_y_no_quita_sitio_a_los_demas() {
        let context = CommitContext {
            files: vec![file("grande.json"), file("nota.md")],
            diffs: vec!["ñ".repeat(500_000), "+cambio pequeño".into()],
            recent: vec!["feat: algo".into()],
            ..Default::default()
        };
        let prompt = context.to_prompt("  mi borrador ");
        assert!(prompt.chars().count() < MAX_DIFF_FILE + 1_000);
        assert!(prompt.contains("[truncated: 492000 more characters]"));
        assert!(prompt.contains("+cambio pequeño"));
        assert!(prompt.contains("- feat: algo"));
        assert!(prompt.contains("mi borrador"));
    }

    #[test]
    fn con_muchos_archivos_el_total_sigue_acotado_y_dice_lo_que_falta() {
        let context = CommitContext {
            files: (0..500).map(|i| file(&format!("{i}.md"))).collect(),
            diffs: vec!["x".repeat(5_000); 500],
            ..Default::default()
        };
        let prompt = context.to_prompt("");
        assert!(prompt.len() < MAX_DIFF_TOTAL + 15_000, "{}", prompt.len());
        assert!(prompt.contains("Changed files (500)"));
        assert!(prompt.contains("[300 more files]"));
        assert!(prompt.contains("[diffs of 400 more files omitted]"));
        assert!(!prompt.contains("Draft"));
    }
}
