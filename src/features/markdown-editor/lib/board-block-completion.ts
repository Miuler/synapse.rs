// Qué se puede escribir en cada sitio de un bloque ```board: sus claves, sus valores y los filtros.
import { CATEGORIES, FIELDS, FILTERS, GROUPS, KEYS, VIEWS } from '@entities/board/model/query';

export interface BlockPosition {
  /** `key`: una clave de la raíz; `filter-key`: una de `filter:`; `value`: el valor de `key`. */
  kind: 'key' | 'filter-key' | 'value';
  key: string;
  inFilter: boolean;
  /** Lo que ya se escribió de la palabra. */
  typed: string;
  /** El `board:` del bloque, esté antes o después del cursor. */
  board: string;
  used: string[];
}

/** `lines`: el documento; `line` (desde 0) y `column`: el cursor. `null` fuera de un bloque `board`. */
export function blockPosition(lines: string[], line: number, column: number): BlockPosition | null {
  let start = -1;
  let fence = '';
  for (let i = 0; i < line; i++) {
    const found = lines[i].match(/^\s*(`{3,}|~{3,})\s*(\S*)/);
    if (!found) continue;
    if (!fence) {
      fence = found[1];
      start = found[2] === 'board' ? i + 1 : -1;
    } else if (found[1][0] === fence[0] && found[1].length >= fence.length && !found[2]) {
      fence = '';
      start = -1;
    }
  }
  const before = lines[line].slice(0, column);
  if (start < 0 || /^\s*(`{3}|~{3})/.test(before)) return null;

  let end = line + 1;
  while (end < lines.length && !/^\s*(`{3}|~{3})/.test(lines[end])) end++;
  const block = lines.slice(start, end);
  const board = block.join('\n').match(/^board:[ \t]*["']?(.*?)["']?[ \t]*$/m)?.[1] ?? '';
  const indent = before.match(/^\s*/)![0].length;
  // Las claves de las que cuelga el cursor, de la más cercana a la raíz
  const parents: string[] = [];
  let depth = indent + (/^\s*-/.test(before) ? 1 : 0);
  for (let i = line - 1; i >= start && depth > 0; i--) {
    const parent = lines[i].match(/^(\s*)([\w]+):/);
    if (parent && parent[1].length < depth) {
      parents.push(parent[2]);
      depth = parent[1].length;
    }
  }

  const pair = before.match(/^\s*(?:- )?([\w]+):\s+(.*)$/);
  const item = before.match(/^\s*-\s+(.*)$/);
  const key = pair?.[1] ?? (item ? parents[0] : undefined);
  const inFilter = parents.includes('filter');
  const used = block
    .filter((_, i) => i !== line - start)
    .map((l) => l.match(indent ? /^\s+([\w]+):/ : /^([\w]+):/)?.[1])
    .filter((k) => k !== undefined);
  if (key !== undefined) {
    const value = pair?.[2] ?? item![1];
    // El valor entero, que puede llevar espacios; dentro de `[a, b]`, el último
    const last = value.startsWith('[') ? value.slice(1).split(',').pop()! : value;
    const typed = last.replace(/^\s*["']?/, '');
    return { kind: 'value', key, inFilter: inFilter || parents[0] === 'filter', typed, board, used };
  }
  const word = before.match(/^\s*([\w]*)$/);
  if (!word) return null;
  return { kind: parents[0] === 'filter' ? 'filter-key' : 'key', key: '', inFilter, typed: word[1], board, used };
}

/** Lo que el bloque saca del tablero que nombra. */
export interface BoardValues {
  state: string[];
  type: string[];
  assignee: string[];
  key: string[];
}

export function blockSuggestions(position: BlockPosition, boards: string[], values: BoardValues): string[] {
  const free = (keys: readonly string[]) => keys.filter((k) => !position.used.includes(k));
  const unique = (list: readonly string[]) => [...new Set(list.filter(Boolean))];
  if (position.kind === 'key') return free(KEYS);
  if (position.kind === 'filter-key') return free(FILTERS);
  const { key, inFilter } = position;
  if (inFilter) {
    if (key === 'state') return unique([...CATEGORIES, ...values.state]);
    return key === 'type' || key === 'assignee' || key === 'key' ? unique(values[key]) : [];
  }
  if (key === 'board') return boards;
  if (key === 'view') return [...VIEWS];
  if (key === 'group_by') return [...GROUPS];
  if (key === 'fields') return [...FIELDS];
  if (key === 'sort') return [...FIELDS.map((f) => `${f} asc`), ...FIELDS.map((f) => `${f} desc`)];
  return [];
}

/**
 * Enter al final de ```` ```board ````: lo que se inserta para dejar `board: ` con el cursor y el
 * bloque cerrado. `null` si no es esa línea o el bloque ya nombra un tablero.
 */
export function blockSkeleton(lines: string[], line: number, column: number): { insert: string; cursor: number } | null {
  const opening = lines[line].match(/^(\s*)(`{3,}|~{3,})board\s*$/);
  if (!opening || column !== lines[line].length) return null;
  const [, indent, fence] = opening;
  // Dentro de otro bloque de código, esa línea es su texto
  if (blockPosition([...lines.slice(0, line), ''], line, 0)) return null;
  let open = '';
  for (const text of lines.slice(0, line)) {
    const found = text.match(/^\s*(`{3,}|~{3,})\s*(\S*)/);
    if (!found) continue;
    if (!open) open = found[1];
    else if (found[1][0] === open[0] && found[1].length >= open.length && !found[2]) open = '';
  }
  if (open) return null;

  let end = line + 1;
  while (end < lines.length && !/^\s*(`{3}|~{3})/.test(lines[end])) end++;
  const inside = lines.slice(line + 1, end);
  if (inside.some((text) => /^\s*board:/.test(text))) return null;
  const closed = end < lines.length && inside.every((text) => !text.trim()) && lines[end].trim() === fence;
  const key = `\n${indent}board: `;
  return { insert: closed ? key : `${key}\n${indent}${fence}`, cursor: key.length };
}
