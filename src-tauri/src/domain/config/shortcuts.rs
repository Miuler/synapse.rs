//! Normalización y detección de conflictos de atajos de teclado (`syna-06q1`).

use std::collections::HashMap;

/// Normaliza un combo de teclas (ej. `"ctrl + Shift + K"` → `"Ctrl+Shift+K"`).
pub fn normalize_shortcut(raw: &str) -> String {
    let mut mods = Vec::new();
    let mut key = String::new();
    for part in raw.split('+').map(str::trim).filter(|s| !s.is_empty()) {
        match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => mods.push("Ctrl"),
            "alt" | "option" => mods.push("Alt"),
            "shift" => mods.push("Shift"),
            "meta" | "cmd" | "command" | "super" | "mod" => mods.push("Mod"),
            other => {
                key = if other.len() == 1 {
                    other.to_ascii_uppercase()
                } else {
                    let mut chars = other.chars();
                    match chars.next() {
                        Some(first) => first.to_ascii_uppercase().to_string() + chars.as_str(),
                        None => String::new(),
                    }
                };
            }
        }
    }
    mods.sort_unstable();
    mods.dedup();
    if !key.is_empty() {
        mods.push(&key);
    }
    mods.join("+")
}

/// Devuelve los pares `(shortcut_normalizado, Vec<command_id>)` que tienen más de un comando asignado.
pub fn find_shortcut_conflicts(bindings: &HashMap<String, String>) -> HashMap<String, Vec<String>> {
    let mut by_combo: HashMap<String, Vec<String>> = HashMap::new();
    for (cmd, raw) in bindings {
        let norm = normalize_shortcut(raw);
        if !norm.is_empty() {
            by_combo.entry(norm).or_default().push(cmd.clone());
        }
    }
    by_combo.retain(|_, cmds| {
        cmds.sort();
        cmds.len() > 1
    });
    by_combo
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normaliza_y_detecta_conflictos() {
        assert_eq!(normalize_shortcut("shift + ctrl + p"), "Ctrl+Shift+P");
        assert_eq!(normalize_shortcut("CMD+k"), "Mod+K");

        let bindings = HashMap::from([
            ("quick-open".into(), "ctrl+p".into()),
            ("print".into(), "Control + P".into()),
            ("save".into(), "ctrl+s".into()),
        ]);
        let conflicts = find_shortcut_conflicts(&bindings);
        assert_eq!(
            conflicts.get("Ctrl+P"),
            Some(&vec!["print".to_string(), "quick-open".to_string()])
        );
        assert!(!conflicts.contains_key("Ctrl+S"));
    }
}
