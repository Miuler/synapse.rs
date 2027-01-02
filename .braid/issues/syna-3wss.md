---
schema_version: 9
id: syna-3wss
title: 'Rendimiento: aplicar solo lo que cambió cuando otro programa toca la bóveda'
priority: P1
status: done
deps:
- syna-go0n
tags:
- rendimiento
- frontend
- rust
owner: null
created_at: 2027-01-02T17:40:59.825119013Z
started_at: 2027-01-02T18:30:14.351456972Z
completed_at: 2027-01-02T18:43:37.377818604Z
acceptance:
- Modificar, crear o borrar un archivo desde fuera no llama a `get_vault_notes` (se comprueba con `window.__synapseIpcLog`)
- El explorador, Ctrl+O y las pestañas quedan igual que con la recarga completa, también al crear carpetas anidadas y al borrar una carpeta
- Con más de 200 cambios a la vez se sigue haciendo la recarga completa
---

## Problema

Cada vez que otro programa (o un agente) cambia un archivo, el listener de `vault:files-changed` en `src/pages/workspace/ui/WorkspacePage.svelte` (paso 3, hacia la línea 3703) vuelve a pedir la lista entera (~100 ms por IPC con 6.000 notas), refresca Git dos veces (`fetchNotesFromBackend` ya lo hace) y recarga una por una todas las carpetas expandidas.

El evento no cambia. El frontend junta las rutas durante la espera de 350 ms y pide solo esos elementos.

## Pasos

### Rust

1. En `src-tauri/src/infrastructure/entrypoint/tauri/dto.rs`, saca de `VaultEntryDto::list` la construcción de un elemento a `fn from_meta(vault_path: &Path, meta: &NoteMeta, with_view_mode: bool) -> Self` y úsala en `list`.
2. En `commands/vault.rs`, junto a `get_vault_notes`:

   ```rust
   /// Los elementos de `paths` tal como están en el índice; los que ya no existen no vuelven.
   #[tauri::command(async)]
   pub fn get_vault_entries(
       state: State<'_, AppState>,
       paths: Vec<String>,
   ) -> Result<Vec<VaultEntryDto>, String>
   ```

   Clona la ruta y el motor y suelta los candados. Por cada ruta: `engine.path_index.get(path.as_str()).map(|id| *id.value())` y después `engine.notes.get(&id)`. **Trampa:** guarda el id en una variable antes de consultar `notes`; no retengas dos referencias de `DashMap` a la vez.
3. Regístralo en los dos sitios de `src-tauri/src/lib.rs` (`use` y `generate_handler!`).

### Lista de la bóveda

4. `src/entities/vault-item/model/vault-item-index.ts`:

   ```ts
   /** Lista con `updated` añadidos o reemplazados y sin `deleted` (archivos o carpetas con su contenido). */
   apply(updated: readonly VaultItem[], deleted: readonly string[]): VaultItemIndex {
     const gone = new Set([...deleted, ...updated.map((item) => item.relative_path)]);
     const isGone = (path: string) => {
       for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) if (gone.has(path.slice(0, i))) return true;
       return gone.has(path);
     };
     const items = [...this.items.filter((item) => !isGone(item.relative_path)), ...updated];
     return new VaultItemIndex(items.sort((a, b) => (a.relative_path < b.relative_path ? -1 : 1)));
   }
   ```

   Añade pruebas en `vault-item-index.test.ts`: reemplazar, añadir en orden, borrar un archivo, borrar una carpeta con su contenido, y que borrar `docs` no toque `docs2/a.md`.
5. `vault-item-store.svelte.ts`: método `apply(updated, deleted)` que reemplaza `this.index`, como `patch`.
6. `src/entities/vault-item/api/vault.api.ts`: `getVaultEntries(paths: string[]): Promise<VaultNoteDto[]>`.

### Explorador

