//! Secretos de 1Password con su CLI (`op read`). Se piden cuando hacen falta: no pasan por el
//! entorno de la aplicación (que heredan los agentes) ni se escriben en disco.

use std::collections::HashMap;
use std::sync::LazyLock;
use std::time::{Duration, Instant};
use tokio::process::Command;
use tokio::sync::Mutex;
use zeroize::Zeroizing;

/// Cuánto se conserva un valor leído, contado desde la lectura: pasado ese tiempo se vuelve a
/// pedir a 1Password. Evita una autorización por cada petición sin dejar el secreto para siempre.
const KEEP: Duration = Duration::from_secs(60 * 60);
/// Margen para que la persona autorice la lectura en 1Password.
const AUTHORIZATION_TIMEOUT: Duration = Duration::from_secs(120);

/// Valores leídos, por programa y referencia, con el momento de la lectura. Se borran de la
/// memoria al soltarlos (`Zeroizing`).
#[derive(Default)]
struct Cache(HashMap<(String, String), (Zeroizing<String>, Instant)>);

impl Cache {
    fn get(&mut self, key: &(String, String), now: Instant) -> Option<String> {
        self.0.retain(|_, (_, read)| now.duration_since(*read) < KEEP);
        self.0.get(key).map(|(value, _)| value.to_string())
    }

    fn put(&mut self, key: (String, String), value: String, now: Instant) {
        self.0.insert(key, (Zeroizing::new(value), now));
    }

    fn remove(&mut self, key: &(String, String)) {
        self.0.remove(key);
    }
}

static RECENT: LazyLock<Mutex<Cache>> = LazyLock::new(Default::default);

/// El valor de `reference` (`op://bóveda/elemento/campo`). El error es el que da `op`.
pub async fn read(program: &str, reference: &str) -> Result<String, String> {
    // El candado se mantiene durante la lectura: dos peticiones a la vez no piden dos permisos
    let mut recent = RECENT.lock().await;
    let key = (program.to_string(), reference.to_string());
    if let Some(value) = recent.get(&key, Instant::now()) {
        return Ok(value);
    }
    let mut command = Command::new(program);
    command
        .args(["read", "--no-newline", reference])
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(AUTHORIZATION_TIMEOUT, command.output())
        .await
        .map_err(|_| format!("{program}: no answer"))?
        .map_err(|e| format!("{program}: {e}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if value.is_empty() {
        return Err(format!("{reference}: empty value"));
    }
    recent.put(key, value.clone(), Instant::now());
    Ok(value)
}

/// Olvida un valor que dejó de valer: la próxima lectura vuelve a 1Password.
pub async fn forget(program: &str, reference: &str) {
    RECENT
        .lock()
        .await
        .remove(&(program.to_string(), reference.to_string()));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> (String, String) {
        ("op".into(), "op://v/i/f".into())
    }

    #[test]
    fn keeps_the_value_within_the_ttl() {
        let t0 = Instant::now();
        let mut cache = Cache::default();
        cache.put(key(), "secret".into(), t0);
        assert_eq!(cache.get(&key(), t0 + KEEP - Duration::from_secs(1)), Some("secret".into()));
    }

    #[test]
    fn expires_after_the_ttl_even_if_used() {
        let t0 = Instant::now();
        let mut cache = Cache::default();
        cache.put(key(), "secret".into(), t0);
        // Usarlo no alarga la vida: cuenta desde la lectura
        assert!(cache.get(&key(), t0 + KEEP / 2).is_some());
        assert_eq!(cache.get(&key(), t0 + KEEP), None);
    }

    #[test]
    fn forget_drops_the_value() {
        let t0 = Instant::now();
        let mut cache = Cache::default();
        cache.put(key(), "secret".into(), t0);
        cache.remove(&key());
        assert_eq!(cache.get(&key(), t0), None);
    }
}
