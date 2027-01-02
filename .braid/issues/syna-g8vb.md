---
schema_version: 9
id: syna-g8vb
title: 'Rendimiento: abrir los PDF con bytes en vez de base64'
priority: P1
status: done
deps: []
tags:
- rendimiento
- frontend
- rust
owner: null
created_at: 2027-01-02T17:40:59.813078953Z
started_at: 2027-01-02T18:17:45.914879048Z
completed_at: 2027-01-02T18:22:02.760577208Z
acceptance:
- Abrir un PDF de la bóveda no llama a `read_asset_data_url` (se comprueba con `window.__synapseIpcLog` en la e2e)
- 'Siguen funcionando: PDF de la bóveda, PDF suelto fuera de la bóveda, una revisión de Git (data URL) y recargar cuando el archivo cambia en disco'
- No se crea un Blob además del ArrayBuffer
---

## Problema

`src/features/pdf-viewer/ui/PdfViewer.svelte` pide el PDF como data URL en base64, lo decodifica con `atob` byte a byte y además crea un Blob que el visor no usa (cuando hay `currentBuffer`, `viewerConfig` usa el buffer). Medido en JavaScriptCore: un PDF de 50 MB cuesta +169 MB y 122 ms de bloqueo; con bytes, +50 MB y 14 ms.

No sirve `read_binary_file`: solo acepta rutas de la bóveda, y el visor también abre PDF sueltos.

## Pasos

### Rust (`src-tauri/src/infrastructure/entrypoint/tauri/commands/assets.rs`)

1. Saca de `read_asset_data_url` la parte que resuelve y lee el archivo (desde `let resolved = …` hasta obtener `bytes`, con sus avisos en el log) a una función privada que devuelva `Result<Option<(PathBuf, Vec<u8>)>, String>`. `read_asset_data_url` la usa y sigue devolviendo lo mismo. Así se reutiliza la comprobación de permisos (`resolve_asset_file_path_internal`): **no escribas otra**.
2. Añade el comando:

   ```rust
   /// Contenido de un recurso autorizado, en bytes: como data URL ocuparía más del triple.
   #[tauri::command(async)]
   pub fn read_asset_bytes(
       state: State<'_, AppState>,
       src: String,
       base_file: Option<String>,
   ) -> Result<tauri::ipc::Response, String> {
       let (_, bytes) = read_asset(&state, &src, base_file.as_deref())?
           .ok_or_else(|| format!("Could not read {src}"))?;
       Ok(tauri::ipc::Response::new(bytes))
   }
   ```

3. Regístralo en `src-tauri/src/lib.rs` en **dos** sitios: la lista `use …commands::{…}` y `tauri::generate_handler![…]`.

### Frontend

4. En `src/shared/repositories/vault.repository.ts`, añade `readAssetBytes(src: string): Promise<ArrayBuffer>` a la interfaz `VaultRepository` y a la implementación, con `invokeTauri<ArrayBuffer>('read_asset_bytes', { src })`. Si hay otras implementaciones de la interfaz (dobles de prueba en `obsidian-api.test.ts`), `bun run check` lo dirá.
5. En `PdfViewer.svelte`:
   - En la rama `vaultRepository.isConnected()`, sustituye las dos lecturas encadenadas de `readAssetDataUrl` por una sola de `readAssetBytes(targetSrc)`. El segundo intento con `resolveAssetFilePath` sobra: Rust ya resuelve la ruta.
   - Si falla, `hasError = true` con `t('pdfViewer.loadError', { path: targetSrc })`.
   - Mantén las ramas `blob:` y `data:` (las usan los visores de diferencias y revisiones), pero `parseDataUrl` ya no necesita crear el Blob si nadie más lo usa: que devuelva solo el buffer.
   - Conserva `if (!isCurrent) return;` en cada respuesta.
6. **Trampa principal:** el visor se vuelve a montar con `{#key (currentBlobUrl || src)}`. Sin Blob esa clave ya no cambia al recargar. Usa `{#key currentBuffer}`: cada lectura trae un `ArrayBuffer` distinto.

### Prueba

7. No hay e2e del visor de PDF. Crea `e2e/pdf-viewer.test.ts` con `e2e/media-viewer.test.ts` de modelo: bóveda temporal con un PDF mínimo de una página, abrirlo, esperar `.synapse-pdf-container`, comprobar en `window.__synapseIpcLog` que se llamó a `read_asset_bytes` y no a `read_asset_data_url`; después sobrescribir el archivo y comprobar que hay otra llamada a `read_asset_bytes`.

## No hacer

- No activar `worker: true`: está desactivado a propósito por WebKitGTK.
- No cambiar las imágenes: ya usan el protocolo de assets.
- El guardado de anotaciones es `syna-k2sj`.

## Comprobar

`bun run check`, `bun test src/`, `cargo test`. E2E: `pdf-viewer`, `compare-files`, `assets`, `allowed-paths`.