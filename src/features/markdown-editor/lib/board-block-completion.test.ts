import { describe, expect, it } from 'bun:test';
import { blockPosition, blockSkeleton, blockSuggestions } from './board-block-completion';

const values = { state: ['En progreso'], type: ['Issue'], assignee: ['Ana Ruiz'], key: ['7'] };
/** `|` marca el cursor dentro de un bloque. */
function suggest(block: string) {
  const lines = ['# Nota', '```board', ...block.split('\n'), '```', 'fin'];
  const line = lines.findIndex((l) => l.includes('|'));
  const column = lines[line].indexOf('|');
  lines[line] = lines[line].replace('|', '');
  const position = blockPosition(lines, line, column);
  return position && blockSuggestions(position, ['Tablero.board'], values);
}

describe('bloque board', () => {
  it('ofrece las claves que faltan y sus valores', () => {
    expect(suggest('board: X\n|')).toEqual(['view', 'filter', 'group_by', 'sort', 'limit', 'fields']);
    expect(suggest('board: |')).toEqual(['Tablero.board']);
    expect(suggest('view: |')).toEqual(['summary', 'list', 'table', 'kanban']);
    expect(suggest('fields: [key, |')).toContain('assignee');
    expect(suggest('fields:\n  - |')).toContain('title');
  });

  it('dentro de filter, los filtros y los valores del tablero', () => {
    expect(suggest('filter:\n  state: doing\n  |')).toEqual(['type', 'assignee', 'key']);
    expect(suggest('filter:\n  assignee: |')).toEqual(['Ana Ruiz']);
    expect(suggest('filter:\n  state: |')).toEqual(['todo', 'doing', 'done', 'cancelled', 'En progreso']);
    expect(suggest('filter:\n  type:\n    - |')).toEqual(['Issue']);
  });

  it('reemplaza el valor entero, aunque lleve espacios', () => {
    const typed = (line: string) => blockPosition(['```board', line], 1, line.length)?.typed;
    expect(typed('  assignee: Ana R')).toBe('Ana R');
    expect(typed('sort: key d')).toBe('key d');
    expect(typed('fields: [key, ti')).toBe('ti');
    expect(typed('  - En pro')).toBeUndefined();
    expect(typed('view: "ka')).toBe('ka');
  });

  it('fuera del bloque no opina', () => {
    expect(blockPosition(['```js', 'view: '], 1, 6)).toBeNull();
    expect(blockPosition(['```board', '```', 'view: '], 2, 6)).toBeNull();
  });
});

describe('Enter tras ```board', () => {
  const enter = (lines: string[], line = 0) => blockSkeleton(lines, line, lines[line].length);

  it('crea lo mínimo y cierra el bloque si hace falta', () => {
    expect(enter(['```board'])).toEqual({ insert: '\nboard: \n```', cursor: 8 });
    expect(enter(['```board', '```'])?.insert).toBe('\nboard: ');
    expect(enter(['```board', 'texto', '```js', '```'])?.insert).toBe('\nboard: \n```');
  });

  it('no toca lo que ya está hecho ni el texto de otro bloque', () => {
    expect(enter(['```board', 'board: X', '```'])).toBeNull();
    expect(enter(['````md', '```board'], 1)).toBeNull();
  });
});
