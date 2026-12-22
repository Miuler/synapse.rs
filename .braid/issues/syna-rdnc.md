---
schema_version: 9
id: syna-rdnc
title: Repartir la suite e2e en partes simultáneas
priority: P3
status: open
deps:
- syna-fi2x
tags:
- e2e
owner: null
created_at: 2026-12-22T00:49:19.140522975Z
acceptance:
- La suite completa termina con el mismo resultado que en una sola parte y en menos tiempo
---

Con corridas independientes, repartir los archivos en 2 o 3 partes. Hoy la suite completa tarda unos 12 minutos. Medir tiempo, memoria y CPU para elegir cuántas.