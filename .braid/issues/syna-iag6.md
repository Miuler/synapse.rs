---
schema_version: 9
id: syna-iag6
title: 'Cebolla: unificar carpetas y nombres según la norma'
priority: P3
status: open
deps: []
tags:
- architecture
- rust
owner: null
created_at: 2026-12-21T16:44:41.695569832Z
acceptance:
- Una sola carpeta por concepto, con los nombres de la norma
- Todas las implementaciones de contratos terminan en Impl
- domain no contiene el registro de puertos MCP
---

- Conviven `application/use_case/` y `use_cases/`; `application/service/` e `application/integration/service/`; `infrastructure/service/` e `infrastructure/integration/service/`.
- `infrastructure/{search,navigation,okf,docx,archimate}` están fuera de la estructura de §7.
- Sin sufijo `Impl`: `JiraClient`, `GitHubClient`, `AzureDevOpsClient`, `SecretStore`, `FtsIndexer` y `OoxmlParser`.
- `domain/mcp/mcp.rs` conserva el registro de puertos (puerto, PID, token), propio del punto de entrada.

Es un cambio mecánico y grande: hacerlo en un commit aparte.