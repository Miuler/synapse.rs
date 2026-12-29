import { MarkerType } from '@xyflow/system';
import type { Edge, Node } from '@xyflow/svelte';
import type {
  DbmlColumn,
  DbmlEnum,
  DbmlGroupBy,
  DbmlNodePosition,
  DbmlNote,
  DbmlRef,
  DbmlRelation,
  DbmlSchema,
  DbmlTable,
} from '@shared/lib/diagrams';

export type DbmlDetailLevel = 'tables' | 'keys' | 'all';

export interface DbmlGroupNodeData extends Record<string, unknown> {
  label: string;
  kind: 'schema' | 'table_group';
  note: string | null;
  color: string;
  showNotes: boolean;
  /** Líneas de la nota que caben entre la cabecera y la primera tabla. */
  noteLines: number;
  count: number;
}

export interface DbmlTableNodeData extends Record<string, unknown> {
  table: DbmlTable;
  visibleColumns: DbmlColumn[];
  fkColumns: string[];
  accentColor: string;
  showNotes: boolean;
  detailLevel: DbmlDetailLevel;
  isExpanded?: boolean;
  hideSchema?: boolean;
  onToggleExpand?: (tableId: string) => void;
  highlighted: boolean;
}

export interface DbmlEnumNodeData extends Record<string, unknown> {
  enumDef: DbmlEnum;
  showNotes: boolean;
}

export interface DbmlNoteNodeData extends Record<string, unknown> {
  title: string;
  text: string;
}

export interface BuildDbmlGraphOptions {
  groupBy: DbmlGroupBy;
  savedPositions?: Record<string, DbmlNodePosition>;
  showNotes?: boolean;
  detailLevel?: DbmlDetailLevel;
  expandedTableIds?: Set<string>;
  onToggleExpand?: (tableId: string) => void;
  highlightedTableId?: string | null;
}

const GROUP_PALETTE = [
  '#3b82f6', // azul
  '#10b981', // verde
  '#8b5cf6', // violeta
  '#f59e0b', // ámbar
  '#ec4899', // rosa
  '#06b6d4', // cian
  '#ef4444', // rojo
  '#84cc16', // lima
];

const TABLE_WIDTH = 270;
const TABLE_HEADER_H = 40;
const TABLE_NOTE_H = 26;
const COLUMN_ROW_H = 28;
const COLUMN_NOTE_H = 18;
const GROUP_PAD_X = 28;
const GROUP_PAD_TOP = 54;
const GROUP_PAD_BOTTOM = 28;
// Medidas de la nota del grupo; deben coincidir con los estilos de DbmlGroupNode.svelte.
const GROUP_HEADER_H = 36;
const GROUP_NOTE_PAD_Y = 4;
const GROUP_NOTE_LINE_H = 14;
const GROUP_NOTE_SIDE_W = 40;
const GROUP_NOTE_CHAR_W = 6;
const GROUP_GAP_X = 48;
const GROUP_GAP_Y = 44;
const INNER_GAP_X = 44;
const INNER_GAP_Y = 36;
const ENUM_WIDTH = 210;
const NOTE_WIDTH = 250;

export function colorForKey(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return GROUP_PALETTE[Math.abs(hash) % GROUP_PALETTE.length];
}

export function getVisibleColumns(
  table: DbmlTable,
  refColumns: ReadonlySet<string>,
  detailLevel: DbmlDetailLevel,
): DbmlColumn[] {
  if (detailLevel === 'tables') return [];
  if (detailLevel === 'keys') {
    return table.columns.filter((col) => col.is_pk || refColumns.has(col.name));
  }
  return table.columns;
}

export function estimateTableHeight(
  table: DbmlTable,
  showNotes: boolean,
  visibleColumns: readonly DbmlColumn[] = table.columns,
): number {
  let h = TABLE_HEADER_H;
  if (showNotes && table.note) h += TABLE_NOTE_H;
  if (visibleColumns.length === 0) return h;
  for (const col of visibleColumns) {
    h += COLUMN_ROW_H;
    if (showNotes && col.note) h += COLUMN_NOTE_H;
  }
  return Math.max(h + 12, 84);
}

