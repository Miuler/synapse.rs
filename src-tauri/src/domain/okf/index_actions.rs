//! Acciones de dominio para actualizar enlaces en índices de carpeta `index.md` (`syna-pxte`).

/// Inserta un enlace Markdown (`- [[nombre]]` o `- [nombre](ruta)`) al final del contenido
/// si todavía no existe una línea equivalente.
pub fn upsert_index_entry(content: &str, entry_line: &str) -> String {
    let trimmed = entry_line.trim();
    if trimmed.is_empty()
        || content
            .lines()
            .any(|line| line.trim().eq_ignore_ascii_case(trimmed))
    {
        return content.to_string();
    }
    let mut out = content.trim_end().to_string();
    if !out.is_empty() {
        out.push('\n');
    }
    out.push_str(trimmed);
    out.push('\n');
    out
}

/// Elimina las líneas de `content` que coincidan con `entry_line` (ignorando espacios exteriores).
pub fn remove_index_entry(content: &str, entry_line: &str) -> String {
    let trimmed = entry_line.trim();
    let mut out: Vec<&str> = content
        .lines()
        .filter(|line| !line.trim().eq_ignore_ascii_case(trimmed))
        .collect();
    if out.is_empty() {
        return String::new();
    }
    let mut joined = out.drain(..).collect::<Vec<_>>().join("\n");
    joined.push('\n');
    joined
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upsert_y_remove_en_index_md() {
        let base = "# Proyectos\n\n- [[Alpha]]\n";
        let added = upsert_index_entry(base, "- [[Beta]]");
        assert_eq!(added, "# Proyectos\n\n- [[Alpha]]\n- [[Beta]]\n");

        // Idempotente
        assert_eq!(upsert_index_entry(&added, "- [[beta]]"), added);

        let removed = remove_index_entry(&added, "- [[Alpha]]");
        assert_eq!(removed, "# Proyectos\n\n- [[Beta]]\n");
    }
}
