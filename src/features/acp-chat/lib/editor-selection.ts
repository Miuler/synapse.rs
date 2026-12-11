import { EditorView } from '@codemirror/view';

export interface CapturedSelection {
  text: string;
  /** Líneas 1-based; 0 si la selección viene de la vista de lectura y no hay líneas. */
  startLine: number;
  endLine: number;
}

function editorSelection(dom: Element | null | undefined): CapturedSelection | null {
  const view = dom ? EditorView.findFromDOM(dom as HTMLElement) : null;
  if (!view) return null;
  const sel = view.state.selection.main;
  if (sel.empty) return null;
  const doc = view.state.doc;
  return {
    text: doc.sliceString(sel.from, sel.to),
    startLine: doc.lineAt(sel.from).number,
    endLine: doc.lineAt(sel.to).number,
  };
}

/** Selección actual (campo de texto, editor CodeMirror o texto renderizado). */
export function captureSelection(): CapturedSelection | null {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    const { selectionStart: start, selectionEnd: end } = active;
    if (start != null && end != null && start !== end) {
      const text = active.value.slice(start, end);
      if (text.trim()) return { text, startLine: 0, endLine: 0 };
    }
  }
  const focusedEditor = editorSelection(active?.closest('.cm-editor'));
  if (focusedEditor) return focusedEditor;

  const text = window.getSelection()?.toString() ?? '';
  if (text.trim()) return { text, startLine: 0, endLine: 0 };

  return editorSelection(document.querySelector('.tab-pane:not(.hidden) .cm-editor'));
}
