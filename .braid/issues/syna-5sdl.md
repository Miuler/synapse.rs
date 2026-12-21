---
schema_version: 9
id: syna-5sdl
title: 'Cebolla: un caso de uso por intención, siempre con Command o Query'
priority: P2
status: open
deps: []
tags:
- architecture
- rust
owner: null
created_at: 2026-12-21T16:44:41.686245022Z
acceptance:
- Cada caso de uso tiene un único método público execute además de new
- Cada execute recibe un Command o Query
- Un archivo por caso de uso
---

- Con varias operaciones: `SaveBoardUseCase`, `ReadBoardUseCase`, `ReadSpreadsheetUseCase`, `FilterIssuesUseCase`, `MergeUseCase` y `DiffDocxUseCase`.
- En `use_cases/issue/`, 14 de 15 no reciben `Command`/`Query` (solo `SaveConnectionUseCase`).
- `use_cases/appearance/mod.rs` junta 4 casos de uso en un archivo.