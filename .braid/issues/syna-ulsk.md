---
schema_version: 9
id: syna-ulsk
title: Migrar sincronización, carpetas y consultas de tableros a Rust
priority: P1
status: done
deps: []
tags:
- board
- rust
owner: null
created_at: 2026-12-07T18:43:05.80023475Z
completed_at: 2026-12-07T18:45:52.968952769Z
---

Mover la lógica de dominio de issue-sync.ts (detección de conflictos y mapeo), folder-board.ts y board/model/query.ts al backend Rust con comandos Tauri y pruebas unitarias.