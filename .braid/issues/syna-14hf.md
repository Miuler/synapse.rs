---
schema_version: 9
id: syna-14hf
title: 'FSD: sacar el negocio de shared y unificar los repositorios duplicados'
priority: P2
status: open
deps: []
tags:
- architecture
- frontend
owner: null
created_at: 2026-12-21T16:44:41.666967308Z
acceptance:
- shared no contiene contratos ni reglas de notas, Git o tableros
- Cada comando IPC de la bóveda se llama desde un solo sitio
- Se borra fullTextSearchApi y sus DTO
---

- `shared/repositories/vault.repository.ts` maneja notas, pestañas y tipos de Git, y repite llamadas de `entities/vault-item/api/vault.api.ts` y tipos de `entities/git`.
- `shared/lib/board-protection` contiene reglas de tableros.
- `widgets/full-text-search/api/search.api.ts`: `fullTextSearchApi` no se usa y sus tipos no coinciden con los de `shared/repositories/search.repository.ts`.

Ojo: `shared/obsidian-api` y `shared/lib/diagrams/excalidraw-renderer.ts` consumen `shared/repositories`, y `shared` no puede importar de `entities`.