---
schema_version: 9
id: syna-uor5
title: Índice estructural de elementos y símbolos separado del FTS de archivos
priority: P2
status: open
type: design
deps: []
tags:
- search
- architecture
owner: null
created_at: 2026-12-11T14:28:55.217261951Z
acceptance:
- Definir el modelo de dominio para Element/Symbol (id, name, kind, parent, properties, line_range, file_path)
- Decidir el almacenamiento del segundo índice (segundo índice Tantivy vs DashMap + postcard)
- Definir estrategia de extractores (quick-xml para XML/ArchiMate/BPMN y alcance de tree-sitter para código)
- Definir cómo se expone en la UI y en el servidor MCP sin romper el FTS actual
---

## Problema

El índice full-text actual (Tantivy en `src-tauri/src/infrastructure/search/fts_indexer.rs`) indexa con granularidad de **1 documento = 1 archivo** (por ejemplo, `archimate_extractor.rs` aplana todo el XML a un único `String`).

Al buscar valores en archivos estructurados grandes (como `.archimate`, `.bpmn`, XML o código fuente), el FTS solo indica qué archivo coincide, pero pierde la relación padre-hijo entre elementos y sus propiedades/hijos. Esto obliga a recurrir a búsquedas frágiles con contexto fijo (ej. `rg -B 20 -A 2 "CUD-019062" ... | rg "element |..."`) para descubrir a qué `<element>` pertenece una `<property key="UNIQUECODE" value="CUD-019062"/>`.

## Propuesta

Mantener **2 índices desacoplados**:

1. **Índice 1 — Full-text de archivos (Tantivy actual)**
   - 1 documento = 1 archivo.
   - Optimizado para búsqueda de notas Markdown y ranking global de archivos sin ruido.

2. **Índice 2 — Índice estructural de elementos / símbolos**
   - 1 entrada = 1 entidad lógica (`<element>` de ArchiMate/BPMN, `fn`/`struct`/`class` en código, etc.) con:
     - `file_path`, `id`, `name`, `kind` (ej. `ApplicationComponent`, `function`)
     - `parent` / jerarquía
     - `attributes` / `properties` (ej. `UNIQUECODE=CUD-019062`)
     - `line_start..line_end`
   - Permitir consultas exactas por propiedad, tipo o nombre devolviendo el elemento dueño y su ubicación exacta (útil tanto para la UI como para herramientas MCP).

## Extractores propuestos

- **XML (`.archimate`, `.bpmn`, `.drawio`, XML genérico)**: usar `quick-xml` (ya presente) llevando una pila del elemento actual para asociar cada `<property>` y `<documentation>` a su `<element>` padre. No requiere `tree-sitter`.
- **Código fuente (`.rs`, `.ts`, `.py`, etc.)**: evaluar `tree-sitter` como extractor de símbolos para poblar el mismo índice estructural (considerando el coste en tamaño binario y CI multiplataforma de cada gramática C).

## Opciones de almacenamiento a evaluar

- **Opción A — Segundo índice Tantivy (de elementos/símbolos)**: búsqueda rápida por texto + filtros exactos (`kind:ApplicationComponent`, `prop:CUD-019062`) sin cargar todo en RAM.
- **Opción B — `DashMap` + `postcard`** (mismo patrón que `infrastructure/navigation/`): más simple y rápido en memoria si el volumen de símbolos es manejable.