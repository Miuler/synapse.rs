// Los filtros elegidos en un tablero, recordados en la clave `filters` de su frontmatter
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

export const QUICK_FILTERS = ['unassigned', 'overdue', 'recent', 'undated'] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];

export interface BoardFilters {
  quick: QuickFilter | null;
  /** Vacío, cualquiera; `@me`, uno mismo. */
  assignee: string;
  /** Vacío, todos; si no, solo esos tipos (issue, task, change…). */
  types: string[];
  /** Vacío, todos; si no, solo las tareas de esas columnas (ids). */
  statuses: string[];
}

const NONE: BoardFilters = { quick: null, assignee: '', types: [], statuses: [] };
const BLOCK = /^filters:.*(?:\n[ \t]+.*)*(?:\n|$)/m;

export function readFilters(frontmatter: string | undefined): BoardFilters {
  const block = frontmatter?.match(BLOCK)?.[0];
  if (!block) return NONE;
  try {
    const { quick, assignee, types, statuses } = parseYaml(block).filters ?? {};
    return {
      quick: QUICK_FILTERS.find((filter) => filter === quick) ?? null,
      assignee: typeof assignee === 'string' ? assignee : '',
      types: Array.isArray(types) ? types.filter((type): type is string => typeof type === 'string') : [],
      statuses: Array.isArray(statuses) ? statuses.filter((status): status is string => typeof status === 'string') : [],
    };
  } catch {
    return NONE;
  }
}

/** El frontmatter con esos filtros; sin ninguno, sin la clave. */
export function writeFilters(frontmatter: string | undefined, { quick, assignee, types, statuses }: BoardFilters): string | undefined {
  const others = (frontmatter ?? '').replace(BLOCK, '').trimEnd();
  const chosen = { ...(quick && { quick }), ...(assignee && { assignee }), ...(types.length && { types }), ...(statuses.length && { statuses }) };
  const block = Object.keys(chosen).length ? stringifyYaml({ filters: chosen }, { lineWidth: 0 }).trimEnd() : '';
  return [others, block].filter(Boolean).join('\n') || undefined;
}