/** Líneas que ocupa la nota de un grupo al ajustarse a su ancho (estimación holgada). */
export function estimateGroupNoteLines(note: string, groupWidth: number): number {
  const charsPerLine = Math.max(1, Math.floor((groupWidth - GROUP_NOTE_SIDE_W) / GROUP_NOTE_CHAR_W));
  return Math.max(1, Math.ceil(note.length / charsPerLine));
}

export function formatRelationLabel(rel: DbmlRelation): string {
  switch (rel) {
    case '1-1':
      return '1 : 1';
    case '1-n':
      return '1 : N';
    case 'n-1':
      return 'N : 1';
    case 'n-n':
      return 'N : M';
  }
}

export function tableNodeId(tableId: string): string {
  return `table:${tableId}`;
}

export function groupNodeId(kind: 'schema' | 'table_group', name: string): string {
  return `group:${kind}:${name}`;
}

export function enumNodeId(enumId: string): string {
  return `enum:${enumId}`;
}

export function noteNodeId(noteId: string): string {
  return `note:${noteId}`;
}

export function colSourceHandle(colName: string): string {
  return `src:${colName}`;
}

export function colTargetHandle(colName: string): string {
  return `tgt:${colName}`;
}

interface ResolvedGroup {
  id: string;
  label: string;
  kind: 'schema' | 'table_group';
  note: string | null;
  color: string;
  tables: DbmlTable[];
}

