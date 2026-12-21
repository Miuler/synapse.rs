---
schema_version: 9
id: syna-vikd
title: 'Guardián de la cebolla: reforzarlo y ejecutarlo en CI'
priority: P1
status: done
deps: []
tags:
- architecture
- rust
- ci
owner: null
created_at: 2026-12-21T16:44:35.562825962Z
completed_at: 2026-12-21T19:12:29.703186282Z
acceptance:
- El guardián de src-tauri falla ante una librería externa no listada en domain o application
- Cada excepción actual lleva su motivo y la tarea que la elimina
- El CI ejecuta el guardián de src-tauri (synapse-server queda fuera por ahora)
- domain no usa pulldown_cmark
- Los eventos de tracing llegan al log de la app
---

Las pruebas de `tests/integration/architecture.rs` pasan, pero protegen poco:

- `ci.yml` solo ejecuta `cargo test --lib` en `src-tauri`, así que el guardián nunca corre en CI. `synapse-server` no aparece en el CI.
- El de `src-tauri` no prohíbe `serde` en ninguna capa, ni `reqwest`/`tantivy` en `application`.
- La regla 2 de `docs/arquitectura_cebolla.md` pide una lista explícita de librerías permitidas en el test; no existe.

Las infracciones actuales entran como excepciones explícitas, con motivo, y se van quitando con las demás tareas.