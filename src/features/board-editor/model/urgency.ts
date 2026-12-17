// Señales de urgencia de una tarea abierta: cuánto lleva sin avanzar y cómo está su vencimiento.
import { parse as parseYaml } from 'yaml';
import { t } from '@shared/lib/i18n';
import type { BoardTask } from './board.svelte';

/** Desde cuántos días sin avance se tiñe una tarea y desde cuántos el rojo ya no sube. */
export interface Aging {
  from: number;
  to: number;
}
export const DEFAULT_AGING: Aging = { from: 2, to: 5 };
/** Con cuántos días de margen se avisa de que una tarea va a vencer. */
const SOON_DAYS = 2;

/** La clave `aging` del frontmatter, con sus líneas sangradas. */
const AGING_BLOCK = /^aging:.*(?:\n[ \t]+.*)*(?:\n|$)/m;

export function readAging(frontmatter: string | undefined): Aging {
  const block = frontmatter?.match(AGING_BLOCK)?.[0];
  if (!block) return DEFAULT_AGING;
  try {
    const { from, to } = parseYaml(block).aging ?? {};
    return validAging(from, to) ?? DEFAULT_AGING;
  } catch {
    return DEFAULT_AGING;
  }
}

/** `null` si no son días con los que se pueda teñir. */
export function validAging(from: unknown, to: unknown): Aging | null {
  return Number.isInteger(from) && Number.isInteger(to) && (from as number) >= 0 && (to as number) > (from as number)
    ? { from: from as number, to: to as number }
    : null;
}

/** El frontmatter con esos días; con los habituales no hace falta escribirlos. */
export function writeAging(frontmatter: string | undefined, aging: Aging): string | undefined {
  const others = (frontmatter ?? '').replace(AGING_BLOCK, '').trimEnd();
  const usual = aging.from === DEFAULT_AGING.from && aging.to === DEFAULT_AGING.to;
  const line = usual ? '' : `aging: { from: ${aging.from}, to: ${aging.to} }`;
  return [others, line].filter(Boolean).join('\n') || undefined;
}

export interface Urgency {
  /** De 0 (avanzó hace poco) a 1 (atascada). */
  age: number;
  /** Días sin avance. */
  days: number;
  due: 'overdue' | 'soon' | 'none' | null;
  /** Días desde que venció o hasta que venza. */
  dueDays: number;
  /** La fecha de inicio es de relleno o no hay. */
  noStart: boolean;
}

/**
 * `null` en las cerradas. `withDue`: el tablero guarda fechas de vencimiento; en el formato de tabla
 * no las hay y marcar todas como «sin fecha» no diría nada.
 */
/**
 * Cuándo avanzó por última vez: el último cambio de estado o el último comentario de quien la tiene
 * asignada (uno ajeno preguntando por ella no es avance).
 */
function lastProgress(task: BoardTask): number {
  const own = task.comments.filter((c) => !c.author || c.author === task.assignee).map((c) => c.timestamp);
  const marks = [task.stateChangedAt, ...own].map((m) => Date.parse(m ?? '')).filter((m) => !Number.isNaN(m));
  return marks.length ? Math.max(...marks) : Date.parse(task.createdAt || task.start);
}

const daysSince = (at: number, now: number) => (Number.isNaN(at) ? 0 : Math.max(0, Math.floor((now - at) / 86_400_000)));

export function urgencyOf(
  task: BoardTask,
  withDue: boolean,
  { from, to }: Aging = DEFAULT_AGING,
  now = Date.now(),
): Urgency | null {
  if (task.status === 'done' || task.closedAt) return null;
  // Por hacer aún no ha empezado: esperar turno no es estar atascada
  const days = task.status === 'todo' ? 0 : daysSince(lastProgress(task), now);
  const age = Math.min(1, Math.max(0, (days - from) / (to - from)));
  // Vence al terminar su día, en la hora local
  let due: Urgency['due'] = withDue && !task.dueDate ? 'none' : null;
  let dueDays = 0;
  if (withDue && task.dueDate) {
    const d = new Date(now);
    const left = Math.round(
      (Date.parse(task.dueDate.slice(0, 10)) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000,
    );
    if (left < 0) due = 'overdue';
    else if (left <= SOON_DAYS) due = 'soon';
    dueDays = Math.abs(left);
  }
  const noStart = withDue && (!task.start || task.start === task.autoStart);
  return { age, days, due, dueDays, noStart };
}

export interface UrgencyTag {
  kind: 'overdue' | 'soon' | 'stuck' | 'undated';
  label: string;
}

/** Lo que se dice con palabras: vencimiento y atasco. */
export function urgencyTags(urgency: Urgency | null): UrgencyTag[] {
  if (!urgency) return [];
  const tags: UrgencyTag[] = [];
  const { due, dueDays, days, age } = urgency;
  if (due === 'overdue') tags.push({ kind: 'overdue', label: t('board.urgency.overdue', { days: dueDays }) });
  if (due === 'soon') {
    const label = dueDays ? t('board.urgency.soon', { days: dueDays }) : t('board.urgency.today');
    tags.push({ kind: 'soon', label });
  }
  if (age >= 1) tags.push({ kind: 'stuck', label: t('board.urgency.stuck', { days }) });
  if (urgency.noStart) tags.push({ kind: 'undated', label: t('board.urgency.noStart') });
  if (due === 'none') tags.push({ kind: 'undated', label: t('board.urgency.none') });
  return tags;
}

/** El porqué del color, para el que pase el puntero. */
export function urgencyTitle(urgency: Urgency | null): string | undefined {
  return urgencyTags(urgency).map((tag) => tag.label).join(' · ') || undefined;
}

/** Abierta y sin fecha de inicio o de fin: lo que falta completar para medirla. */
export function isUndated(task: BoardTask): boolean {
  const urgency = urgencyOf(task, true);
  return !!urgency && (urgency.noStart || urgency.due === 'none');
}
