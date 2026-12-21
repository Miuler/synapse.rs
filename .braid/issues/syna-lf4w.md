---
schema_version: 9
id: syna-lf4w
title: Alinear AGENTS.md, ARCHITECTURE.md y CONTRIBUTING.md con arquitectura_cebolla.md
priority: P1
status: open
deps: []
tags:
- architecture
- docs
owner: null
created_at: 2026-12-21T16:44:35.572582666Z
acceptance:
- Ninguno de los documentos contradice docs/arquitectura_cebolla.md
- AGENTS.md enlaza la norma en vez de repetirla
---

Los tres describen una cebolla anterior: `application/use_cases/`, `domain/models|repositories|events`, `infrastructure/tauri/commands.rs` o «Application Services» (que §1.1 de la norma rechaza). Los agentes leen `AGENTS.md`, así que siguen creando código con esa estructura.

`docs/arquitectura_pendientes.md` también habla de `application/service`; la norma usa `application/integration/service`.