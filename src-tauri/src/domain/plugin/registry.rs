//! Registro y validación de manifiestos de plugins comunitarios (`syna-1r5m`).

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommunityPluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub min_app_version: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

impl CommunityPluginManifest {
    pub fn validate(&self) -> Result<(), String> {
        if self.id.trim().is_empty()
            || !self
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(format!("Invalid plugin id: '{}'", self.id));
        }
        if self.name.trim().is_empty() {
            return Err("Plugin name cannot be empty".into());
        }
        if self.version.trim().is_empty() {
            return Err("Plugin version cannot be empty".into());
        }
        Ok(())
    }
}

/// Estado habilitado/deshabilitado de plugins comunitarios de una bóveda.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommunityPluginRegistry {
    enabled: BTreeSet<String>,
}

impl CommunityPluginRegistry {
    pub fn enable(&mut self, id: impl Into<String>) -> bool {
        self.enabled.insert(id.into())
    }

    pub fn disable(&mut self, id: &str) -> bool {
        self.enabled.remove(id)
    }

    pub fn is_enabled(&self, id: &str) -> bool {
        self.enabled.contains(id)
    }

    pub fn enabled_ids(&self) -> Vec<String> {
        self.enabled.iter().cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valida_manifiesto_y_gestiona_estado() {
        let ok = CommunityPluginManifest {
            id: "my-plugin_1".into(),
            name: "My Plugin".into(),
            version: "1.0.0".into(),
            min_app_version: None,
            description: None,
        };
        assert!(ok.validate().is_ok());

        let bad = CommunityPluginManifest {
            id: "../evil".into(),
            name: "Evil".into(),
            version: "1.0.0".into(),
            min_app_version: None,
            description: None,
        };
        assert!(bad.validate().is_err());

        let mut reg = CommunityPluginRegistry::default();
        assert!(reg.enable("my-plugin_1"));
        assert!(reg.is_enabled("my-plugin_1"));
        assert!(reg.disable("my-plugin_1"));
        assert!(!reg.is_enabled("my-plugin_1"));
    }
}
