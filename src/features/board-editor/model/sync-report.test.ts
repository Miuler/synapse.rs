import { describe, expect, test } from 'bun:test';
import type { BoardDocument, BoardTask } from './board.svelte';
import { pullReport } from './sync-report';

const task = (id: string, over: Partial<BoardTask> = {}): BoardTask => ({
  id, title: `T${id}`, status: 'todo', start: '', duration: 1, dependsOn: '-', progress: 0, comments: [], ...over,
});
const doc = (tasks: BoardTask[]): BoardDocument => ({
  defaultView: 'table',
  columns: [{ id: 'todo', label: 'Por hacer', color: '' }, { id: 'done', label: 'Hecho', color: '' }],
  tasks,
});

describe('pullReport', () => {
  test('cuenta las nuevas y los cambios de cada tarea', () => {
    const lines = pullReport(doc([task('1'), task('2')]), doc([task('1', { status: 'done' }), task('2'), task('3', { key: 'AB#3' })]));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Por hacer → Hecho');
    expect(lines[1]).toBe('+ AB#3 T3');
  });
  test('sin cambios no hay líneas', () => {
    expect(pullReport(doc([task('1')]), doc([task('1')]))).toEqual([]);
  });
});
