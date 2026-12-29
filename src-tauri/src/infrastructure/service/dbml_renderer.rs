use charts_rs::{DiagramLanguage, DiagramSeverity, dbml_to_svg_with_theme, validate_diagram};
use dbml_rs::ast::{
    Attribute, DatabaseType, NoteBlock, Nullable, Relation, SchemaBlock, Value,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

/// Diagnóstico de sintaxis o advertencia devuelta al validar/parsear un archivo DBML.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DbmlDiagnostic {
    pub line: usize,
    pub column: usize,
    pub message: String,
    pub severity: String,
}

/// Respuesta del renderizador SVG estático (usado para exportación SVG/PNG y MCP).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlRenderResponse {
    pub svg: Option<String>,
    pub error: Option<String>,
    pub errors: Vec<DbmlDiagnostic>,
}

/// Metadatos del bloque `Project` de un archivo DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlProjectDto {
    pub name: String,
    pub database_type: Option<String>,
    pub note: Option<String>,
}

/// Columna de una tabla DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlColumnDto {
    pub name: String,
    pub col_type: String,
    pub is_pk: bool,
    pub is_unique: bool,
    pub is_not_null: bool,
    pub is_increment: bool,
    pub default: Option<String>,
    pub note: Option<String>,
}

/// Tabla DBML con su namespace (`schema`), alias, nota y color de cabecera opcional.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlTableDto {
    pub id: String,
    pub name: String,
    pub schema: Option<String>,
    pub alias: Option<String>,
    pub note: Option<String>,
    pub header_color: Option<String>,
    pub columns: Vec<DbmlColumnDto>,
}

/// Relación (`Ref`) entre dos columnas/tablas (standalone o inline).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlRefDto {
    pub id: String,
    pub name: Option<String>,
    pub from_table: String,
    pub from_columns: Vec<String>,
    pub to_table: String,
    pub to_columns: Vec<String>,
    /// Cardinalidad: `"1-1"`, `"1-n"`, `"n-1"`, `"n-n"`.
    pub relation: String,
    pub on_delete: Option<String>,
    pub on_update: Option<String>,
}

/// Agrupación explícita `TableGroup`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlTableGroupDto {
    pub name: String,
    pub note: Option<String>,
    pub color: Option<String>,
    pub tables: Vec<String>,
}

/// Valor de un `Enum` DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlEnumValueDto {
    pub name: String,
    pub note: Option<String>,
}

/// Bloque `Enum` DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlEnumDto {
    pub id: String,
    pub name: String,
    pub schema: Option<String>,
    pub values: Vec<DbmlEnumValueDto>,
}

/// Bloque `Note` de nivel superior en el archivo DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlNoteDto {
    pub id: String,
    pub text: String,
}

/// Esquema estructurado para el lienzo interactivo DBML.
#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
pub struct DbmlSchemaDto {
    pub project: Option<DbmlProjectDto>,
    pub tables: Vec<DbmlTableDto>,
    pub refs: Vec<DbmlRefDto>,
    pub table_groups: Vec<DbmlTableGroupDto>,
    pub enums: Vec<DbmlEnumDto>,
    pub notes: Vec<DbmlNoteDto>,
}

/// Respuesta del parser DBML para el visor interactivo.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DbmlParseResponse {
    pub schema: Option<DbmlSchemaDto>,
    pub error: Option<String>,
    pub errors: Vec<DbmlDiagnostic>,
}

/// Posición guardada de un nodo en el lienzo interactivo.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DbmlNodePosition {
    pub x: f64,
    pub y: f64,
}

/// Estado persistido del layout visual de un archivo `.dbml`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
pub struct DbmlLayoutState {
    #[serde(default)]
    pub positions: HashMap<String, DbmlNodePosition>,
    #[serde(default)]
    pub group_by: Option<String>,
}

/// Valida y renderiza código DBML a SVG estático usando `charts-rs` en Rust puro.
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

/// Parsea un archivo DBML a un grafo estructurado para el visor interactivo.
pub fn parse_dbml_schema(source: &str) -> DbmlParseResponse {
    if source.trim().is_empty() {
        return DbmlParseResponse {
            schema: Some(DbmlSchemaDto::default()),
            error: None,
            errors: Vec::new(),
        };
    }

    match dbml_rs::parse_dbml(source) {
        Ok(ast) => DbmlParseResponse {
            schema: Some(convert_schema(&ast)),
            error: None,
            errors: Vec::new(),
        },
        Err(err) => {
            let diag = pest_error_to_diagnostic(&err);
            // Si la sintaxis es válida y solo falló la validación semántica (p. ej. tipos SQL
            // personalizados), devolver igualmente el esquema con el aviso para no bloquear el visor.
            if let Ok(unchecked) = dbml_rs::parse_dbml_unchecked(source) {
                let warning = DbmlDiagnostic {
                    severity: "warning".to_string(),
                    ..diag
                };
                return DbmlParseResponse {
                    schema: Some(convert_schema(&unchecked)),
                    error: None,
                    errors: vec![warning],
                };
            }
            DbmlParseResponse {
                schema: None,
                error: Some(diag.message.clone()),
                errors: vec![diag],
            }
        }
    }
}

