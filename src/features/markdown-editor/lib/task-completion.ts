// Las tareas de los tableros como destinos de `[[…]]`: se buscan por número o título y se escriben
// con su tablero (`Tablero.board/ado-1`), que es lo que permite pintarlas.
import type { ReferencedBoard } from '@entities/board';

export interface LinkedBoard {
  /** Cómo se nombra en un enlace: `Tablero.board` o, si hay varios, con sus carpetas. */
  ref: string;
  tasks: ReferencedBoard['tasks'];
  /** Etiquetas de sus columnas. */
  columns?: string[];
}

export interface TaskOption {
  target: string;
  label: string;
  detail: string;
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Las formas de nombrar un tablero, de la más corta a la ruta entera. */
export function boardNames(path: string): string[] {
  const parts = path.replace(/\.md$/i, '').split('/');
  return parts.map((_, i) => parts.slice(parts.length - 1 - i).join('/'));
}

/**
 * Lo escrito tras `[[`: `#texto` busca en todas las tareas, `Tablero.board/texto` en las de ese
 * tablero y el texto suelto, también en todas.
 */
export function taskOptions(boards: LinkedBoard[], query: string, limit = 50): TaskOption[] {
  const scoped = query.match(/^(.*\.board)\/(.*)$/i);
  const words = plain(scoped ? scoped[2] : query.replace(/^#/, '')).split(/\s+/).filter(Boolean);
  const options: TaskOption[] = [];
  for (const board of boards) {
    if (scoped && !boardNames(board.ref).some((name) => plain(name) === plain(scoped[1]))) continue;
    for (const task of board.tasks) {
      const key = task.key || task.id;
      const text = plain(`${task.id} ${key} ${task.title}`);
      if (!words.every((word) => text.includes(word))) continue;
      options.push({ target: `${board.ref}/${task.id}`, label: `${key} · ${task.title}`, detail: board.ref });
      if (options.length === limit) return options;
    }
  }
  return options;
}
