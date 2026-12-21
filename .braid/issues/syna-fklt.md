---
schema_version: 9
id: syna-fklt
title: 'FSD: eliminar los 21 imports horizontales entre features y widgets'
priority: P2
status: open
deps:
- syna-emk6
tags:
- architecture
- frontend
owner: null
created_at: 2026-12-21T16:44:41.657053448Z
acceptance:
- Cero imports entre slices de la misma capa
- Se quitan sus excepciones del guardián FSD
---

- `revision-viewer/ui/RevisionViewer.svelte` importa 10 features (visores).
- `diff-viewer` importa 9: 8 en `ui/VisualDiffViewer.svelte` y `drawio-editor` en `lib/render-to-image.ts`.
- `app-updates/ui/NewsTab.svelte` importa `markdown-editor`.
- `widgets/empty-workspace/ui/EmptyWorkspace.svelte` importa `widgets/quick-open`.

Decidir al empezar: subir la composición de `diff-viewer` y `revision-viewer` a `widgets`, o inyectar los visores desde la página.