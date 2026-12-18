import type { BoardTask } from './board.svelte';

/** Campos por los que se agrupan las tareas en la tabla y en el Kanban. */
export type GroupBy = 'none' | 'status' | 'assignee' | 'type' | 'priority';

export interface TaskGroup {
  /** Vacío para las tareas sin valor en el campo. */
  key: string;
  label: string;
  tasks: BoardTask[];
}

export interface GroupLabels {
  unassigned: string;
  noType: string;
  noPriority: string;
  column: (id: string) => string;
}

function keyOf(task: BoardTask, by: Exclude<GroupBy, 'none'>, labels: GroupLabels): { key: string; label: string } {
  switch (by) {
    case 'status':
      return { key: task.status, label: labels.column(task.status) };
    case 'assignee':
      return task.assignee ? { key: task.assignee, label: task.assignee } : { key: '', label: labels.unassigned };
    case 'type':
      return task.type ? { key: task.type, label: task.type } : { key: '', label: labels.noType };
    case 'priority':
      return task.priority ? { key: task.priority, label: `P${task.priority}` } : { key: '', label: labels.noPriority };
  }
}

/**
 * Agrupa en el orden en que aparecen las tareas: el orden de la tabla o del tablero se conserva
 * dentro de cada grupo, y los grupos salen en el orden de su primera tarea.
 */
export function groupTasks(tasks: BoardTask[], by: GroupBy, labels: GroupLabels): TaskGroup[] {
  if (by === 'none') return [{ key: '', label: '', tasks }];
  const groups = new Map<string, TaskGroup>();
  for (const task of tasks) {
    const { key, label } = keyOf(task, by, labels);
    let group = groups.get(key);
    if (!group) {
      group = { key, label, tasks: [] };
      groups.set(key, group);
    }
    group.tasks.push(task);
  }
  return [...groups.values()];
}
