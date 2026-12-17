// Búsqueda en cualquier dato de una tarea, sin distinguir mayúsculas ni tildes
import type { BoardTask } from './board.svelte';

export const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** No son datos que se vean: el avatar es una imagen en base64. */
const HIDDEN = new Set(['assigneeAvatar', 'incoming', 'remote']);

function values(value: unknown): string[] {
  if (typeof value === 'string' || typeof value === 'number') return [String(value)];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => (HIDDEN.has(key) ? [] : values(inner)));
}

/** Cada palabra de `query` tiene que estar en algún dato de la tarea o en `extra`. */
export function matchesSearch(task: BoardTask, query: string, extra: string[] = []): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = fold([...values(task), ...extra].join('\n'));
  return words.every((word) => text.includes(word));
}
