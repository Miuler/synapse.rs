import { describe, expect, test } from 'bun:test';
import type { BoardTask } from './board.svelte';
import { matchesSearch } from './search';
import { tableColumns, toggleColumn } from './table-columns';

const task = {
  id: 'ado-1',
  title: 'Análisis del emisor',
  tags: ['ttib'],
  iteration: 'P\\Sprint 4',
  comments: [{ timestamp: '', text: 'pendiente de revisión' }],
  assigneeAvatar: 'data:xyz',
} as unknown as BoardTask;

describe('matchesSearch', () => {
  test('busca en cualquier campo, sin tildes, con todas las palabras', () => {
    for (const query of ['', 'analisis', 'TTIB sprint 4', 'revision ado-1']) expect(matchesSearch(task, query)).toBe(true);
    expect(matchesSearch(task, 'ttib receptor')).toBe(false);
    expect(matchesSearch(task, 'xyz')).toBe(false);
    expect(matchesSearch(task, 'descrito', ['Lo descrito'])).toBe(true);
  });
});

describe('tableColumns', () => {
  test('sin elección, los datos presentes y las columnas propias', () => {
    expect(tableColumns(undefined, [task])).toEqual(['iteration', 'tags', 'title', 'status', 'start', 'duration', 'dependsOn', 'progress']);
  });

  test('lo elegido se respeta, también lo ocultado', () => {
    const chosen = toggleColumn(tableColumns([], [task]), 'start');
    expect(chosen).not.toContain('start');
    expect(tableColumns(chosen, [task])).toEqual(chosen);
    expect(toggleColumn(chosen, 'start')).toContain('start');
  });
});
