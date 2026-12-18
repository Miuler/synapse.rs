import { describe, expect, it } from 'bun:test';
import { buildBoardBlock, filterValues, yamlValue } from './board-insert';

const base = { board: 'Team.board', view: 'list' as const, state: [], type: [], assignee: [], groupBy: '' as const, sort: '', limit: null };

describe('yamlValue', () => {
  it('deja los valores seguros y entrecomilla los dudosos', () => {
    expect(yamlValue('In progress')).toBe('In progress');
    expect(yamlValue('Ana García')).toBe('Ana García');
    expect(yamlValue('AB#123')).toBe('"AB#123"');
    expect(yamlValue('123')).toBe('"123"');
    expect(yamlValue('yes')).toBe('"yes"');
    expect(yamlValue('a, b')).toBe('"a, b"');
  });
});

describe('buildBoardBlock', () => {
  it('bloque mínimo sin filtros', () => {
    expect(buildBoardBlock(base)).toBe('```board\nboard: Team.board\nview: list\n```');
  });
  it('con filtros, agrupación, orden y límite', () => {
    const block = buildBoardBlock({ ...base, view: 'kanban', state: ['doing', 'todo'], type: ['Bug'], groupBy: 'assignee', sort: 'updated desc', limit: 20 });
    expect(block).toBe(
      '```board\nboard: Team.board\nview: kanban\nfilter:\n  state: [doing, todo]\n  type: Bug\ngroup_by: assignee\nsort: updated desc\nlimit: 20\n```',
    );
  });
});

describe('filterValues', () => {
  it('une categorías, columnas y estados sin repetir', () => {
    const v = filterValues(['Todo', 'Done'], [
      { type: 'Bug', assignee: 'Ana', status: 'a', sync: { state: 'Active' } },
      { type: 'Bug', assignee: null, status: 'b', sync: null },
    ]);
    expect(v.state).toEqual(['todo', 'doing', 'done', 'cancelled', 'Todo', 'Done', 'Active']);
    expect(v.type).toEqual(['Bug']);
    expect(v.assignee).toEqual(['Ana']);
  });
});
