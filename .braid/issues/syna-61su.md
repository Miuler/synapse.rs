---
schema_version: 9
id: syna-61su
title: Migrar forks y asides de conversaciones ACP a Rust
priority: P2
status: done
deps: []
tags:
- acp
- rust
owner: null
created_at: 2026-12-07T17:26:56.117471281Z
completed_at: 2026-12-07T17:36:05.616291805Z
---

Mover fork, askAside, promoteAside, #inherit y #asidePrompt desde agent-store.svelte.ts al backend Rust para gestionar herencia de contexto y sub-conversaciones en el dominio.