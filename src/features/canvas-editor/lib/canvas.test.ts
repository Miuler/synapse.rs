import { describe, expect, it } from 'bun:test';
import {
  addEdge,
  addNode,
  cssColor,
  drawableEdges,
  drawableNodes,
  facingSides,
  nodesInside,
  parseCanvas,
  patchNode,
  placeNodes,
  removeItems,
  serializeCanvas,
  type CanvasNode,
} from './canvas';
import { notePart } from './subpath';

const OBSIDIAN = `{
	"nodes":[
		{"id":"g","type":"group","x":-20,"y":-20,"width":400,"height":300,"label":"Ideas"},
		{"id":"a","type":"text","text":"# Hola\\nmundo","x":0,"y":0,"width":100,"height":50,"futuro":{"x":1}},
		{"id":"b","type":"widget","x":300,"y":400,"width":100,"height":50}
	],
	"edges":[
		{"id":"e","fromNode":"a","toNode":"b"},
		{"id":"suelta","fromNode":"a","toNode":"noexiste"}
	],
	"metadata":{"version":"1.0"}
}`;

const node = (id: string, x: number, y: number, width = 100, height = 50, type = 'text'): CanvasNode => ({ id, type, x, y, width, height });

describe('formato', () => {
  it('escribe lo mismo que leyó, sea cual sea su formato', () => {
    const value = JSON.parse(OBSIDIAN);
    for (const text of [
      OBSIDIAN,
      `${OBSIDIAN}\n`,
      OBSIDIAN.replace(/\n/g, '\r\n'),
      JSON.stringify(value),
      JSON.stringify(value, null, 2),
      `${JSON.stringify(value, null, '\t')}\n`,
      '{}',
    ]) {
      expect(serializeCanvas(parseCanvas(text), text)).toBe(text);
    }
  });

  it('un archivo vacío es un lienzo vacío; lo que no es un lienzo da error', () => {
    expect(parseCanvas(' \n')).toEqual({});
    for (const bad of ['{ cortado', '[]', 'null', '{"nodes":{}}', '{"edges":3}']) expect(() => parseCanvas(bad)).toThrow();
  });

  it('un cambio toca solo su línea y conserva lo desconocido', () => {
    const doc = placeNodes(parseCanvas(OBSIDIAN), new Map([['a', { x: 10.4, y: 20.6 }]]));
    const before = OBSIDIAN.split('\n');
    const after = serializeCanvas(doc, OBSIDIAN).split('\n');
    expect(after.filter((line, i) => line !== before[i])).toEqual([
      '\t\t{"id":"a","type":"text","text":"# Hola\\nmundo","x":10,"y":21,"width":100,"height":50,"futuro":{"x":1}},',
    ]);
  });
});

describe('cambios', () => {
  it('colocar donde ya estaba no cambia el documento', () => {
    const doc = parseCanvas(OBSIDIAN);
    expect(placeNodes(doc, new Map([['a', { x: 0.2, y: 0 }]]))).toBe(doc);
  });

  it('quitar un nodo quita sus conexiones', () => {
    const doc = removeItems(parseCanvas(OBSIDIAN), new Set(['b']), new Set());
    expect(doc.nodes!.map((n) => n.id)).toEqual(['g', 'a']);
    expect(doc.edges!.map((e) => e.id)).toEqual(['suelta']);
  });

  it('un grupo nuevo va debajo y un nodo nuevo encima', () => {
    let doc = addNode({}, node('a', 0, 0));
    doc = addNode(doc, node('b', 0, 0));
    doc = addNode(doc, node('g', 0, 0, 10, 10, 'group'));
    doc = addEdge(doc, { id: 'e', fromNode: 'a', toNode: 'b' });
    expect(doc.nodes!.map((n) => n.id)).toEqual(['g', 'a', 'b']);
    expect(doc.edges).toHaveLength(1);
  });

  it('`undefined` quita el campo', () => {
    const doc = patchNode({ nodes: [{ ...node('a', 0, 0), color: '1' }] }, 'a', { color: undefined });
    expect('color' in doc.nodes![0]).toBe(false);
  });
});

describe('dibujo', () => {
  it('omite lo que no se puede pintar y completa lo que falta', () => {
    const nodes = drawableNodes({ nodes: [null, { id: 'a' }, { id: 'a' }, { type: 'text' }] as never });
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ id: 'a', x: 0, y: 0 });
    expect(nodes[0].width).toBeGreaterThan(1);
    const doc = parseCanvas(OBSIDIAN);
    expect(drawableEdges(doc, drawableNodes(doc)).map((e) => e.edge.id)).toEqual(['e']);
  });

  it('elige los lados que quedan enfrentados', () => {
    const center = node('a', 0, 0);
    expect(facingSides(center, node('b', 300, 10))).toEqual(['right', 'left']);
    expect(facingSides(center, node('b', -300, 10))).toEqual(['left', 'right']);
    expect(facingSides(center, node('b', 10, 300))).toEqual(['bottom', 'top']);
    expect(facingSides(center, node('b', 10, -300))).toEqual(['top', 'bottom']);
  });

  it('un grupo contiene lo que cabe entero en él', () => {
    const group = node('g', 0, 0, 200, 200, 'group');
    expect(nodesInside([group, node('dentro', 10, 10), node('asoma', 150, 10)], group).map((n) => n.id)).toEqual(['dentro']);
  });

  it('solo admite los colores del formato', () => {
    expect(cssColor('1')).toStartWith('#');
    expect(cssColor('#FF0000')).toBe('#FF0000');
    for (const bad of ['7', 'red', '#ff', 'red;background:url(x)', 'constructor', undefined, 1]) expect(cssColor(bad)).toBeNull();
  });
});

describe('parte de una nota', () => {
  const note = '---\ntitle: x\n---\nintro\n\n# Uno\na\n\n## Dentro\nb\n\n```\n# no es título\n```\n\n# Dos\nun bloque ^abc\n';
  it('entera, por título o por bloque', () => {
    expect(notePart(note)).toStartWith('intro');
    expect(notePart(note, '#uno')).toBe('# Uno\na\n\n## Dentro\nb\n\n```\n# no es título\n```\n');
    expect(notePart(note, '#Uno#Dentro')).toStartWith('## Dentro');
    expect(notePart('uno\n\nun bloque ^abc\n\ntres', '#^abc')).toBe('un bloque');
    expect(notePart(note, '#noexiste')).toStartWith('intro');
  });
});
