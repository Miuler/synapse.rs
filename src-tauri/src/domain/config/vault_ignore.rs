use crate::domain::config::config::IgnoredConfig;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Configuración de archivos y carpetas ignorados por bóveda (persistida en `.synapse/ignore.json`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultIgnoreConfig {
    /// Lista de rutas relativas o patrones glob a ignorar (ej. `drafts/`, `*.bak`, `notas/privado.md`).
    #[serde(default)]
    pub patterns: Vec<String>,
    /// Si es `true`, respeta las reglas del `.gitignore` en la raíz de la bóveda.
    #[serde(default)]
    pub respect_gitignore: bool,
}

impl VaultIgnoreConfig {
    /// Normaliza la lista eliminando entradas vacías, duplicadas y barras sobrantes.
    pub fn normalized(mut self) -> Self {
        let mut seen = std::collections::HashSet::new();
        let mut clean = Vec::with_capacity(self.patterns.len());
        for raw in self.patterns.drain(..) {
            let trimmed = raw.trim().replace('\\', "/");
            let trimmed = trimmed.trim_start_matches("./").to_string();
            if trimmed.is_empty() || trimmed == "." || trimmed == "/" {
                continue;
            }
            if seen.insert(trimmed.clone()) {
                clean.push(trimmed);
            }
        }
        self.patterns = clean;
        self
    }

    /// Agrega un patrón si no existe ya (retorna `true` si se añadió).
    pub fn add_pattern(&mut self, raw: &str) -> bool {
        let trimmed = raw.trim().replace('\\', "/");
        let trimmed = trimmed.trim_start_matches("./").to_string();
        if trimmed.is_empty() || trimmed == "." || trimmed == "/" {
            return false;
        }
        if self.patterns.iter().any(|p| p == &trimmed) {
            return false;
        }
        self.patterns.push(trimmed);
        true
    }
}

#[derive(Debug, Clone)]
struct IgnoreRule {
    pattern: String,
    negated: bool,
    dir_only: bool,
    anchored: bool,
}

impl IgnoreRule {
    fn parse(raw: &str, allow_negation: bool) -> Option<Self> {
        let mut line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            return None;
        }

        let negated = if allow_negation && line.starts_with('!') {
            line = &line[1..];
            true
        } else {
            false
        };

        if line.is_empty() {
            return None;
        }

        let dir_only = line.ends_with('/');
        let mut pattern = line.trim_end_matches('/').replace('\\', "/");
        if pattern.is_empty() {
            return None;
        }

        let anchored = pattern.starts_with('/') || pattern.contains('/');
        if pattern.starts_with('/') {
            pattern = pattern.trim_start_matches('/').to_string();
        }
        if pattern.is_empty() {
            return None;
        }

        Some(Self {
            pattern,
            negated,
            dir_only,
            anchored,
        })
    }

    fn matches(&self, rel_path: &str, is_dir: bool) -> bool {
        if self.dir_only && !is_dir {
            // Si es una regla solo de directorio (ej. `build/`), también ignora archivos dentro de `build/...`
            if !self.matches_any_ancestor(rel_path) {
                return false;
            }
            return true;
        }

        if self.anchored {
            if glob_match(&self.pattern, rel_path) {
                return true;
            }
            // También coincide si algún ancestro de `rel_path` coincide con el patrón
            self.matches_any_ancestor(rel_path)
        } else {
            // Sin barra: coincide contra el nombre del archivo o cualquier segmento de la ruta
            for segment in rel_path.split('/') {
                if glob_match(&self.pattern, segment) {
                    return true;
                }
            }
            false
        }
    }

    fn matches_any_ancestor(&self, rel_path: &str) -> bool {
        let mut idx = 0;
        while let Some(pos) = rel_path[idx..].find('/') {
            let prefix = &rel_path[..idx + pos];
            if self.anchored {
                if glob_match(&self.pattern, prefix) {
                    return true;
                }
            } else if let Some(seg) = prefix.rsplit('/').next()
                && glob_match(&self.pattern, seg)
            {
                return true;
            }
            idx += pos + 1;
        }
        false
    }
}

/// Evaluador puro de reglas de ignorado para una bóveda (por defecto + personalizadas + `.gitignore`).
#[derive(Debug, Clone)]
pub struct VaultIgnoreMatcher {
    default_ignored: IgnoredConfig,
    custom_rules: Vec<IgnoreRule>,
    gitignore_rules: Vec<IgnoreRule>,
}

