// Lectura de un modelo de Archi (`.archimate`): sus vistas, con cada figura y conexión ya en
// coordenadas del diagrama

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ArchiNode extends Box {
  id: string;
  /** Tipo de ArchiMate (`BusinessActor`…); las notas, grupos y referencias a vistas son `Label`. */
  type: string;
  name: string;
  /** `#rrggbb` elegido en Archi. */
  fill?: string;
  container: boolean;
}
export interface ArchiConnection {
  id: string;
  /** Tipo de la relación sin `Relationship`; `Line` si no es una relación. */
  type: string;
  name: string;
  source: string;
  target: string;
  points: { x: number; y: number }[];
  accessType?: string;
  isDirected?: boolean;
  modifier?: string;
}
export interface ArchiView {
  id: string;
  name: string;
  /** Carpetas que la contienen. */
  folder: string;
  nodes: ArchiNode[];
  connections: ArchiConnection[];
}

type Point = { x: number; y: number };

const children = (node: Element, tag: string) => [...node.children].filter((child) => child.tagName === tag);
const attr = (node: Element | undefined, name: string) => node?.getAttribute(name) ?? '';
const kind = (node: Element | undefined) => (node?.getAttribute('xsi:type') ?? '').replace('archimate:', '');
/** Los atributos numéricos que Archi omite valen cero. */
const number = (node: Element | undefined, name: string) => Number(attr(node, name)) || 0;

const center = (box: Box): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** Donde la recta del centro de `box` hacia `toward` corta su borde. */
export function border(box: Box, toward: Point): Point {
  const from = center(box);
  const [dx, dy] = [toward.x - from.x, toward.y - from.y];
  if (!dx && !dy) return from;
  const scale = Math.min(box.w / 2 / Math.abs(dx || 1e-9), box.h / 2 / Math.abs(dy || 1e-9), 1);
  return { x: Math.round(from.x + dx * scale), y: Math.round(from.y + dy * scale) };
}

export function parseArchi(xml: string): ArchiView[] {
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  if (root.tagName !== 'archimate:model') throw new Error('not an ArchiMate model');

  const elements = new Map<string, Element>();
  const diagrams: { node: Element; folder: string }[] = [];
  (function walk(node: Element, path: string[]) {
    for (const child of node.children) {
      if (child.tagName === 'folder') walk(child, [...path, attr(child, 'name')]);
      else if (child.tagName === 'element') {
        elements.set(attr(child, 'id'), child);
        if (kind(child).endsWith('DiagramModel') || kind(child) === 'SketchModel') diagrams.push({ node: child, folder: path.join(' / ') });
      }
    }
  })(root, []);

  return diagrams.map(({ node, folder }) => {
    const nodes: ArchiNode[] = [];
    const pending: Element[] = [];
    (function walk(parent: Element, x: number, y: number) {
      for (const child of children(parent, 'child')) {
        const bounds = children(child, 'bounds')[0];
        const concept = elements.get(attr(child, 'archimateElement'));
        const inner = children(child, 'child').length > 0;
        const box = {
          x: x + number(bounds, 'x'),
          y: y + number(bounds, 'y'),
          // -1 o ausente es el tamaño por defecto de Archi
          w: number(bounds, 'width') > 0 ? number(bounds, 'width') : 120,
          h: number(bounds, 'height') > 0 ? number(bounds, 'height') : 55,
        };
        let type = kind(concept);
        if (type === 'Junction') type = attr(concept, 'type') === 'or' ? 'OrJunction' : 'AndJunction';
        const referenced = elements.get(attr(child, 'model'));
        nodes.push({
          ...box,
          id: attr(child, 'id'),
          type: concept ? type : 'Label',
          name: concept
            ? attr(concept, 'name')
            : (children(child, 'content')[0]?.textContent ?? '') || attr(child, 'name') || attr(referenced, 'name'),
          ...(attr(child, 'fillColor') && { fill: attr(child, 'fillColor') }),
          container: inner,
        });
        pending.push(...children(child, 'sourceConnection'));
        walk(child, box.x, box.y);
      }
    })(node, 0, 0);

    const boxes = new Map(nodes.map((n) => [n.id, n]));
    const connections = pending.flatMap((connection): ArchiConnection[] => {
      const source = boxes.get(attr(connection, 'source'));
      const target = boxes.get(attr(connection, 'target'));
      // Las que apuntan a otra conexión no se dibujan
      if (!source || !target) return [];
      const relation = elements.get(attr(connection, 'archimateRelationship'));
      // Los codos de Archi son desplazamientos desde el centro del origen
      const bends = children(connection, 'bendpoint').map((bend) => ({
        x: center(source).x + number(bend, 'startX'),
        y: center(source).y + number(bend, 'startY'),
      }));
      const access = attr(relation, 'accessType');
      return [
        {
          id: attr(connection, 'id'),
          type: relation ? kind(relation).replace('Relationship', '') : 'Line',
          name: attr(relation, 'name') || attr(connection, 'name'),
          source: source.id,
          target: target.id,
          points: [border(source, bends[0] ?? center(target)), ...bends, border(target, bends.at(-1) ?? center(source))],
          // Archi omite el 0, que es escritura
          ...(relation && kind(relation) === 'AccessRelationship' && { accessType: ['Write', 'Read', 'None', 'ReadWrite'][Number(access) || 0] }),
          ...(attr(relation, 'directed') === 'true' && { isDirected: true }),
          ...(attr(relation, 'strength') && { modifier: attr(relation, 'strength') }),
        },
      ];
    });
    return { id: attr(node, 'id'), name: attr(node, 'name'), folder, nodes, connections };
  });
}
