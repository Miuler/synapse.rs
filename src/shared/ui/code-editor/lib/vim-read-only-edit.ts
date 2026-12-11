import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { getCM, Vim } from '@replit/codemirror-vim';

export interface VimReadOnlyState {
  insertMode?: boolean;
  visualMode?: boolean;
  expectLiteralNext?: boolean;
  inputState?: {
    keyBuffer?: string[];
    operator?: string | null;
  };
}

const NORMAL_INSERT_KEYS = new Set(['i', 'a', 'I', 'A', 'o', 'O', 's', 'S', 'C', 'R', '<Ins>']);
const VISUAL_INSERT_KEYS = new Set(['I', 'A', 'c', 's', 'C', 'S', 'R']);
const CHANGE_CANCEL_KEYS = new Set(['<Esc>', '<C-c>', '<C-[>', '<C-Esc>']);
const CHANGE_MOTIONS = new Set([
  'c', 'h', 'l', 'j', 'k', 'w', 'W', 'e', 'E', 'b', 'B',
  '0', '^', '$', '%', 'H', 'M', 'L', 'G', '{', '}', '(', ')',
  '+', '-', '_', '|', ';', ',',
  '<Left>', '<Right>', '<Up>', '<Down>', '<Home>', '<End>', '<Space>', '<BS>', '<CR>',
]);
const CHANGE_G_MOTIONS = new Set(['g', 'e', 'E', 'j', 'k', '$', '^', '0', '<Up>', '<Down>']);
const CHANGE_CHAR_PREFIXES = new Set(['i', 'a', 'f', 'F', 't', 'T', "'", '`', '[', ']']);

/** Indica si la tecla `key` en el estado actual de Vim pasa a modo inserción o reemplazo. */
export function willEnterVimInsertMode(vim: VimReadOnlyState, key: string): boolean {
  if (!key || vim.insertMode) return false;

  const rawBuffer = (vim.inputState?.keyBuffer ?? []).join('');
  if (/^[1-9]\d*$/.test(rawBuffer + key)) return false;

  const prefix = rawBuffer.replace(/^[1-9]\d*/, '');

  if (vim.visualMode) {
    return prefix === '' && !vim.expectLiteralNext && VISUAL_INSERT_KEYS.has(key);
  }

  const operator = vim.inputState?.operator;
  if (!operator) {
    if (vim.expectLiteralNext) return false;
    if (prefix === '') return NORMAL_INSERT_KEYS.has(key);
    if (prefix === 'g') return key === 'i' || key === 'I';
    return false;
  }

  if (operator === 'change') {
    if (CHANGE_CANCEL_KEYS.has(key)) return false;
    if (prefix === '') return CHANGE_MOTIONS.has(key);
    if (prefix === 'g') return CHANGE_G_MOTIONS.has(key);
    if (CHANGE_CHAR_PREFIXES.has(prefix)) {
      if ((prefix === '[' || prefix === ']') && key === 'p') return false;
      return key.length === 1;
    }
  }

  return false;
}

/** Al volver a solo lectura, saca a Vim del modo inserción para que el visor quede en modo normal. */
export function exitVimInsertIfActive(view: EditorView): void {
  const cm = getCM(view);
  if (cm?.state.vim?.insertMode) Vim.exitInsertMode(cm as Parameters<typeof Vim.exitInsertMode>[0]);
}

/**
 * Permite que un visor CodeMirror en solo lectura con modo Vim pase a edición al usar
 * un comando de Vim que entra en modo inserción o reemplazo (`i`, `a`, `I`, `A`, `o`, `O`, `s`, `S`, `C`, `R`, `c`…).
 */
export function vimReadOnlyEditExtension(options: {
  compartment: Compartment;
  requestEdit: () => void;
  canEdit: () => boolean;
}): Extension {
  return EditorView.domEventObservers({
    keydown(event, view) {
      if (!view.state.readOnly || !options.canEdit()) return;
      if (event.isComposing || event.key === 'Dead' || event.key === 'Process' || event.key === 'Unidentified') return;
      const cm = getCM(view);
      const vim = cm?.state.vim;
      if (!vim || vim.insertMode || cm?.state.dialog) return;

      const key = Vim.vimKeyFromEvent(event, vim);
      if (!key || !willEnterVimInsertMode(vim, key)) return;

      // Desbloquea el editor antes de que el manejador de Vim procese la misma tecla.
      view.dispatch({ effects: options.compartment.reconfigure(EditorState.readOnly.of(false)) });
      options.requestEdit();
    },
  });
}
