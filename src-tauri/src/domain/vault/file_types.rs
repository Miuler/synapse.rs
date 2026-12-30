use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SupportedFileTypes {
    pub images: Vec<String>,
    pub markdown: Vec<String>,
    pub diagrams: Vec<String>,
    pub drawings: Vec<String>,
    #[serde(default)]
    pub drawio: Vec<String>,
    #[serde(default)]
    pub pdf: Vec<String>,
    pub code: Vec<String>,
    #[serde(default)]
    pub word: Vec<String>,
    #[serde(default)]
    pub excel: Vec<String>,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub video: Vec<String>,
    #[serde(default)]
    pub audio: Vec<String>,
    #[serde(default)]
    pub notebooks: Vec<String>,
    #[serde(default)]
    pub canvas: Vec<String>,
}

impl Default for SupportedFileTypes {
    fn default() -> Self {
        crate::domain::config::config::AppConfig::default().supported_files
    }
}

fn has_extension(extensions: &[String], filename: &str) -> bool {
    let lower = filename.to_lowercase();
    extensions.iter().any(|ext| {
        let clean = ext.trim_start_matches('.').to_lowercase();
        lower.ends_with(&format!(".{}", clean))
    })
}

impl SupportedFileTypes {
    /// Obtiene una lista plana con todas las extensiones soportadas sin duplicados
    pub fn all_extensions(&self) -> Vec<String> {
        let mut all = Vec::new();
        let groups = [
            &self.images,
            &self.markdown,
            &self.diagrams,
            &self.drawings,
            &self.drawio,
            &self.pdf,
            &self.code,
            &self.word,
            &self.excel,
            &self.models,
            &self.video,
            &self.audio,
            &self.notebooks,
            &self.canvas,
        ];
        for group in groups {
            for ext in group {
                if !all.contains(ext) {
                    all.push(ext.clone());
                }
            }
        }
        all
    }

