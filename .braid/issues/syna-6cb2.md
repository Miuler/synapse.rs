---
schema_version: 9
id: syna-6cb2
title: 'Rendimiento: no retener candados globales mientras se lee el disco o Git'
priority: P1
status: done
deps:
- syna-go0n
tags:
- rendimiento
- rust
owner: null
created_at: 2027-01-02T17:40:59.807184156Z
started_at: 2027-01-02T18:09:45.294724906Z
completed_at: 2027-01-02T18:17:39.665094706Z
acceptance:
- Ningún comando de la lista retiene `active_vault_path` ni `navigation_engine` mientras ejecuta su caso de uso o consulta el motor
- Ningún comando cambia su resultado ni sus mensajes de error
---

## Problema

Muchos comandos hacen `let guard = state.active_vault_path.lock()…` y siguen con `guard` vivo mientras leen un archivo grande o consultan Git. Casi todos los demás comandos necesitan ese mismo candado, así que esperan: abrir un vídeo de 200 MB o ver un diff lento frena abrir una nota.

## Pasos

1. Para la ruta de la bóveda usa la función que ya existe, `active_vault(&state)?` (`commands/vault.rs`, `pub(super)`): clona la ruta, suelta el candado y devuelve el mismo error `no vault open`. Patrón:

   ```rust
   // antes
   let guard = state.active_vault_path.lock().map_err(|e| e.to_string())?;
   let Some(ref vault_path) = *guard else {
       return Err("no vault open".to_string());
   };
   // después
   let vault_path = active_vault(&state)?;
   ```

   En los usos siguientes cambia `vault_path.clone()` por `vault_path` si es el último uso, y `vault_path` por `&vault_path` donde se espere una referencia.

2. Aplícalo en:
   - `commands/file_ops.rs`: `delete_vault_item`, `read_binary_file`, `write_binary_file`, `create_vault_folder`
   - `commands/assets.rs`: `save_binary_asset`
   - `commands/git.rs`: `git_add_paths`, `git_restore_paths`, `git_restore_staged_paths`, `git_commit_paths`, `get_git_file_diff`, `diff_vault_files`, `diff_git_revisions`, `get_git_file_revision`, `get_git_image_diff`, `get_git_file_log`

3. Para el motor, clona el `Arc` y suelta el candado, como ya hace `get_vault_graph` (`commands/search.rs:207`):

   ```rust
   let engine = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone();
   let Some(engine) = engine else { /* el mismo valor vacío de hoy */ };
   ```

   Aplícalo en `get_vault_notes` (`vault.rs`), `reload_vault_items` (`file_ops.rs`) y, en `search.rs`, `render_markdown_wikilinks`, `get_vault_tags`, `get_notes_by_tag`, `get_note_backlinks_and_relations`.

4. Busca si queda alguno: `grep -rn "let Some(ref vault_path) = \*guard\|let Some(ref engine) = \*guard" src-tauri/src/infrastructure/entrypoint/tauri`. Cambia los que hagan trabajo de disco o recorran notas; los que solo leen un valor pueden quedarse.

## Trampas

- Si un comando devuelve algo distinto de `Err("no vault open")` cuando no hay bóveda (por ejemplo, una lista vacía), consérvalo: ahí no sirve `active_vault`.
- No conviertas todavía ningún comando a `(async)`: es `syna-9c7m`.

## Comprobar

`cargo test` y `cargo clippy`. E2E: `assets`, `compare-files`, `git-diff-stage`, `explorer-drag`.
## Notas al implementar

- Además de la lista, se clonó el `Arc` del motor en `resolve_vault_link`, `resolve_vault_link_detailed` y `resolve_vault_links` (recorren las notas) y la ruta en `open_file_with_default_app`, `show_item_in_folder`, `get_dbml_layout` y `save_dbml_layout` (disco).
- Quedan sin cambiar, fuera del patrón del paso 4 (el candado tiene otro nombre): `resolve_asset_file_path_internal` y `resolve_asset_file_path` (`commands/assets.rs`) y `list_vault_directory` (`commands/workspace.rs`) retienen el candado mientras leen el disco.
