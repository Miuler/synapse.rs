---
schema_version: 9
id: syna-fi2x
title: Cada corrida e2e usa su puerto, su interfaz compilada, su informe y su pantalla
priority: P2
status: open
deps:
- syna-idtq
tags:
- e2e
owner: null
created_at: 2026-12-22T00:49:19.116437921Z
acceptance:
- Dos corridas a la vez desde la misma carpeta terminan sin afectarse
- Al terminar una, la otra conserva su servidor
---

e2e/harness.ts: buscar un puerto libre y pasarlo a la app con SYNAPSE_DEV_URL; carpeta propia para la interfaz (hoy node_modules/.cache/synapse-e2e-dist) y para el informe (.vitest/report.json); pantalla virtual propia con xvfb-run -a en vez de compartir :100.
Nota: con `xvfb-run -a` sin más opciones fallan 5 pruebas de acp-agent y 1 de board-references que en :100 (1030x1860) pasan. Probar con una pantalla de ese tamaño (`-s "-screen 0 1030x1860x24"`).