fn pest_error_to_diagnostic(err: &impl std::fmt::Display) -> DbmlDiagnostic {
    let rendered = err.to_string();
    let mut line = 1usize;
    let mut column = 1usize;
    if let Some(pos) = rendered.find("-->") {
        let rest = rendered[pos + 3..].trim_start();
        let token = rest.split_whitespace().next().unwrap_or("");
        if let Some((l, c)) = token.split_once(':') {
            if let Ok(parsed_l) = l.parse::<usize>() {
                line = parsed_l.max(1);
            }
            if let Ok(parsed_c) = c.parse::<usize>() {
                column = parsed_c.max(1);
            }
        }
    }
    let message = rendered
        .lines()
        .find_map(|l| l.trim().strip_prefix("= ").map(str::to_string))
        .unwrap_or(rendered);
    DbmlDiagnostic {
        line,
        column,
        message,
        severity: "error".to_string(),
    }
}

fn qualified_id(schema: Option<&str>, name: &str) -> String {
    match schema {
        Some(s) if !s.trim().is_empty() => format!("{s}.{name}"),
        _ => name.to_string(),
    }
}

/// Nota de una tabla o grupo: el bloque `Note: '...'` o, si no hay, el atributo `[note: '...']`
/// de la cabecera, que `dbml-rs` deja entre los atributos sin interpretar.
fn resolve_note(block: Option<&NoteBlock>, attrs: Option<&[Attribute]>) -> Option<String> {
    block
        .map(|n| n.value.value.to_string())
        .or_else(|| attrs.and_then(|a| find_attr_string(a, "note")))
}

fn find_attr_string(attrs: &[Attribute], key: &str) -> Option<String> {
    attrs.iter().find_map(|attr| {
        if attr.key.to_string.eq_ignore_ascii_case(key) {
            attr.value.as_ref().map(|lit| match &lit.value {
                Value::String(s) | Value::HexColor(s) | Value::Enum(s) | Value::Expr(s) => {
                    s.clone()
                }
                other => other.to_string(),
            })
        } else {
            None
        }
    })
}

fn relation_str(rel: &Relation) -> &'static str {
    match rel {
        Relation::One2One => "1-1",
        Relation::One2Many => "1-n",
        Relation::Many2One => "n-1",
        Relation::Many2Many => "n-n",
        Relation::Undef => "n-1",
    }
}

fn resolve_table_id(
    schema: Option<&str>,
    name_or_alias: &str,
    by_qualified: &HashMap<(Option<String>, String), String>,
    by_alias: &HashMap<String, String>,
    by_name: &HashMap<String, String>,
) -> String {
    let schema_key = schema.map(|s| s.to_string());
    if let Some(id) = by_qualified.get(&(schema_key, name_or_alias.to_string())) {
        return id.clone();
    }
    if schema.is_none() {
        if let Some(id) = by_alias.get(name_or_alias) {
            return id.clone();
        }
        if let Some(id) = by_name.get(name_or_alias) {
            return id.clone();
        }
    }
    qualified_id(schema, name_or_alias)
}

