// Formato JSON Canvas 1.0 (https://jsoncanvas.org/spec/1.0/): leerlo, cambiarlo y volver a
// escribirlo. Lo que no se conoce (campos y tipos de otros programas) se conserva tal cual.

export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasNode extends Rect {
  id: string;
  /** `text`, `file`, `link`, `group` o el que ponga otro programa */
  type: string;
  color?: string;
  text?: string;
  file?: string;
  /** Título (`#Título`) o bloque (`#^id`) del archivo */
  subpath?: string;
  url?: string;
  label?: string;
  background?: string;
  backgroundStyle?: string;
  [extra: string]: unknown;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: Side;
  fromEnd?: 'none' | 'arrow';
  toNode: string;
  toSide?: Side;
  toEnd?: 'none' | 'arrow';
  color?: string;
  label?: string;
  [extra: string]: unknown;
}

/** El archivo entero. Los cambios devuelven otro documento: el anterior sirve para deshacer. */
export interface CanvasDoc {
  nodes?: CanvasNode[];
  edges?: CanvasEdge[];
  [extra: string]: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Lee el archivo; uno vacío es un lienzo vacío. Lanza un error si no es un lienzo. */
export function parseCanvas(text: string): CanvasDoc {
  if (!text.trim()) return {};
  const doc: unknown = JSON.parse(text);
  if (!isObject(doc)) throw new Error('not a JSON Canvas object');
  for (const key of ['nodes', 'edges']) {
    if (doc[key] !== undefined && !Array.isArray(doc[key])) throw new Error(`"${key}" is not an array`);
  }
  return doc as CanvasDoc;
}

/** Un elemento por línea y tabuladores, como lo escribe Obsidian. */
function onePerLine(doc: CanvasDoc): string {
  const fields = Object.entries(doc).map(([key, value]) => {
    const list = (key === 'nodes' || key === 'edges') && Array.isArray(value) && value.length > 0;
    const json = list ? `[\n${value.map((item) => `\t\t${JSON.stringify(item)}`).join(',\n')}\n\t]` : JSON.stringify(value);
    return `\t${JSON.stringify(key)}:${json}`;
  });
  return fields.length ? `{\n${fields.join(',\n')}\n}` : '{}';
}

/** Escribe el lienzo con el mismo formato que tenía `original`, para que Git solo vea lo que cambió. */
export function serializeCanvas(doc: CanvasDoc, original: string): string {
  const body = original.trim();
  const indent = /^\{\r?\n([ \t]+)"[^"]*":( ?)/.exec(body);
  let json: string;
  if (indent?.[2]) json = JSON.stringify(doc, null, indent[1]);
  else if (indent || body.length <= 2 || body.includes('\n')) json = onePerLine(doc);
  else json = JSON.stringify(doc);
  if (/\n\s*$/.test(original)) json += '\n';
  return original.includes('\r\n') ? json.replace(/\n/g, '\r\n') : json;
}

const number = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export const DEFAULT_SIZE = { width: 260, height: 120 };

/** Los nodos que se pueden pintar: con identificador único y con medidas, aunque al archivo le falten. */
export function drawableNodes(doc: CanvasDoc): CanvasNode[] {
  const seen = new Set<string>();
  return (doc.nodes ?? []).flatMap((node) => {
    if (!isObject(node) || typeof node.id !== 'string' || seen.has(node.id)) return [];
    seen.add(node.id);
    return [
      {
        ...node,
        x: number(node.x, 0),
        y: number(node.y, 0),
        width: Math.max(1, number(node.width, DEFAULT_SIZE.width)),
        height: Math.max(1, number(node.height, DEFAULT_SIZE.height)),
      },
    ];
  });
}

export interface DrawableEdge {
  edge: CanvasEdge;
  fromSide: Side;
  toSide: Side;
}

/** Las conexiones entre nodos que existen, con el lado por el que salen y entran si el archivo no lo dice. */
export function drawableEdges(doc: CanvasDoc, nodes: CanvasNode[]): DrawableEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  return (doc.edges ?? []).flatMap((edge) => {
    if (!isObject(edge) || typeof edge.id !== 'string' || seen.has(edge.id)) return [];
    const from = byId.get(edge.fromNode);
    const to = byId.get(edge.toNode);
    if (!from || !to) return [];
    seen.add(edge.id);
    const [fromSide, toSide] = facingSides(from, to);
    return [
      {
        edge,
        fromSide: SIDES.includes(edge.fromSide as Side) ? edge.fromSide! : fromSide,
        toSide: SIDES.includes(edge.toSide as Side) ? edge.toSide! : toSide,
      },
    ];
  });
}

