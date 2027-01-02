---
schema_version: 9
id: syna-p7dx
title: 'Limpieza: borrar los 7 comandos puente que nadie usa'
priority: P3
status: done
deps: []
tags:
- limpieza
- rust
- frontend
owner: null
created_at: 2027-01-02T17:40:59.872262755Z
completed_at: 2027-01-02T20:07:10.55327353Z
acceptance:
- No existen `domain_bridge_controller.rs` ni `domain-bridge.api.ts`
- El guardián de arquitectura pasa sin la excepción de `query_sync.rs`
---

## Problema

`domain_bridge_controller.rs` y `src/shared/api/domain-bridge.api.ts` (commit 7736ffd) exponen 7 funciones de Rust que la interfaz nunca llama: sigue usando sus versiones en TypeScript. Son dos copias de las mismas reglas, y los filtros de tableros no conviene pasarlos por IPC porque se evalúan por fila.

## Pasos

1. **Comprueba que siguen sin uso:** `grep -rn "domainBridgeApi" src | grep -v "^src/shared/api/"` no debe devolver nada. Si devuelve algo, **para y avisa**.
2. Borra `src/shared/api/domain-bridge.api.ts` y su línea en `src/shared/api/index.ts`.
3. Borra `src-tauri/src/infrastructure/entrypoint/controller/tauri/domain_bridge_controller.rs`, su línea en el `mod.rs` y las 7 líneas de `src-tauri/src/lib.rs` (325-331).
4. Borra los módulos del dominio que solo usaba el puente, con sus pruebas, comprobando antes cada uno con `grep`: `domain/board/query_sync.rs`, `domain/config/shortcuts.rs` (y su `pub use` en `domain/config/mod.rs`), `domain/okf/index_actions.rs` (y su `pub use` en `domain/okf/mod.rs`) y `domain/plugin/registry.rs`. Si alguno tiene otro uso, consérvalo y anótalo aquí.
5. Quita `"domain/board/query_sync.rs"` de `PENDING` en `src-tauri/tests/integration/architecture.rs`: el propio guardián falla si sobra.

## Comprobar

`cargo test`, `cargo clippy` (sin avisos de código sin usar), `bun run check`, `bun test src/`, `bun run build`. No va en el CHANGELOG.