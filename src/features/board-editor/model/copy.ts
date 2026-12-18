// Texto para pegar fuera: una línea por tarea, `* tipo estado (#id): título (avance%)`.
import type { BoardTask } from './board.svelte';

/** La referencia con `ADO` (Azure DevOps) en lugar del `AB` de Azure Boards, que a quien lee no le dice nada. */
const refOf = (task: BoardTask) => (task.key || `#${task.id}`).replace(/^AB#/, 'ADO#');

export function taskLine(task: BoardTask): string {
  const ref = refOf(task);
  return `* ${task.type || 'task'} ${task.status} (${ref}): ${task.title} (${task.progress}%)`;
}

export function tasksText(tasks: BoardTask[]): string {
  return tasks.map(taskLine).join('\n');
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Lo mismo como lista con viñetas: «tipo estado» en negrita y la referencia como enlace a la tarea si tiene dirección. */
export function tasksHtml(tasks: BoardTask[]): string {
  const items = tasks.map((task) => {
    const ref = escapeHtml(refOf(task));
    const link = task.url ? `<a href="${escapeHtml(task.url)}">${ref}</a>` : ref;
    const head = escapeHtml(`${task.type || 'task'} ${task.status}`);
    return `<li><b>${head}</b> (${link}): ${escapeHtml(task.title)} (${task.progress}%)</li>`;
  });
  return `<ul>${items.join('')}</ul>`;
}
