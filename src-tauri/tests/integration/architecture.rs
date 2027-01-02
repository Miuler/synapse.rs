//! Guardián de la Arquitectura Cebolla: las capas internas no conocen a las externas ni usan
//! librerías fuera de la lista de `docs/arquitectura_cebolla.md` (regla 2). En `infrastructure` no
//! hay lista de librerías; solo se revisa quién conoce los puntos de entrada.
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

const INNER_LAYERS: [&str; 2] = ["domain", "application"];

/// Librerías permitidas en `domain` y `application`. Añadir una es una decisión: va también en la
/// tabla de la regla 2.
const ALLOWED: &[&str] = &["tracing", "sha2"];

/// Deuda: librería, dónde se tolera (un archivo, o una carpeta si termina en `/`) y quién la quita.
/// Un uso en otro archivo falla, y una entrada que ya no hace falta también.
struct Pending {
    library: &'static str,
    paths: &'static [&'static str],
    /// Motivo y tarea que la elimina.
    #[allow(dead_code)]
    reason: &'static str,
}

const PENDING: &[Pending] = &[
    Pending {
        library: "serde",
        paths: &["domain/"],
        reason: "excepción temporal de Synapse, ver el TODO de src/domain/mod.rs",
    },
    Pending {
        library: "serde",
        paths: &[
            "application/dto/issue/connection_view.rs",
            "application/dto/issue/save_connection_command.rs",
            "application/dto/issue/source_draft.rs",
            "application/use_cases/issue/fetch_activity_use_case.rs",
            "application/use_cases/issue/fetch_issues_use_case.rs",
            "application/use_cases/issue/get_config_context_use_case.rs",
            "application/use_cases/issue/test_issue_query_use_case.rs",
        ],
        reason: "syna-do2v: DTO de transporte en infrastructure",
    },
    Pending {
        library: "serde_json",
        paths: &[
            "application/service/conversation_hub.rs",
            "application/service/peer_instances.rs",
            "domain/agent/agent_telemetry.rs",
            "domain/agent/agent_transcript.rs",
            "domain/agent/chat_item.rs",
            "domain/agent/elicitation.rs",
            "domain/agent/message_queue.rs",
            "domain/board/board_file.rs",
            "domain/board/query_sync.rs",
            "domain/board/table_board.rs",
            "domain/board/task_file.rs",
            "domain/logging.rs",
        ],
        reason: "syna-do2v: valores JSON sueltos en los modelos",
    },
    Pending {
        library: "serde_yaml",
        paths: &[
            "domain/board/board_file.rs",
            "domain/board/table_board.rs",
            "domain/note/frontmatter.rs",
            "domain/okf/folder_index.rs",
        ],
        reason: "syna-do2v: leer y escribir YAML detrás de un contrato",
    },
    Pending {
        library: "serde_json_lenient",
        paths: &["domain/config/config.rs"],
        reason: "syna-do2v: cargar config.jsonc en infrastructure",
    },
    Pending {
        library: "url",
        paths: &["domain/issue/connection.rs"],
        reason: "syna-do2v: normalizar la dirección detrás de un contrato",
    },
    Pending {
        library: "futures_util",
        paths: &["application/use_cases/issue/fetch_activity_use_case.rs"],
        reason: "syna-do2v: la concurrencia va en la implementación",
    },
];

impl Pending {
    fn covers(&self, library: &str, file: &str) -> bool {
        self.library == library && self.paths.iter().any(|p| path_covers(p, file))
    }
}

fn path_covers(path: &str, file: &str) -> bool {
    if path.ends_with('/') {
        file.starts_with(path)
    } else {
        file == path
    }
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            rust_files(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

/// Las líneas de producción de una capa: `(archivo desde src/, número, código sin comentario)`.
/// Se ignoran `tests.rs` y el módulo `mod tests { … }`, que va al final del archivo.
fn production_lines(layer: &str) -> Vec<(String, usize, String)> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    rust_files(&src.join(layer), &mut files);
    assert!(!files.is_empty(), "no hay archivos en src/{layer}");
    let mut lines = Vec::new();
    for file in files {
        if file.file_name().is_some_and(|n| n == "tests.rs") {
            continue;
        }
        let rel = file.strip_prefix(&src).unwrap().to_string_lossy().replace('\\', "/");
        let text = fs::read_to_string(&file).unwrap().replace("\r\n", "\n");
        let prod = text.split("#[cfg(test)]\nmod tests {").next().unwrap_or(&text);
        for (i, line) in prod.lines().enumerate() {
            let code = line.split("//").next().unwrap_or("").trim();
            if !code.is_empty() {
                lines.push((rel.clone(), i + 1, code.to_string()));
            }
        }
    }
    lines
}

fn offenders(layer: &str, forbidden: &[&str]) -> Vec<String> {
    production_lines(layer)
        .into_iter()
        .filter(|(_, _, code)| forbidden.iter().any(|f| code.contains(f)))
        .map(|(file, line, code)| format!("src/{file}:{line}: {code}"))
        .collect()
}

/// Los crates de `[dependencies]` y `[target.….dependencies]`, como se escriben en el código.
fn dependencies(manifest: &str) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut inside = false;
    for line in manifest.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line == "[dependencies]"
                || (line.starts_with("[target.") && line.ends_with(".dependencies]"));
        } else if inside
            && let Some((name, _)) = line.split_once(" = ")
            && !name.is_empty()
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            found.insert(name.replace('-', "_"));
        }
    }
    found
}

