//! Motor de consultas de tableros y detección de conflictos de sincronización (`syna-ulsk`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldConflict {
    pub field: String,
    pub base: Option<Value>,
    pub local: Option<Value>,
    pub remote: Option<Value>,
}

/// Compara tres versiones de un mapa de campos (`base`, `local`, `remote`) y devuelve
/// los conflictos reales (donde local y remoto divergen entre sí y ambos difieren de base).
pub fn detect_field_conflicts(
    base: &HashMap<String, Value>,
    local: &HashMap<String, Value>,
    remote: &HashMap<String, Value>,
    fields: &[&str],
) -> Vec<FieldConflict> {
    let mut conflicts = Vec::new();
    for &field in fields {
        let b = base.get(field);
        let l = local.get(field);
        let r = remote.get(field);
        if l != r && l != b && r != b {
            conflicts.push(FieldConflict {
                field: field.to_string(),
                base: b.cloned(),
                local: l.cloned(),
                remote: r.cloned(),
            });
        }
    }
    conflicts
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardFilter {
    pub field: String,
    pub op: String,
    pub value: Value,
}

/// Evalúa si un registro de tarea (`HashMap<String, Value>`) cumple todos los filtros.
pub fn matches_filters(row: &HashMap<String, Value>, filters: &[BoardFilter]) -> bool {
    filters.iter().all(|f| {
        let actual = row.get(&f.field);
        match f.op.as_str() {
            "eq" | "=" | "==" => actual == Some(&f.value),
            "neq" | "!=" => actual != Some(&f.value),
            "contains" => match (actual.and_then(Value::as_str), f.value.as_str()) {
                (Some(a), Some(b)) => a.to_lowercase().contains(&b.to_lowercase()),
                _ => false,
            },
            "empty" => actual.is_none() || actual == Some(&Value::Null) || actual == Some(&Value::String(String::new())),
            "not_empty" => actual.is_some() && actual != Some(&Value::Null) && actual != Some(&Value::String(String::new())),
            _ => true,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn detecta_conflictos_solo_cuando_local_y_remoto_divergen_de_base() {
        let base = HashMap::from([
            ("status".into(), json!("todo")),
            ("title".into(), json!("Original")),
        ]);
        let local = HashMap::from([
            ("status".into(), json!("in_progress")),
            ("title".into(), json!("Original")),
        ]);
        let remote = HashMap::from([
            ("status".into(), json!("done")),
            ("title".into(), json!("Renombrado")),
        ]);

        let conflicts = detect_field_conflicts(&base, &local, &remote, &["status", "title"]);
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].field, "status");
    }

    #[test]
    fn filtra_tareas_por_eq_y_contains() {
        let row = HashMap::from([
            ("status".into(), json!("todo")),
            ("title".into(), json!("Migrar tableros a Rust")),
        ]);
        let filters = vec![
            BoardFilter {
                field: "status".into(),
                op: "eq".into(),
                value: json!("todo"),
            },
            BoardFilter {
                field: "title".into(),
                op: "contains".into(),
                value: json!("rust"),
            },
        ];
        assert!(matches_filters(&row, &filters));
    }
}
