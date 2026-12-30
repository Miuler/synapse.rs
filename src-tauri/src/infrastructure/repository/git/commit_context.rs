//! Cambios que entrarán en un commit, leídos con la CLI de git (ver `CommitContext`).

use super::repo_routing as routing;
use super::version_control_impl::repo_log::{commit_id, current_branch, git, parse_name_status_z, resolve_squash_bounds};
use crate::domain::version::commit_context::{CommitContext, CommitScope};
use crate::domain::version::version::CommitFileChange;
use std::io::Read;
use std::path::Path;

/// Árbol vacío de git: contra él se compara cuando no hay commit anterior.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/// Lo que se lee de un archivo nuevo: el mensaje no necesita más.
const MAX_NEW_FILE: u64 = 64 * 1024;

pub fn read(vault: &Path, scope: &CommitScope) -> Result<CommitContext, String> {
    match scope {
        CommitScope::Paths { paths } => of_paths(vault, paths),
        CommitScope::Range { from, to } => of_range(vault, from, to.as_deref()),
        CommitScope::Merge => of_merge(vault),
    }
}

fn base(dir: &Path) -> CommitContext {
    CommitContext {
        branch: current_branch(dir).ok(),
        // Sin commits todavía, `git log` falla: no hay estilo que seguir
        recent: messages(dir, &["-n", "10", "--no-merges", "--format=%s%x1e"]).unwrap_or_default(),
        ..Default::default()
    }
}

fn messages(dir: &Path, args: &[&str]) -> Result<Vec<String>, String> {
    let out = git(dir, &[&["log"], args].concat())?;
    Ok(out.split('\x1e').map(str::trim).filter(|m| !m.is_empty()).map(str::to_string).collect())
}

/// Añade los archivos y los diffs de `git diff <args>`. De un borrado basta el nombre (`-D`).
fn add_diff(context: &mut CommitContext, dir: &Path, args: &[&str]) -> Result<(), String> {
    let run = |options: &[&str]| git(dir, &[&["--literal-pathspecs", "diff", "-M"], options, args].concat());
    context.files.extend(parse_name_status_z(&run(&["--name-status", "-z"])?));
    let patch = run(&["-D", "--no-color", "--no-ext-diff", "--no-textconv"])?;
    // Las líneas de contenido llevan prefijo (` `, `+`, `-`): solo una cabecera empieza así
    let mut current = String::new();
    for line in patch.lines() {
        if line.starts_with("diff --git ") && !current.is_empty() {
            context.diffs.push(std::mem::take(&mut current));
        }
        current.push_str(line);
        current.push('\n');
    }
    if !current.is_empty() {
        context.diffs.push(current);
    }
    Ok(())
}

/// Diff de un archivo sin seguimiento, que `git diff` no muestra.
fn new_file_diff(dir: &Path, path: &str) -> String {
    let abs = dir.join(path);
    let mut bytes = Vec::new();
    // Un enlace simbólico no se sigue: podría apuntar fuera del repositorio
    if abs.symlink_metadata().is_ok_and(|m| m.is_file())
        && let Ok(file) = std::fs::File::open(&abs)
    {
        let _ = file.take(MAX_NEW_FILE).read_to_end(&mut bytes);
    }
    if bytes.contains(&0) {
        return format!("new file {path} (binary)\n");
    }
    let mut diff = format!("new file {path}\n");
    for line in String::from_utf8_lossy(&bytes).lines() {
        diff.push('+');
        diff.push_str(line);
        diff.push('\n');
    }
    diff
}

fn of_paths(vault: &Path, paths: &[String]) -> Result<CommitContext, String> {
    if paths.is_empty() {
        return Err("no files specified to commit".to_string());
    }
    let mut context: Option<CommitContext> = None;
    for (prefix, inner) in routing::group(vault, paths) {
        let dir = routing::Route { prefix, inner: String::new() }.root(vault);
        let context = context.get_or_insert_with(|| base(&dir));
        let inner: Vec<&str> = inner.iter().map(|p| if p.is_empty() { "." } else { p.as_str() }).collect();
        // El commit toma los archivos como están en disco, estén o no en stage
        let head = commit_id(&dir, "HEAD").unwrap_or_else(|_| EMPTY_TREE.to_string());
        add_diff(context, &dir, &[&["--relative", head.as_str(), "--"], inner.as_slice()].concat())?;
        let untracked = git(
            &dir,
            &[&["--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", "--"], inner.as_slice()].concat(),
        )?;
        for path in untracked.split('\0').filter(|p| !p.is_empty()) {
            context.files.push(CommitFileChange { path: path.to_string(), change: "A".to_string(), previous_path: None });
            context.diffs.push(new_file_diff(&dir, path));
        }
    }
    Ok(context.unwrap_or_default())
}

fn of_range(dir: &Path, from: &str, to: Option<&str>) -> Result<CommitContext, String> {
    let (from, to) = resolve_squash_bounds(dir, from, to, &current_branch(dir)?)?;
    let parent = commit_id(dir, &format!("{from}^")).ok();
    let range = match &parent {
        Some(p) => format!("{p}..{to}"),
        None => to.clone(),
    };
    let mut context = base(dir);
    context.messages = messages(dir, &["--reverse", "--format=%B%x1e", &range])?;
    add_diff(&mut context, dir, &[parent.as_deref().unwrap_or(EMPTY_TREE), &to, "--"])?;
    Ok(context)
}

