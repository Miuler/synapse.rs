---
schema_version: 9
id: syna-i3yy
title: 'Rendimiento: guardar y listar las conversaciones de agentes fuera del hilo principal'
priority: P2
status: done
deps: []
tags:
- rendimiento
- rust
owner: null
created_at: 2027-01-02T17:40:59.836917847Z
started_at: 2027-01-02T18:46:53.195606298Z
completed_at: 2027-01-02T19:10:30.865562217Z
acceptance:
- '`agent_save_transcript`, `agent_list_transcripts`, `agent_load_transcript`, `agent_delete_transcript` y `agent_delete_all_transcripts` usan `#[tauri::command(async)]`'
- Un guardado antiguo que llega tarde no pisa a uno más nuevo (con prueba)
---

## Problema

Cada vez que cambia una conversación se guarda entera (con las imágenes en base64) y después se listan todas, leyendo y parseando cada archivo. Todo en el hilo principal.

## Pasos

1. En `src-tauri/src/infrastructure/entrypoint/controller/tauri/agent_controller.rs` cambia `#[tauri::command]` por `#[tauri::command(async)]` en los cinco comandos de los criterios.

2. **Trampa:** el frontend puede lanzar dos guardados seguidos de la misma conversación sin esperar (`persist(true)` en `agent-store.svelte.ts`). Fuera del hilo principal pueden ejecutarse a la vez (comparten el archivo temporal `<id>.json.tmp`) o al revés. Protégelo en `save`, en `src-tauri/src/infrastructure/repository/file/agent_transcript_repository_impl.rs`:

   ```rust
   /// Fecha del último guardado de cada conversación: los guardados no se solapan y uno que
   /// llega tarde no pisa a otro más nuevo.
   static LAST_SAVED: LazyLock<Mutex<HashMap<PathBuf, i64>>> = LazyLock::new(Default::default);
   ```

   En `save`, toma el candado al principio y mantenlo hasta después del `rename`. Si hay una fecha guardada **mayor** que `transcript.updated_at`, devuelve `Ok(())` sin escribir. Tras escribir bien, guarda la fecha nueva. Si la escritura falla, no la guardes.

3. En `delete` y `delete_all` toma el mismo candado y borra las entradas de esas rutas.

4. Pruebas en el módulo `tests` del mismo archivo: guardar con `updated_at` 2 y luego con 1 conserva el de 2; con la misma fecha se escribe; borrar y volver a guardar con una fecha anterior funciona.

## No hacer

- No cambies el frontend para encadenar los guardados: al cerrar la ventana el último podría no llegar a enviarse.
- No cambies el formato de los archivos ni saques las imágenes de ellos.

## Comprobar

`cargo test`. E2E: `acp-agent`, `agent-model`, `agent-panel-pin`, `commit-ai`, `note-ai`.

## Pendiente (2027-01-02)

En la suite e2e completa falló una vez `acp-agent` («no se borraron las conversaciones»); sola pasó 3
de 3. **Posible** causa, sin demostrar: al cerrar una conversación se lanza un último guardado y, como
guardar y borrar ya no van en el hilo principal, «Borrar todas» puede ejecutarse antes que él y el
guardado vuelve a crear el archivo (`delete` quita la fecha de `LAST_SAVED`). Evitarlo obliga a
recordar lo borrado, y eso contradice la prueba que pide el paso 4 («borrar y volver a guardar con una
fecha anterior funciona»): queda para decidir.
