import { describe, expect, it } from 'bun:test';
import { filterGraph, parseGraphQuery } from './graph-filter';
import { groupNodes, MAX_GROUPS, NONE, OTHER } from './graph-groups';

const node = (id: string, extra = {}) => ({ id, label: id.replace(/\.md$/, ''), group: '', val: 1, tags: [] as string[], ...extra });
const nodes = [
  node('docs/api.md', { tags: ['rust/async'] }),
  node('docs/diario.md', { tags: ['rustico'] }),
  node('sola.md'),
  node('falta.md', { is_ghost: true }),
];
const links = [
  { source: 'docs/api.md', target: 'docs/diario.md' },
  { source: 'docs/api.md', target: 'falta.md' },
];
const all = { query: '', ghosts: true, orphans: true };
const ids = (f: Partial<Parameters<typeof filterGraph>[2]>) => filterGraph(nodes, links, { ...all, ...f }).nodes.map((n) => n.id);

describe('filtro del grafo', () => {
  it('filtra por etiqueta (con sus hijas), ruta, texto y exclusiones', () => {
    expect(ids({ query: 'tag:rust' })).toEqual(['docs/api.md']);
    expect(ids({ query: 'path:docs/ -diario' })).toEqual(['docs/api.md']);
    expect(ids({ query: '-path:docs' })).toEqual(['sola.md', 'falta.md']);
  });
  it('no filtra con términos a medio escribir', () => {
    for (const q of ['', '-', 'tag:', 'path:', '-tag:', 'tag:#']) expect(parseGraphQuery(q)).toEqual([]);
    expect(parseGraphQuery('path:"mis notas"')).toEqual([{ field: 'path', value: 'mis notas', exclude: false }]);
  });
  it('quita huérfanas, fantasmas y enlaces que quedan sueltos', () => {
    expect(ids({ orphans: false })).not.toContain('sola.md');
    const r = filterGraph(nodes, links, { ...all, ghosts: false });
    expect(r.links).toEqual([links[0]]);
  });
  it('una nota cuyos vecinos se ocultan no pasa a ser huérfana', () => {
    expect(ids({ orphans: false, query: 'diario' })).toEqual(['docs/diario.md']);
  });
  it('la nota centrada nunca se oculta', () => {
    expect(ids({ query: 'nada', focus: 'sola.md' })).toEqual(['sola.md']);
  });
});

describe('grupos de color', () => {
  const type = () => 'note';
  it('agrupa por carpeta de primer nivel y junta el sobrante en «Otros»', () => {
    const many = Array.from({ length: MAX_GROUPS + 2 }, (_, i) => node(`f${i}/sub/a.md`));
    const g = groupNodes([...many, node('raiz.md')], 'folder', type);
    expect(g.list.length).toBe(MAX_GROUPS + 2);
    expect(g.list.find((x) => x.key === OTHER)?.count).toBe(2);
    expect(g.keyOf(many[MAX_GROUPS + 1])).toBe(OTHER);
    expect(g.keyOf(node('raiz.md'))).toBe(NONE);
  });
  it('con varias etiquetas usa la más frecuente', () => {
    const a = node('a.md', { tags: ['zeta', 'rust/x'] });
    const g = groupNodes([a, node('b.md', { tags: ['rust'] })], 'tag', type);
    expect(g.keyOf(a)).toBe('rust');
  });
  it('agrupa por antigüedad en orden', () => {
    const now = 1000 * 86_400_000;
    const ago = (d: number) => node(`${d}.md`, { mtime_ms: now - d * 86_400_000 });
    const g = groupNodes([ago(500), ago(2), ago(20), ago(200)], 'age', type, now);
    expect(g.list.map((x) => x.key)).toEqual(['week', 'month', 'year', 'older']);
  });
});
