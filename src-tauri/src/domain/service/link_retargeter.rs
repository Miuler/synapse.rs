//! Reescritura de los enlaces de un documento cuando cambia la ruta de lo enlazado
//! (renombrar o mover): `[[destino]]`, `![[destino]]`, `[texto](destino)` y `![alt](destino)`.
//! Solo cambia un enlace si hoy se resuelve a uno de los archivos que cambian de ruta.
use crate::domain::graph::wikilink::{AssetPath, LinkTarget, WikilinkToken};
use crate::domain::service::link_resolver::LinkResolver;
use std::collections::HashSet;

pub struct LinkRetargeter<'a> {
    /// Pares (ruta vieja, ruta nueva) de archivos o carpetas
    moves: &'a [(String, String)],
    /// Archivos de la bóveda antes y después del cambio
    before: HashSet<String>,
    after: HashSet<String>,
}

impl<'a> LinkRetargeter<'a> {
    /// `current_files`: archivos de la bóveda ya con las rutas nuevas.
    pub fn new(moves: &'a [(String, String)], current_files: &[String]) -> Self {
        let before = current_files
            .iter()
            .map(|path| Self::remap(path, moves.iter().map(|(from, to)| (to, from))))
            .collect();
        Self {
            moves,
            before,
            after: current_files.iter().cloned().collect(),
        }
    }

    fn remap<'m>(path: &str, moves: impl Iterator<Item = (&'m String, &'m String)>) -> String {
        for (from, to) in moves {
            if path == from {
                return to.clone();
            }
            if let Some(rest) = path.strip_prefix(from.as_str())
                && rest.starts_with('/')
            {
                return format!("{to}{rest}");
            }
        }
        path.to_string()
    }

    fn moved(&self, path: &str) -> String {
        Self::remap(path, self.moves.iter().map(|(from, to)| (from, to)))
    }

    fn resolve(set: &HashSet<String>, target: &str, base: &str) -> Option<String> {
        let find = |path: &str| {
            LinkResolver::resolve(
                path,
                Some(base),
                |p| set.contains(p).then(|| p.to_string()),
                |visit| set.iter().for_each(|p| visit(p)),
            )
        };
        // `[[x.board]]` parece tener extensión: se prueba también como nota
        find(target).or_else(|| find(&format!("{target}.md")))
    }

    /// Nuevo texto del destino (sin ancla), o `None` si el enlace no cambia.
    fn retarget(&self, target: &str, source_new: &str, source_old: &str, wiki: bool) -> Option<String> {
        let resolved = Self::resolve(&self.before, target, source_old)?;
        let new_path = self.moved(&resolved);
        if new_path == resolved {
            return None;
        }
        // Se respeta cómo estaba escrito: con o sin extensión, solo el nombre o con ruta
        let keeps_md = target.to_lowercase().ends_with(".md");
        let written = |path: &str| match path.strip_suffix(".md") {
            Some(stem) if !keeps_md => stem.to_string(),
            _ => path.to_string(),
        };
        let name = new_path.rsplit('/').next().unwrap_or(&new_path);
        let new_dir = LinkTarget::parent_directory(source_new);
        let old_dir = LinkTarget::parent_directory(source_old);
        let dotted = target.starts_with("./") || target.starts_with("../");
        // Un `[texto](nombre)` es una ruta: solo sigue corto si el archivo queda junto a la nota
        let short = wiki || new_dir == LinkTarget::parent_directory(&new_path);
        let mut candidates = Vec::new();
        if !target.contains('/') && short {
            candidates.push(written(name));
        }
        // Lo escrito relativo a la carpeta de la nota sigue relativo
        if dotted || (!old_dir.is_empty() && resolved == format!("{old_dir}/{}", LinkTarget::normalize(target).0)) {
            let relative = Self::relative(new_dir, &written(&new_path));
            candidates.push(match relative.strip_prefix("./") {
                Some(plain) if !dotted => plain.to_string(),
                _ => relative,
            });
        }
        candidates.push(written(&new_path));
        let found = candidates
            .iter()
            .find(|c| Self::resolve(&self.after, c, source_new).as_deref() == Some(new_path.as_str()));
        let result = found.unwrap_or(candidates.last()?).clone();
        (result != target).then_some(result)
    }

    fn relative(dir: &str, path: &str) -> String {
        let from: Vec<&str> = dir.split('/').filter(|s| !s.is_empty()).collect();
        let to: Vec<&str> = path.split('/').collect();
        let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
        let ups = "../".repeat(from.len() - common);
        let rest = to[common..].join("/");
        if ups.is_empty() { format!("./{rest}") } else { format!("{ups}{rest}") }
    }

    /// Contenido de `source` (ruta nueva) con sus enlaces al día, o `None` si no hay cambios.
    pub fn apply(&self, content: &str, source: &str) -> Option<String> {
        let source_old = Self::remap(source, self.moves.iter().map(|(from, to)| (to, from)));
        let mut edits: Vec<(usize, usize, String)> = Vec::new();

        for token in WikilinkToken::extract_all(content) {
            if token.target.is_empty() {
                continue;
            }
            let Some(offset) = token.raw.find(&token.target) else {
                continue;
            };
            if let Some(new) = self.retarget(&token.target, source, &source_old, true) {
                let start = token.start + offset;
                edits.push((start, start + token.target.len(), new));
            }
        }

        for (start, end) in markdown_destinations(content) {
            let raw = &content[start..end];
            let angled = raw.starts_with('<');
            let inner = raw.trim_start_matches('<').trim_end_matches('>');
            let (path, anchor) = match inner.split_once('#') {
                Some((p, a)) => (p, Some(a)),
                None => (inner, None),
            };
            // Los enlaces externos (`https:`, `mailto:`…) no son archivos de la bóveda
            if path.is_empty() || path.contains(':') {
                continue;
            }
            let decoded = AssetPath::percent_decode(path);
            let Some(mut new) = self.retarget(&decoded, source, &source_old, false) else {
                continue;
            };
            if !angled {
                new = new.replace('%', "%25").replace(' ', "%20").replace('(', "%28").replace(')', "%29");
            }
            if let Some(a) = anchor {
                new = format!("{new}#{a}");
            }
            edits.push((start, end, if angled { format!("<{new}>") } else { new }));
        }

        if edits.is_empty() {
            return None;
        }
        edits.sort_by_key(|e| e.0);
        let mut result = String::with_capacity(content.len());
        let mut last = 0;
        for (start, end, new) in edits {
            if start < last {
                continue;
            }
            result.push_str(&content[last..start]);
            result.push_str(&new);
            last = end;
        }
        result.push_str(&content[last..]);
        Some(result)
    }
}

