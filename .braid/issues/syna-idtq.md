---
schema_version: 9
id: syna-idtq
title: La app de desarrollo lee la dirección de la interfaz de SYNAPSE_DEV_URL
priority: P2
status: done
deps: []
tags:
- e2e
- rust
owner: null
created_at: 2026-12-22T00:49:19.093800935Z
started_at: 2026-12-22T00:49:19.190572964Z
completed_at: 2026-12-22T01:01:52.901374855Z
acceptance:
- Con SYNAPSE_DEV_URL la app de desarrollo carga la interfaz de esa dirección
- Sin la variable sigue usando el 5173
- La compilación de producción ignora la variable
---

El binario de desarrollo lleva escrito http://localhost:5173 (devUrl de tauri.conf.json), así que dos corridas e2e comparten servidor y, al terminar la primera, la segunda se queda en blanco. Solo en compilaciones de desarrollo: la de producción lleva la interfaz incluida e ignora la variable.