    /// Verifica si una extensión dada (insensible a mayúsculas) corresponde a Markdown
    pub fn is_markdown_extension(&self, ext: &str) -> bool {
        self.markdown.iter().any(|e| e.eq_ignore_ascii_case(ext))
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo Markdown (.md, .markdown, etc.)
    pub fn is_markdown_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.markdown.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si una extensión dada (insensible a mayúsculas) corresponde a una imagen
    pub fn is_image_extension(&self, ext: &str) -> bool {
        self.images.iter().any(|e| e.eq_ignore_ascii_case(ext))
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo de imagen
    pub fn is_image_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.images.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si una extensión dada (insensible a mayúsculas) corresponde a un PDF
    pub fn is_pdf_extension(&self, ext: &str) -> bool {
        self.pdf.iter().any(|e| e.eq_ignore_ascii_case(ext))
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo PDF
    pub fn is_pdf_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.pdf.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo de dibujo (Excalidraw)
    pub fn is_drawing_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.drawings.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si una extensión dada (insensible a mayúsculas) corresponde a Word
    pub fn is_word_extension(&self, ext: &str) -> bool {
        self.word.iter().any(|e| e.eq_ignore_ascii_case(ext))
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo Word (.docx, .doc, etc.)
    pub fn is_word_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.word.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si una extensión dada (insensible a mayúsculas) corresponde a Excel
    pub fn is_excel_extension(&self, ext: &str) -> bool {
        self.excel.iter().any(|e| e.eq_ignore_ascii_case(ext))
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo Excel (.xlsx, .xls, etc.)
    pub fn is_excel_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.excel.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo de Office (Word o Excel)
    pub fn is_office_file(&self, filename: &str) -> bool {
        self.is_word_file(filename) || self.is_excel_file(filename)
    }

    /// Verifica si un nombre de archivo o ruta coincide con un modelo 3D (.glb, .stl...)
    pub fn is_model_file(&self, filename: &str) -> bool {
        has_extension(&self.models, filename)
    }

    /// Verifica si un nombre de archivo o ruta coincide con un vídeo (.mp4, .webm)
    pub fn is_video_file(&self, filename: &str) -> bool {
        has_extension(&self.video, filename)
    }

    /// Verifica si un nombre de archivo o ruta coincide con un audio (.mp3, .wav, .ogg)
    pub fn is_audio_file(&self, filename: &str) -> bool {
        has_extension(&self.audio, filename)
    }

    /// Verifica si un nombre de archivo o ruta coincide con un cuaderno de Jupyter (.ipynb)
    pub fn is_notebook_file(&self, filename: &str) -> bool {
        has_extension(&self.notebooks, filename)
    }

    /// Verifica si un nombre de archivo o ruta coincide con un lienzo JSON Canvas (.canvas)
    pub fn is_canvas_file(&self, filename: &str) -> bool {
        has_extension(&self.canvas, filename)
    }

    /// Modelos 3D, vídeo y audio: no tienen texto que leer, guardar ni indexar.
    pub fn is_textless_file(&self, filename: &str) -> bool {
        self.is_model_file(filename) || self.is_video_file(filename) || self.is_audio_file(filename)
    }

    /// Verifica si un nombre de archivo o ruta coincide con un diagrama (Mermaid, D2, PlantUML...)
    pub fn is_diagram_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.diagrams.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Verifica si un nombre de archivo o ruta coincide con un archivo de código
    pub fn is_code_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.code.iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }

    /// Identificador del tipo de un archivo según su nombre, el mismo que usa el filtro `kind:xxx`.
    ///
    /// Sigue el orden de `content_extractor` (los dibujos antes que Markdown, porque
    /// `.excalidraw.md` también es Markdown) y añade `image`, `excel`, `model`, `video` y `audio`, que no se indexan
    /// en el contenido pero sí aparecen en Quick Open. Un `.md` de Obsidian Excalidraw reconocible solo
    /// por su frontmatter se clasifica como `markdown`.
    pub fn kind_name(&self, filename: &str) -> Option<&'static str> {
        if self.is_pdf_file(filename) {
            Some("pdf")
        } else if self.is_word_file(filename) {
            Some("word")
        } else if self.is_excel_file(filename) {
            Some("excel")
        } else if self.is_drawing_file(filename) {
            Some("excalidraw")
        } else if self.is_markdown_file(filename) {
            Some("markdown")
        } else if self.is_diagram_file(filename) {
            if filename.to_lowercase().ends_with(".d2") {
                Some("d2")
            } else {
                Some("mermaid")
            }
        } else if self.is_code_file(filename) {
            Some("code")
        } else if self.is_image_file(filename) {
            Some("image")
        } else if self.is_model_file(filename) {
            Some("model")
        } else if self.is_video_file(filename) {
            Some("video")
        } else if self.is_audio_file(filename) {
            Some("audio")
        } else if self.is_notebook_file(filename) {
            Some("notebook")
        } else if self.is_canvas_file(filename) {
            Some("canvas")
        } else {
            None
        }
    }

    /// Verifica si un nombre de archivo o ruta coincide con alguno de los tipos soportados
    pub fn is_supported_file(&self, filename: &str) -> bool {
        let lower = filename.to_lowercase();
        self.all_extensions().iter().any(|ext| {
            let clean = ext.trim_start_matches('.').to_lowercase();
            lower.ends_with(&format!(".{}", clean))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_supported_file_types_contains_svg() {
        let types = SupportedFileTypes::default();
        assert!(types.images.contains(&"svg".to_string()));
        assert!(types.is_image_extension("svg"));
        assert!(types.is_image_extension("SVG"));
        assert!(types.is_supported_file("grafico.svg"));
        assert!(types.is_supported_file("path/to/icon.SVG"));
    }

    #[test]
    fn test_supported_file_types_contains_pdf() {
        let types = SupportedFileTypes::default();
        assert!(types.pdf.contains(&"pdf".to_string()));
        assert!(types.is_pdf_extension("pdf"));
        assert!(types.is_pdf_extension("PDF"));
        assert!(types.is_pdf_file("documento.pdf"));
        assert!(types.is_pdf_file("sub/folder/manual.PDF"));
        assert!(types.is_supported_file("manual.pdf"));
    }

    #[test]
    fn test_supported_file_types_contains_word_and_excel() {
        let types = SupportedFileTypes::default();
        assert!(types.word.contains(&"docx".to_string()));
        assert!(types.word.contains(&"doc".to_string()));
        assert!(types.excel.contains(&"xlsx".to_string()));
        assert!(types.excel.contains(&"xls".to_string()));

        assert!(types.is_word_file("informe.docx"));
        assert!(types.is_word_file("carta.DOC"));
        assert!(types.is_excel_file("presupuesto.xlsx"));
        assert!(types.is_excel_file("datos.XLS"));

        assert!(types.is_office_file("informe.docx"));
        assert!(types.is_office_file("presupuesto.xlsx"));
        assert!(!types.is_office_file("nota.md"));

        assert!(types.is_supported_file("informe.docx"));
        assert!(types.is_supported_file("presupuesto.xlsx"));
    }

    #[test]
    fn test_supported_file_types_contains_glb() {
        let types = SupportedFileTypes::default();
        assert!(types.models.contains(&"glb".to_string()));
        assert!(types.is_model_file("pieza.glb"));
        assert!(types.is_model_file("modelos/Casa.GLB"));
        assert!(!types.is_model_file("glb"));
        assert!(!types.is_model_file("pieza.glb.md"));
        assert!(types.is_supported_file("modelos/Casa.GLB"));
        assert!(types.all_extensions().contains(&"glb".to_string()));
        for other in ["pieza.gltf", "pieza.STL", "pieza.obj", "pieza.3mf"] {
            assert!(types.is_model_file(other), "{other}");
        }
        // Sin visor
        assert!(!types.is_supported_file("pieza.step"));
        assert!(!types.is_supported_file("pieza.blend"));
    }

    #[test]
    fn test_video_audio_and_notebooks() {
        let types = SupportedFileTypes::default();
        for (file, kind, textless) in [
            ("clase.MP4", "video", true),
            ("clase.webm", "video", true),
            ("nota de voz.mp3", "audio", true),
            ("a/b.wav", "audio", true),
            ("a/b.ogg", "audio", true),
            ("analisis.ipynb", "notebook", false),
            ("ideas/Mapa.CANVAS", "canvas", false),
            ("pieza.stl", "model", true),
            ("nota.md", "markdown", false),
        ] {
            assert!(types.is_supported_file(file), "{file}");
            assert_eq!(types.kind_name(file), Some(kind), "{file}");
            assert_eq!(types.is_textless_file(file), textless, "{file}");
        }
    }

    #[test]
    fn test_kind_name_classifies_by_filename() {
        let types = SupportedFileTypes::default();
        assert_eq!(types.kind_name("nota.md"), Some("markdown"));
        assert_eq!(types.kind_name("carpeta/Manual.PDF"), Some("pdf"));
        assert_eq!(types.kind_name("informe.docx"), Some("word"));
        assert_eq!(types.kind_name("presupuesto.xlsx"), Some("excel"));
        assert_eq!(types.kind_name("foto.png"), Some("image"));
        assert_eq!(types.kind_name("modelos/Casa.GLB"), Some("model"));
        assert_eq!(types.kind_name("flujo.mermaid"), Some("mermaid"));
        assert_eq!(types.kind_name("arquitectura/Red.D2"), Some("d2"));
        assert_eq!(types.kind_name("payroll.cbl"), Some("code"));
        assert_eq!(types.kind_name("migraciones/001_crear_tablas.SQL"), Some("code"));
        assert_eq!(types.kind_name("dibujo.excalidraw"), Some("excalidraw"));
        // Un dibujo guardado como Markdown es un dibujo, no una nota
        assert_eq!(types.kind_name("dibujo.excalidraw.md"), Some("excalidraw"));
        assert_eq!(types.kind_name("desconocido.zzz"), None);
    }

    #[test]
    fn test_all_extensions_uniqueness() {
        let types = SupportedFileTypes::default();
        let all = types.all_extensions();
        assert!(all.contains(&"svg".to_string()));
        assert!(all.contains(&"png".to_string()));
        assert!(all.contains(&"md".to_string()));
        assert!(all.contains(&"mermaid".to_string()));
        assert!(all.contains(&"cbl".to_string()));
        assert!(types.is_supported_file("program.cbl"));
        assert!(types.is_supported_file("payroll.CBL"));
        assert!(types.is_supported_file("consulta.sql"));
        assert!(types.is_supported_file("pom.xml"));
        assert!(types.is_supported_file("modelo.archimate"));
    }
}
