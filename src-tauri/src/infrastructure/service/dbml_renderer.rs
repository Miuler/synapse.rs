use charts_rs::{DiagramLanguage, DiagramSeverity, dbml_to_svg_with_theme, validate_diagram};
use serde::Serialize;

/// Diagnóstico de sintaxis o advertencia devuelta al validar un archivo DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlDiagnostic {
    pub line: usize,
    pub column: usize,
    pub message: String,
    pub severity: String,
}

/// Respuesta del renderizador DBML para el frontend.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlRenderResponse {
    pub svg: Option<String>,
    pub error: Option<String>,
    pub errors: Vec<DbmlDiagnostic>,
}

/// Valida y renderiza código DBML a SVG usando `charts-rs` en Rust puro.
pub fn render_dbml_svg(source: &str, dark_mode: bool) -> DbmlRenderResponse {
    if source.trim().is_empty() {
        return DbmlRenderResponse {
            svg: None,
            error: None,
            errors: Vec::new(),
        };
    }

    let validation = validate_diagram(DiagramLanguage::Dbml, source);
    let diagnostics: Vec<DbmlDiagnostic> = validation
        .issues
        .iter()
        .map(|issue| DbmlDiagnostic {
            line: issue.line.unwrap_or(1).max(1),
            column: 1,
            message: issue.message.clone(),
            severity: match issue.severity {
                DiagramSeverity::Error => "error".to_string(),
                DiagramSeverity::Warning => "warning".to_string(),
                _ => "error".to_string(),
            },
        })
        .collect();

    if !validation.valid {
        let first_error = diagnostics
            .iter()
            .find(|d| d.severity == "error")
            .or_else(|| diagnostics.first())
            .map(|d| d.message.clone())
            .unwrap_or_else(|| "Invalid DBML syntax".to_string());
        return DbmlRenderResponse {
            svg: None,
            error: Some(first_error),
            errors: diagnostics,
        };
    }

    let theme = if dark_mode { "dark" } else { "light" };
    match dbml_to_svg_with_theme(source, theme) {
        Ok(svg) => DbmlRenderResponse {
            svg: Some(svg),
            error: None,
            errors: diagnostics,
        },
        Err(err) => {
            let message = err.to_string();
            DbmlRenderResponse {
                svg: None,
                error: Some(message.clone()),
                errors: vec![DbmlDiagnostic {
                    line: 1,
                    column: 1,
                    message,
                    severity: "error".to_string(),
                }],
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_SCHEMA: &str = r#"
Project ecommerce {
  database_type: 'PostgreSQL'
}

Enum order_status {
  pending
  paid
  shipped
}

Table users {
  id integer [pk, increment]
  email varchar [unique, not null]
  created_at timestamp
}

Table orders {
  id integer [pk]
  user_id integer [not null]
  status order_status
}

Ref: orders.user_id > users.id
"#;

    #[test]
    fn renderiza_esquema_dbml_valido_a_svg() {
        let res = render_dbml_svg(SAMPLE_SCHEMA, false);
        assert!(res.error.is_none(), "error inesperado: {:?}", res.error);
        let svg = res.svg.expect("debe devolver SVG");
        assert!(svg.contains("<svg"), "debe contener etiqueta <svg");
        assert!(svg.contains("users"), "debe incluir tabla users");
        assert!(svg.contains("orders"), "debe incluir tabla orders");
    }

    #[test]
    fn respeta_tema_claro_y_oscuro() {
        let light = render_dbml_svg(SAMPLE_SCHEMA, false);
        let dark = render_dbml_svg(SAMPLE_SCHEMA, true);
        let light_svg = light.svg.expect("SVG claro");
        let dark_svg = dark.svg.expect("SVG oscuro");
        assert_ne!(light_svg, dark_svg, "los temas claro y oscuro deben diferir");
    }

    #[test]
    fn codigo_vacio_devuelve_vacio_sin_error() {
        let res = render_dbml_svg("   \n\t  ", false);
        assert!(res.svg.is_none());
        assert!(res.error.is_none());
        assert!(res.errors.is_empty());
    }

    #[test]
    fn reporta_error_con_numero_de_linea_en_dbml_invalido() {
        let broken = "Table users {\n  id integer [pk]\n";
        let res = render_dbml_svg(broken, false);
        assert!(res.svg.is_none(), "no debe generar SVG si hay error de sintaxis");
        assert!(res.error.is_some(), "debe devolver mensaje de error");
        assert!(!res.errors.is_empty(), "debe devolver diagnósticos");
        assert!(res.errors[0].line >= 1);
    }
}
