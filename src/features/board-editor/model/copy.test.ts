import { describe, expect, test } from 'bun:test';
import { taskLine, tasksText } from './copy';
import type { BoardTask } from './board.svelte';

const task = (over: Partial<BoardTask>) =>
  ({ id: 'id1000', title: 'Esto es el titulo', status: 'in_progress', progress: 10, type: 'task', ...over }) as BoardTask;

describe('copiar tareas', () => {
  test('una línea por tarea', () => {
    expect(taskLine(task({}))).toBe('* task in_progress (#id1000): Esto es el titulo (10%)');
  });
  test('prefiere la referencia del proveedor y sin tipo usa task', () => {
    expect(taskLine(task({ key: 'AB#7', type: undefined }))).toBe('* task in_progress (AB#7): Esto es el titulo (10%)');
  });
  test('varias tareas, una por línea', () => {
    expect(tasksText([task({}), task({ status: 'done', progress: 100 })]).split('\n')).toHaveLength(2);
  });
});
