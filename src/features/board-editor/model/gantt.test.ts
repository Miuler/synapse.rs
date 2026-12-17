import { expect, test } from 'bun:test';
import type { BoardTask } from './board.svelte';
import { barOf, moveBar, resizeBar } from './gantt';

const task = (start: string, dueDate?: string, duration = 3) => ({ start, dueDate, duration }) as BoardTask;

test('la barra llega hasta el vencimiento', () => {
  expect(barOf(task('2026-03-01'))).toEqual({ start: '2026-03-01', days: 3 });
  expect(barOf(task('2026-03-01', '2026-03-10'))).toEqual({ start: '2026-03-01', days: 10 });
  expect(barOf(task('2026-11-26', '2026-06-05'))).toEqual({ start: '2026-06-05', days: 1 });
});

test('mover la barra mueve inicio y vencimiento', () => {
  expect(moveBar(task('2026-02-28'), 1)).toEqual({ start: '2026-03-01' });
  expect(moveBar(task('2026-03-01', '2026-03-10'), -1)).toEqual({ start: '2026-02-28', dueDate: '2026-03-09' });
  expect(moveBar(task('2026-11-26', '2026-06-05'), 2)).toEqual({ dueDate: '2026-06-07' });
  expect(moveBar(task('2026-03-01', '2026-03-10'), 0)).toEqual({});
});

test('alargar la barra cambia el vencimiento o la duración', () => {
  expect(resizeBar(task('2026-03-01'), 2)).toEqual({ duration: 5 });
  expect(resizeBar(task('2026-03-01'), -9)).toEqual({ duration: 1 });
  expect(resizeBar(task('2026-03-01', '2026-03-10'), 2)).toEqual({ dueDate: '2026-03-12' });
  expect(resizeBar(task('2026-11-26', '2026-06-05'), 3)).toEqual({ dueDate: '2026-06-08' });
  expect(resizeBar(task('2026-03-01', '2026-03-10'), 0)).toEqual({});
});
