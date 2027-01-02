---
schema_version: 9
id: syna-oe3j
title: 'EN PAUSA · Pestañas: decidir si se libera la memoria de las que no se ven'
priority: P3
status: open
type: design
deps: []
tags:
- rendimiento
- frontend
- pausada
owner: null
created_at: 2027-01-02T17:40:59.87857776Z
scheduled_for: 2027-12-28T17:40:59.878575828Z
acceptance:
- Está medido cuánta memoria ocupa cada tipo de pestaña oculta
- La persona decidió si se hace y con qué regla
---

**EN PAUSA. No implementar.** La persona quiere pensarlo antes: trabaja con muchas pestañas abiertas y cambia entre ellas todo el rato, así que el cambio de pestaña no puede volverse más lento. Un agente no debe empezarla ni cerrarla por su cuenta.

## Contexto

Una pestaña se monta la primera vez que se ve y después queda oculta pero viva hasta cerrarla (`mountedTabs`, en `src/pages/workspace/ui/WorkspacePage.svelte:331` y el `{#if}` de la línea ~5323). Por eso volver a ella es inmediato, y por eso el webview crece con cada pestaña visitada. Volver a montar una cuesta ~150 ms según el comentario del código.

## Qué habría que saber antes de decidir

1. Cuánta memoria ocupa cada tipo de pestaña oculta: nota, PDF, draw.io, Excalidraw, hoja de cálculo y modelo 3D. Si casi todo se lo llevan dos o tres tipos, basta con ocuparse de esos.
2. Cuánto tarda en volver cada tipo.

## Opciones

- **A. Dejarlo como está.** Cambio de pestaña inmediato; la memoria crece con las pestañas.
- **B. Liberar solo los visores pesados** (PDF, draw.io, 3D) que lleven mucho tiempo sin verse. Las notas siguen siempre vivas.
- **C. Conservar las últimas N pestañas** y liberar el resto. Ahorra más, pero afecta justo a quien alterna entre muchas.
- **D. Liberar solo cuando falte memoria**, con la opción de apagarlo en Ajustes.

En cualquiera: nunca liberar una pestaña con cambios sin guardar, y al volver conservar el cursor, el desplazamiento y el historial de deshacer.