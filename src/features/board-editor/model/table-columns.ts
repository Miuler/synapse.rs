// Las columnas de la tabla, guardadas en `fields.table` del frontmatter

/** `key` es la referencia del proveedor, que se ve junto al id. */
export const TABLE_COLUMNS = [
  'key',
  'type',
  'priority',
  'title',
  'status',
  'assignee',
  'iteration',
  'area',
  'estimate',
  'dueDate',
  'tags',
  'start',
  'duration',
  'dependsOn',
  'progress',
  'createdAt',
  'updatedAt',
  'stateChangedAt',
  // Datos que solo dan algunos proveedores: se ofrecen si alguna tarea los trae
  'severity',
  'parent',
  'reason',
  'createdBy',
  'changedBy',
  'originalEstimate',
  'remainingWork',
  'completedWork',
  'boardColumn',
  'boardLane',
  'activatedAt',
  'resolvedAt',
  'closedAt',
] as const;
export type TableColumnKey = (typeof TABLE_COLUMNS)[number];

/** Las que se ven sin elegir nada, tengan datos o no. */
const ALWAYS: TableColumnKey[] = ['title', 'status', 'start', 'duration', 'dependsOn', 'progress'];
/** Solo se ven si se eligen: no se añaden solas aunque haya datos. */
const OPT_IN: TableColumnKey[] = [
  'createdAt', 'updatedAt', 'stateChangedAt', 'severity', 'parent', 'reason', 'createdBy', 'changedBy',
  'originalEstimate', 'remainingWork', 'completedWork', 'boardColumn', 'boardLane', 'activatedAt', 'resolvedAt', 'closedAt',
];

/** Las que cualquier proveedor (Jira, GitHub, Azure DevOps…) puede dar: siempre se ofrecen. */
const CORE: TableColumnKey[] = [
  'key', 'type', 'priority', 'title', 'status', 'assignee', 'iteration', 'estimate', 'dueDate', 'tags',
  'start', 'duration', 'dependsOn', 'progress', 'createdAt', 'updatedAt',
];

/** Las columnas del menú: las comunes, las que se ven y las demás solo si alguna tarea tiene el dato. */
export function offeredColumns(visible: string[], tasks: object[]): TableColumnKey[] {
  return TABLE_COLUMNS.filter(
    (key) =>
      key !== 'title' &&
      (CORE.includes(key) ||
        visible.includes(key) ||
        tasks.some((task) => {
          const value = (task as Record<string, unknown>)[key];
          return Array.isArray(value) ? value.length > 0 : Boolean(value);
        })),
  );
}

/**
 * Las columnas que se ven. Una lista con `title` es la elección completa; sin ella (o vacía) solo
 * habla de los datos del proveedor y las demás se ven siempre.
 */
export function tableColumns(saved: string[] | undefined, tasks: object[]): string[] {
  if (saved?.includes('title')) return saved;
  const provider = saved?.length
    ? saved
    : TABLE_COLUMNS.filter(
        (key) =>
          !ALWAYS.includes(key) &&
          !OPT_IN.includes(key) &&
          tasks.some((task) => {
            const value = (task as Record<string, unknown>)[key];
            return Array.isArray(value) ? value.length > 0 : Boolean(value);
          }),
      );
  return [...provider, ...ALWAYS];
}

/** La elección tras mostrar u ocultar `key`, en el orden de la tabla. */
export function toggleColumn(visible: string[], key: TableColumnKey): string[] {
  return TABLE_COLUMNS.filter((column) => column === 'title' || (column === key) !== visible.includes(column));
}
