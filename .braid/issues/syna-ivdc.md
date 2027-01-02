---
schema_version: 9
id: syna-ivdc
title: 'Cebolla: sacar el registro de puertos MCP y el cliente HTTP local de los puntos de entrada'
priority: P3
status: done
deps:
- syna-t8qe
tags:
- architecture
- rust
- mcp
owner: null
created_at: 2027-01-02T17:40:59.854370614Z
completed_at: 2027-01-02T19:58:41.836713555Z
acceptance:
- '`repository/` e `integration/` no importan `entrypoint::mcp`'
- Las pruebas de caracterización del MCP pasan sin regenerar las instantáneas
---

## Problema

`repository/file/mcp_repository_impl.rs`, `integration/service/vault_catalog_impl.rs` e `integration/service/peer_instances_impl.rs` importan de `entrypoint/mcp`. El registro de puertos es un archivo nuestro en disco, y `post_with` es un cliente HTTP.

## Pasos (mecánicos: mover, no reescribir)

1. `git mv src-tauri/src/infrastructure/entrypoint/mcp/port_registry.rs src-tauri/src/infrastructure/repository/file/mcp_port_registry.rs`. Cambia la declaración en los dos `mod.rs`. Mueve el archivo entero, con sus pruebas.
2. Actualiza los usos (`grep -rn "port_registry" src-tauri/src src-tauri/tests`): `mcp_repository_impl.rs`, `vault_catalog_impl.rs`, `peer_instances_impl.rs`, `commands/mcp.rs`, `entrypoint/mcp/server.rs` (usa `super::port_registry`, también en sus pruebas) y `tests/integration/mcp_tests.rs`. `get_mcp_port_registry` es un comando de Tauri: **no** le cambies el nombre.
3. Mueve `split_url` y `post_with` de `entrypoint/mcp/stdio_http_bridge.rs` a `src-tauri/src/infrastructure/service/http/local_post.rs`, decláralo en su `mod.rs` y corrige los imports en `stdio_http_bridge.rs`, `peer_instances_impl.rs` y `tests/integration/mcp_tests.rs`. El resto del puente se queda.

## No hacer

- No cambies los tipos de `domain/mcp/mcp.rs`: eso es `syna-iag6`.
- No regeneres instantáneas de `tests/integration/characterization`. Si una cambia, algo se movió mal.

## Comprobar

`cargo test` y `cargo clippy`. No va en el CHANGELOG.