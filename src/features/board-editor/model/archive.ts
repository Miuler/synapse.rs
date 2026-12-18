// Las tareas hechas hace tiempo se recogen en una sección colapsada al pie de la columna «Hecho».
import { parse as parseYaml } from 'yaml';
import type { BoardTask } from './board.svelte';

/** Días desde los que una tarea hecha pasa a la sección de antiguas; 0 la desactiva. */
export const DEFAULT_ARCHIVE_DAYS = 14;

const ARCHIVE_LINE = /^doneArchiveDays:.*(?:\n|$)/m;

export function readArchiveDays(frontmatter: string | undefined): number {
  const line = frontmatter?.match(ARCHIVE_LINE)?.[0];
  if (!line) return DEFAULT_ARCHIVE_DAYS;
  try {
    return validArchiveDays(parseYaml(line).doneArchiveDays) ?? DEFAULT_ARCHIVE_DAYS;
  } catch {
    return DEFAULT_ARCHIVE_DAYS;
  }
}

export function validArchiveDays(days: unknown): number | null {
  return Number.isInteger(days) && (days as number) >= 0 ? (days as number) : null;
}

export function writeArchiveDays(frontmatter: string | undefined, days: number): string | undefined {
  const others = (frontmatter ?? '').replace(ARCHIVE_LINE, '').trimEnd();
  const line = days === DEFAULT_ARCHIVE_DAYS ? '' : `doneArchiveDays: ${days}`;
  return [others, line].filter(Boolean).join('\n') || undefined;
}

/** Cuándo se cerró: el cierre, la resolución, el último cambio de estado o, si no, el fin previsto. */
function finishedAt(task: BoardTask): number | undefined {
  for (const iso of [task.closedAt, task.resolvedAt, task.stateChangedAt]) {
    const ms = iso ? Date.parse(iso) : NaN;
    if (!Number.isNaN(ms)) return ms;
  }
  const start = Date.parse(task.start);
  return Number.isNaN(start) ? undefined : start + Math.max(task.duration, 0) * 86_400_000;
}

/** Hecha hace más de `days` días. Sin fecha que lo diga, no se archiva. */
export function isOldDone(task: BoardTask, days: number, now = Date.now()): boolean {
  if (days <= 0 || task.status !== 'done') return false;
  const at = finishedAt(task);
  return at !== undefined && now - at > days * 86_400_000;
}
