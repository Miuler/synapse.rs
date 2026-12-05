/**
 * Historial de deshacer/rehacer (`Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y`) para `<textarea>` e `<input>`
 * de texto en toda la aplicación.
 *
 * En WebKitGTK (Linux) el deshacer nativo de los cuadros de texto es inexistente o se pierde tras
 * actualizaciones reactivas (`bind:value` de Svelte o inserciones programáticas como `@menciones`).
 * Este módulo mantiene una pila ligera por elemento (en un `WeakMap`) y emite `input` al restaurar
 * para que Svelte mantenga sincronizado el estado.
 */

export type TextControl = HTMLInputElement | HTMLTextAreaElement;

export interface TextSnapshot {
  value: string;
  start: number;
  end: number;
}

export type EditKind = 'insert' | 'delete' | 'other';

const GROUP_WINDOW_MS = 600;
const MAX_HISTORY_ENTRIES = 100;
const EDITABLE_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'tel']);

export function classifyInputType(inputType: string): EditKind {
  if (inputType === 'insertText' || inputType === 'insertCompositionText') return 'insert';
  if (
    inputType.startsWith('deleteContent') ||
    inputType.startsWith('deleteWord') ||
    inputType.startsWith('deleteSoftLine') ||
    inputType.startsWith('deleteHardLine')
  ) {
    return 'delete';
  }
  return 'other';
}

export class TextUndoStack {
  private entries: TextSnapshot[];
  private index = 0;
  private lastAt = 0;
  private lastKind: EditKind = 'other';

  constructor(
    initial: TextSnapshot,
    private readonly groupWindowMs = GROUP_WINDOW_MS,
    private readonly maxEntries = MAX_HISTORY_ENTRIES,
  ) {
    this.entries = [initial];
  }

  get current(): TextSnapshot {
    return this.entries[this.index];
  }

  /** Registra un cambio hecho por código (ej. autocompletado o limpieza) sin perder el estado previo. */
  syncExternal(snap: TextSnapshot): void {
    if (snap.value === this.entries[this.index].value) return;
    this.push(snap);
    this.lastKind = 'other';
    this.lastAt = 0;
  }

  /** Registra una edición del usuario, agrupando tecleo o borrado continuo en un solo paso. */
  record(next: TextSnapshot, kind: EditKind, now = Date.now()): void {
    const prev = this.entries[this.index];
    if (next.value === prev.value) return;

    const canCoalesce =
      this.index > 0 &&
      this.index === this.entries.length - 1 &&
      kind !== 'other' &&
      kind === this.lastKind &&
      now - this.lastAt <= this.groupWindowMs &&
      this.isContiguous(prev, next, kind);

    if (canCoalesce) {
      this.entries[this.index] = next;
    } else {
      this.push(next);
    }

    this.lastAt = now;
    this.lastKind = kind;
  }

  undo(live: TextSnapshot): TextSnapshot | null {
    if (live.value !== this.entries[this.index].value) {
      this.syncExternal(live);
    }
    if (this.index === 0) return null;
    this.index -= 1;
    this.lastKind = 'other';
    this.lastAt = 0;
    return this.entries[this.index];
  }

  redo(): TextSnapshot | null {
    if (this.index >= this.entries.length - 1) return null;
    this.index += 1;
    this.lastKind = 'other';
    this.lastAt = 0;
    return this.entries[this.index];
  }

  private push(snap: TextSnapshot): void {
    this.entries.length = this.index + 1;
    this.entries.push(snap);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    this.index = this.entries.length - 1;
  }

  private isContiguous(prev: TextSnapshot, next: TextSnapshot, kind: EditKind): boolean {
    if (kind === 'insert') {
      const delta = next.value.length - prev.value.length;
      return delta > 0 && next.start === prev.start + delta;
    }
    if (kind === 'delete') {
      const delta = prev.value.length - next.value.length;
      return delta > 0 && (next.start === prev.start - delta || next.start === prev.start);
    }
    return false;
  }
}

function isEditableTextControl(target: EventTarget | null): target is TextControl {
  if (target instanceof HTMLTextAreaElement) {
    return !target.readOnly && !target.disabled && !target.closest('.excalidraw');
  }
  if (target instanceof HTMLInputElement) {
    return (
      !target.readOnly &&
      !target.disabled &&
      EDITABLE_INPUT_TYPES.has(target.type) &&
      !target.closest('.excalidraw')
    );
  }
  return false;
}

function readSnapshot(el: TextControl): TextSnapshot {
  const len = el.value.length;
  return {
    value: el.value,
    start: el.selectionStart ?? len,
    end: el.selectionEnd ?? len,
  };
}

function applySnapshot(el: TextControl, snap: TextSnapshot): void {
  el.value = snap.value;
  try {
    el.setSelectionRange(snap.start, snap.end);
  } catch {
    /* Algunos tipos de <input> (como email) no admiten setSelectionRange */
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Instala el soporte global de `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` (y equivalentes `Cmd` en macOS)
 * sobre todos los `<textarea>` e `<input>` de texto del documento. Devuelve la función de limpieza.
 */
export function installTextUndo(root: Document = document): () => void {
  const histories = new WeakMap<TextControl, TextUndoStack>();
  let applying = false;

  const ensureStack = (el: TextControl): TextUndoStack => {
    let stack = histories.get(el);
    if (!stack) {
      stack = new TextUndoStack(readSnapshot(el));
      histories.set(el, stack);
    }
    return stack;
  };

  const onFocusIn = (e: FocusEvent) => {
    if (!isEditableTextControl(e.target)) return;
    const stack = histories.get(e.target);
    if (!stack) {
      histories.set(e.target, new TextUndoStack(readSnapshot(e.target)));
    } else {
      stack.syncExternal(readSnapshot(e.target));
    }
  };

  const onBeforeInput = (e: Event) => {
    if (applying || !isEditableTextControl(e.target)) return;
    const stack = ensureStack(e.target);
    stack.syncExternal(readSnapshot(e.target));
  };

  const onInput = (e: Event) => {
    if (applying || !isEditableTextControl(e.target)) return;
    const inputType = 'inputType' in e && typeof e.inputType === 'string' ? e.inputType : '';
    let stack = histories.get(e.target);
    if (!stack) {
      stack = new TextUndoStack({ value: '', start: 0, end: 0 });
      histories.set(e.target, stack);
    }
    stack.record(readSnapshot(e.target), classifyInputType(inputType));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || !isEditableTextControl(e.target)) return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;

    const key = e.key.toLowerCase();
    const isUndo = !e.shiftKey && key === 'z';
    const isRedo = (e.shiftKey && key === 'z') || (!e.shiftKey && key === 'y');
    if (!isUndo && !isRedo) return;

    e.preventDefault();
    const stack = ensureStack(e.target);
    const snap = isUndo ? stack.undo(readSnapshot(e.target)) : stack.redo();
    if (!snap) return;

    applying = true;
    try {
      applySnapshot(e.target, snap);
    } finally {
      applying = false;
    }
  };

  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('beforeinput', onBeforeInput);
  root.addEventListener('input', onInput);
  root.addEventListener('keydown', onKeyDown);

  return () => {
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('beforeinput', onBeforeInput);
    root.removeEventListener('input', onInput);
    root.removeEventListener('keydown', onKeyDown);
  };
}
