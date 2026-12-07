---
schema_version: 9
id: syna-wip5
title: Migrar ciclo de vida de procesos, reconexión y límite de procesos ACP a Rust
priority: P2
status: done
deps: []
tags:
- acp
- rust
owner: null
created_at: 2026-12-07T17:26:48.499379063Z
completed_at: 2026-12-07T17:36:05.610657951Z
---

Mover connect, #reconnect, #releaseIfHidden, setProcessLimit y adoptBackgroundConversation desde agent-store.svelte.ts hacia AgentRunnerImpl en Rust.