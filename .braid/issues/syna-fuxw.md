---
schema_version: 9
id: syna-fuxw
title: Migrar cola de mensajes y despacho de turnos ACP a Rust
priority: P2
status: open
deps: []
tags:
- acp
- rust
owner: null
created_at: 2026-12-07T17:26:36.789359429Z
---

Mover enqueue, unqueue, deliverNext, receive y handleConversationRequest desde agent-store.svelte.ts al backend Rust para orquestar turnos y mensajes entrantes sin depender del frontend.