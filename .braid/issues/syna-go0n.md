---
schema_version: 9
id: syna-go0n
title: 'Rendimiento: listar una carpeta sin revisar los ignorados de toda la bóveda'
priority: P1
status: done
deps: []
tags:
- rendimiento
- rust
owner: null
created_at: 2027-01-02T17:40:59.800709938Z
started_at: 2027-01-02T17:54:57.094420731Z
completed_at: 2027-01-02T18:09:33.021183333Z
acceptance:
- '`get_vault_directory_children` revisa los ignorados solo en los hijos directos de la carpeta pedida'
- Devuelve exactamente lo mismo que antes, comprobado con una prueba de integración
- No retiene `active_vault_path` ni `navigation_engine` mientras recorre notas o lee el disco
---

## Problema

`get_vault_directory_children` (`src-tauri/src/infrastructure/entrypoint/tauri/commands/vault.rs:49`) recorre **todas** las notas por cada carpeta y llama a `ignore_matcher.should_ignore` **antes** de mirar si la nota está en la carpeta pedida. Además retiene dos candados globales (`active_vault_path` y `navigation_engine`) hasta terminar.

Medido con 6.000 notas (el código real del matcher, en una prueba aparte):

| Caso | Hoy | Propuesto |
|---|---|---|
| Raíz, sin patrones | 5,4 ms | 0,7 ms |
| Subcarpeta, sin patrones | 2,9 ms | 0,2 ms |
| Raíz, `.gitignore` de 30 líneas | 196 ms | 0,7 ms |
| Subcarpeta, `.gitignore` de 30 líneas | 176 ms | 2,8 ms |

## Pasos

1. **Primero la prueba.** En `src-tauri/tests/integration/navigation_tests.rs` no se puede llamar al comando (necesita `State`). Saca el cuerpo del comando a una función pública del mismo archivo y prueba esa función:

   ```rust
   pub fn directory_children(
       vault_path: &Path,
       engine: &NavigationEngine,
       file_types: &SupportedFileTypes,
       parent: &str,
       include_unsupported: bool,
   ) -> Vec<VaultEntryNode>
   ```

   Muévelo **sin cambiar nada** y escribe la prueba con una bóveda temporal que tenga: archivos en la raíz, carpetas anidadas, una carpeta vacía, un archivo no soportado, `.synapse/ignore.json` con `{"patterns":["drafts/","*.bak.md"],"respectGitignore":true}` y un `.gitignore`. Comprueba la raíz y una subcarpeta. La prueba debe pasar **antes** de optimizar.

2. En el comando, clona y suelta los candados antes de trabajar:

   ```rust
   let Some(vault_path) = state.active_vault_path.lock().map_err(|e| e.to_string())?.clone() else {
       return Ok(Vec::new());
   };
   let Some(engine) = state.navigation_engine.lock().map_err(|e| e.to_string())?.clone() else {
       return Ok(Vec::new());
   };
   ```

   Conserva el bloque que guarda `show_unsupported` cuando llega `include_unsupported`.

3. Cambia solo el bucle `for item in engine.notes.iter()` por este orden:

   ```rust
   for item in engine.notes.iter() {
       let rel_path = item.value().path.as_str();
       let Some(sub) = rel_path.strip_prefix(&prefix) else { continue };
       if let Some((folder, _)) = sub.split_once('/') {
           let full = &rel_path[..prefix.len() + folder.len()];
           if !folders.contains(full) {
               folders.insert(full.to_string());
           }
       } else if !ignore_matcher.should_ignore(Path::new(rel_path), false) {
           // … el mismo `files.insert(…)` de hoy, con `name: sub.to_string()`
       }
   }
   // Cada carpeta se revisa una sola vez
   folders.retain(|f| !ignore_matcher.should_ignore(Path::new(f), true));
   ```

   Con `prefix` vacío, `strip_prefix("")` devuelve la ruta entera: ya no hacen falta dos ramas.

4. No toques el `read_dir` que viene después ni el armado de `result`.

## Trampas

- El `read_dir` añade las carpetas vacías y los archivos nuevos que aún no están en el índice: no lo quites.
- No guardes el matcher en una caché: `ignore.json` puede cambiar y haría falta invalidarla. Con este cambio ya no es necesario.
- No muevas esto a un caso de uso aquí; lo hace `syna-2hng`.

## Comprobar

- La prueba nueva y `cargo test --manifest-path src-tauri/Cargo.toml`.
- E2E: `explorer-unsupported`, `explorer-virtual`, `create-folder`, `explorer-keyboard-focus`.