fn of_merge(dir: &Path) -> Result<CommitContext, String> {
    let mut context = base(dir);
    context.messages = messages(dir, &["-n", "50", "--no-merges", "--format=%s%x1e", "HEAD..MERGE_HEAD"])
        .map_err(|_| "no merge in progress".to_string())?;
    // La fusión se confirma desde el índice: lo que haya sin preparar no entra
    add_diff(&mut context, dir, &["--cached", "HEAD", "--"])?;
    Ok(context)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(dir: &Path, script: &str) {
        let status = std::process::Command::new("sh").args(["-ec", script]).current_dir(dir).status().unwrap();
        assert!(status.success(), "{script}");
    }

    const INIT: &str = "git init -q -b main; git config user.name t; git config user.email t@t; git config commit.gpgsign false";

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        sh(dir.path(), INIT);
        sh(dir.path(), "echo uno > a.md; echo b > borrado.md; printf 'a\\0b' > bin.dat; echo x > otro.md; git add .; git commit -qm 'feat: inicio'");
        dir
    }

    fn paths(dir: &Path, list: &[&str]) -> CommitContext {
        read(dir, &CommitScope::Paths { paths: list.iter().map(|p| p.to_string()).collect() }).unwrap()
    }

    fn changes(context: &CommitContext) -> Vec<String> {
        let mut list: Vec<String> = context.files.iter().map(|f| format!("{} {}", f.change, f.path)).collect();
        list.sort();
        list
    }

    #[test]
    fn solo_lo_elegido_este_o_no_en_stage_con_nuevos_borrados_y_binarios() {
        let dir = repo();
        sh(dir.path(), "echo preparado >> a.md; git add a.md; echo suelto >> a.md; rm borrado.md; printf 'a\\0c' > bin.dat; echo secreto >> otro.md; mkdir n; echo nuevo > 'n/x[1].md'; printf '\\0' > n/y.bin");
        let context = paths(dir.path(), &["a.md", "borrado.md", "bin.dat", "n/x[1].md", "n/y.bin"]);
        assert_eq!(changes(&context), ["A n/x[1].md", "A n/y.bin", "D borrado.md", "M a.md", "M bin.dat"]);
        let diffs = context.diffs.concat();
        assert!(diffs.contains("+preparado") && diffs.contains("+suelto"), "{diffs}");
        assert!(diffs.contains("new file n/x[1].md\n+nuevo"), "{diffs}");
        assert!(diffs.contains("new file n/y.bin (binary)"), "{diffs}");
        assert!(!diffs.contains("secreto"), "{diffs}");
        assert_eq!(context.diffs.len(), 5);
        assert_eq!(context.recent, ["feat: inicio"]);
        assert_eq!(context.branch.as_deref(), Some("main"));
    }

    #[test]
    fn sin_commits_y_en_un_repositorio_de_subcarpeta() {
        let vault = tempfile::tempdir().unwrap();
        std::fs::create_dir(vault.path().join("sub")).unwrap();
        let sub = vault.path().join("sub");
        sh(&sub, INIT);
        sh(&sub, "echo uno > a.md; git add a.md; echo dos > b.md");
        let context = paths(vault.path(), &["sub/a.md", "sub/b.md"]);
        assert_eq!(changes(&context), ["A a.md", "A b.md"]);
        assert!(context.recent.is_empty());
        assert!(context.diffs.concat().contains("+uno"));
    }

    #[test]
    fn boveda_dentro_de_un_repositorio_mayor() {
        let dir = repo();
        sh(dir.path(), "mkdir boveda; echo n > boveda/n.md; git add .; git commit -qm boveda; echo cambio >> boveda/n.md; echo z > boveda/z.md");
        let context = paths(&dir.path().join("boveda"), &["n.md", "z.md"]);
        assert_eq!(changes(&context), ["A z.md", "M n.md"]);
        assert!(context.diffs.concat().contains("new file z.md\n+z"));
    }

    #[test]
    fn squash_desde_el_primer_commit_reune_mensajes_y_cambios() {
        let dir = repo();
        sh(dir.path(), "echo dos >> a.md; git commit -qam 'fix: dos'; echo fuera >> a.md");
        let first = commit_id(dir.path(), "HEAD~1").unwrap();
        let context = read(dir.path(), &CommitScope::Range { from: first, to: None }).unwrap();
        assert_eq!(context.messages, ["feat: inicio", "fix: dos"]);
        let diffs = context.diffs.concat();
        assert!(diffs.contains("+dos") && !diffs.contains("fuera"), "{diffs}");
    }

    #[test]
    fn fusion_en_curso_con_los_commits_que_trae() {
        let dir = repo();
        assert!(read(dir.path(), &CommitScope::Merge).is_err());
        sh(dir.path(), "git checkout -q -b otra; echo suyo > suyo.md; git add .; git commit -qm 'feat: suyo'; git checkout -q main; echo mio > mio.md; git add .; git commit -qm mio; git merge -q --no-ff --no-commit otra; echo aparte >> otro.md");
        let context = read(dir.path(), &CommitScope::Merge).unwrap();
        assert_eq!(context.messages, ["feat: suyo"]);
        assert_eq!(changes(&context), ["A suyo.md"]);
        assert!(!context.diffs.concat().contains("aparte"));
    }
}
