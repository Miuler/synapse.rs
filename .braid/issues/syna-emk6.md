---
schema_version: 9
id: syna-emk6
title: 'Guardián FSD: prueba automática de imports entre capas y slices'
priority: P1
status: open
deps: []
tags:
- architecture
- frontend
- ci
owner: null
created_at: 2026-12-21T16:44:35.568002435Z
acceptance:
- Falla ante un import hacia arriba, horizontal o profundo nuevo
- Las 27 infracciones actuales figuran como excepciones explícitas
- Corre en CI con las pruebas unitarias
---

Ninguna prueba ni linter vigila las reglas FSD de `AGENTS.md`. Hoy no hay imports hacia capas superiores ni entre entidades, pero sí 21 horizontales y 6 profundos.

Una prueba en `src/` (corre con `bun test ./src`, que ya está en CI) que revise la dirección entre capas, los imports horizontales y los que saltan el `index.ts`, con las infracciones actuales como excepciones explícitas.