/// ¿Usa la línea el crate `library`? Vale como ruta (`url::Url`) o importado entero (`use url;`),
/// no como parte de otro nombre (`my_url::`) ni como módulo de otra ruta (`crate::url::`).
fn uses_library(code: &str, library: &str) -> bool {
    code.match_indices(library).any(|(at, _)| {
        let before = &code[..at];
        let after = &code[at + library.len()..];
        // `::url::Url` es el crate; `crate::url::Url`, no
        let root = before.strip_suffix("::").unwrap_or(before);
        let starts = !root.ends_with(|c: char| c.is_alphanumeric() || c == '_' || c == '>')
            && !before.ends_with('.');
        let imported = root.trim_end().ends_with("use")
            && (after.starts_with(';') || after.starts_with(" as "));
        starts && (after.starts_with("::") || imported)
    })
}

/// Cada uso de una librería no permitida: `(librería, archivo, línea, código)`.
fn library_uses() -> Vec<(String, String, usize, String)> {
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
    let libraries = dependencies(&fs::read_to_string(manifest).unwrap());
    assert!(libraries.contains("serde") && libraries.contains("tauri"), "{libraries:?}");
    let mut uses = Vec::new();
    for (file, line, code) in INNER_LAYERS.iter().flat_map(|l| production_lines(l)) {
        for library in libraries.iter().filter(|l| !ALLOWED.contains(&l.as_str())) {
            if uses_library(&code, library) {
                uses.push((library.clone(), file.clone(), line, code.clone()));
            }
        }
    }
    uses
}

#[test]
fn domain_does_not_know_outer_layers() {
    let bad = offenders(
        "domain",
        &["crate::application", "crate::infrastructure", "std::fs", "std::process"],
    );
    assert!(
        bad.is_empty(),
        "El dominio rompe la regla centrípeta:\n{}",
        bad.join("\n")
    );
}

#[test]
fn application_does_not_know_infrastructure() {
    let bad = offenders(
        "application",
        &["crate::infrastructure", "std::fs", "std::process"],
    );
    assert!(
        bad.is_empty(),
        "La aplicación rompe la regla centrípeta:\n{}",
        bad.join("\n")
    );
}

#[test]
fn inner_layers_use_only_allowed_libraries() {
    let bad: Vec<String> = library_uses()
        .into_iter()
        .filter(|(library, file, ..)| !PENDING.iter().any(|p| p.covers(library, file)))
        .map(|(library, file, line, code)| format!("src/{file}:{line}: `{library}` en: {code}"))
        .collect();
    assert!(
        bad.is_empty(),
        "Librerías no permitidas en domain o application. Muévelas a infrastructure detrás de un \
         contrato, o decide su entrada en la regla 2 de docs/arquitectura_cebolla.md:\n{}",
        bad.join("\n")
    );
}

#[test]
fn pending_exceptions_are_still_needed() {
    let uses = library_uses();
    let stale: Vec<String> = PENDING
        .iter()
        .flat_map(|p| p.paths.iter().map(move |path| (p.library, *path)))
        .filter(|(library, path)| {
            !uses.iter().any(|(used, file, ..)| used == library && path_covers(path, file))
        })
        .map(|(library, path)| format!("`{library}` en {path}"))
        .collect();
    assert!(
        stale.is_empty(),
        "Ya no se usan: bórralas de PENDING:\n{}",
        stale.join("\n")
    );
}

#[test]
fn only_entrypoint_and_config_know_the_entrypoints() {
    let bad: Vec<String> = offenders("infrastructure", &["infrastructure::entrypoint"])
        .into_iter()
        .filter(|line| {
            !line.starts_with("src/infrastructure/entrypoint/")
                && !line.starts_with("src/infrastructure/config/")
        })
        .collect();
    assert!(
        bad.is_empty(),
        "Solo entrypoint y config pueden conocer los puntos de entrada:\n{}",
        bad.join("\n")
    );
}

#[test]
fn library_detection() {
    for code in ["use url::Url;", "let u = url::Url::parse(x);", "#[serde(default = \"url::f\")]", "use ::url::Url;", "use url;", "pub use url as u;"] {
        assert!(uses_library(code, "url"), "{code}");
    }
    for code in ["my_url::f()", "crate::url::f()", "let url = 1;", "url_encode::f()", "self.url::<T>()"] {
        assert!(!uses_library(code, "url"), "{code}");
    }
    let manifest = "[package]\nname = \"x\"\n[dependencies]\nserde-json = \"1\"\narboard = { version = \"3\", features = [\n  \"a\",\n] }\n[target.'cfg(unix)'.dependencies]\nlibc = \"0.2\"\n[dev-dependencies]\ntempfile = \"3\"\n";
    assert_eq!(
        dependencies(manifest).into_iter().collect::<Vec<_>>(),
        ["arboard", "libc", "serde_json"]
    );
}
