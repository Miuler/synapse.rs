use std::borrow::Cow;

/// Lee el texto de una nota Markdown sin su sintaxis.
pub trait NoteTextExtractor: Send + Sync {
    /// Los fragmentos de texto en orden, sin código (ni bloques ni en línea). No se unen: el inicio
    /// de cada uno cuenta como inicio de palabra al buscar etiquetas.
    fn fragments<'a>(&self, markdown: &'a str) -> Vec<Cow<'a, str>>;
}
