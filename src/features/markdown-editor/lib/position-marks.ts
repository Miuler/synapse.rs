/**
 * Marcas de posición al estilo de Vim (`m{letra}` marca, `'{letra}` / `` `{letra} `` salta) para una nota abierta.
 * Viven mientras la pestaña está abierta: no se guardan.
 */

/** Posición marcada: línea del archivo (base 1) y columna (base 0) dentro de ella. */
export interface MarkPosition {
  line: number;
  ch: number;
}

export type MarkKeyResult =
  | { kind: 'pending' }
  | { kind: 'cancel' }
  | { kind: 'set'; letter: string }
  | { kind: 'jump'; letter: string; exact: boolean };

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);
const MARK_LETTER = /^[a-zA-Z]$/;

/** Lee las secuencias de teclas de las marcas: `m` + letra, `'` + letra, `` ` `` + letra. */
export class MarkKeyReader {
  private prefix: 'm' | "'" | '`' | null = null;

  get pending(): boolean {
    return this.prefix !== null;
  }

  reset() {
    this.prefix = null;
  }

  /** `null` si la tecla no es de una marca (que la atienda otro); si no, qué hacer con ella. */
  feed(key: string): MarkKeyResult | null {
    if (MODIFIER_KEYS.has(key)) return this.prefix ? { kind: 'pending' } : null;
    const prefix = this.prefix;
    if (!prefix) {
      if (key !== 'm' && key !== "'" && key !== '`') return null;
      this.prefix = key;
      return { kind: 'pending' };
    }
    this.prefix = null;
    if (!MARK_LETTER.test(key)) return { kind: 'cancel' };
    if (prefix === 'm') return { kind: 'set', letter: key };
    return { kind: 'jump', letter: key, exact: prefix === '`' };
  }
}

export class PositionMarks {
  private marks = new Map<string, MarkPosition>();

  set(letter: string, pos: MarkPosition) {
    this.marks.set(letter, { ...pos });
  }

  get(letter: string): MarkPosition | undefined {
    return this.marks.get(letter);
  }

  /** Recoloca las marcas tras un cambio del documento; `map` da la nueva posición de cada una. */
  remap(map: (pos: MarkPosition) => MarkPosition) {
    for (const [letter, pos] of this.marks) this.marks.set(letter, map(pos));
  }
}
