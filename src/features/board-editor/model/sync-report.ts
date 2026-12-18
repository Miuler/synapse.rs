// El detalle que la campana de notificaciones guarda de un «Traer» o un «Enviar»: qué tareas, y qué cambió.
import { t } from '@shared/lib/i18n';
import type { BoardColumn, BoardDocument, BoardTask } from './board.svelte';
import type { PushChange } from './issue-sync';

/** Líneas que se guardan como máximo; el resto se cuenta. */
const MAX_LINES = 30;

const cap = (lines: string[]) =>
  lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), t('issues.notify.more', { count: lines.length - MAX_LINES })] : lines;

const label = (task: Pick<BoardTask, 'key' | 'title'>, id?: string) => `${task.key ?? id ?? ''} ${task.title}`.trim();

/** Los campos que «Traer» puede cambiar en una tarea, con su etiqueta. */
type Key = Parameters<typeof t>[0];
const PULLED: [keyof BoardTask, Key][] = [
  ['title', 'board.columns.task'],
  ['status', 'board.columns.status'],
  ['type', 'board.type'],
  ['assignee', 'board.assignee'],
  ['priority', 'board.priority'],
  ['iteration', 'board.iteration'],
  ['dueDate', 'board.dueDate'],
  ['estimate', 'board.estimate'],
];

/** Qué tareas llegaron o cambiaron entre dos estados del tablero, una línea por tarea. */
export function pullReport(before: BoardDocument, after: BoardDocument): string[] {
  const old = new Map(before.tasks.map((task) => [task.id, task]));
  const status = (columns: BoardColumn[], id: unknown) => columns.find((c) => c.id === id)?.label ?? String(id ?? '');
  const lines: string[] = [];
  for (const task of after.tasks) {
    const prev = old.get(task.id);
    if (!prev) {
      lines.push(`+ ${label(task)}`);
      continue;
    }
    const changes = PULLED.flatMap(([field, name]) => {
      if ((prev[field] ?? '') === (task[field] ?? '')) return [];
      if (field === 'title') return [`${t(name)}: ${prev.title} → ${task.title}`];
      const show = (doc: BoardDocument, value: unknown) => (field === 'status' ? status(doc.columns, value) : String(value ?? '—'));
      return [`${t(name)}: ${show(before, prev[field])} → ${show(after, task[field])}`];
    });
    if (changes.length) lines.push(`~ ${label(task)} (${changes.join('; ')})`);
  }
  return cap(lines);
}

/** Qué se envió al proveedor: una línea por tarea actualizada, con los campos tocados. */
export function pushReport(
  doc: BoardDocument,
  changes: PushChange[],
  failed: Set<string>,
  created: string[],
): string[] {
  const lines: string[] = [];
  for (const change of changes) {
    if (failed.has(change.taskId)) continue;
    const fields = [
      change.title !== undefined && t('board.columns.task'),
      change.state !== undefined && t('board.columns.status'),
      change.type !== undefined && t('board.type'),
      change.assignee !== undefined && t('board.assignee'),
      change.startDate !== undefined && t('board.columns.start'),
      change.dueDate !== undefined && t('board.dueDate'),
      change.predecessors !== undefined && t('board.columns.dependsOn'),
      change.description && t('issues.notify.description'),
      change.comments.length > 0 && t('issues.notify.comments', { count: change.comments.length }),
      change.edits?.length && t('issues.notify.editedComments', { count: change.edits.length }),
    ].filter(Boolean);
    if (!fields.length) continue;
    const task = doc.tasks.find((candidate) => candidate.id === change.taskId);
    lines.push(`↑ ${change.item.key ?? change.item.id} ${task?.title ?? change.item.title} (${fields.join(', ')})`);
  }
  for (const id of created) {
    const task = doc.tasks.find((candidate) => candidate.id === id);
    const link = doc.source?.links?.[id];
    if (task) lines.push(`+ ${link?.id ?? ''} ${task.title} (${t('issues.notify.created')})`.replace('+  ', '+ '));
  }
  return cap(lines);
}
