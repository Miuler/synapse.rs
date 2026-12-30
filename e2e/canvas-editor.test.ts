// Lienzos JSON Canvas (.canvas): se ven y se editan, conservan lo que Synapse no conoce, abrirlos no
// los modifica, uno roto no se pisa y el HTML de las tarjetas no ejecuta nada.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>';
const HOSTILE = [
  '<script>window.__hacked="script"</script>',
  '<img src=x onerror="window.__hacked=\'img\'">',
  '<style>body{display:none !important}</style>',
  '<iframe srcdoc="<script>parent.__hacked=1</script>"></iframe>',
  '<a href="javascript:window.__hacked=\'link\'">pulsa</a>',
].join('\n');

/** Como lo escribe Obsidian: un elemento por línea. */
const canvas = (nodes: object[], edges: object[] = []) => {
  const list = (items: object[]) => (items.length ? `[\n${items.map((i) => `\t\t${JSON.stringify(i)}`).join(',\n')}\n\t]` : '[]');
  return `{\n\t"nodes":${list(nodes)},\n\t"edges":${list(edges)}\n}`;
};

const MAP = canvas(
  [
    { id: 'grupo', type: 'group', x: -40, y: -40, width: 340, height: 220, label: 'Ideas', color: '4' },
    { id: 'texto', type: 'text', text: '# Plan\n\nver [[nota|la nota]]', x: 0, y: 0, width: 260, height: 140, futuro: { a: 1 } },
    { id: 'nota', type: 'file', file: 'notas/nota.md', subpath: '#Dos', x: 400, y: 0, width: 260, height: 160 },
    { id: 'imagen', type: 'file', file: 'img/dibujo.svg', x: 400, y: 240, width: 200, height: 140 },
    { id: 'web', type: 'link', url: 'https://example.com/pagina', x: 0, y: 240, width: 260, height: 60 },
    { id: 'raro', type: 'widget', x: 0, y: 340, width: 260, height: 60, propio: true },
  ],
  [{ id: 'une', fromNode: 'texto', toNode: 'nota', label: 'depende' }],
);

