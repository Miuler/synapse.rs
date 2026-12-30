//! Texto de un lienzo JSON Canvas (`.canvas`) para la búsqueda: lo escrito en sus nodos, las
//! etiquetas de grupos y conexiones, y los archivos y direcciones que enlaza.
use super::content_extractor::extract_markdown_text_and_headings;
use serde_json::Value;

/// `(texto, encabezados)` del lienzo, o `None` si no es un JSON válido o no hay nada escrito.
pub fn canvas_text(bytes: &[u8]) -> Option<(String, String)> {
    let root: Value = serde_json::from_slice(bytes).ok()?;
    let items = |key| root.get(key).and_then(Value::as_array).into_iter().flatten();

    let (mut texts, mut headings) = (Vec::new(), Vec::new());
    for node in items("nodes") {
        if let Some(markdown) = node.get("text").and_then(Value::as_str) {
            let (text, titles) = extract_markdown_text_and_headings(markdown);
            texts.push(text.trim().to_string());
            headings.push(titles.trim().to_string());
        }
        for key in ["label", "file", "url"] {
            texts.extend(node.get(key).and_then(Value::as_str).map(String::from));
        }
    }
    for edge in items("edges") {
        texts.extend(edge.get("label").and_then(Value::as_str).map(String::from));
    }
    texts.retain(|t| !t.trim().is_empty());
    headings.retain(|t| !t.is_empty());
    (!texts.is_empty()).then(|| (texts.join("\n"), headings.join("\n")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexa_lo_escrito_y_no_las_posiciones() {
        let canvas = r##"{"nodes":[
            {"id":"nodo1","type":"text","x":12345,"y":0,"width":1,"height":1,"text":"# Plan\nLanzar **pronto**"},
            {"id":"b","type":"group","label":"Ideas"},
            {"id":"c","type":"file","file":"notas/ventas.md"},
            {"id":"d","type":"link","url":"https://example.com"}
        ],"edges":[{"id":"e","fromNode":"nodo1","toNode":"b","label":"depende"}]}"##;
        let (text, headings) = canvas_text(canvas.as_bytes()).unwrap();
        for expected in ["pronto", "Ideas", "notas/ventas.md", "https://example.com", "depende"] {
            assert!(text.contains(expected), "{expected}");
        }
        assert!(!text.contains("12345") && !text.contains("nodo1"));
        assert_eq!(headings, "Plan");
    }

    #[test]
    fn descarta_lo_vacio_y_lo_roto() {
        assert!(canvas_text(b"").is_none());
        assert!(canvas_text(b"{ cortado").is_none());
        assert!(canvas_text(br#"{"nodes":[],"edges":[]}"#).is_none());
    }
}
