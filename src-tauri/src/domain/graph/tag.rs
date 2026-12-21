/// Servicio de dominio para extracción y normalización de etiquetas (#tags).
/// Soporta tags en el frontmatter (YAML) y hashtags inline (#etiqueta) en el cuerpo Markdown.
use crate::domain::note::note_text_extractor::NoteTextExtractor;
use std::collections::HashSet;

/// Etiqueta de una nota (`#etiqueta`, jerárquica con `/`).
pub struct Tag;

impl Tag {
    /// Extrae todas las etiquetas únicas presentes en el contenido de una nota Markdown.
    /// Combina las etiquetas definidas en el frontmatter YAML con los hashtags inline del cuerpo.
    pub fn extract_all(content: &str, texts: &dyn NoteTextExtractor) -> Vec<String> {
        let mut tags_set = HashSet::new();

        // 1. Extraer tags del frontmatter YAML si existe
        let (fm, body) = crate::domain::note::frontmatter::NoteFrontmatter::parse(content);
        if let Some(fm) = fm {
            for tag in fm.tags {
                let normalized = Tag::normalize(&tag);
                if !normalized.is_empty() {
                    tags_set.insert(normalized);
                }
            }
        }

        // 2. Extraer hashtags inline del cuerpo markdown (omitiendo bloques de código)
        let inline_tags = Tag::extract_inline(&body, texts);
        for tag in inline_tags {
            tags_set.insert(tag);
        }

        let mut result: Vec<String> = tags_set.into_iter().collect();
        result.sort();
        result
    }

    /// Normaliza un tag: elimina '#' inicial, espacios y caracteres no deseados.
    pub fn normalize(raw: &str) -> String {
        let trimmed = raw.trim();
        let without_hash = trimmed.strip_prefix('#').unwrap_or(trimmed);
        without_hash
            .trim_matches(|c: char| c.is_whitespace() || c == '/' || c == ',')
            .to_string()
    }

    /// Extrae hashtags inline del markdown (`#etiqueta`, `#categoria/subcategoria`).
    /// Ignora encabezados Markdown (# Heading), bloques de código `inline` y cercados ````.
    pub fn extract_inline(markdown: &str, texts: &dyn NoteTextExtractor) -> Vec<String> {
        let mut tags = Vec::new();

        for text in texts.fragments(markdown) {
            let chars: Vec<char> = text.chars().collect();
            let len = chars.len();
            let mut i = 0;

            while i < len {
                if chars[i] == '#' {
                    // Comprobar que no sea parte de una palabra previa (ej. abc#123 no es un tag)
                    let preceded_by_whitespace_or_punct = if i == 0 {
                        true
                    } else {
                        let prev = chars[i - 1];
                        prev.is_whitespace()
                            || prev == '('
                            || prev == '['
                            || prev == '{'
                            || prev == '"'
                            || prev == '\''
                    };

                    if preceded_by_whitespace_or_punct && i + 1 < len {
                        let next = chars[i + 1];
                        // Un hashtag válido debe comenzar con una letra, dígito o guión bajo (no espacio ni otro '#')
                        if next.is_alphanumeric() || next == '_' {
                            let mut j = i + 1;
                            while j < len {
                                let c = chars[j];
                                if c.is_alphanumeric() || c == '_' || c == '-' || c == '/' {
                                    j += 1;
                                } else {
                                    break;
                                }
                            }

                            let tag_candidate: String = chars[i + 1..j].iter().collect();
                            let normalized = Tag::normalize(&tag_candidate);
                            // Un hashtag no puede ser solamente números puros (ej. #123 suele ser número de issue)
                            if !normalized.is_empty()
                                && normalized.chars().any(|c| c.is_alphabetic())
                            {
                                tags.push(normalized);
                            }
                            i = j;
                            continue;
                        }
                    }
                }
                i += 1;
            }
        }

        tags
    }

    /// Comprueba si una etiqueta de una nota coincide con un filtro dado, soportando jerarquía.
    ///
    /// Soporta:
    /// - Coincidencia exacta: `linux/cachyos` == `linux/cachyos`
    /// - Coincidencia de prefijo jerárquico: `linux/cachyos` coincide con filtro `linux`
    /// - Coincidencia de sufijo o subsegmento: `linux/cachyos` coincide con `cachyos`
    /// - Coincidencias insensibles a mayúsculas/minúsculas y símbolos `#` iniciales
    pub fn matches(note_tag: &str, filter: &str) -> bool {
        let norm_tag = Tag::normalize(note_tag).to_lowercase();
        let norm_filter = Tag::normalize(filter).to_lowercase();

        if norm_tag.is_empty() || norm_filter.is_empty() {
            return false;
        }

        if norm_tag == norm_filter {
            return true;
        }

        // Prefijo jerárquico (ej. note_tag="linux/cachyos", filter="linux")
        if norm_tag.starts_with(&format!("{}/", norm_filter)) {
            return true;
        }

        // Sufijo jerárquico (ej. note_tag="linux/cachyos", filter="cachyos")
        if norm_tag.ends_with(&format!("/{}", norm_filter)) {
            return true;
        }

        // Subsegmento intermedio (ej. note_tag="os/linux/cachyos", filter="linux")
        if norm_tag.contains(&format!("/{}/", norm_filter)) {
            return true;
        }

        false
    }

    /// Evalúa si alguna etiqueta de la lista coincide jerárquicamente con el filtro dado.
    pub fn any_matches<'a, I>(note_tags: I, filter: &str) -> bool
    where
        I: IntoIterator<Item = &'a String>,
    {
        note_tags.into_iter().any(|t| Tag::matches(t, filter))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;

    #[test]
    fn test_matches_tag_hierarchical() {
        assert!(Tag::matches("linux/cachyos", "cachyos"));
        assert!(Tag::matches("linux/cachyos", "linux"));
        assert!(Tag::matches("cachyos", "cachyos"));
        assert!(Tag::matches("#linux/cachyos", "cachyos"));
        assert!(Tag::matches("linux/cachyos", "#linux"));
        assert!(Tag::matches("os/linux/cachyos", "linux"));
        assert!(Tag::matches("os/linux/cachyos", "cachyos"));
        assert!(Tag::matches("os/linux/cachyos", "os"));

        assert!(!Tag::matches("linux/arch", "cachyos"));
        assert!(!Tag::matches("linux", "linux/cachyos"));
        assert!(!Tag::matches("linux-cachyos", "cachyos"));
    }

    /// Entrega cada línea como un fragmento.
    struct Lines;
    impl NoteTextExtractor for Lines {
        fn fragments<'a>(&self, markdown: &'a str) -> Vec<Cow<'a, str>> {
            markdown.lines().map(Cow::Borrowed).collect()
        }
    }

    #[test]
    fn test_extract_inline_rule() {
        let text = "#rust y #web/svelte5, (#paren) abc#x #123 #1a ##doble\n#inicio";
        assert_eq!(
            Tag::extract_inline(text, &Lines),
            vec!["rust", "web/svelte5", "paren", "1a", "inicio"]
        );
    }

    #[test]
    fn test_extract_all_joins_frontmatter_without_duplicates() {
        let note = "---\ntags:\n  - backend\n  - rust\n---\n#frontend y #rust";
        assert_eq!(Tag::extract_all(note, &Lines), vec!["backend", "frontend", "rust"]);
    }
}
