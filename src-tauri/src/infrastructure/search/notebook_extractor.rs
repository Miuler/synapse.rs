//! Texto de un cuaderno de Jupyter (`.ipynb`) para la búsqueda: lo escrito en sus celdas.
//! Los resultados no se indexan: son datos generados, a menudo imágenes en base64.
use super::content_extractor::extract_markdown_text_and_headings;
use serde_json::Value;

/// `(texto, encabezados)` de las celdas, o `None` si no es un cuaderno o está vacío.
pub fn notebook_text(bytes: &[u8]) -> Option<(String, String)> {
    let root: Value = serde_json::from_slice(bytes).ok()?;
    // nbformat 3 y anteriores agrupan las celdas en hojas
    let cells: Vec<&Value> = match root.get("cells").and_then(Value::as_array) {
        Some(cells) => cells.iter().collect(),
        None => root
            .get("worksheets")?
            .as_array()?
            .iter()
            .filter_map(|sheet| sheet.get("cells")?.as_array())
            .flatten()
            .collect(),
    };

    let (mut texts, mut headings) = (Vec::new(), Vec::new());
    for cell in cells {
        let Some(source) = cell.get("source").or_else(|| cell.get("input")) else {
            continue;
        };
        let source = multiline(source);
        if source.trim().is_empty() {
            continue;
        }
        if cell.get("cell_type").and_then(Value::as_str) == Some("markdown") {
            let (text, titles) = extract_markdown_text_and_headings(&source);
            texts.push(text.trim().to_string());
            if !titles.trim().is_empty() {
                headings.push(titles.trim().to_string());
            }
        } else {
            texts.push(source.trim_end().to_string());
        }
    }
    let text = texts.join("\n");
    (!text.trim().is_empty()).then(|| (text, headings.join("\n")))
}

/// El formato guarda los textos enteros o en una lista de líneas.
fn multiline(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Array(lines) => lines.iter().filter_map(Value::as_str).collect(),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexa_celdas_y_encabezados_pero_no_resultados() {
        let nb = r##"{"nbformat":4,"cells":[
            {"cell_type":"markdown","source":["# Ventas\n","Resumen **anual**"]},
            {"cell_type":"code","source":"df.head()","outputs":[{"output_type":"stream","text":"SALIDA"}]}
        ]}"##;
        let (text, headings) = notebook_text(nb.as_bytes()).unwrap();
        assert!(text.contains("anual") && text.contains("df.head()"));
        assert!(!text.contains("SALIDA"));
        assert_eq!(headings, "Ventas");
    }

    #[test]
    fn lee_nbformat_3_y_descarta_lo_que_no_es_un_cuaderno() {
        let v3 = br#"{"nbformat":3,"worksheets":[{"cells":[{"cell_type":"code","input":["x = 1"]}]}]}"#;
        assert_eq!(notebook_text(v3).unwrap().0, "x = 1");
        assert!(notebook_text(b"{ cortado").is_none());
        assert!(notebook_text(br#"{"cells":[]}"#).is_none());
    }
}
