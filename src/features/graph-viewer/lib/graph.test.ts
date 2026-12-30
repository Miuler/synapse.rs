import { describe, expect, it } from 'bun:test';
import { filterGraph, parseGraphQuery } from './graph-filter';
import { listFolders, searchFolders } from './graph-folders';
import { hasDetail, linkedCharge, orphanRing } from './graph-layout';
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
  it('por carpeta incluye subcarpetas y las notas pendientes que enlazan', () => {
    const more = [...nodes, node('docs/sub/x.md'), node('docs2/y.md')];
    const r = filterGraph(more, links, { ...all, folders: ['docs'] });
    expect(r.nodes.map((n) => n.id)).toEqual(['docs/api.md', 'docs/diario.md', 'falta.md', 'docs/sub/x.md']);
    expect(filterGraph(more, links, { ...all, folders: ['docs/sub', 'docs2'] }).nodes.length).toBe(2);
  });
  it('la nota centrada nunca se oculta', () => {
    expect(ids({ query: 'nada', focus: 'sola.md' })).toEqual(['sola.md']);
  });
});

describe('carpetas', () => {
  const folders = listFolders([node('Trabajo/Álbum/a.md'), node('Trabajo/b.md'), node('Casa/trabajo viejo/c.md'), node('raiz.md')]);
  it('lista todos los niveles con sus archivos, en orden de árbol', () => {
    expect(folders.map((f) => [f.path, f.count])).toEqual([
      ['Casa', 1],
      ['Casa/trabajo viejo', 1],
      ['Trabajo', 2],
      ['Trabajo/Álbum', 1],
    ]);
  });
  it('busca sin tildes ni mayúsculas, y el nombre va antes que la ruta', () => {
    expect(searchFolders(folders, 'album').map((f) => f.path)).toEqual(['Trabajo/Álbum']);
    expect(searchFolders(folders, 'trabajo').map((f) => f.path)).toEqual(['Casa/trabajo viejo', 'Trabajo', 'Trabajo/Álbum']);
    expect(searchFolders(folders, 'casa viejo').length).toBe(1);
  });
});

describe('colocación y detalle', () => {
  const at = (x: number, y: number, degree: number, extra = {}) => ({ x, y, degree, ...extra });
  it('pone los sueltos alrededor de los enlazados, sin mover los que se arrastran', () => {
    const linked = [at(-100, 0, 1), at(100, 0, 1)];
    const orphans = Array.from({ length: 50 }, () => at(0, 0, 0));
    const dragged = at(5, 5, 0, { fx: 5 });
    const force = orphanRing();
    force.initialize!([...linked, ...orphans, dragged]);
    force(1);
    for (const o of orphans) expect(Math.hypot(o.x, o.y)).toBeGreaterThan(100);
    expect(new Set(orphans.map((o) => `${o.x},${o.y}`)).size).toBe(50);
    expect([dragged.x, dragged.y]).toEqual([5, 5]);
  });
  it('la repulsión solo recibe los nodos con enlaces', () => {
    let got = 0;
    const charge = Object.assign(() => {}, { initialize: (nodes: unknown[]) => void (got = nodes.length) });
    linkedCharge(charge).initialize!([at(0, 0, 0), at(0, 0, 2)]);
    expect(got).toBe(1);
  });
  it('de lejos solo salen los más conectados, y en grafos pequeños todos', () => {
    expect(hasDetail(0, 0.2, 8000)).toBe(false);
    expect(hasDetail(5, 0.2, 8000)).toBe(true);
    expect(hasDetail(0, 0.4, 8000)).toBe(true);
    expect(hasDetail(0, 0.01, 200)).toBe(true);
    expect(hasDetail(2, 0.01, 8000)).toBe(true);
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
