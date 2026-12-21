---
schema_version: 9
id: syna-u4e2
title: Migrar los logs de log a tracing
priority: P2
status: done
deps: []
tags:
- architecture
- rust
owner: null
created_at: 2026-12-21T18:57:40.063440367Z
completed_at: 2026-12-21T19:27:04.391539666Z
acceptance:
- El log conserva el formato JSONL, el nivel configurable en caliente y la rotación
- domain/logging.rs no devuelve log::LevelFilter; la conversión vive en infrastructure
- 'No queda ningún log:: en src-tauri/src, salvo el puente con tauri-plugin-log'
- Se borra la entrada de log en PENDING, en tests/integration/architecture.rs
---

Synapse usará `tracing` en vez de `log`, como pide `docs/stack_rust.md`. Hay 54 usos de `log::` en 17 archivos de `src-tauri/src`; en `domain` y `application` son deuda anotada en el guardián.

Los eventos de `tracing` ya salen por `tauri-plugin-log` gracias a la característica `log` del crate (syna-vikd).