7. En `src/features/vault-explorer/ui/VaultExplorer.svelte`, `refreshUntracked` (línea ~1894) solo mira la carpeta inmediata. Renómbrala a `refreshChanged`, sirve para los dos casos, y haz que suba hasta la primera carpeta cargada:

   ```ts
   for (const entry of changed) {
     // Una carpeta nueva puede estar dentro de otra que tampoco se ha cargado: se sube hasta la que se ve
     for (let path = entry.replace(/\/$/, ''); path; path = parentOf(path)) {
       if (!folderChildren[parentOf(path)]) continue;
       if (!isListed(path)) folders.add(parentOf(path));
       break;
     }
   }
   ```

   Al borrar, quita además de `folderChildren` la carpeta borrada y las que cuelgan de ella. Actualiza la llamada que ya existe en `WorkspacePage.svelte`.

### Listener

8. En `WorkspacePage.svelte`, sustituye **solo** el paso 3 del listener:

   ```ts
   for (const p of paths) { pendingChanged.add(clean(p)); pendingDeleted.delete(clean(p)); }
   for (const p of deleted) { pendingDeleted.add(clean(p)); pendingChanged.delete(clean(p)); }
   if (fsChangeDebounceTimer) clearTimeout(fsChangeDebounceTimer);
   fsChangeDebounceTimer = setTimeout(applyFsChanges, 350);
   ```

   ```ts
   async function applyFsChanges() {
     const changed = [...pendingChanged];
     const gone = [...pendingDeleted];
     pendingChanged.clear();
     pendingDeleted.clear();
     if (vaultItemStore.count === 0 || changed.length + gone.length > MAX_FS_DELTA) {
       await fetchNotesFromBackend(); // ya refresca Git
       await vaultExplorerRef?.refreshTree?.();
       return;
     }
     const entries = changed.length ? await vaultApi.getVaultEntries(changed) : [];
     const found = new Set(entries.map((e) => e.relative_path));
     vaultItemStore.apply(
       // El id por posición de `toVaultItem` se repetiría con el de otro elemento
       entries.map((e) => ({ ...toVaultItem(e, 0), id: e.relative_path })),
       [...gone, ...changed.filter((p) => !found.has(p))],
     );
     await refreshGitStatus();
     await vaultExplorerRef?.refreshChanged?.(changed, gone);
   }
   ```

   `MAX_FS_DELTA = 200`. `clean` es la misma limpieza que ya usa el listener: `p.replace(/^\.\//, '').replace(/\\/g, '/')`. Si `getVaultEntries` falla, cae a la recarga completa.

## Trampas

- **Guardados propios:** hoy, si todos los cambios son guardados recientes de la app, se cancela el temporizador y solo se refresca Git. Con rutas pendientes de un cambio externo anterior, eso las perdería. En ese caso: si `pendingChanged` o `pendingDeleted` tienen algo, no toques el temporizador; si están vacíos, haz lo de hoy.
- No cambies los pasos 0, 1 y 2 del listener (recargar pestañas abiertas, cerrar las de archivos borrados).
- No quites las otras llamadas a `fetchNotesFromBackend` (abrir la bóveda, borrar, mover).
- Durante el escaneo inicial llega un evento con miles de rutas: por eso el límite.

## Prueba e2e

Crea `e2e/external-changes.test.ts`: abre una bóveda, vacía `window.__synapseIpcLog` y, escribiendo en disco con `node:fs`, (1) crea `a/b/c/nueva.md` sin que existan las carpetas, (2) modifica una nota, (3) borra una carpeta con dos notas. Después de cada paso espera a que el explorador lo muestre y comprueba que el registro no contiene `get_vault_notes`. Busca también la nota nueva con Ctrl+O.

## Comprobar

`cargo test`, `bun run check`, `bun test src/`. E2E: `external-changes`, `vault-items`, `explorer-unsupported`, `explorer-drag`, `rename-open-tab`, `image-reload`, `git-diff-gutter`, `board-folder`.