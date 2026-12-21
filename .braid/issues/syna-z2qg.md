---
schema_version: 9
id: syna-z2qg
title: 'FSD: mover las llamadas IPC de los componentes a api/'
priority: P3
status: open
deps: []
tags:
- architecture
- frontend
owner: null
created_at: 2026-12-21T16:44:41.671916443Z
acceptance:
- Ningún componente .svelte llama a invokeTauri
- Cada slice con IPC la tiene en su segmento api/
---

`invokeTauri` se llama desde `ui/` en `SpreadsheetViewer`, `SettingsPanel`, `McpConfirm`, `CustomizeEmptyTab` y `WorkspacePage`; también desde `model/` y `lib/` (p. ej. `app-updates`, `git-binary`, `appearance`, `diagram-render-bridge`).