fn convert_schema(ast: &SchemaBlock<'_>) -> DbmlSchemaDto {
    let project = ast.projects().first().map(|p| {
        let database_type = p.database_type.as_ref().map(|dt| match dt {
            DatabaseType::PostgreSQL => "PostgreSQL".to_string(),
            DatabaseType::Unknown(s) => s.clone(),
        });
        DbmlProjectDto {
            name: p.ident.to_string.clone(),
            database_type,
            note: p.note.as_ref().map(|n| n.value.value.to_string()),
        }
    });

    let mut by_qualified: HashMap<(Option<String>, String), String> = HashMap::new();
    let mut by_alias: HashMap<String, String> = HashMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();

    let mut tables = Vec::new();
    for tbl in ast.tables() {
        let schema = tbl.ident.schema.as_ref().map(|s| s.to_string.clone());
        let name = tbl.ident.name.to_string.clone();
        let alias = tbl.ident.alias.as_ref().map(|a| a.to_string.clone());
        let id = qualified_id(schema.as_deref(), &name);

        by_qualified.insert((schema.clone(), name.clone()), id.clone());
        if let Some(ref a) = alias {
            by_alias.insert(a.clone(), id.clone());
        }
        by_name.entry(name.clone()).or_insert_with(|| id.clone());

        let header_color = tbl
            .settings
            .as_ref()
            .and_then(|s| find_attr_string(&s.attributes, "headercolor"));

        let columns = tbl
            .cols
            .iter()
            .map(|col| {
                let settings = col.settings.as_ref();
                DbmlColumnDto {
                    name: col.name.to_string.clone(),
                    col_type: col.r#type.raw.trim().to_string(),
                    is_pk: settings.is_some_and(|s| s.is_pk),
                    is_unique: settings.is_some_and(|s| s.is_unique),
                    is_not_null: settings.is_some_and(|s| s.nullable == Some(Nullable::NotNull)),
                    is_increment: settings.is_some_and(|s| s.is_incremental),
                    default: settings.and_then(|s| s.default.as_ref().map(|v| v.to_string())),
                    note: settings.and_then(|s| s.note.clone()),
                }
            })
            .collect();

        tables.push(DbmlTableDto {
            id,
            name,
            schema,
            alias,
            note: resolve_note(
                tbl.note.as_ref(),
                tbl.settings.as_ref().map(|s| s.attributes.as_slice()),
            ),
            header_color,
            columns,
        });
    }

    let mut refs = Vec::new();
    let mut ref_idx = 0usize;

    // 1. Referencias inline definidas dentro de columnas (`[ref: > users.id]`)
    for tbl in ast.tables() {
        let schema = tbl.ident.schema.as_ref().map(|s| s.to_string.clone());
        let from_table = qualified_id(schema.as_deref(), &tbl.ident.name.to_string);
        for col in &tbl.cols {
            let Some(ref settings) = col.settings else {
                continue;
            };
            for inline_ref in &settings.refs {
                let to_table = resolve_table_id(
                    inline_ref.rhs.schema.as_ref().map(|s| s.to_string.as_str()),
                    &inline_ref.rhs.table.to_string,
                    &by_qualified,
                    &by_alias,
                    &by_name,
                );
                let to_columns: Vec<String> = inline_ref
                    .rhs
                    .compositions
                    .iter()
                    .map(|c| c.to_string.clone())
                    .collect();
                ref_idx += 1;
                refs.push(DbmlRefDto {
                    id: format!("ref-{ref_idx}"),
                    name: None,
                    from_table: from_table.clone(),
                    from_columns: vec![col.name.to_string.clone()],
                    to_table,
                    to_columns,
                    relation: relation_str(&inline_ref.rel).to_string(),
                    on_delete: None,
                    on_update: None,
                });
            }
        }
    }

    // 2. Referencias standalone (`Ref: orders.user_id > users.id`)
    for r in ast.refs() {
        let from_table = resolve_table_id(
            r.lhs.schema.as_ref().map(|s| s.to_string.as_str()),
            &r.lhs.table.to_string,
            &by_qualified,
            &by_alias,
            &by_name,
        );
        let to_table = resolve_table_id(
            r.rhs.schema.as_ref().map(|s| s.to_string.as_str()),
            &r.rhs.table.to_string,
            &by_qualified,
            &by_alias,
            &by_name,
        );
        let from_columns: Vec<String> = r
            .lhs
            .compositions
            .iter()
            .map(|c| c.to_string.clone())
            .collect();
        let to_columns: Vec<String> = r
            .rhs
            .compositions
            .iter()
            .map(|c| c.to_string.clone())
            .collect();
        ref_idx += 1;
        refs.push(DbmlRefDto {
            id: format!("ref-{ref_idx}"),
            name: r.name.as_ref().map(|n| n.to_string.clone()),
            from_table,
            from_columns,
            to_table,
            to_columns,
            relation: relation_str(&r.rel).to_string(),
            on_delete: r
                .settings
                .as_ref()
                .and_then(|s| s.on_delete.as_ref().map(|a| a.to_string())),
            on_update: r
                .settings
                .as_ref()
                .and_then(|s| s.on_update.as_ref().map(|a| a.to_string())),
        });
    }

    let table_groups = ast
        .table_groups()
        .into_iter()
        .map(|tg| {
            let color = tg
                .settings
                .as_ref()
                .and_then(|s| find_attr_string(&s.attributes, "color"));
            let group_tables = tg
                .items
                .iter()
                .map(|item| {
                    resolve_table_id(
                        item.schema.as_ref().map(|s| s.to_string.as_str()),
                        &item.ident_alias.to_string,
                        &by_qualified,
                        &by_alias,
                        &by_name,
                    )
                })
                .collect();
            DbmlTableGroupDto {
                name: tg.ident.to_string.clone(),
                note: resolve_note(
                    tg.note.as_ref(),
                    tg.settings.as_ref().map(|s| s.attributes.as_slice()),
                ),
                color,
                tables: group_tables,
            }
        })
        .collect();

    let enums = ast
        .enums()
        .into_iter()
        .map(|en| {
            let schema = en.ident.schema.as_ref().map(|s| s.to_string.clone());
            let name = en.ident.name.to_string.clone();
            let id = qualified_id(schema.as_deref(), &name);
            let values = en
                .values
                .iter()
                .map(|v| DbmlEnumValueDto {
                    name: v.value.to_string.clone(),
                    note: v.settings.as_ref().and_then(|s| s.note.clone()),
                })
                .collect();
            DbmlEnumDto {
                id,
                name,
                schema,
                values,
            }
        })
        .collect();

    let notes = ast
        .notes()
        .into_iter()
        .enumerate()
        .map(|(i, n)| DbmlNoteDto {
            id: format!("note-{}", i + 1),
            text: n.value.value.to_string(),
        })
        .collect();

    DbmlSchemaDto {
        project,
        tables,
        refs,
        table_groups,
        enums,
        notes,
    }
}

