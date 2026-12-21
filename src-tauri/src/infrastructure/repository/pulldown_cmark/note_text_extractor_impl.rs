use crate::domain::note::note_text_extractor::NoteTextExtractor;
use pulldown_cmark::{Event, Parser, Tag as MdTag, TagEnd};
use std::borrow::Cow;

/// Lee el Markdown con `pulldown_cmark` (CommonMark, sin extensiones).
pub struct NoteTextExtractorImpl;

impl NoteTextExtractor for NoteTextExtractorImpl {
    fn fragments<'a>(&self, markdown: &'a str) -> Vec<Cow<'a, str>> {
        let mut fragments = Vec::new();
        let mut in_code_block = false;
        for event in Parser::new(markdown) {
            match event {
                Event::Start(MdTag::CodeBlock(_)) => in_code_block = true,
                Event::End(TagEnd::CodeBlock) => in_code_block = false,
                Event::Text(text) if !in_code_block => fragments.push(text.into()),
                _ => {}
            }
        }
        fragments
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::graph::tag::Tag;

    #[test]
    fn test_extract_inline_hashtags_basic() {
        let md =
            "Este es un texto con #rust y #web/svelte5 como tags. También #arquitectura_limpia.";
        let tags = Tag::extract_inline(md, &NoteTextExtractorImpl);
        assert_eq!(tags, vec!["rust", "web/svelte5", "arquitectura_limpia"]);
    }

    #[test]
    fn test_ignore_markdown_headings_and_code() {
        let md = "# Encabezado H1\n\nTexto con `código inline #no_tag` y un tag real #activo.\n\n```rust\n// #tampoco_aqui\nlet x = 1;\n```";
        let tags = Tag::extract_inline(md, &NoteTextExtractorImpl);
        assert_eq!(tags, vec!["activo"]);
    }

    #[test]
    fn test_extract_all_tags_with_frontmatter() {
        let note = r#"---
title: Mi Nota
tags:
  - backend
  - rust
---
# Titulo Principal
Contenido con #frontend y #rust repetido.
"#;
        let tags = Tag::extract_all(note, &NoteTextExtractorImpl);
        assert_eq!(tags, vec!["backend", "frontend", "rust"]);
    }

    /// Fijado con el código anterior a separar la lectura de Markdown de la regla de etiquetas.
    #[test]
    fn test_characterization_extract_inline() {
        let cases: &[(&str, &[&str])] = &[
            ("# Título #enc\n\n## #sub", &["enc", "sub"]),
            ("**#negrita** y *#cursiva* y a**#pegada**", &["negrita", "cursiva", "pegada"]),
            ("[#enlace](https://x.y/#ancla) ![#alt](i.png)", &["enlace", "alt"]),
            ("`#linea` #si\n\n~~~\n#cercado\n~~~\n\n    #sangrado", &["si"]),
            ("#123 #1a abc#x (#paren) \"#comilla\" ,#coma", &["1a", "paren", "comilla"]),
            ("#a/b/c #fin/ #con-guion #_bajo ##doble", &["a/b/c", "fin", "con-guion"]),
            ("a &amp;#entidad \\#escapada", &["entidad", "escapada"]),
            ("- #lista\n- [ ] #tarea\n\n> #cita\n\n| #t1 | #t2 |\n|---|---|\n| #t3 | x |", &["lista", "tarea", "cita", "t1", "t2", "t3"]),
            ("<div>#html</div>\n\ntexto <b>#enhtml</b>", &["enhtml"]),
            ("#año #niño/Ñandú\n#otra_línea", &["año", "niño/Ñandú", "otra_línea"]),
        ];
        for (md, expected) in cases {
            assert_eq!(&Tag::extract_inline(md, &NoteTextExtractorImpl), expected, "{md}");
        }
    }
}
