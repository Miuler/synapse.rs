/**
 * Lectura del formato de Jupyter (`.ipynb`, JSON). Las celdas las pinta jupyter-kit; aquí se dejan todas
 * en nbformat 4 y se decide cómo se ve cada resultado que la librería no cubre.
 */

export interface NotebookCell {
  cell_type: 'markdown' | 'code';
  source: string;
  execution_count: number | null;
  outputs: Json[];
  /** Imágenes pegadas en la celda (`attachment:foto.png`), por nombre y tipo. */
  attachments: Record<string, Record<string, string>>;
}

export interface Notebook {
  language: string;
  cells: NotebookCell[];
}

export type NotebookOutput =
  | { type: 'text'; text: string; stream?: 'stdout' | 'stderr' }
  | { type: 'error'; text: string }
  | { type: 'image'; src: string }
  | { type: 'markdown'; text: string }
  /** Tablas, HTML y fórmulas: los pinta jupyter-kit, pasando por el filtro de `render.ts`. */
  | { type: 'default' }
  /** Solo se puede ver en Jupyter (widgets, gráficos interactivos sin copia en imagen). */
  | { type: 'unsupported'; mime: string };

export type Json = Record<string, unknown>;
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
  // Como imagen, un SVG no puede ejecutar nada, aplicar estilos a la app ni pedir archivos de fuera
  const svg = multiline(data['image/svg+xml']);
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null;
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

/** La versión más fiel de un resultado que se puede mostrar sin ejecutar código. */
export function describeOutput(output: Json): NotebookOutput {
  if (output.output_type === 'stream') {
    return { type: 'text', text: multiline(output.text), stream: output.name === 'stderr' ? 'stderr' : 'stdout' };
  }
  if (output.output_type === 'error') {
    const trace = Array.isArray(output.traceback) ? output.traceback.filter((l) => typeof l === 'string').join('\n') : '';
    return { type: 'error', text: trace || `${output.ename ?? 'Error'}: ${output.evalue ?? ''}` };
  }
  const data = isObject(output.data) ? output.data : {};
  const src = imageSrc(data);
  if (src) return { type: 'image', src };
  const html = multiline(data['text/html']);
  // Un gráfico interactivo es un HTML con su programa: saneado quedaría vacío
  if (html && !/<script/i.test(html)) return { type: 'default' };
  if (data['text/latex']) return { type: 'default' };
  const markdown = multiline(data['text/markdown']);
  if (markdown) return { type: 'markdown', text: markdown };
  const interactive = html ? 'text/html' : Object.keys(data).find((m) => /^application\/vnd\./.test(m));
  if (interactive) return { type: 'unsupported', mime: interactive };
  const text = multiline(data['text/plain']);
  const other = Object.keys(data)[0];
  return text || !other ? { type: 'text', text } : { type: 'unsupported', mime: other };
}

function normalizeOutput(output: Json): Json {
  const { output_type } = output;
  if (output_type === 'pyerr') return { ...output, output_type: 'error' };
  if (output_type === 'stream') return { output_type, name: output.name ?? output.stream ?? 'stdout', text: multiline(output.text) };
  if (output_type === 'error') return output;
  const old = Object.entries(OLD_KEYS).flatMap(([key, mime]) => (output[key] ? [[mime, output[key]]] : []));
  return {
    output_type: output_type === 'pyout' ? 'execute_result' : output_type,
    data: isObject(output.data) ? output.data : Object.fromEntries(old),
    execution_count: output.execution_count ?? output.prompt_number,
  };
}

function normalizeCell(cell: Json): NotebookCell {
  const code = cell.cell_type === 'code';
  let source = multiline(cell.source ?? cell.input);
  if (cell.cell_type === 'heading') source = `${'#'.repeat(Number(cell.level) || 1)} ${source}`; // nbformat 3
  else if (!code && cell.cell_type !== 'markdown' && source) {
    // Celda sin formato: tal cual, en un bloque que su texto no pueda cerrar
    const fence = '`'.repeat(Math.max(3, ...[...source.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    source = `${fence}\n${source}\n${fence}`;
  }

  const outputs: Json[] = [];
  for (const output of objects(cell.outputs).map(normalizeOutput)) {
    const last = outputs.at(-1);
    // Lo que se escribió en varias veces en la misma salida se lee seguido
    if (output.output_type === 'stream' && last?.output_type === 'stream' && last.name === output.name) last.text = `${last.text}${output.text}`;
    else outputs.push(output);
  }

  const attachments: NotebookCell['attachments'] = {};
  for (const [name, data] of Object.entries(isObject(cell.attachments) ? cell.attachments : {})) {
    const mime = isObject(data) && IMAGE_MIMES.find((m) => data[m]);
    if (!mime) continue;
    const image = { [mime]: multiline((data as Json)[mime]).replace(/\s+/g, '') };
    attachments[name] = image;
    attachments[encodeURI(name)] = image;
  }

  const count = cell.execution_count ?? cell.prompt_number;
  return { cell_type: code ? 'code' : 'markdown', source, execution_count: typeof count === 'number' ? count : null, outputs, attachments };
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
  const language = String(info.name ?? kernel.language ?? cells.find((c) => c.language)?.language ?? 'python').toLowerCase();
  return { language: language === 'ipython' ? 'python' : language, cells: cells.map(normalizeCell) };
}

/**
 * El cuaderno nuevo con las celdas iguales del anterior: jupyter-kit conserva lo ya pintado de cada celda
 * que es el mismo objeto, y así recargar no mueve el desplazamiento.
 */
export function reuseCells(next: Notebook, previous: Notebook | null): Notebook {
  if (!previous || previous.language !== next.language) return next;
  const known = new Map<string, NotebookCell[]>();
  for (const cell of previous.cells) {
    const key = JSON.stringify(cell);
    known.set(key, [...(known.get(key) ?? []), cell]);
  }
  return { ...next, cells: next.cells.map((cell) => known.get(JSON.stringify(cell))?.shift() ?? cell) };
}
