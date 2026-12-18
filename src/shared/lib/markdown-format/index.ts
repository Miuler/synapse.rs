// Edición de Markdown para quien no conoce la sintaxis: funciones puras sobre el texto.
// Cada una devuelve un cambio único y la selección resultante; `applyFormat` lo aplica a CodeMirror.
import type { EditorView } from '@codemirror/view';

export interface FormatEdit {
  from: number;
  to: number;
  insert: string;
  /** Selección tras aplicar el cambio (posiciones del documento nuevo). */
  selFrom: number;
  selTo: number;
}

export type InlineMark = '**' | '*' | '~~' | '`' | '==';

/** Marca/desmarca el texto seleccionado con `mark` (negrita, cursiva, tachado, código, resaltado). */
export function toggleInline(doc: string, from: number, to: number, mark: InlineMark): FormatEdit {
  const n = mark.length;
  const sel = doc.slice(from, to);
  // Para `*` una pareja de `**` no cuenta: es negrita, no cursiva.
  const isMark = (start: number) => {
    if (doc.slice(start, start + n) !== mark) return false;
    if (mark !== '*') return true;
    return doc[start - 1] !== '*' && doc[start + 1] !== '*';
  };

  // Marcas justo fuera de la selección: se quitan
  if (from >= n && isMark(from - n) && isMark(to)) {
    return { from: from - n, to: to + n, insert: sel, selFrom: from - n, selTo: to - n };
  }
  // Marcas dentro de la selección: se quitan
  if (sel.length >= 2 * n && sel.startsWith(mark) && sel.endsWith(mark) && (mark !== '*' || (sel[1] !== '*' && sel[sel.length - 2] !== '*'))) {
    const inner = sel.slice(n, sel.length - n);
    return { from, to, insert: inner, selFrom: from, selTo: from + inner.length };
  }
  // Sin selección: se deja el cursor entre las marcas
  if (from === to) {
    return { from, to, insert: mark + mark, selFrom: from + n, selTo: from + n };
  }
  // Se respetan los espacios de los bordes para que `** hola **` no se rompa
  const lead = sel.length - sel.trimStart().length;
  const trail = sel.length - sel.trimEnd().length;
  const core = sel.slice(lead, sel.length - trail);
  if (!core) return { from, to, insert: sel, selFrom: from, selTo: to };
  const insert = sel.slice(0, lead) + mark + core + mark + sel.slice(sel.length - trail);
  return { from, to, insert, selFrom: from + lead + n, selTo: from + lead + n + core.length };
}

function lineBounds(doc: string, from: number, to: number) {
  const start = doc.lastIndexOf('\n', from - 1) + 1;
  // Una selección que termina justo al inicio de una línea no la incluye
  const end0 = to > from && doc[to - 1] === '\n' ? to - 1 : to;
  const nl = doc.indexOf('\n', end0);
  return { start, end: nl === -1 ? doc.length : nl };
}