/** Los lados de dos nodos que quedan uno frente al otro. */
export function facingSides(from: Rect, to: Rect): [Side, Side] {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  // El hueco entre los bordes, no la distancia entre centros: los nodos suelen ser anchos
  const gapX = Math.abs(dx) - (from.width + to.width) / 2;
  const gapY = Math.abs(dy) - (from.height + to.height) / 2;
  if (gapX >= gapY) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

/** Identificador nuevo, con la forma que usa Obsidian. */
export function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Cambia campos de un nodo o una conexión; `undefined` quita el campo. */
function patchItem<T extends { id: string }>(items: T[] | undefined, id: string, patch: Partial<T>): T[] | undefined {
  return items?.map((item) => {
    if (item?.id !== id) return item;
    const next: Record<string, unknown> = { ...item, ...patch };
    for (const key of Object.keys(patch)) if (next[key] === undefined) delete next[key];
    return next as T;
  });
}

export const patchNode = (doc: CanvasDoc, id: string, patch: Partial<CanvasNode>): CanvasDoc => ({
  ...doc,
  nodes: patchItem(doc.nodes, id, patch),
});

export const patchEdge = (doc: CanvasDoc, id: string, patch: Partial<CanvasEdge>): CanvasDoc => ({
  ...doc,
  edges: patchItem(doc.edges, id, patch),
});

/** Coloca nodos (y los redimensiona); el formato solo admite enteros. Devuelve `doc` si nada cambió. */
export function placeNodes(doc: CanvasDoc, places: Map<string, Partial<Rect>>): CanvasDoc {
  let changed = false;
  const nodes = doc.nodes?.map((node) => {
    const place = places.get(node?.id);
    if (!place) return node;
    const rounded = Object.fromEntries(
      Object.entries(place).map(([key, value]) => [key, Math.round(value)]),
    ) as Partial<Rect>;
    if (Object.entries(rounded).every(([key, value]) => node[key] === value)) return node;
    changed = true;
    return { ...node, ...rounded };
  });
  return changed ? { ...doc, nodes } : doc;
}

/** Los grupos nuevos van debajo de todo: el orden de la lista es el de apilado. */
export function addNode(doc: CanvasDoc, node: CanvasNode): CanvasDoc {
  const nodes = doc.nodes ?? [];
  return { ...doc, nodes: node.type === 'group' ? [node, ...nodes] : [...nodes, node], edges: doc.edges ?? [] };
}

export const addEdge = (doc: CanvasDoc, edge: CanvasEdge): CanvasDoc => ({ ...doc, edges: [...(doc.edges ?? []), edge] });

/** Quita nodos y conexiones, y las conexiones que se quedan sin alguno de sus nodos. */
export function removeItems(doc: CanvasDoc, nodeIds: Set<string>, edgeIds: Set<string>): CanvasDoc {
  if (nodeIds.size === 0 && edgeIds.size === 0) return doc;
  return {
    ...doc,
    ...(doc.nodes && { nodes: doc.nodes.filter((n) => !nodeIds.has(n?.id)) }),
    ...(doc.edges && {
      edges: doc.edges.filter((e) => !edgeIds.has(e?.id) && !nodeIds.has(e?.fromNode) && !nodeIds.has(e?.toNode)),
    }),
  };
}

/** Los nodos que caben enteros en un grupo: el formato no los enlaza, se deduce de su posición. */
export function nodesInside(nodes: CanvasNode[], group: CanvasNode): CanvasNode[] {
  return nodes.filter(
    (n) =>
      n.id !== group.id &&
      n.x >= group.x &&
      n.y >= group.y &&
      n.x + n.width <= group.x + group.width &&
      n.y + n.height <= group.y + group.height,
  );
}

/** Los seis colores del formato, que deja a cada programa elegir el tono. */
export const PRESET_COLORS: Record<string, string> = {
  '1': '#e5484d',
  '2': '#e8833a',
  '3': '#d9a514',
  '4': '#3fa45b',
  '5': '#1fa3b5',
  '6': '#8f63d2',
};

/** Color CSS de un color del lienzo, o `null` si no tiene o no es válido. */
export function cssColor(color: unknown): string | null {
  if (typeof color !== 'string') return null;
  if (Object.hasOwn(PRESET_COLORS, color)) return PRESET_COLORS[color];
  return /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? color : null;
}
