import { describe, expect, it } from 'bun:test';
import { relocatedPath, relocationPairs } from './tab-utils';

describe('reubicar pestañas', () => {
  const pairs = relocationPairs('d/table.board.md', 'd/tareas.board.md');

  it('un tablero arrastra su carpeta de tareas', () => {
    expect(relocatedPath('d/table.board/t1.md', pairs)).toBe('d/tareas.board/t1.md');
  });

  it('las copias y los diffs siguen a su archivo', () => {
    expect(relocatedPath('copy:2:d/table.board.md', pairs)).toBe('copy:2:d/tareas.board.md');
    expect(relocatedPath('diff-staged:d/table.board.md', pairs)).toBe('diff-staged:d/tareas.board.md');
  });

  it('lo ajeno no cambia', () => {
    expect(relocatedPath('d/table.board.md.bak', pairs)).toBe('d/table.board.md.bak');
    expect(relocationPairs('a.md', 'b.md')).toEqual([['a.md', 'b.md']]);
  });
});
