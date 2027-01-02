---
schema_version: 9
id: syna-k2sj
title: 'Rendimiento: escribir archivos binarios con bytes en vez de JSON o base64'
priority: P2
status: done
deps:
- syna-g8vb
- syna-6cb2
tags:
- rendimiento
- frontend
- rust
owner: null
created_at: 2027-01-02T17:40:59.819181812Z
started_at: 2027-01-02T18:22:09.821303531Z
completed_at: 2027-01-02T18:30:03.120396479Z
acceptance:
- '`write_binary_file` recibe el contenido como cuerpo crudo del IPC'
- Guardar un PDF con anotaciones y un dibujo de draw.io en PNG deja el archivo idéntico byte a byte
- Funciona con rutas con espacios, acentos, emojis y `#`
---

## Problema

`writeBinary` convierte cada byte en un número dentro de un JSON (`Array.from(...)`), y el visor de PDF guarda con `saveBinaryAsset` en base64. Los dos multiplican la memoria y el tiempo.

## Pasos

1. `src/shared/api/tauri-client.ts`: deja que `invokeTauri` acepte un cuerpo crudo y opciones. El `invoke` de Tauri es `invoke(cmd, args, options)`, y si `args` es un `Uint8Array` viaja tal cual:

   ```ts
   export async function invokeTauri<T>(
     cmd: string,
     args?: Record<string, unknown> | Uint8Array,
     options?: { headers: Record<string, string> },
   ): Promise<T>
   ```

   Pasa `options` por `invokeTimed` e `invokeTauriRaw`, y amplía también los tipos de `invoke` declarados dentro de `invokeTauriRaw`. En `invokeTimed`, **no guardes el cuerpo crudo en `__synapseIpcLog`** (retendría el archivo entero): si `args` es `Uint8Array`, anota `args: undefined`.

2. `commands/file_ops.rs`, `write_binary_file`:

   ```rust
   #[tauri::command]
   pub fn write_binary_file(
       state: State<'_, AppState>,
       request: tauri::ipc::Request<'_>,
   ) -> Result<(), String> {
       let header = request
           .headers()
           .get("x-relative-path")
           .and_then(|v| v.to_str().ok())
           .ok_or("missing x-relative-path header")?;
       // … decodificar los %XX de `header` en `relative_path`
       let bytes = match request.body() {
           tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
           // Si el webview no admite el protocolo propio, Tauri reenvía los bytes como lista JSON
           tauri::ipc::InvokeBody::Json(value) => {
               serde_json::from_value(value.clone()).map_err(|e| e.to_string())?
           }
       };
       // … lo que sigue hoy: caso de uso y `spawn_reconciliation`
   }
   ```

   La ruta va en una cabecera, que solo admite ASCII: el frontend la envía con `encodeURIComponent`. Para decodificarla usa `AssetPath::percent_decode` (`src-tauri/src/domain/graph/wikilink.rs:93`); **no** `AssetPath::clean_source`, que además corta por `#` y `?`.

3. Actualiza los tres que llaman a `write_binary_file`:
   - `src/shared/repositories/vault.repository.ts` (`writeBinary`)
   - `src/entities/vault-item/api/vault.api.ts` (`writeBinary`)
   - `src/entities/community-plugin/api/community-plugin.api.ts` (`setEnabledPlugins`)

   Forma: `invokeTauri<void>('write_binary_file', bytes, { headers: { 'x-relative-path': encodeURIComponent(relativePath) } })`, con `bytes` siempre `Uint8Array` (`data instanceof Uint8Array ? data : new Uint8Array(data)`).

4. `PdfViewer.svelte`, `saveDocument`: usa `vaultRepository.writeBinary(src, buffer)` y borra `arrayBufferToBase64`.

## Trampas

- `saveBinaryAsset` (base64) lo siguen usando `image-paste.ts` y `WorkspacePage.svelte` con datos que ya vienen en base64: no lo borres.
- `setEnabledPlugins` puede enviar una ruta absoluta dentro de la bóveda: debe seguir funcionando.
- No cambies la validación de rutas: la hace el caso de uso.

## Comprobar

`cargo test`, `bun run check`, `bun test src/`. E2E: `pdf-viewer`, `drawio`, `diagram-export`, `plugins`, `settings-and-empty-tab`. Añade a `e2e/pdf-viewer.test.ts` o `e2e/assets.test.ts` una escritura con una ruta como `Año 1/nota #2 😀.bin` y compara los bytes en disco.