---
schema_version: 9
id: syna-vkx0
title: Migrar caché de cuotas y reportes de uso ACP a Rust
priority: P3
status: done
deps: []
tags:
- acp
- rust
owner: null
created_at: 2026-12-07T17:27:04.055767602Z
completed_at: 2026-12-07T17:36:05.621424054Z
---

Mover refreshQuota, #reportUsage, usageReport y TTL de quotaMinutes desde agent-store.svelte.ts al backend Rust para centralizar métricas y cuotas.