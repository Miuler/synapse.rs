// Lo que el menú «Insertar» escribe para mostrar tareas de un tablero: un enlace a una tarea o un bloque `board`.
import { CATEGORIES, FIELDS, GROUPS, VIEWS } from '@entities/board/model/query';

export interface BlockOptions {
  /** Nombre del tablero tal como se enlaza (`Equipo.board`). */
  board: string;
  view: (typeof VIEWS)[number];
  state: string[];
  type: string[];
  assignee: string[];
  groupBy: '' | (typeof GROUPS)[number];
  /** `campo asc|desc`; vacío, el orden del tablero. */
  sort: string;
  limit: number | null;
}

/** Texto de un valor YAML: tal cual si es seguro, entre comillas si podría leerse como otra cosa. */
export function yamlValue(value: string): string {
  const plain = /^[\p{L}_][\p{L}\p{N}_ .@/-]*$/u.test(value) && value === value.trim();
  const reserved = /^(true|false|null|yes|no|on|off|~)$/i.test(value);
  return plain && !reserved ? value : JSON.stringify(value);
}

const flow = (values: string[]) => (values.length === 1 ? yamlValue(values[0]) : `[${values.map(yamlValue).join(', ')}]`);

/** El bloque ```` ```board ```` con la vista y los filtros elegidos; solo lleva lo que se ha fijado. */
export function buildBoardBlock(o: BlockOptions): string {
  const lines = ['```board', `board: ${yamlValue(o.board)}`, `view: ${o.view}`];
  const filters = (['state', 'type', 'assignee'] as const).filter((k) => o[k].length > 0);
  if (filters.length) {
    lines.push('filter:');
    for (const k of filters) lines.push(`  ${k}: ${flow(o[k])}`);
  }
  if (o.groupBy) lines.push(`group_by: ${o.groupBy}`);
  if (o.sort) lines.push(`sort: ${o.sort}`);
  if (o.limit && o.limit > 0) lines.push(`limit: ${Math.floor(o.limit)}`);
  lines.push('```');
  return lines.join('\n');
}

export interface BoardFilterValues {
  state: string[];
  type: string[];
  assignee: string[];
}

interface TaskLike {
  type: string | null;
  assignee: string | null;
  status: string;
  sync: { state: string } | null;
}

/** Los valores que ofrece el formulario de filtros: los del propio tablero, y las categorías fijas en estado. */
export function filterValues(columns: string[], tasks: TaskLike[]): BoardFilterValues {
  const unique = (list: (string | null | undefined)[]) => [...new Set(list.filter((v): v is string => !!v))];
  return {
    state: unique([...CATEGORIES, ...columns, ...tasks.map((t) => t.sync?.state)]),
    type: unique(tasks.map((t) => t.type)),
    assignee: unique(tasks.map((t) => t.assignee)),
  };
}

export const SORTS: string[] = [...FIELDS.flatMap((f) => [`${f} asc`, `${f} desc`])];
export { VIEWS, GROUPS };
