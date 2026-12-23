//! Regla que descarta del Quick Open (Ctrl+O) las coincidencias difusas demasiado dispersas.
//!
//! La búsqueda difusa acepta cualquier texto que contenga las letras escritas en orden, por muy
//! separadas que estén. Aquí se exige que cada trozo seguido de la coincidencia tenga sentido:
//! o empieza donde empieza una palabra, o tiene al menos [`MIN_INNER_RUN`] letras. Lo escrito
//! también vale si aparece entero y seguido, aunque sea más corto.

/// Letras seguidas que necesita un trozo que empieza en medio de una palabra.
pub const MIN_INNER_RUN: usize = 3;

/// Texto preparado para comparar: sus letras normalizadas y dónde empieza cada palabra.
#[derive(Default)]
pub struct CohesionText {
    folded: Vec<char>,
    word_start: Vec<bool>,
}

impl CohesionText {
    /// Reemplaza el contenido. `fold` normaliza cada letra (mayúsculas y acentos).
    pub fn set(&mut self, chars: impl Iterator<Item = char>, fold: impl Fn(char) -> char) {
        self.folded.clear();
        self.word_start.clear();
        let mut previous: Option<char> = None;
        for c in chars {
            self.word_start.push(starts_word(previous, c));
            self.folded.push(fold(c));
            previous = Some(c);
        }
    }

    /// Indica si `needle` (ya normalizado) coincide sin apoyarse en letras sueltas.
    pub fn matches(&self, needle: &[char]) -> bool {
        // earliest_end[j]: primera posición del texto en la que ya se han colocado j letras.
        // Basta la primera, porque al resto de trozos solo les importa cuánto texto queda.
        let mut earliest_end = vec![usize::MAX; needle.len() + 1];
        earliest_end[0] = 0;
        for placed in 0..needle.len() {
            for start in earliest_end[placed]..self.folded.len() {
                let run = needle[placed..]
                    .iter()
                    .zip(&self.folded[start..])
                    .take_while(|(a, b)| a == b)
                    .count();
                for len in 1..=run {
                    if self.word_start[start] || len >= MIN_INNER_RUN || len == needle.len() {
                        let end = &mut earliest_end[placed + len];
                        *end = (*end).min(start + len);
                    }
                }
            }
        }
        earliest_end[needle.len()] != usize::MAX
    }
}

/// Un separador, la primera letra tras él, `aB`, `a1` y `1a` empiezan palabra.
fn starts_word(previous: Option<char>, current: char) -> bool {
    let Some(previous) = previous else {
        return true;
    };
    !current.is_alphanumeric()
        || !previous.is_alphanumeric()
        || (previous.is_lowercase() && current.is_uppercase())
        || previous.is_numeric() != current.is_numeric()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matches(needle: &str, text: &str) -> bool {
        let mut prepared = CohesionText::default();
        prepared.set(text.chars(), |c| c.to_ascii_lowercase());
        prepared.matches(&needle.chars().collect::<Vec<_>>())
    }

    #[test]
    fn accepts_runs_initials_and_word_starts() {
        let guide = "Guia_Laboratorio_IBM_Data_Replication.pdf";
        for needle in ["labora", "ratorio", "guialab", "gli", "labratorio", "or", "data.pdf"] {
            assert!(matches(needle, guide), "{needle}");
        }
        assert!(matches("ccp", "Conversion Contract -Parcial- Aprobado.pdf"));
        assert!(matches("qo", "miQuickOpen.ts"));
        assert!(matches("d3", "Doc D3"));
    }

    #[test]
    fn rejects_loose_letters_inside_words() {
        assert!(!matches("labadora", "Guia_Laboratorio_IBM_Data_Replication.pdf"));
        assert!(!matches("lbrt", "Laboratorio.pdf"));
        assert!(!matches("laboatrio", "Laboratorio.pdf"));
        assert!(!matches("abc", "ab"));
    }

    #[test]
    fn finds_a_valid_alignment_even_if_the_first_one_is_scattered() {
        assert!(matches("abcd", "xaxbxcxd abcd"));
        // «ab» encaja antes en «Abeja», pero «abc» solo existe después
        assert!(matches("abcz", "Abeja xabc Z"));
    }
}
