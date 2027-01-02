---
schema_version: 9
id: syna-t8qe
title: 'Cebolla: sacar las reglas de ignorados del vigilante de archivos'
priority: P2
status: done
deps:
- syna-go0n
tags:
- architecture
- rust
owner: null
created_at: 2027-01-02T17:40:59.84859057Z
completed_at: 2027-01-02T19:55:59.58975685Z
acceptance:
- Las 7 funciones de ignorados viven en `infrastructure/repository/file/vault_ignore_store.rs`
- '`grep -rn "vault_watcher::" src-tauri/src` solo muestra usos de `VaultFsWatcher`, `ChangeCallback` y `VaultFsChangeEvent`'
---

## Problema

Los repositorios y los índices importan de un punto de entrada (`entrypoint/subscriber/vault_watcher.rs`) solo para saber qué archivos ignorar. `ignore.json` es un dato nuestro en disco: le toca a `repository/file` (regla de propiedad, §3 de `docs/arquitectura_cebolla.md`).

## Pasos

Es un cambio **mecánico**: mover, no reescribir.

1. Crea `src-tauri/src/infrastructure/repository/file/vault_ignore_store.rs`, decláralo en el `mod.rs` de esa carpeta y mueve ahí, sin cambios: `default_ignored_config`, `vault_ignore_config_path`, `load_vault_ignore_config`, `save_vault_ignore_config`, `build_vault_ignore_matcher`, `is_ignored_dir_or_file` y `should_ignore_path`. Mueve también sus pruebas si las hay.
2. Cambia los imports en:
   - `entrypoint/subscriber/vault_watcher.rs`
   - `entrypoint/tauri/commands/vault.rs`
   - `navigation/engine.rs`
   - `search/fts_indexer.rs`
   - `repository/file/vault_item_repository_impl.rs`
   - `repository/file/workspace_registry_repository_impl.rs`
   - `src-tauri/tests/integration/navigation_tests.rs` (11 usos de `should_ignore_path`)
3. No dejes reexportaciones en `vault_watcher.rs`.

`VaultFsWatcher`, `ChangeCallback` y `VaultFsChangeEvent` se quedan donde están: los mueve `syna-vtlo`.

## Comprobar

`cargo test` y `cargo clippy`. No hace falta e2e: no cambia el comportamiento. No va en el CHANGELOG.