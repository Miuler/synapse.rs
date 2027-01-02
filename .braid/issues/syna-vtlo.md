---
schema_version: 9
id: syna-vtlo
title: 'Cebolla: el motor de navegación no arranca el vigilante, y guardián para infrastructure'
priority: P3
status: done
deps:
- syna-t8qe
- syna-ivdc
- syna-5may
- syna-3wss
tags:
- architecture
- rust
owner: null
created_at: 2027-01-02T17:40:59.860202358Z
completed_at: 2027-01-02T20:02:42.126922891Z
acceptance:
- '`navigation/engine.rs` no importa nada de `entrypoint`'
- Una prueba del guardián impide que `infrastructure` (salvo `entrypoint` y `config`) importe `entrypoint`
- Cerrar la bóveda o cambiar a otra detiene el vigilante
---

## Problema

`NavigationEngine` crea y guarda un `VaultFsWatcher`, que es un punto de entrada. Debe ser al revés: el arranque (`infrastructure/config`) crea el motor y después le conecta el vigilante.

## Pasos

1. Mueve `VaultFsChangeEvent` y `ChangeCallback` de `vault_watcher.rs` a `src-tauri/src/infrastructure/navigation/model.rs` y corrige los imports.
2. En `engine.rs`, cambia el campo y quita el import de `VaultFsWatcher`:

   ```rust
   /// El vigilante de archivos, mientras viva el motor: al soltarlo se detiene.
   fs_watcher: Mutex<Option<Box<dyn Send>>>,
   ```

   ```rust
   pub fn attach_watcher(&self, watcher: Box<dyn Send>) {
       if let Ok(mut lock) = self.fs_watcher.lock() {
           *lock = Some(watcher);
       }
   }
   ```

   En `shutdown`, `let watcher = self.fs_watcher.lock().ok().and_then(|mut l| l.take()); drop(watcher);`. `VaultFsWatcher` ya implementa `Drop`, que lo detiene y espera a su hilo: suéltalo **después** de liberar el candado.
3. Convierte `spawn_fs_watcher` en una función de `vault_watcher.rs`: `pub fn watch(engine: &NavigationEngine, debounce: Duration)`, con el mismo cuerpo y `engine.attach_watcher(Box::new(watcher))` al final.
4. Quita la llamada a `spawn_fs_watcher` de `start_background_workers` y ponla en `src-tauri/src/infrastructure/config/state.rs`, justo después de `engine.set_on_fs_change(…)`: `watch(&engine, Duration::from_millis(250))`.
5. En `navigation_tests.rs`, cambia `engine.spawn_fs_watcher(d)` por `vault_watcher::watch(&engine, d)` (5 usos).
6. Añade a `src-tauri/tests/integration/architecture.rs` (ya está probada: hoy falla y lista los 7 archivos que arreglan esta tarea, `syna-t8qe` y `syna-ivdc`):

   ```rust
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
   ```

   Corrige el comentario de cabecera del archivo, que dice que `infrastructure` no se revisa, y añade la regla en una frase en el §12 de `docs/arquitectura_cebolla.md`.

## Trampas

- Si el guardián encuentra algún archivo más, arréglalo moviendo la pieza; no añadas excepciones.
- El vigilante debe arrancar en todos los sitios que hoy usan `start_with_file_types`: comprueba con `grep` que solo es `config/state.rs`.

## Comprobar

`cargo test`, `cargo clippy`. E2E: `external-changes`, `image-reload`, `explorer-unsupported`, `model-viewer`. Además, abre una bóveda, cambia a otra y comprueba que un cambio en la primera no llega.