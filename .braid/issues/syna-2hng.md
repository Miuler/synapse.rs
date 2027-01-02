---
schema_version: 9
id: syna-2hng
title: 'Cebolla: sacar lógica, I/O y ensamblado de los puntos de entrada'
priority: P2
status: doing
deps:
- syna-go0n
- syna-6cb2
- syna-ujfq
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

## Plan por etapas (2027-01-02, líneas del commit 1b9e73d)

Un commit por etapa, en este orden. En todas, las pruebas de caracterización del MCP (`src-tauri/tests/integration/characterization`) deben pasar **sin regenerarlas**.

1. **Listar carpetas** (`commands/vault.rs`). `syna-go0n` dejó la lógica en `directory_children`. Crea `ListExplorerFolderUseCase` y su `Query`; el recorrido del índice y el `read_dir` van juntos en una implementación de `infrastructure/repository/navigation`, detrás de un contrato del dominio. No la confundas con `ListFolderContentsUseCase`, que es del MCP y devuelve otra cosa.
2. **Comparar dos archivos** (`commands/git.rs:186-218`). `read_vault_text` lee el disco y `build_files_diff` arma el diff: muévelos a un `DiffVaultFilesUseCase`. Conserva los mensajes de error.
3. **Lecturas del MCP** (`mcp/tool_handler.rs`). Las de las líneas 1826, 2894 y 3572 leen un archivo de la bóveda: usa `ReadBinaryVaultItemUseCase`. La de la 2548 lee de **otra** bóveda con su propia comprobación de límites: consérvala y pasa esa ruta como `vault_path`. Trampa: los mensajes `Could not read '…': …` forman parte de la respuesta; si el texto del error cambia, adáptalo en el manejador.
4. **Comentarios del MCP** (`mcp/tool_handler.rs:3478-3495`). Escribir el archivo de feedback va detrás de un contrato con una sola operación de añadir al final.
5. **Ensamblado** (regla 5). Crea las implementaciones en `infrastructure/config` y pásalas a los puntos de entrada en: `commands/boards.rs`, `commands/issues.rs:62,77,103`, `commands/search.rs:11`, `mcp/server.rs:405,445`, `mcp/config_tools.rs:254` y `mcp/tool_handler.rs:2664`.

No entran en esta tarea: `commands/scheduler.rs`, crear `.synapse` al abrir una bóveda y el icono de las notificaciones. Si al terminar parecen necesarios, anótalos aquí en vez de hacerlos.

## Estado (2027-01-02)

Las cinco etapas del plan están hechas, un commit cada una, y las pruebas de caracterización del MCP pasan sin regenerarlas.

**La tarea queda abierta**: el primer criterio («los puntos de entrada solo convierten datos y llaman a casos de uso») no se cumple del todo con esas cinco etapas. Falta decidir si se amplía el plan o se da por buena así. Lo que queda:

- `commands/file_ops.rs` llama directamente a `navigation_engine` (está en la lista del problema, pero en ninguna etapa).
- `commands/vault.rs`, `search.rs`, `git.rs` y `assets.rs` también usan el motor directamente en varios comandos.
- `commands/assets.rs:229` lee un archivo, `commands/workspace.rs` (`list_vault_directory`) recorre una carpeta y `commands/logging.rs` crea la de los registros.
- `subscriber/vault_watcher.rs` lee los archivos cambiados para indexarlos.
- Lo que el plan ya excluía: `commands/scheduler.rs`, crear `.synapse` al abrir una bóveda y el icono de las notificaciones.

Decisiones tomadas al implementar:

- Etapa 2: `build_files_diff` vive en `vault_files_repository_impl.rs`; `diff_git_revisions` la sigue usando desde el comando.
- Etapa 3: si el archivo no existe, el mensaje es el mismo de antes. Si la ruta es una carpeta, ahora dice `File does not exist` (`os error 2`) en vez de `Is a directory`.
- Etapas 1, 4 y 5: la prueba de carpetas ignoradas llama a la implementación nueva y la de conversaciones de bóvedas cerradas añade el repositorio al montar el manejador; sus comprobaciones no cambian.
- Etapa 5: además de los sitios del plan, pasaron a `config/adapters.rs` la telemetría del MCP, las otras instancias, el extractor de texto y el manejador de otra bóveda, que también creaban implementaciones. Las llamadas a `WorkspaceRegistryRepositoryImpl::resolve_config_dir()` se quedan: no crean nada.
