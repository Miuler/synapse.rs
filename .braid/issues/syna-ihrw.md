---
schema_version: 9
id: syna-ihrw
title: Cumplir la arquitectura cebolla y FSD
priority: P1
status: open
type: meta
deps:
- syna-vikd
- syna-emk6
- syna-lf4w
- syna-fklt
- syna-0jmr
- syna-14hf
- syna-z2qg
- syna-mjmy
- syna-2hng
- syna-5sdl
- syna-do2v
- syna-iag6
- syna-u4e2
tags:
- architecture
owner: null
created_at: 2026-12-21T16:44:41.700284496Z
---

Agrupa las desviaciones encontradas en la revisión del 2026-12-21 contra `docs/arquitectura_cebolla.md` y la sección FSD de `AGENTS.md`. La dirección de dependencias entre capas ya se respeta en ambos lados; lo pendiente son los guardianes, los documentos, los puntos de entrada, los casos de uso, `shared` y los imports entre slices.

Los números de línea corresponden al commit 736f4be7.