/// Rangos de los destinos de `](destino)`, fuera de bloques y fragmentos de código.
fn markdown_destinations(content: &str) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut offset = 0;
    let mut fence: Option<&str> = None;
    for line in content.split_inclusive('\n') {
        let trimmed = line.trim_start();
        let mark = ["```", "~~~"].into_iter().find(|m| trimmed.starts_with(m));
        if let Some(mark) = mark {
            match fence {
                Some(open) if open == mark => fence = None,
                Some(_) => {}
                None => fence = Some(mark),
            }
        } else if fence.is_none() {
            let bytes = line.as_bytes();
            let mut in_code = false;
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i] == b'`' {
                    in_code = !in_code;
                } else if !in_code && bytes[i] == b']' && bytes.get(i + 1) == Some(&b'(') {
                    let start = i + 2;
                    let rest = &line[start..];
                    let len = if rest.starts_with('<') {
                        rest.find('>').map(|p| p + 1)
                    } else {
                        rest.find([')', ' ', '\n'])
                    };
                    if let Some(len) = len {
                        found.push((offset + start, offset + start + len));
                        i = start + len;
                        continue;
                    }
                }
                i += 1;
            }
        }
        offset += line.len();
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply(moves: &[(&str, &str)], files: &[&str], source: &str, content: &str) -> Option<String> {
        let moves: Vec<(String, String)> = moves.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let files: Vec<String> = files.iter().map(|f| f.to_string()).collect();
        LinkRetargeter::new(&moves, &files).apply(content, source)
    }

    #[test]
    fn renombrar_actualiza_wikilinks_y_enlaces_markdown() {
        let out = apply(
            &[("table.board.md", "tareas.board.md"), ("table.board", "tareas.board")],
            &["a.md", "tareas.board.md", "tareas.board/t1.md"],
            "a.md",
            "[[table.board]] ![[table.board.md#X|ver]] [y](table.board.md) [[table.board/t1]] `[[table.board]]`",
        );
        assert_eq!(
            out.unwrap(),
            "[[tareas.board]] ![[tareas.board.md#X|ver]] [y](tareas.board.md) [[tareas.board/t1]] `[[table.board]]`"
        );
    }

    #[test]
    fn mover_conserva_el_nombre_corto_y_actualiza_la_ruta() {
        let files = ["a.md", "dir/nota uno.md"];
        let moves = [("nota uno.md", "dir/nota uno.md")];
        assert_eq!(apply(&moves, &files, "a.md", "[[nota uno]]"), None);
        assert_eq!(
            apply(&moves, &files, "a.md", "[n](nota%20uno.md#t)").unwrap(),
            "[n](dir/nota%20uno.md#t)"
        );
    }

    #[test]
    fn lo_relativo_a_la_carpeta_de_la_nota_sigue_relativo() {
        let files = ["d/a.md", "d/img/q.png"];
        let moves = [("d/img/p.png", "d/img/q.png")];
        assert_eq!(apply(&moves, &files, "d/a.md", "![i](img/p.png)").unwrap(), "![i](img/q.png)");
    }

    #[test]
    fn no_toca_enlaces_externos_ni_a_otro_archivo_con_el_mismo_nombre() {
        let files = ["a.md", "uno/x.md", "dos/y.md"];
        let moves = [("dos/x.md", "dos/y.md")];
        assert_eq!(apply(&moves, &files, "a.md", "[[uno/x]] [w](https://x.md)"), None);
    }
}