const LAYOUT_SIDECAR_REL: &str = ".synapse/dbml-layouts.json";

fn normalize_layout_key(relative_path: &str) -> String {
    relative_path.replace('\\', "/").trim_start_matches('/').to_string()
}

/// Lee el layout guardado (posiciones de nodos y modo de agrupación) para un `.dbml`.
pub fn get_dbml_layout(vault_path: &Path, relative_path: &str) -> Option<DbmlLayoutState> {
    let sidecar = vault_path.join(LAYOUT_SIDECAR_REL);
    let raw = fs::read_to_string(sidecar).ok()?;
    let map: HashMap<String, DbmlLayoutState> = serde_json::from_str(&raw).ok()?;
    map.get(&normalize_layout_key(relative_path)).cloned()
}

/// Guarda el layout visual de un `.dbml` en `<bóveda>/.synapse/dbml-layouts.json` sin tocar el archivo fuente.
pub fn save_dbml_layout(
    vault_path: &Path,
    relative_path: &str,
    layout: DbmlLayoutState,
) -> Result<(), String> {
    let sidecar = vault_path.join(LAYOUT_SIDECAR_REL);
    if let Some(parent) = sidecar.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let mut map: HashMap<String, DbmlLayoutState> = fs::read_to_string(&sidecar)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    map.insert(normalize_layout_key(relative_path), layout);
    let serialized = serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?;
    let tmp = sidecar.with_extension("json.tmp");
    fs::write(&tmp, serialized).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &sidecar).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE_SCHEMA: &str = r#"
Project ecommerce {
  database_type: 'PostgreSQL'
  Note: 'Core commerce database'
}

Enum billing.order_status {
  pending [note: 'Waiting for payment']
  paid
  shipped
}

Table auth.users as U [headercolor: #3498db] {
  id integer [pk, increment]
  email varchar [unique, not null, note: 'Primary login email']
  created_at timestamp
  Note: 'Registered accounts'
}

Table billing.orders {
  id integer [pk]
  user_id integer [not null, ref: > auth.users.id]
  status billing.order_status
}

TableGroup core [color: #2ecc71] {
  auth.users
  billing.orders
  Note: 'Main transactional tables'
}

