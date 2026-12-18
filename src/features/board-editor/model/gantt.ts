// Qué días ocupa cada tarea en el Gantt y qué cambia al arrastrarla
import { parse as parseYaml } from 'yaml';
import type { BoardTask } from './board.svelte';

const DAY = 86_400_000;
/** Tope de días que se recorren al contar laborables, por si todo el calendario estuviera oculto. */
const MAX_WALK = 366 * 20;

/** Lo que el calendario oculta: fines de semana y feriados, solo si el tablero lo pide. */
export interface GanttCalendar {
  hideWeekends: boolean;
  /** Feriados generales de la app (AAAA-MM-DD). */
  holidays: readonly string[];
}
export const NO_CALENDAR: GanttCalendar = { hideWeekends: false, holidays: [] };

export const diffDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
export const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * DAY).toISOString().slice(0, 10);

/** Un día que no cuenta: fin de semana o feriado, y solo si el calendario oculta. */
export function isOff(iso: string, cal: GanttCalendar): boolean {
  if (!cal.hideWeekends) return false;
  const weekday = new Date(iso).getUTCDay();
  return weekday === 0 || weekday === 6 || cal.holidays.includes(iso);
}

/** La fecha a `n` días laborables de `iso` (hacia atrás si `n` es negativo). Sin calendario, días corridos. */
export function stepDays(iso: string, n: number, cal: GanttCalendar): string {
  if (!cal.hideWeekends) return addDays(iso, n);
  const step = n < 0 ? -1 : 1;
  let day = iso;
  let left = Math.abs(n);
  for (let guard = 0; left > 0 && guard < MAX_WALK; guard++) {
    day = addDays(day, step);
    if (!isOff(day, cal)) left--;
  }
  return day;
}

/** Columnas del eje (días que se ven) desde `from` hasta `iso` sin incluirlo. */
export function colOf(iso: string, from: string, cal: GanttCalendar): number {
  let count = 0;
  for (let day = from; day < iso; day = addDays(day, 1)) if (!isOff(day, cal)) count++;
  return count;
}

/** Días laborables entre dos fechas, ambas incluidas. */
export function workdaysBetween(from: string, to: string, cal: GanttCalendar): number {
  if (!cal.hideWeekends) return diffDays(from, to) + 1;
  let count = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) if (!isOff(day, cal)) count++;
  return count;
}

/**
 * Con vencimiento, de su inicio a ese día; vencida antes de empezar (un inicio de relleno), solo ese
 * día. Sin vencimiento, lo que dure en días laborables si el calendario oculta.
 */
export function barOf({ start, duration, dueDate }: BoardTask, cal: GanttCalendar = NO_CALENDAR): { start: string; days: number } {
  if (!dueDate) return { start, days: diffDays(start, stepDays(start, Math.max(1, duration) - 1, cal)) + 1 };
  const days = diffDays(start, dueDate) + 1;
  return days > 0 ? { start, days } : { start: dueDate, days: 1 };
}

/** Lo que cambia al mover la barra `delta` columnas (días visibles): el vencimiento va con ella. */
export function moveBar({ start, dueDate }: BoardTask, delta: number, cal: GanttCalendar = NO_CALENDAR): Partial<BoardTask> {
  if (!delta) return {};
  if (!dueDate) return { start: stepDays(start, delta, cal) };
  const due = stepDays(dueDate, delta, cal);
  // La barra de una vencida antes de empezar es su vencimiento: el inicio no se toca
  return dueDate < start ? { dueDate: due } : { start: stepDays(start, delta, cal), dueDate: due };
}

/** Lo que cambia al alargar o acortar la barra `delta` columnas por su final; nunca queda antes de su inicio. */
export function resizeBar(task: BoardTask, delta: number, cal: GanttCalendar = NO_CALENDAR): Partial<BoardTask> {
  if (!delta) return {};
  const bar = barOf(task, cal);
  const end = addDays(bar.start, bar.days - 1);
  const newEnd = stepDays(end, delta, cal) < bar.start ? bar.start : stepDays(end, delta, cal);
  if (newEnd === end) return {};
  return task.dueDate ? { dueDate: newEnd } : { duration: Math.max(1, workdaysBetween(bar.start, newEnd, cal)) };
}

/** Ajustes del Gantt que guarda el tablero en su frontmatter. */
export interface GanttSettings {
  /** Oculta fines de semana y feriados en el eje (por defecto no). */
  hideWeekends: boolean;
  /** Línea base: fechas de inicio y fin por tarea, como estaban al fijarla. */
  baseline?: Record<string, [string, string]>;
}

/** La clave `gantt` del frontmatter, con sus líneas sangradas. */
const GANTT_BLOCK = /^gantt:.*(?:\n[ \t]+.*)*(?:\n|$)/m;

export function readGantt(frontmatter: string | undefined): GanttSettings {
  const block = frontmatter?.match(GANTT_BLOCK)?.[0];
  const off: GanttSettings = { hideWeekends: false };
  if (!block) return off;
  try {
    const value = parseYaml(block).gantt ?? {};
    const baseline = value.baseline && typeof value.baseline === 'object' ? (value.baseline as GanttSettings['baseline']) : undefined;
    return { hideWeekends: value.hideWeekends === true, ...(baseline && { baseline }) };
  } catch {
    return off;
  }
}

/** El frontmatter con esos ajustes, escritos en una sola línea JSON (YAML válido); lo habitual no se escribe. */
export function writeGantt(frontmatter: string | undefined, settings: GanttSettings): string | undefined {
  const others = (frontmatter ?? '').replace(GANTT_BLOCK, '').trimEnd();
  const value: Record<string, unknown> = {};
  if (settings.hideWeekends) value.hideWeekends = true;
  if (settings.baseline && Object.keys(settings.baseline).length) value.baseline = settings.baseline;
  const line = Object.keys(value).length ? `gantt: ${JSON.stringify(value)}` : '';
  return [others, line].filter(Boolean).join('\n') || undefined;
}

/** Si el tablero oculta los fines de semana (por defecto no). */
export const readHideWeekends = (frontmatter: string | undefined) => readGantt(frontmatter).hideWeekends;

/** El frontmatter con ese ajuste, conservando la línea base. */
export const writeHideWeekends = (frontmatter: string | undefined, hideWeekends: boolean) =>
  writeGantt(frontmatter, { ...readGantt(frontmatter), hideWeekends });
