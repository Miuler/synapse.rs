// Qué días ocupa cada tarea en el Gantt y qué cambia al arrastrarla
import type { BoardTask } from './board.svelte';

const DAY = 86_400_000;

export const diffDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY).toISOString().slice(0, 10);

/**
 * Con vencimiento, de su inicio a ese día; vencida antes de empezar (un inicio de relleno), solo ese
 * día. Sin vencimiento, lo que dure.
 */
export function barOf({ start, duration, dueDate }: BoardTask): { start: string; days: number } {
  if (!dueDate) return { start, days: Math.max(1, duration) };
  const days = diffDays(start, dueDate) + 1;
  return days > 0 ? { start, days } : { start: dueDate, days: 1 };
}

/** Lo que cambia al mover la barra `delta` días: el vencimiento va con ella. */
export function moveBar({ start, dueDate }: BoardTask, delta: number): Partial<BoardTask> {
  if (!delta) return {};
  if (!dueDate) return { start: addDays(start, delta) };
  const due = addDays(dueDate, delta);
  // La barra de una vencida antes de empezar es su vencimiento: el inicio no se toca
  return dueDate < start ? { dueDate: due } : { start: addDays(start, delta), dueDate: due };
}

/** Lo que cambia al alargar o acortar la barra `delta` días por su final; nunca queda en menos de uno. */
export function resizeBar(task: BoardTask, delta: number): Partial<BoardTask> {
  const bar = barOf(task);
  const days = Math.max(1, bar.days + delta);
  if (days === bar.days) return {};
  return task.dueDate ? { dueDate: addDays(bar.start, days - 1) } : { duration: days };
}
