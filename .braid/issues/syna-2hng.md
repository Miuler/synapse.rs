---
schema_version: 9
id: syna-2hng
title: 'Cebolla: sacar lógica, I/O y ensamblado de los puntos de entrada'
priority: P2
status: open
deps: []
tags:
- architecture
- rust
owner: null
created_at: 2026-12-21T16:44:41.681713653Z
acceptance:
- Los puntos de entrada solo convierten datos y llaman a casos de uso
- Los …Impl se crean solo en infrastructure/config
- Las pruebas de caracterización del MCP pasan idénticas
---

Lógica o disco en el punto de entrada (trampa 6):
- `commands/vault.rs:127` lista carpetas con `std::fs::read_dir`; `commands/git.rs:190` lee archivos y arma el diff.
- `mcp/tool_handler.rs` lee y escribe archivos (p. ej. líneas 1825, 2547, 2893 y 3481).
- `commands/scheduler.rs` usa el dominio sin caso de uso.
- `commands/file_ops.rs` llama directamente a `navigation_engine`.

Implementaciones creadas fuera de `infrastructure/config` (regla 5): `boards.rs`, `issues.rs`, `search.rs`, `mcp/server.rs`, `mcp/config_tools.rs` y `mcp/tool_handler.rs`.