impl VaultIgnoreMatcher {
    pub fn new(
        default_ignored: IgnoredConfig,
        config: &VaultIgnoreConfig,
        gitignore_content: Option<&str>,
    ) -> Self {
        let custom_rules = config
            .patterns
            .iter()
            .filter_map(|p| IgnoreRule::parse(p, false))
            .collect();

        let gitignore_rules = if config.respect_gitignore {
            gitignore_content
                .map(|content| {
                    content
                        .lines()
                        .filter_map(|line| IgnoreRule::parse(line, true))
                        .collect()
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        Self {
            default_ignored,
            custom_rules,
            gitignore_rules,
        }
    }

    /// Indica si una ruta relativa a la raíz de la bóveda debe ignorarse.
    pub fn should_ignore(&self, rel_path: &Path, is_dir: bool) -> bool {
        if self.default_ignored.should_ignore_path(rel_path) {
            return true;
        }

        let rel_str = rel_path
            .to_string_lossy()
            .replace('\\', "/")
            .trim_matches('/')
            .to_string();
        if rel_str.is_empty() {
            return false;
        }

        if self
            .custom_rules
            .iter()
            .any(|rule| rule.matches(&rel_str, is_dir))
        {
            return true;
        }

        if !self.gitignore_rules.is_empty() {
            let mut ignored = false;
            for rule in &self.gitignore_rules {
                if rule.matches(&rel_str, is_dir) {
                    ignored = !rule.negated;
                }
            }
            if ignored {
                return true;
            }
        }

        false
    }
}

/// Coincidencia glob ligera que soporta `*`, `**` y `?`.
fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    glob_match_slice(&p, &t)
}

fn glob_match_slice(p: &[char], t: &[char]) -> bool {
    if p.is_empty() {
        return t.is_empty();
    }
    if p.len() >= 2 && p[0] == '*' && p[1] == '*' {
        // `**` coincide con cualquier secuencia incluyendo `/`
        let mut next_p = &p[2..];
        if next_p.first() == Some(&'/') {
            next_p = &next_p[1..];
        }
        if glob_match_slice(next_p, t) {
            return true;
        }
        for i in 0..t.len() {
            if glob_match_slice(next_p, &t[i + 1..]) {
                return true;
            }
        }
        return false;
    }
    if p[0] == '*' {
        // `*` coincide con cualquier secuencia excepto `/`
        if glob_match_slice(&p[1..], t) {
            return true;
        }
        for (i, ch) in t.iter().enumerate() {
            if *ch == '/' {
                break;
            }
            if glob_match_slice(&p[1..], &t[i + 1..]) {
                return true;
            }
        }
        return false;
    }
    if t.is_empty() {
        return false;
    }
    if p[0] == '?' && t[0] != '/' {
        return glob_match_slice(&p[1..], &t[1..]);
    }
    if p[0] == t[0] {
        return glob_match_slice(&p[1..], &t[1..]);
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::config::config::AppConfig;

    #[test]
    fn custom_patterns_ignore_exact_files_folders_and_globs() {
        let cfg = VaultIgnoreConfig {
            patterns: vec![
                "drafts/".to_string(),
                "notas/privado.md".to_string(),
                "*.bak".to_string(),
            ],
            respect_gitignore: false,
        };
        let matcher = VaultIgnoreMatcher::new(AppConfig::default().ignored, &cfg, None);

        assert!(matcher.should_ignore(Path::new("drafts"), true));
        assert!(matcher.should_ignore(Path::new("drafts/idea.md"), false));
        assert!(matcher.should_ignore(Path::new("notas/privado.md"), false));
        assert!(matcher.should_ignore(Path::new("sub/backup.bak"), false));

        assert!(!matcher.should_ignore(Path::new("notas/publico.md"), false));
        assert!(!matcher.should_ignore(Path::new("README.md"), false));
    }

    #[test]
    fn respect_gitignore_supports_comments_negation_and_dirs() {
        let gitignore = r#"
# Comentario
*.log
!important.log
generated/
/root_only.md
"#;
        let cfg = VaultIgnoreConfig {
            patterns: vec![],
            respect_gitignore: true,
        };
        let matcher = VaultIgnoreMatcher::new(AppConfig::default().ignored, &cfg, Some(gitignore));

        assert!(matcher.should_ignore(Path::new("debug.log"), false));
        assert!(!matcher.should_ignore(Path::new("important.log"), false));
        assert!(matcher.should_ignore(Path::new("generated"), true));
        assert!(matcher.should_ignore(Path::new("generated/out.md"), false));
        assert!(matcher.should_ignore(Path::new("root_only.md"), false));
        assert!(!matcher.should_ignore(Path::new("sub/root_only.md"), false));
    }

    #[test]
    fn respect_gitignore_disabled_ignores_gitignore_rules() {
        let gitignore = "*.log\n";
        let cfg = VaultIgnoreConfig {
            patterns: vec![],
            respect_gitignore: false,
        };
        let matcher = VaultIgnoreMatcher::new(AppConfig::default().ignored, &cfg, Some(gitignore));

        assert!(!matcher.should_ignore(Path::new("debug.log"), false));
    }

    #[test]
    fn add_pattern_normalizes_and_deduplicates() {
        let mut cfg = VaultIgnoreConfig::default();
        assert!(cfg.add_pattern("./drafts\\secret.md"));
        assert!(!cfg.add_pattern("drafts/secret.md"));
        assert_eq!(cfg.patterns, vec!["drafts/secret.md"]);
    }
}
