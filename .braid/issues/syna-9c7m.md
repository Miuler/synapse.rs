---
schema_version: 9
id: syna-9c7m
title: 'Rendimiento: sacar del hilo principal las escrituras de la bóveda y de Git'
priority: P2
status: done
deps:
- syna-6cb2
- syna-k2sj
tags:
- rendimiento
- rust
owner: null
created_at: 2027-01-02T17:40:59.831127264Z
started_at: 2027-01-02T18:43:44.627471105Z
completed_at: 2027-01-02T19:10:17.619677942Z
acceptance:
- Los 12 comandos de la lista usan `#[tauri::command(async)]` y comparten un candado de escritura
- '`reload_paths` no escribe trazas de depuración en la consola'
- La suite e2e completa pasa
---

## Problema

Un comando `#[tauri::command]` que no es `async` se ejecuta en el hilo principal: mientras copia una carpeta grande o hace un commit, la ventana no responde. Se dejaron ahí a propósito, para que las escrituras fueran en orden (`docs/arquitectura_mediciones.md`, punto 1b). Hay que sacarlas **conservando que no se solapen**.

## Pasos

1. En `AppState` (`src-tauri/src/infrastructure/config/state.rs`) añade el campo y créalo donde se construye el estado:

   ```rust
   /// Las escrituras de la bóveda van de una en una: fuera del hilo principal podrían solaparse.
   pub write_lock: Arc<Mutex<()>>,
   ```

2. En cada comando de la lista cambia `#[tauri::command]` por `#[tauri::command(async)]` y pon como primera línea:

   ```rust
   let _writing = state.write_lock.lock().map_err(|e| e.to_string())?;
   ```

   - `commands/file_ops.rs`: `delete_vault_item`, `rename_vault_item`, `move_vault_items`, `copy_vault_items`, `reload_vault_items`, `write_binary_file`, `create_vault_folder`
   - `commands/assets.rs`: `save_binary_asset`
   - `commands/git.rs`: `git_add_paths`, `git_restore_paths`, `git_restore_staged_paths`, `git_commit_paths`

3. El candado evita que se solapen, pero **no garantiza el orden** de dos llamadas lanzadas sin esperar. Busca en `src/` cada llamada a las funciones del frontend que usan estos comandos y comprueba que dos seguidas lleven `await` (por ejemplo, `git_add_paths` antes de `git_commit_paths`). Si alguna no espera, añade el `await`.

4. En `src-tauri/src/infrastructure/navigation/engine.rs`, función `reload_paths`, borra los `eprintln!` con `[D1]`, `[D2]`, `[D3]`, `[D4]` y `[D5]`: son restos de depuración, y dos de ellos se ejecutan por cada archivo.

## Trampas

- Ninguno de estos comandos puede llamar a otro de la lista: el `Mutex` no es reentrante y se bloquearía para siempre.
- Suelta el candado antes de cualquier diálogo que espere a la persona (ninguno de la lista abre diálogos).
- **No conviertas otros comandos.** Los de ventana, portapapeles, DevTools y abrir con otra app deben seguir en el hilo principal; los de sesión (`save_open_tabs_state`, `save_vault_ui_state`, `set_note_view_mode`, `record_note_opened`) son rápidos y su orden importa. Las conversaciones de agentes van en `syna-i3yy`.

## Comprobar

`cargo test`, `cargo clippy` y la **suite e2e completa**: toca demasiados flujos para elegir unos cuantos.