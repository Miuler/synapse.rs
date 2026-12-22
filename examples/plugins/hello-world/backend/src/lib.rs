//! Backend del plugin: Rust compilado a WebAssembly. Lo que lleva `#[wasm_bindgen]` se puede
//! llamar desde TypeScript, con sus tipos generados.
use wasm_bindgen::prelude::*;

/// Saludo para `name` en el idioma `lang` (inglés si no es español).
#[wasm_bindgen]
pub fn greet(name: &str, lang: &str) -> String {
    let name = name.trim();
    let spanish = lang.starts_with("es");
    match (name.is_empty(), spanish) {
        (true, true) => "¡Hola, mundo! (desde Rust)".into(),
        (true, false) => "Hello, world! (from Rust)".into(),
        (false, true) => format!("¡Hola, {name}! (desde Rust)"),
        (false, false) => format!("Hello, {name}! (from Rust)"),
    }
}

#[cfg(test)]
mod tests {
    use super::greet;

    #[test]
    fn greets_by_name_and_language() {
        assert_eq!(greet(" Ana ", "es"), "¡Hola, Ana! (desde Rust)");
        assert_eq!(greet("Ana", "en"), "Hello, Ana! (from Rust)");
        assert_eq!(greet("  ", "fr"), "Hello, world! (from Rust)");
    }
}
