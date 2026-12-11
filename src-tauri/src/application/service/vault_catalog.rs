use std::path::{Path, PathBuf};

/// Una bóveda que el usuario tiene (abierta en una ventana o entre sus recientes).
#[derive(Debug, Clone, PartialEq)]
pub struct VaultRef {
    pub name: String,
    pub path: PathBuf,
    /// Abierta ahora en alguna ventana de Synapse.
    pub open: bool,
}

/// Bóvedas del usuario que un agente puede consultar desde otra bóveda.
pub trait VaultCatalog: Send + Sync {
    fn list(&self) -> Vec<VaultRef>;

    /// Despierta una bóveda cerrada abriéndola en una nueva ventana de Synapse.
    fn open(&self, _path: &Path) -> Result<(), String> {
        Err("Opening vaults is not supported in this mode".into())
    }
}

/// Pregunta al usuario y devuelve su respuesta (por ejemplo, si una bóveda puede consultar otra).
pub trait UserPrompter: Send + Sync {
    fn confirm(&self, title: &str, message: &str) -> Result<bool, String>;
}

/// Normaliza espacios en blanco a `_` (mismo formato que usa Synapse al copiar `@Bóveda:/ruta`).
fn vault_token_name(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join("_")
}

/// Comprueba si `wanted` coincide con el nombre de una bóveda (directo o con `_` por espacios).
pub fn vault_name_matches(vault_name: &str, wanted: &str) -> bool {
    let w = wanted.trim();
    if w.is_empty() {
        return false;
    }
    vault_name.eq_ignore_ascii_case(w) || vault_token_name(vault_name).eq_ignore_ascii_case(w)
}

/// Busca una bóveda por nombre (exacto o con `_` por espacios, sin distinguir mayúsculas) o por ruta.
pub fn resolve_vault(vaults: &[VaultRef], wanted: &str) -> Result<VaultRef, String> {
    let w = wanted.trim();
    let by_path = Path::new(w);
    let exact: Vec<&VaultRef> = vaults
        .iter()
        .filter(|v| v.name.eq_ignore_ascii_case(w) || v.path == by_path)
        .collect();
    let found = if exact.is_empty() {
        vaults
            .iter()
            .filter(|v| vault_token_name(&v.name).eq_ignore_ascii_case(w))
            .collect()
    } else {
        exact
    };
    match found.as_slice() {
        [one] => Ok((*one).clone()),
        [] => Err(format!(
            "No vault named «{w}». Available: {}",
            vaults
                .iter()
                .map(|v| v.name.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        )),
        many => Err(format!(
            "Multiple vaults match «{w}»; use its path: {}",
            many.iter()
                .map(|v| v.path.to_string_lossy())
                .collect::<Vec<_>>()
                .join(", ")
        )),
    }
}

/// Separa una referencia `[@]Bóveda:/ruta/relativa` en `(bóveda, ruta_relativa)`.
/// Ignora URLs (`scheme://...`) y letras de unidad de Windows (`C:/...`).
pub fn split_vault_prefix(raw: &str) -> Option<(&str, &str)> {
    let s = raw.trim().strip_prefix('@').unwrap_or(raw.trim());
    let (vault, rest) = s.split_once(":/")?;
    // `scheme://...` es una URL, no una referencia de bóveda
    if rest.starts_with('/') {
        return None;
    }
    if vault.is_empty()
        || vault.chars().any(|c| c.is_whitespace() || c == '/' || c == '\\' || c == '`')
    {
        return None;
    }
    // Letra de unidad Windows (`C:/...`)
    if vault.len() == 1 && vault.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    Some((vault, rest))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_vaults() -> Vec<VaultRef> {
        vec![
            VaultRef {
                name: "Mis Notas".into(),
                path: PathBuf::from("/vaults/Mis Notas"),
                open: true,
            },
            VaultRef {
                name: "BCP-MAINFRAME".into(),
                path: PathBuf::from("/vaults/BCP-MAINFRAME"),
                open: false,
            },
        ]
    }

    #[test]
    fn resolve_vault_matches_exact_case_insensitive_and_underscored() {
        let vaults = sample_vaults();
        assert_eq!(resolve_vault(&vaults, "mis notas").unwrap().name, "Mis Notas");
        assert_eq!(resolve_vault(&vaults, "Mis_Notas").unwrap().name, "Mis Notas");
        assert_eq!(resolve_vault(&vaults, "bcp-mainframe").unwrap().name, "BCP-MAINFRAME");
        assert_eq!(resolve_vault(&vaults, "/vaults/Mis Notas").unwrap().name, "Mis Notas");
        assert!(resolve_vault(&vaults, "Desconocida").is_err());
    }

    #[test]
    fn split_vault_prefix_parses_refs_and_ignores_urls_and_drive_letters() {
        assert_eq!(
            split_vault_prefix("@Mis_Notas:/docs/Guía v2.pdf"),
            Some(("Mis_Notas", "docs/Guía v2.pdf"))
        );
        assert_eq!(
            split_vault_prefix("BCP-MAINFRAME:/arquitectura/flujo.md"),
            Some(("BCP-MAINFRAME", "arquitectura/flujo.md"))
        );
        assert_eq!(split_vault_prefix("@Mis_Notas:/"), Some(("Mis_Notas", "")));
        assert_eq!(split_vault_prefix("https://example.com/a"), None);
        assert_eq!(split_vault_prefix("file:///tmp/a.md"), None);
        assert_eq!(split_vault_prefix("C:/Users/demo/nota.md"), None);
        assert_eq!(split_vault_prefix("docs/nota.md"), None);
    }
}
