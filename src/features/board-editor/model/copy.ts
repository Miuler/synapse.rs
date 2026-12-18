// Texto para pegar fuera: una línea por tarea, `* tipo estado (#id): título (avance%)`.
import type { BoardTask } from './board.svelte';

export function taskLine(task: BoardTask): string {
  const ref = task.key || `#${task.id}`;
  return `* ${task.type || 'task'} ${task.status} (${ref}): ${task.title} (${task.progress}%)`;
}

export function tasksText(tasks: BoardTask[]): string {
  return tasks.map(taskLine).join('\n');
}