let s: Session;
const pane = '.tab-pane:not(.hidden)';
const node = (id: string) => s.browser.$(`${pane} [data-canvas-node="${id}"]`);
const disk = (path: string) => readFileSync(join(s.vault, path), 'utf8');
const nodesOf = (path: string) => (JSON.parse(disk(path)).nodes ?? []) as Record<string, any>[];
const find = (path: string, id: string) => nodesOf(path).find((n) => n.id === id)!;
const shot = async (name: string) => {
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/${name}.png`);
};

async function open(path: string) {
  const row = s.browser.$(`.file-tree-item[data-path="${path}"]`);
  await row.waitForExist({ timeout: 15_000 });
  await row.click();
  await s.browser.$(`${pane} .canvas-editor[data-canvas-path="${path}"]`).waitForExist({ timeout: 15_000 });
}
const editing = () => s.browser.$(`${pane} .canvas-toolbar`).isExisting();
async function setEditing(wanted: boolean) {
  if ((await editing()) !== wanted) await s.browser.$('.editor-header .view-toggle-btn').click();
  await s.browser.$(`${pane} .canvas-toolbar`).waitForExist({ timeout: 5_000, reverse: !wanted });
}
const saved = (check: () => boolean, message: string) =>
  s.browser.waitUntil(async () => { try { return check(); } catch { return false; } }, { timeout: 10_000, timeoutMsg: message });

/** Punto de la pantalla dentro de un elemento, en proporción a su tamaño. */
async function point(selector: string, fx = 0.5, fy = 0.5) {
  const box = await s.browser.execute((sel: string) => {
    const r = document.querySelector(sel)!.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, selector);
  return { x: Math.round(box.x + box.width * fx), y: Math.round(box.y + box.height * fy) };
}
async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
  await s.browser
    .action('pointer', { parameters: { pointerType: 'mouse' } })
    .move(from)
    .down()
    .pause(80)
    .move({ duration: 120, x: Math.round((from.x + to.x) / 2), y: Math.round((from.y + to.y) / 2) })
    .move({ duration: 120, ...to })
    .pause(80)
    .up()
    .perform();
}
const click = (at: { x: number; y: number }) => s.browser.action('pointer', { parameters: { pointerType: 'mouse' } }).move(at).down().up().perform();

beforeAll(async () => {
  s = await startApp({
    'lienzos/mapa.canvas': MAP,
    'lienzos/mover.canvas': MAP,
    'lienzos/editar.canvas': canvas([{ id: 'a', type: 'text', text: 'uno', x: 0, y: 0, width: 200, height: 100 }, { id: 'b', type: 'text', text: 'dos', x: 400, y: 0, width: 200, height: 100 }]),
    'lienzos/vacio.canvas': '',
    'lienzos/externo.canvas': canvas([{ id: 'a', type: 'text', text: 'antes ![](../img/dibujo.svg) ![[img/dibujo.svg]]', x: 0, y: 0, width: 200, height: 100 }]),
    'lienzos/hostil.canvas': canvas([{ id: 'h', type: 'text', text: HOSTILE, x: 0, y: 0, width: 300, height: 200 }]),
    'lienzos/roto.canvas': '{"nodes":[{"id":"a"',
    'notas/nota.md': '# Uno\n\nprimera parte\n\n# Dos\n\nsegunda parte\n',
    'img/dibujo.svg': SVG,
  });
  const folder = s.browser.$('.file-tree-item[data-path="lienzos"]');
  await folder.waitForExist({ timeout: 30_000 });
  await folder.click();
}, 120_000);
afterAll(async () => {
  await s?.close();
});

it('muestra tarjetas, grupos y conexiones, y abrirlo no modifica el archivo', async () => {
  await open('lienzos/mapa.canvas');
  await node('texto').$('h1').waitForExist({ timeout: 10_000 });
  await s.browser.waitUntil(async () => (await node('nota').getText()).includes('segunda parte'), { timeout: 10_000 });
  expect(await node('nota').getText()).not.toContain('primera parte');
  await shot('lienzo-lectura');
  // `getText` da vacío: el nombre está fuera de la caja del grupo
  expect(await node('grupo').$('.group-label').getProperty('textContent')).toBe('Ideas');
  expect(await node('web').$('a').getAttribute('href')).toBe('https://example.com/pagina');
  expect(await node('raro').getText()).toContain('widget');
  await s.browser.$(`${pane} [data-canvas-edge-label="une"]`).waitForExist({ timeout: 5_000 });
  // `file` es relativo a la bóveda, no a la carpeta del lienzo
  await s.browser.waitUntil(
    () => s.browser.execute((sel: string) => (document.querySelector<HTMLImageElement>(sel)?.naturalWidth ?? 0) === 40, `${pane} [data-canvas-node="imagen"] img`),
    { timeout: 10_000, timeoutMsg: 'no se ve la imagen' },
  );
  await setEditing(true);
  await shot('lienzo-edicion');
  await setEditing(false);
  await Bun.sleep(1500);
  expect(disk('lienzos/mapa.canvas')).toBe(MAP);
}, 60_000);

it('los enlaces abren la nota, y los de la web el navegador', async () => {
  await open('lienzos/mapa.canvas');
  await node('web').$('a').click();
  await s.browser.waitUntil(() => s.browser.execute(() => ((window as unknown as { __synapseOpenedUrls?: string[] }).__synapseOpenedUrls ?? []).includes('https://example.com/pagina')), { timeout: 5_000 });
  await node('texto').$('a[data-vault-link]').click();
  await s.browser.waitUntil(async () => (await s.browser.$(`${pane} .markdown-body`).isExisting()) && (await s.browser.$(`${pane} .markdown-body`).getText()).includes('primera parte'), { timeout: 10_000 });
}, 30_000);

it('mover un grupo lleva lo que tiene dentro, solo cambia esas líneas y se deshace', async () => {
  const path = 'lienzos/mover.canvas';
  await open(path);
  await setEditing(true);
  await node('texto').waitForExist({ timeout: 10_000 });
  const from = await point(`${pane} [data-canvas-node="grupo"]`, 0.5, 0.95);
  await drag(from, { x: from.x + 40, y: from.y + 30 });
  await saved(() => disk(path) !== MAP, 'no se guardó el movimiento');
  const group = find(path, 'grupo');
  const text = find(path, 'texto');
  expect(group.x).toBeGreaterThan(-40);
  expect([text.x - group.x, text.y - group.y]).toEqual([40, 40]);
  expect(text.futuro).toEqual({ a: 1 });
  expect(Number.isInteger(group.x) && Number.isInteger(text.y)).toBe(true);
  const before = MAP.split('\n');
  expect(disk(path).split('\n').filter((line, i) => line !== before[i]).map((line) => JSON.parse(line.trim().replace(/,$/, '')).id)).toEqual(['grupo', 'texto']);

  await s.browser.keys(['Control', 'z']);
  await saved(() => disk(path) === MAP, 'deshacer no devolvió el archivo original');
}, 60_000);

it('escribe, conecta, colorea, redimensiona y borra', async () => {
  const path = 'lienzos/editar.canvas';
  await open(path);
  await setEditing(true);
  await node('a').waitForExist({ timeout: 10_000 });

  await node('a').doubleClick();
  const area = s.browser.$(`${pane} [data-canvas-node="a"] textarea`);
  await area.waitForExist({ timeout: 5_000 });
  await s.browser.keys([' ', 'm', 'a', 's', 'ArrowLeft', 'X', 'Y', 'Backspace']);
  await saved(() => find(path, 'a').text === 'uno maXs', 'no se guardó el texto');
  // Retroceso escribiendo borra una letra, no la tarjeta
  expect(nodesOf(path)).toHaveLength(2);
  await s.browser.keys(['Escape']);
  await area.waitForExist({ timeout: 5_000, reverse: true });

  const handle = (id: string, side: string) => `${pane} .svelte-flow__node[data-id="${id}"] .svelte-flow__handle[data-handleid="${side}"]`;
  await drag(await point(handle('a', 'right')), await point(handle('b', 'left')));
  await saved(() => JSON.parse(disk(path)).edges.length === 1, 'no se guardó la conexión');
  expect(JSON.parse(disk(path)).edges[0]).toMatchObject({ fromNode: 'a', fromSide: 'right', toNode: 'b', toSide: 'left' });

  await click(await point(`${pane} [data-canvas-node="b"]`));
  await s.browser.$(`${pane} [data-canvas-color="1"]`).waitForExist({ timeout: 5_000 });
  await s.browser.$(`${pane} [data-canvas-color="1"]`).click();
  await saved(() => find(path, 'b').color === '1', 'no se guardó el color');

  const corner = await point(`${pane} .svelte-flow__node[data-id="b"] .svelte-flow__resize-control.handle.bottom.right`);
  await drag(corner, { x: corner.x + 30, y: corner.y + 30 });
  await saved(() => find(path, 'b').width > 200 && find(path, 'b').height > 100, 'no se guardó el tamaño');
  await shot('lienzo-tarjeta');

  await s.browser.keys(['Delete']);
  await saved(() => nodesOf(path).length === 1 && JSON.parse(disk(path)).edges.length === 0, 'no se borró la tarjeta con su conexión');
}, 90_000);

it('en lectura no se borra ni se mueve nada', async () => {
  const path = 'lienzos/externo.canvas';
  const before = disk(path);
  await open(path);
  await setEditing(false);
  await node('a').waitForExist({ timeout: 10_000 });
  const at = await point(`${pane} [data-canvas-node="a"]`);
  await click(at);
  await s.browser.keys(['Delete']);
  await drag(at, { x: at.x + 50, y: at.y + 50 });
  await Bun.sleep(1200);
  expect(await node('a').isExisting()).toBe(true);
  expect(disk(path)).toBe(before);
}, 30_000);

it('un lienzo vacío admite tarjetas de texto, de archivo y enlaces', async () => {
  const path = 'lienzos/vacio.canvas';
  await open(path);
  await setEditing(true);
  const board = await point(`${pane} .svelte-flow__pane`, 0.3, 0.7);
  await s.browser.action('pointer', { parameters: { pointerType: 'mouse' } }).move(board).down().up().pause(40).down().up().perform();
  await s.browser.$(`${pane} [data-canvas-type="text"] textarea`).waitForExist({ timeout: 5_000 });
  await s.browser.keys(['h', 'o', 'l', 'a']);
  await saved(() => nodesOf(path)[0].text === 'hola', 'no se guardó la tarjeta nueva');

  const add = async (query: string) => {
    await s.browser.$(`${pane} [data-canvas-action="file"]`).click();
    await s.browser.$('.canvas-picker input').waitForExist({ timeout: 5_000 });
    await s.browser.$('.canvas-picker input').setValue(query);
    await s.browser.$('.canvas-picker .option.active').waitForExist({ timeout: 5_000 });
    await s.browser.keys(['Enter']);
  };
  await add('nota.md');
  await saved(() => nodesOf(path)[1].file === 'notas/nota.md', 'no se añadió el archivo');
  await add('https://jsoncanvas.org');
  await saved(() => nodesOf(path)[2].url === 'https://jsoncanvas.org', 'no se añadió el enlace');
}, 60_000);

it('sigue los cambios hechos fuera', async () => {
  const path = 'lienzos/externo.canvas';
  await open(path);
  await node('a').waitForExist({ timeout: 10_000 });
  writeFileSync(join(s.vault, path), disk(path).replace('antes', 'después'));
  await s.browser.waitUntil(async () => (await node('a').getText()).includes('después'), { timeout: 15_000 });
  // Las imágenes de una tarjeta de texto: relativa al lienzo, y desde la raíz de la bóveda
  await s.browser.waitUntil(
    () => s.browser.execute((sel: string) => [...document.querySelectorAll<HTMLImageElement>(sel)].map((i) => i.naturalWidth).join() === '40,40', `${pane} [data-canvas-node="a"] img`),
    { timeout: 10_000, timeoutMsg: 'faltan imágenes en la tarjeta de texto' },
  );
  // Roto a medias y arreglado después: avisa y vuelve
  const good = disk(path);
  writeFileSync(join(s.vault, path), '{"nodes":[');
  await s.browser.$(`${pane} .canvas-error`).waitForExist({ timeout: 15_000 });
  writeFileSync(join(s.vault, path), good.replace('después', 'arreglado'));
  await s.browser.waitUntil(async () => (await node('a').isExisting()) && (await node('a').getText()).includes('arreglado'), { timeout: 15_000 });
}, 60_000);

it('al dejar de escribir para ir a otro campo, el teclado es de ese campo', async () => {
  const path = 'lienzos/externo.canvas';
  await open(path);
  await setEditing(true);
  await node('a').doubleClick();
  await s.browser.$(`${pane} [data-canvas-node="a"] textarea`).waitForExist({ timeout: 5_000 });
  await s.browser.keys(['Control', 'o']);
  await s.browser.waitUntil(() => s.browser.execute(() => document.activeElement?.tagName === 'INPUT' && !document.activeElement.closest('.canvas-editor')), { timeout: 5_000, timeoutMsg: 'Quick Open no tiene el foco' });
  await s.browser.keys(['x', 'y', 'Backspace']);
  expect(await s.browser.execute(() => (document.activeElement as HTMLInputElement).value)).toBe('x');
  await s.browser.keys(['Escape']);
  await Bun.sleep(1200);
  expect(nodesOf(path)).toHaveLength(1);
}, 30_000);

it('no ejecuta el HTML de una tarjeta ni aplica sus estilos', async () => {
  await open('lienzos/hostil.canvas');
  await s.browser.waitUntil(async () => (await node('h').getText()).includes('pulsa'), { timeout: 10_000 });
  await s.browser.execute((sel: string) => document.querySelectorAll<HTMLElement>(`${sel} a`).forEach((a) => a.click()), `${pane} [data-canvas-node="h"]`);
  await Bun.sleep(800);
  const state = await s.browser.execute((sel: string) => ({
    hacked: (window as unknown as { __hacked?: string }).__hacked ?? null,
    display: getComputedStyle(document.body).display,
    forbidden: document.querySelectorAll(`${sel} :is(script, style, iframe)`).length,
  }), `${pane} [data-canvas-node="h"]`);
  expect(state).toMatchObject({ hacked: null, forbidden: 0 });
  expect(state.display).not.toBe('none');
}, 30_000);

it('uno roto se muestra como texto y queda intacto', async () => {
  await open('lienzos/roto.canvas');
  await s.browser.$(`${pane} .canvas-error`).waitForExist({ timeout: 10_000 });
  await s.browser.$(`${pane} .canvas-source .cm-content`).waitForExist({ timeout: 10_000 });
  await Bun.sleep(1200);
  expect(disk('lienzos/roto.canvas')).toBe('{"nodes":[{"id":"a"');
}, 30_000);