Ref: billing.orders.user_id > auth.users.id [delete: cascade]
"#;

    #[test]
    fn renderiza_esquema_dbml_valido_a_svg() {
        let simple = "Table users {\n  id integer [pk]\n}\nTable orders {\n  id integer [pk]\n  user_id integer\n}\nRef: orders.user_id > users.id\n";
        let res = render_dbml_svg(simple, false);
        assert!(res.error.is_none(), "error inesperado: {:?}", res.error);
        let svg = res.svg.expect("debe devolver SVG");
        assert!(svg.contains("<svg"), "debe contener etiqueta <svg");
        assert!(svg.contains("users"), "debe incluir tabla users");
        assert!(svg.contains("orders"), "debe incluir tabla orders");
    }

    #[test]
    fn respeta_tema_claro_y_oscuro() {
        let simple = "Table users {\n  id integer [pk]\n}\n";
        let light = render_dbml_svg(simple, false);
        let dark = render_dbml_svg(simple, true);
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

    #[test]
    fn parsea_schemas_grupos_notas_enums_y_referencias() {
        let parsed = parse_dbml_schema(SAMPLE_SCHEMA);
        assert!(parsed.error.is_none(), "error inesperado: {:?}", parsed.error);
        let schema = parsed.schema.expect("debe devolver esquema");

        let proj = schema.project.expect("proyecto");
        assert_eq!(proj.name, "ecommerce");
        assert_eq!(proj.database_type.as_deref(), Some("PostgreSQL"));
        assert_eq!(proj.note.as_deref(), Some("Core commerce database"));

        assert_eq!(schema.tables.len(), 2);
        let users = &schema.tables[0];
        assert_eq!(users.id, "auth.users");
        assert_eq!(users.schema.as_deref(), Some("auth"));
        assert_eq!(users.alias.as_deref(), Some("U"));
        assert_eq!(users.header_color.as_deref(), Some("#3498db"));
        assert_eq!(users.note.as_deref(), Some("Registered accounts"));
        assert_eq!(users.columns[1].note.as_deref(), Some("Primary login email"));
        assert!(users.columns[0].is_pk);
        assert!(users.columns[0].is_increment);
        assert!(users.columns[1].is_unique);
        assert!(users.columns[1].is_not_null);

        assert_eq!(schema.table_groups.len(), 1);
        assert_eq!(schema.table_groups[0].name, "core");
        assert_eq!(schema.table_groups[0].color.as_deref(), Some("#2ecc71"));
        assert_eq!(
            schema.table_groups[0].note.as_deref(),
            Some("Main transactional tables")
        );
        assert_eq!(
            schema.table_groups[0].tables,
            vec!["auth.users".to_string(), "billing.orders".to_string()]
        );

        assert_eq!(schema.enums.len(), 1);
        assert_eq!(schema.enums[0].id, "billing.order_status");
        assert_eq!(
            schema.enums[0].values[0].note.as_deref(),
            Some("Waiting for payment")
        );

        // 1 inline ref + 1 standalone ref
        assert_eq!(schema.refs.len(), 2);
        assert_eq!(schema.refs[0].from_table, "billing.orders");
        assert_eq!(schema.refs[0].to_table, "auth.users");
        assert_eq!(schema.refs[0].relation, "n-1");
        assert_eq!(schema.refs[1].on_delete.as_deref(), Some("cascade"));
    }

    #[test]
    fn lee_notas_de_cabecera_en_tablas_y_grupos() {
        let source = r#"
Table a.uno [headercolor: #3498db, note: 'Nota de tabla'] {
  id integer [pk]
}

Table a.dos [note: 'Cabecera'] {
  id integer [pk]
  Note: 'Bloque'
}

TableGroup g [color: #E67E22, note: 'Operadores, auditoría y soporte'] {
  a.uno
  a.dos
}
"#;
        let res = parse_dbml_schema(source);
        let schema = res.schema.expect("esquema válido");
        assert_eq!(schema.tables[0].note.as_deref(), Some("Nota de tabla"));
        assert_eq!(schema.tables[1].note.as_deref(), Some("Bloque"));
        assert_eq!(
            schema.table_groups[0].note.as_deref(),
            Some("Operadores, auditoría y soporte")
        );
        assert_eq!(schema.table_groups[0].color.as_deref(), Some("#E67E22"));
    }

    #[test]
    fn parse_dbml_reporta_error_con_linea_y_columna() {
        let broken = "Table users {\n  id integer [pk]\n";
        let res = parse_dbml_schema(broken);
        assert!(res.schema.is_none());
        assert!(res.error.is_some());
        assert!(!res.errors.is_empty());
        assert!(res.errors[0].line >= 1);
        assert!(res.errors[0].column >= 1);
    }

    #[test]
    fn persiste_y_recupera_layout_en_sidecar_de_boveda() {
        let tmp = tempfile::tempdir().unwrap();
        let mut positions = HashMap::new();
        positions.insert("auth.users".to_string(), DbmlNodePosition { x: 120.5, y: 80.0 });
        let layout = DbmlLayoutState {
            positions,
            group_by: Some("schema".to_string()),
        };

        save_dbml_layout(tmp.path(), "db/esquema.dbml", layout.clone()).unwrap();
        let loaded = get_dbml_layout(tmp.path(), "db/esquema.dbml").expect("layout guardado");
        assert_eq!(loaded, layout);
    }
}
