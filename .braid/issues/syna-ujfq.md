---
schema_version: 9
id: syna-ujfq
title: 'Cebolla: casos de uso para el grafo, las etiquetas y las relaciones de una nota'
priority: P3
status: done
deps:
- syna-5may
- syna-vtlo
tags:
- architecture
- rust
owner: null
created_at: 2027-01-02T17:40:59.866021561Z
completed_at: 2027-01-02T20:05:18.868562925Z
acceptance:
- '`get_vault_graph`, `get_vault_tags`, `get_notes_by_tag` y `get_note_backlinks_and_relations` llaman a un caso de uso y no al motor'
- Cada caso de uso tiene solo `new` y `execute`, y `execute` recibe una `Query`
---

## Problema

Estos cuatro comandos (`commands/search.rs:207-283`) llaman directamente a `NavigationEngine`, sin pasar por `application`.

## Pasos

Copia la estructura de las notas recientes, que ya cumple la norma: `application/use_cases/session/get_recent_notes_use_case.rs`, `application/dto/session/get_recent_notes_query.rs`, `domain/workspace/workspace_session_repository.rs` y `infrastructure/repository/navigation/workspace_session_repository_impl.rs`.

1. Contrato `src-tauri/src/domain/graph/note_graph_repository.rs`:

   ```rust
   /// Consultas sobre los enlaces y las etiquetas de la bóveda abierta.
   pub trait NoteGraphRepository: Send + Sync {
       fn graph(&self, focus: Option<&str>, depth: Option<usize>) -> Result<VaultGraphData, String>;
       fn tags(&self) -> Result<Vec<(String, usize)>, String>;
       fn notes_by_tag(&self, tag: &str) -> Result<Vec<String>, String>;
       fn relations(&self, path: &str) -> Result<NoteBacklinksReport, String>;
   }
   ```

2. Cuatro consultas en `application/dto/graph/` y cuatro casos de uso en `application/use_cases/graph/`, **un archivo cada uno**: `GetVaultGraphUseCase`, `ListTagsUseCase`, `ListNotesByTagUseCase`, `GetNoteRelationsUseCase`. Una consulta sin datos es una estructura vacía (`pub struct ListTagsQuery {}`).
3. `infrastructure/repository/navigation/note_graph_repository_impl.rs`, con el motor dentro. **Trampa:** no copies `with_engine` tal cual, porque retiene el candado mientras calcula. Clona el `Arc` y suéltalo:

   ```rust
   fn engine(&self) -> Result<Option<Arc<NavigationEngine>>, String> {
       Ok(self.engine.lock().map_err(|e| e.to_string())?.clone())
   }
   ```

   Sin bóveda abierta devuelve los mismos valores vacíos que hoy.
4. Añade los cuatro casos de uso a `AppState` (`config/state.rs`), junto a los de sesión, y usa el mismo `Arc` del motor.
5. Los comandos solo construyen la `Query` y llaman a `execute`. `TagCountItem` se queda en el comando: es el formato de transporte.

## No hacer

- No muevas el algoritmo fuera de `engine.rs`.
- No cambies los nombres de los comandos ni el JSON que devuelven.

## Comprobar

`cargo test`, `cargo clippy`. E2E: `graph-viewer`, `link-resolution`. No va en el CHANGELOG.