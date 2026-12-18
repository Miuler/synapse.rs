import { describe, expect, it } from 'bun:test';
import type { BoardTask } from './board.svelte';
import { groupTasks } from './grouping';

const task = (id: string, extra: Partial<BoardTask> = {}): BoardTask => ({
  id, title: id, status: 'todo', start: '2026-01-01', duration: 1, dependsOn: '-', progress: 0, comments: [], ...extra,
});
const labels = { unassigned: 'Sin asignar', noType: 'Sin tipo', noPriority: 'Sin prioridad', column: (id: string) => `col:${id}` };

describe('agrupar tareas', () => {
  const tasks = [
    task('a', { assignee: 'Ana', priority: '2', type: 'Bug', status: 'doing' }),
    task('b', { priority: '1' }),
    task('c', { assignee: 'Ana', priority: '2', status: 'todo' }),
  ];

  it('sin agrupar devuelve un solo grupo con todas, en su orden', () => {
    const groups = groupTasks(tasks, 'none', labels);
    expect(groups.map((g) => g.tasks.map((t) => t.id))).toEqual([['a', 'b', 'c']]);
  });

  it('por responsable deja las sin asignar en su grupo y conserva el orden interno', () => {
    const groups = groupTasks(tasks, 'assignee', labels);
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.id)])).toEqual([
      ['Ana', ['a', 'c']],
      ['Sin asignar', ['b']],
    ]);
  });

  it('por prioridad etiqueta con P y sale en el orden de la primera tarea', () => {
    const groups = groupTasks(tasks, 'priority', labels);
    expect(groups.map((g) => [g.key, g.label])).toEqual([
      ['2', 'P2'],
      ['1', 'P1'],
    ]);
  });

  it('por columna usa el nombre de la columna y por tipo cae en «sin tipo»', () => {
    expect(groupTasks(tasks, 'status', labels).map((g) => g.label)).toEqual(['col:doing', 'col:todo']);
    expect(groupTasks(tasks, 'type', labels).map((g) => g.label)).toEqual(['Bug', 'Sin tipo']);
  });
});