/** Construye los nodos y aristas para `@xyflow/svelte` con agrupación por namespace/TableGroup y posiciones guardadas. */
export function buildDbmlGraph(
  schema: DbmlSchema,
  options: BuildDbmlGraphOptions,
): { nodes: Node[]; edges: Edge[] } {
  const {
    groupBy,
    savedPositions = {},
    showNotes = true,
    detailLevel = 'all',
    expandedTableIds,
    onToggleExpand,
    highlightedTableId = null,
  } = options;

  // Detectar columnas FK y columnas que participan en cualquier relación Ref
  const fkByTable = new Map<string, Set<string>>();
  const refColsByTable = new Map<string, Set<string>>();
  const addToMapSet = (map: Map<string, Set<string>>, tbl: string, cols: string[]) => {
    let set = map.get(tbl);
    if (!set) {
      set = new Set();
      map.set(tbl, set);
    }
    for (const c of cols) set.add(c);
  };
  for (const r of schema.refs) {
    addToMapSet(refColsByTable, r.from_table, r.from_columns);
    addToMapSet(refColsByTable, r.to_table, r.to_columns);
    if (r.relation === 'n-1' || r.relation === '1-1' || r.relation === 'n-n') {
      addToMapSet(fkByTable, r.from_table, r.from_columns);
    }
    if (r.relation === '1-n' || r.relation === 'n-n') {
      addToMapSet(fkByTable, r.to_table, r.to_columns);
    }
  }

  const visibleColsByTable = new Map<string, DbmlColumn[]>();
  const emptySet: ReadonlySet<string> = new Set();
  for (const tbl of schema.tables) {
    const effectiveDetail = expandedTableIds?.has(tbl.id) ? 'all' : detailLevel;
    visibleColsByTable.set(
      tbl.id,
      getVisibleColumns(tbl, refColsByTable.get(tbl.id) ?? emptySet, effectiveDetail),
    );
  }

  const tableById = new Map<string, DbmlTable>();
  for (const t of schema.tables) tableById.set(t.id, t);

  const groups: ResolvedGroup[] = [];
  const assignedTables = new Set<string>();

  if (groupBy === 'table_group' || groupBy === 'auto') {
    for (const tg of schema.table_groups) {
      const members: DbmlTable[] = [];
      for (const tid of tg.tables) {
        const tbl = tableById.get(tid);
        if (tbl && !assignedTables.has(tid)) {
          members.push(tbl);
          assignedTables.add(tid);
        }
      }
      if (members.length > 0) {
        groups.push({
          id: groupNodeId('table_group', tg.name),
          label: tg.name,
          kind: 'table_group',
          note: tg.note,
          color: tg.color ?? colorForKey(tg.name),
          tables: members,
        });
      }
    }
  }

  if (groupBy === 'schema' || groupBy === 'auto') {
    const bySchema = new Map<string, DbmlTable[]>();
    for (const tbl of schema.tables) {
      if (assignedTables.has(tbl.id)) continue;
      if (tbl.schema) {
        const list = bySchema.get(tbl.schema) ?? [];
        list.push(tbl);
        bySchema.set(tbl.schema, list);
        assignedTables.add(tbl.id);
      } else if (groupBy === 'schema') {
        const list = bySchema.get('public') ?? [];
        list.push(tbl);
        bySchema.set('public', list);
        assignedTables.add(tbl.id);
      }
    }
    for (const [schemaName, members] of bySchema.entries()) {
      groups.push({
        id: groupNodeId('schema', schemaName),
        label: schemaName,
        kind: 'schema',
        note: null,
        color: colorForKey(schemaName),
        tables: members,
      });
    }
  }

  const ungroupedTables = schema.tables.filter((t) => !assignedTables.has(t.id));

  const nodes: Node[] = [];
  let cursorX = 40;
  let cursorY = 40;
  let rowMaxH = 0;
  const MAX_ROW_WIDTH = 1280;

  // 1. Grupos (namespaces / TableGroups) y sus tablas hijas
  for (const grp of groups) {
    const colsPerRow = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(grp.tables.length))));
    const childLayouts: { table: DbmlTable; x: number; y: number; h: number }[] = [];

    let innerX = GROUP_PAD_X;
    const defaultGroupW = GROUP_PAD_X * 2 + colsPerRow * TABLE_WIDTH + (colsPerRow - 1) * INNER_GAP_X;
    let innerY = GROUP_PAD_TOP;
    if (showNotes && grp.note) {
      innerY += 24 + (estimateGroupNoteLines(grp.note, defaultGroupW) - 1) * GROUP_NOTE_LINE_H;
    }
    let innerRowH = 0;
    let maxRight = GROUP_PAD_X + TABLE_WIDTH;

    grp.tables.forEach((tbl, idx) => {
      const visibleCols = visibleColsByTable.get(tbl.id) ?? [];
      const h = estimateTableHeight(tbl, showNotes, visibleCols);
      const colIdx = idx % colsPerRow;
      if (colIdx === 0 && idx > 0) {
        innerX = GROUP_PAD_X;
        innerY += innerRowH + INNER_GAP_Y;
        innerRowH = 0;
      }
      const tid = tableNodeId(tbl.id);
      const saved = savedPositions[tid];
      const posX = saved ? saved.x : innerX;
      const posY = saved ? saved.y : innerY;
      childLayouts.push({ table: tbl, x: posX, y: posY, h });
      maxRight = Math.max(maxRight, posX + TABLE_WIDTH);
      innerX += TABLE_WIDTH + INNER_GAP_X;
      innerRowH = Math.max(innerRowH, h);
    });

    const maxBottom = childLayouts.reduce((acc, c) => Math.max(acc, c.y + c.h), innerY + innerRowH);
    const groupW = maxRight + GROUP_PAD_X;
    // Con posiciones guardadas puede haber menos hueco: la nota se recorta en vez de quedar bajo las tablas.
    const firstTableY = Math.min(...childLayouts.map((c) => c.y));
    const noteLines = Math.max(
      1,
      Math.floor((firstTableY - GROUP_HEADER_H - GROUP_NOTE_PAD_Y) / GROUP_NOTE_LINE_H),
    );
    const groupH = maxBottom + GROUP_PAD_BOTTOM;

    if (cursorX > 40 && cursorX + groupW > MAX_ROW_WIDTH) {
      cursorX = 40;
      cursorY += rowMaxH + GROUP_GAP_Y;
      rowMaxH = 0;
    }

    const savedGrp = savedPositions[grp.id];
    const gx = savedGrp ? savedGrp.x : cursorX;
    const gy = savedGrp ? savedGrp.y : cursorY;

    nodes.push({
      id: grp.id,
      type: 'dbmlGroup',
      position: { x: gx, y: gy },
      width: groupW,
      height: groupH,
      style: `width: ${groupW}px; height: ${groupH}px;`,
      data: {
        label: grp.label,
        kind: grp.kind,
        note: grp.note,
        color: grp.color,
        showNotes,
        noteLines,
        count: grp.tables.length,
      } satisfies DbmlGroupNodeData,
    });

    for (const child of childLayouts) {
      const tid = tableNodeId(child.table.id);
      nodes.push({
        id: tid,
        type: 'dbmlTable',
        parentId: grp.id,
        position: { x: child.x, y: child.y },
        data: {
          table: child.table,
          visibleColumns: visibleColsByTable.get(child.table.id) ?? [],
          fkColumns: [...(fkByTable.get(child.table.id) ?? [])],
          accentColor: child.table.header_color ?? grp.color,
          showNotes,
          detailLevel,
          isExpanded: expandedTableIds?.has(child.table.id) ?? false,
          hideSchema: grp.kind === 'schema',
          onToggleExpand,
          highlighted: highlightedTableId === child.table.id,
        } satisfies DbmlTableNodeData,
      });
    }

    cursorX += groupW + GROUP_GAP_X;
    rowMaxH = Math.max(rowMaxH, groupH);
  }

  // 2. Tablas sin grupo
  if (ungroupedTables.length > 0) {
    if (groups.length > 0) {
      cursorX = 40;
      cursorY += rowMaxH + GROUP_GAP_Y;
      rowMaxH = 0;
    }
    for (const tbl of ungroupedTables) {
      const visibleCols = visibleColsByTable.get(tbl.id) ?? [];
      const h = estimateTableHeight(tbl, showNotes, visibleCols);
      if (cursorX > 40 && cursorX + TABLE_WIDTH > MAX_ROW_WIDTH) {
        cursorX = 40;
        cursorY += rowMaxH + INNER_GAP_Y;
        rowMaxH = 0;
      }
      const tid = tableNodeId(tbl.id);
      const saved = savedPositions[tid];
      nodes.push({
        id: tid,
        type: 'dbmlTable',
        position: saved ? { x: saved.x, y: saved.y } : { x: cursorX, y: cursorY },
        data: {
          table: tbl,
          visibleColumns: visibleCols,
          fkColumns: [...(fkByTable.get(tbl.id) ?? [])],
          accentColor: tbl.header_color ?? colorForKey(tbl.schema ?? tbl.name),
          showNotes,
          detailLevel,
          isExpanded: expandedTableIds?.has(tbl.id) ?? false,
          onToggleExpand,
          highlighted: highlightedTableId === tbl.id,
        } satisfies DbmlTableNodeData,
      });
      cursorX += TABLE_WIDTH + INNER_GAP_X;
      rowMaxH = Math.max(rowMaxH, h);
    }
  }

  // 3. Enums y Notas independientes debajo del esquema principal
  const extrasCount = schema.enums.length + schema.notes.length + (schema.project?.note ? 1 : 0);
  if (extrasCount > 0) {
    cursorX = 40;
    cursorY += rowMaxH + GROUP_GAP_Y;
    rowMaxH = 0;

    if (schema.project?.note) {
      const pid = noteNodeId('project');
      const saved = savedPositions[pid];
      nodes.push({
        id: pid,
        type: 'dbmlNote',
        position: saved ? { x: saved.x, y: saved.y } : { x: cursorX, y: cursorY },
        data: {
          title: schema.project.database_type
            ? `${schema.project.name} (${schema.project.database_type})`
            : schema.project.name,
          text: schema.project.note,
        } satisfies DbmlNoteNodeData,
      });
      cursorX += NOTE_WIDTH + INNER_GAP_X;
      rowMaxH = Math.max(rowMaxH, 120);
    }

    for (const en of schema.enums) {
      const eid = enumNodeId(en.id);
      const saved = savedPositions[eid];
      const estH = 44 + en.values.length * 24;
      if (cursorX > 40 && cursorX + ENUM_WIDTH > MAX_ROW_WIDTH) {
        cursorX = 40;
        cursorY += rowMaxH + INNER_GAP_Y;
        rowMaxH = 0;
      }
      nodes.push({
        id: eid,
        type: 'dbmlEnum',
        position: saved ? { x: saved.x, y: saved.y } : { x: cursorX, y: cursorY },
        data: { enumDef: en, showNotes } satisfies DbmlEnumNodeData,
      });
      cursorX += ENUM_WIDTH + INNER_GAP_X;
      rowMaxH = Math.max(rowMaxH, estH);
    }

    for (const note of schema.notes) {
      const nid = noteNodeId(note.id);
      const saved = savedPositions[nid];
      if (cursorX > 40 && cursorX + NOTE_WIDTH > MAX_ROW_WIDTH) {
        cursorX = 40;
        cursorY += rowMaxH + INNER_GAP_Y;
        rowMaxH = 0;
      }
      nodes.push({
        id: nid,
        type: 'dbmlNote',
        position: saved ? { x: saved.x, y: saved.y } : { x: cursorX, y: cursorY },
        data: {
          title: 'Note',
          text: note.text,
        } satisfies DbmlNoteNodeData,
      });
      cursorX += NOTE_WIDTH + INNER_GAP_X;
      rowMaxH = Math.max(rowMaxH, 120);
    }
  }

  // 4. Relaciones (Edges) conectadas por columna exacta
  const edges: Edge[] = [];
  for (const r of schema.refs) {
    const srcTable = tableById.get(r.from_table);
    const tgtTable = tableById.get(r.to_table);
    if (!srcTable || !tgtTable) continue;

    const fromCol = r.from_columns[0];
    const toCol = r.to_columns[0];
    const visibleSrcCols = visibleColsByTable.get(r.from_table) ?? [];
    const visibleTgtCols = visibleColsByTable.get(r.to_table) ?? [];
    const hasSrcCol = Boolean(fromCol && visibleSrcCols.some((c) => c.name === fromCol));
    const hasTgtCol = Boolean(toCol && visibleTgtCols.some((c) => c.name === toCol));
    const isConnectedToHighlight =
      highlightedTableId !== null &&
      (r.from_table === highlightedTableId || r.to_table === highlightedTableId);

    const actions = [
      r.on_delete ? `del:${r.on_delete}` : null,
      r.on_update ? `upd:${r.on_update}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const label = actions ? `${formatRelationLabel(r.relation)} (${actions})` : formatRelationLabel(r.relation);

    edges.push({
      id: r.id,
      source: tableNodeId(r.from_table),
      target: tableNodeId(r.to_table),
      sourceHandle: hasSrcCol ? colSourceHandle(fromCol) : 'src:__table__',
      targetHandle: hasTgtCol ? colTargetHandle(toCol) : 'tgt:__table__',
      type: 'smoothstep',
      animated: isConnectedToHighlight,
      label,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16,
        height: 16,
        color: isConnectedToHighlight ? 'var(--accent, #2563eb)' : 'var(--text-muted, #64748b)',
      },
      style: isConnectedToHighlight
        ? 'stroke: var(--accent, #2563eb); stroke-width: 2.2px;'
        : 'stroke: var(--text-muted, #64748b); stroke-width: 1.5px;',
    });
  }

  return { nodes, edges };
}

/** Extrae el mapa de posiciones actuales de todos los nodos para persistirlo en el sidecar. */
export function extractNodePositions(nodes: Node[]): Record<string, DbmlNodePosition> {
  const positions: Record<string, DbmlNodePosition> = {};
  for (const n of nodes) {
    positions[n.id] = {
      x: Math.round(n.position.x * 10) / 10,
      y: Math.round(n.position.y * 10) / 10,
    };
  }
  return positions;
}
