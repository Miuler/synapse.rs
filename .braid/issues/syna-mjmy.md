---
schema_version: 9
id: syna-mjmy
title: Dividir WorkspacePage.svelte (6522 líneas)
priority: P2
status: open
deps: []
tags:
- architecture
- frontend
owner: null
created_at: 2026-12-21T16:44:41.676891336Z
acceptance:
- La página queda como composición; la lógica vive en model/, widgets o features
- La suite e2e pasa sin cambios de comportamiento
---

`src/pages/workspace/ui/WorkspacePage.svelte` concentra demasiado. No incumple una regla escrita, pero una página FSD debería componer widgets y features. Extraer por partes a `pages/workspace/model`, widgets o features, sin cambiar el comportamiento.