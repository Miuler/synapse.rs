---
schema_version: 9
id: syna-svvv
title: 'Cebolla: quitar el motor y el disco que quedan en los puntos de entrada'
priority: P3
status: open
deps:
- syna-2hng
tags:
- architecture
- rust
owner: null
created_at: 2027-01-02T20:50:27.369503526Z
acceptance:
- Los puntos de entrada solo convierten datos y llaman a casos de uso
- No cambian los nombres, las respuestas ni los errores de los comandos
---

Lo que no cubrían las cinco etapas de `syna-2hng`. No afecta al rendimiento.

- `commands/file_ops.rs`, `vault.rs`, `search.rs`, `git.rs` y `assets.rs` llaman directamente a `navigation_engine` en varios comandos.
- `commands/assets.rs` lee un archivo (`read_asset`), `commands/workspace.rs` (`list_vault_directory`) recorre una carpeta y `commands/logging.rs` crea la de los registros.
- `subscriber/vault_watcher.rs` lee los archivos cambiados para indexarlos.
- `commands/scheduler.rs` usa el dominio sin caso de uso.
- Crear `.synapse` al abrir una bóveda y el icono de las notificaciones.

Decidir en cada uno si compensa un caso de uso: avisar al motor tras escribir puede ser trabajo legítimo del adaptador.