/** Lectura del formato de Jupyter (`.ipynb`, JSON): celdas y resultados, listos para pintarse. */

export type NotebookOutput =
  | { type: 'text'; text: string; stream?: 'stdout' | 'stderr' }
  | { type: 'error'; text: string }
  | { type: 'image'; src: string }
  | { type: 'html' | 'markdown'; text: string }
  /** Solo se puede ver en Jupyter (widgets, gráficos interactivos sin copia en imagen). */
  | { type: 'unsupported'; mime: string };

export interface NotebookCell {
  type: 'markdown' | 'code' | 'raw';
  source: string;
  /** Orden en que se ejecutó; `null` si no se ha ejecutado. */
  count: number | null;
  outputs: NotebookOutput[];
  /** Imágenes pegadas en la celda, por nombre (`attachment:foto.png`), como `data:`. */
  attachments: Record<string, string>;
}

export interface Notebook {
  language: string;
  cells: NotebookCell[];
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : []);

/** Los textos vienen enteros o en una lista de líneas. */
function multiline(value: unknown): string {
  if (typeof value === 'string') return value;
  return Array.isArray(value) ? value.filter((line) => typeof line === 'string').join('') : '';
}

const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

function imageSrc(data: Json): string | null {
  const mime = IMAGE_MIMES.find((m) => data[m]);
  if (mime) return `data:${mime};base64,${multiline(data[mime]).replace(/\s+/g, '')}`;
  // Como imagen, un SVG no puede ejecutar nada ni pedir archivos de fuera
  const svg = multiline(data['image/svg+xml']);
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
}

/** La versión más fiel de un resultado que se puede pintar sin ejecutar código. */
function richOutput(data: Json): NotebookOutput | null {
  const src = imageSrc(data);
  if (src) return { type: 'image', src };
  const text = multiline(data['text/plain']);
  const html = multiline(data['text/html']);
  // Un gráfico interactivo es un HTML con su programa: saneado quedaría vacío
  if (html && !/<script/i.test(html)) return { type: 'html', text: html };
  const markdown = multiline(data['text/markdown']);
  if (markdown) return { type: 'markdown', text: markdown };
  const interactive = html ? 'text/html' : Object.keys(data).find((m) => /^application\/vnd\./.test(m));
  if (interactive) return { type: 'unsupported', mime: interactive };
  const plain = text || multiline(data['text/latex']);
  if (plain) return { type: 'text', text: plain };
  const other = Object.keys(data)[0];
  return other ? { type: 'unsupported', mime: other } : null;
}

/** nbformat 3 guardaba cada formato con un nombre corto en el propio resultado. */
const OLD_KEYS: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  html: 'text/html',
  latex: 'text/latex',
  text: 'text/plain',
};

function parseOutput(output: Json): NotebookOutput | null {
  switch (output.output_type) {
    case 'stream': {
      const stream = (output.name ?? output.stream) === 'stderr' ? 'stderr' : 'stdout';
      return { type: 'text', text: multiline(output.text), stream };
    }
    case 'error':
    case 'pyerr': {
      const trace = Array.isArray(output.traceback) ? output.traceback.filter((l) => typeof l === 'string').join('\n') : '';
      return { type: 'error', text: trace || `${output.ename ?? 'Error'}: ${output.evalue ?? ''}` };
    }
    default: {
      if (isObject(output.data)) return richOutput(output.data);
      const data = Object.fromEntries(Object.entries(OLD_KEYS).flatMap(([old, mime]) => (output[old] ? [[mime, output[old]]] : [])));
      return richOutput(data);
    }
  }
}

function parseCell(cell: Json): NotebookCell {
  const heading = cell.cell_type === 'heading'; // nbformat 3
  const source = multiline(cell.source ?? cell.input);
  const count = cell.execution_count ?? cell.prompt_number;
  const outputs: NotebookOutput[] = [];
  for (const raw of objects(cell.outputs)) {
    const output = parseOutput(raw);
    const last = outputs.at(-1);
    // Lo que se escribió en varias veces en la misma salida se lee seguido
    if (output?.type === 'text' && output.stream && last?.type === 'text' && last.stream === output.stream) last.text += output.text;
    else if (output) outputs.push(output);
  }
  const attachments: Record<string, string> = {};
  if (isObject(cell.attachments)) {
    for (const [name, data] of Object.entries(cell.attachments)) {
      const src = isObject(data) ? imageSrc(data) : null;
      if (src) attachments[name] = src;
    }
  }
  return {
    type: heading || cell.cell_type === 'markdown' ? 'markdown' : cell.cell_type === 'code' ? 'code' : 'raw',
    source: heading ? `${'#'.repeat(Number(cell.level) || 1)} ${source}` : source,
    count: typeof count === 'number' ? count : null,
    outputs,
    attachments,
  };
}

/** Lanza un error si el texto no es un cuaderno. */
export function parseNotebook(text: string): Notebook {
  const root: unknown = JSON.parse(text);
  if (!isObject(root)) throw new Error('not a notebook');
  const cells = Array.isArray(root.cells)
    ? objects(root.cells)
    : Array.isArray(root.worksheets)
      ? objects(root.worksheets).flatMap((sheet) => objects(sheet.cells))
      : null;
  if (!cells) throw new Error('not a notebook');
  const metadata = isObject(root.metadata) ? root.metadata : {};
  const info = isObject(metadata.language_info) ? metadata.language_info : {};
  const kernel = isObject(metadata.kernelspec) ? metadata.kernelspec : {};
  return {
    language: String(info.name ?? kernel.language ?? cells.find((c) => c.language)?.language ?? 'python').toLowerCase(),
    cells: cells.map(parseCell),
  };
}