/** Pone o quita el título de nivel `level` en las líneas tocadas; otro nivel se sustituye. */
export function toggleHeading(doc: string, from: number, to: number, level: 1 | 2 | 3): FormatEdit {
  const { start, end } = lineBounds(doc, from, to);
  const prefix = '#'.repeat(level) + ' ';
  const lines = doc.slice(start, end).split('\n');
  const allSame = lines.every((l) => l.startsWith(prefix));
  const out = lines.map((l) => {
    const bare = l.replace(/^#{1,6}[ \t]+/, '');
    return allSame ? bare : l.trim() === '' ? l : prefix + bare;
  });
  const insert = out.join('\n');
  return { from: start, to: end, insert, selFrom: start, selTo: start + insert.length };
}

/** Pone o quita la cita (`> `) en las líneas tocadas. */
export function toggleQuote(doc: string, from: number, to: number): FormatEdit {
  const { start, end } = lineBounds(doc, from, to);
  const lines = doc.slice(start, end).split('\n');
  const all = lines.every((l) => l.startsWith('>'));
  const out = lines.map((l) => (all ? l.replace(/^>[ \t]?/, '') : '> ' + l));
  const insert = out.join('\n');
  return { from: start, to: end, insert, selFrom: start, selTo: start + insert.length };
}

/** Convierte la selección en `[texto](url)` y deja `url` seleccionada para escribirla. */
export function makeLink(doc: string, from: number, to: number): FormatEdit {
  const text = doc.slice(from, to) || 'text';
  const insert = `[${text}](url)`;
  const urlFrom = from + text.length + 3;
  return { from, to, insert, selFrom: urlFrom, selTo: urlFrom + 3 };
}

/** Tabla Markdown de `rows` filas de datos (más la cabecera) y `cols` columnas. */
export function buildTable(rows: number, cols: number): string {
  const r = Math.max(1, Math.min(50, Math.floor(rows)));
  const c = Math.max(1, Math.min(20, Math.floor(cols)));
  const row = (cell: (i: number) => string) => '| ' + Array.from({ length: c }, (_, i) => cell(i)).join(' | ') + ' |';
  const lines = [row((i) => `Column ${i + 1}`), row(() => '---')];
  for (let k = 0; k < r; k++) lines.push(row(() => '   '));
  return lines.join('\n');
}

/** Inserta una tabla tras la línea del cursor, separada del texto por líneas en blanco. */
export function insertTable(doc: string, pos: number, rows: number, cols: number): FormatEdit {
  const table = buildTable(rows, cols);
  const nl = doc.indexOf('\n', pos);
  const lineEnd = nl === -1 ? doc.length : nl;
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1;
  const lineIsBlank = doc.slice(lineStart, lineEnd).trim() === '';
  // En una línea vacía se escribe ahí; en otra, debajo y con una línea en blanco de por medio
  const at = lineIsBlank ? lineStart : lineEnd;
  const before = lineIsBlank ? '' : '\n\n';
  const after = doc.slice(lineEnd, lineEnd + 2).startsWith('\n\n') || lineEnd === doc.length ? '' : '\n';
  const insert = before + table + (lineIsBlank && lineEnd === doc.length ? '' : after);
  const selFrom = at + before.length + 2;
  return { from: at, to: lineIsBlank ? lineEnd : at, insert, selFrom, selTo: selFrom + 'Column 1'.length };
}

/** Envuelve la selección en un bloque de código (valla de tres tildes); sin selección, deja el cursor dentro. */
export function insertCodeBlock(doc: string, from: number, to: number, lang = ''): FormatEdit {
  const sel = doc.slice(from, to);
  const before = from > 0 && doc[from - 1] !== '\n' ? '\n' : '';
  const after = to < doc.length && doc[to] !== '\n' ? '\n' : '';
  const open = '```' + lang + '\n';
  const body = sel && !sel.endsWith('\n') ? sel + '\n' : sel;
  const selFrom = from + before.length + open.length;
  return { from, to, insert: before + open + body + '```' + after, selFrom, selTo: selFrom + sel.length };
}

/** Pone o quita la casilla de tarea (`- [ ] `) en las líneas tocadas. */
export function toggleTaskList(doc: string, from: number, to: number): FormatEdit {
  const { start, end } = lineBounds(doc, from, to);
  const lines = doc.slice(start, end).split('\n');
  const task = /^(\s*)[-*+] \[[ xX]\] /;
  const all = lines.every((l) => task.test(l));
  const out = lines.map((l) => (all ? l.replace(task, '$1') : task.test(l) ? l : '- [ ] ' + l.replace(/^(\s*)[-*+] /, '$1')));
  const insert = out.join('\n');
  const caret = start + insert.length;
  return { from: start, to: end, insert, selFrom: lines.length === 1 ? caret : start, selTo: caret };
}

/** Línea separadora (`---`) debajo de la línea actual, con líneas en blanco alrededor. */
export function insertDivider(doc: string, pos: number): FormatEdit {
  const nl = doc.indexOf('\n', pos);
  const lineEnd = nl === -1 ? doc.length : nl;
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1;
  const blank = doc.slice(lineStart, lineEnd).trim() === '';
  const at = blank ? lineStart : lineEnd;
  const insert = (blank ? '' : '\n\n') + '---' + (lineEnd === doc.length ? '\n' : '\n');
  const caret = at + insert.length;
  return { from: at, to: blank ? lineEnd : at, insert, selFrom: caret, selTo: caret };
}

/** Escribe `text` en lugar de la selección y deja el cursor tras él. */
export function insertInline(from: number, to: number, text: string): FormatEdit {
  return { from, to, insert: text, selFrom: from + text.length, selTo: from + text.length };
}

/** Escribe un bloque de varias líneas debajo de la línea actual (o en ella si está vacía), con líneas en blanco alrededor. */
export function insertBlock(doc: string, pos: number, text: string): FormatEdit {
  const nl = doc.indexOf('\n', pos);
  const lineEnd = nl === -1 ? doc.length : nl;
  const lineStart = doc.lastIndexOf('\n', pos - 1) + 1;
  const blank = doc.slice(lineStart, lineEnd).trim() === '';
  const at = blank ? lineStart : lineEnd;
  const insert = (blank ? '' : '\n\n') + text + '\n';
  const caret = at + insert.length;
  return { from: at, to: blank ? lineEnd : at, insert, selFrom: caret, selTo: caret };
}

/**
 * Clic derecho del editor: si cae en una línea en blanco, coloca el cursor en ella y devuelve true
 * (el llamador abre su menú «Insertar»); sobre el texto devuelve false y sigue el menú nativo.
 */
export function placeCursorOnBlankLine(view: EditorView, event: MouseEvent): boolean {
  if (view.state.readOnly) return false;
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return false;
  const line = view.state.doc.lineAt(pos);
  if (line.text.trim() !== '') return false;
  event.preventDefault();
  view.dispatch({ selection: { anchor: line.to } });
  return true;
}

/** Aplica una edición a la vista de CodeMirror y devuelve el foco al editor. */
export function applyFormat(view: EditorView, edit: FormatEdit): void {
  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: { anchor: edit.selFrom, head: edit.selTo },
    scrollIntoView: true,
    userEvent: 'input.format',
  });
  view.focus();
}
