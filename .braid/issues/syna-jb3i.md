---
schema_version: 9
id: syna-jb3i
title: Migrar modelo de ChatItem y persistencia de transcripciones ACP a Rust
priority: P1
status: done
deps: []
tags:
- acp
- rust
owner: null
created_at: 2026-12-07T17:26:27.554372813Z
completed_at: 2026-12-07T17:36:05.600626863Z
---

Mover la agrupación de chunks de stream (thought, agent, tool) y la persistencia/restauración de transcripciones desde agent-store.svelte.ts al backend Rust, para que Rust sea la fuente única de verdad y las sesiones de UI y /peer compartan el mismo historial.