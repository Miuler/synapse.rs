---
schema_version: 9
id: syna-do2v
title: 'Cebolla: quitar de domain y application las librerías no permitidas'
priority: P2
status: open
deps:
- syna-vikd
tags:
- architecture
- rust
owner: null
created_at: 2026-12-21T16:44:41.690943445Z
acceptance:
- Toda librería externa de domain y application está en la lista permitida o es una excepción documentada
- Se quitan sus excepciones del guardián
---

Fuera de la lista de Synapse en `docs/arquitectura_cebolla.md`:
- `application`: `serde` (7 archivos), `serde_json` (`conversation_hub.rs`, `peer_instances.rs`) y `futures_util`.
- `domain`: `serde_yaml`, `serde_json`, `serde_json_lenient` y `url`.

Los archivos exactos están en `PENDING`, en `src-tauri/tests/integration/architecture.rs`.

Para cada una: sacarla a `infrastructure` o añadirla a la lista con su motivo. `serde` en `domain` (47 archivos) es una excepción temporal ya documentada en `domain/mod.rs` y queda fuera de esta tarea.