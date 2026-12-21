---
schema_version: 9
id: syna-0jmr
title: 'FSD: eliminar los 6 imports que saltan el index.ts'
priority: P3
status: open
deps:
- syna-emk6
tags:
- architecture
- frontend
owner: null
created_at: 2026-12-21T16:44:41.662067075Z
acceptance:
- Todo import entre slices pasa por el index.ts
- Se quitan sus excepciones del guardián FSD
---

- `markdown-editor/lib/board-block-completion.ts` y `board-insert.ts` → `@entities/board/model/query`.
- `EmptyWorkspace.svelte` → `markdown-editor/lib/folder-index-actions` y `ui/NewFileMenu.svelte`.
- `WorkspacePage.svelte` → `markdown-editor/lib/link-rewrite` y `lib/folder-index-actions`.