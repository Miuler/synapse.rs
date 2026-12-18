import { describe, expect, test } from 'bun:test';
import { taskLine, tasksHtml, tasksText } from './copy';
import type { BoardTask } from './board.svelte';

const task = (over: Partial<BoardTask>) =>
  ({ id: 'id1000', title: 'Esto es el titulo', status: 'in_progress', progress: 10, type: 'task', ...over }) as BoardTask;

describe('copiar tareas', () => {
  test('una línea por tarea', () => {
    expect(taskLine(task({}))).toBe('* 📋 task in_progress (#id1000): Esto es el titulo (10%)');
  });
  test('usa la referencia del proveedor con ADO en lugar de AB y sin tipo usa task', () => {
    expect(taskLine(task({ key: 'AB#7', type: undefined }))).toBe('* task in_progress (ADO#7): Esto es el titulo (10%)');
  });
  test('varias tareas, una por línea', () => {
    expect(tasksText([task({}), task({ status: 'done', progress: 100 })]).split('\n')).toHaveLength(2);
  });
  test('html: viñetas, negrita y enlace', () => {
    expect(tasksHtml([task({ key: 'AB#7', url: 'https://x/7?a=1&b=2', title: 'A <b>' })])).toBe(
      '<ul><li>📋 <b>task in_progress</b> (<a href="https://x/7?a=1&amp;b=2">ADO#7</a>): A &lt;b&gt; (10%)</li></ul>',
    );
    expect(tasksHtml([task({})])).toContain('(#id1000)');
  });
});
