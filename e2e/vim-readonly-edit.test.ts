// En un visor CodeMirror en Lectura con modo Vim, los comandos de inserción (i, a, o, cw, visual c…)
// pasan automáticamente a modo Edición y dejan el cursor en modo inserción de Vim.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

let s: Session;

const lines = () =>
  s.browser.execute(() =>
    [...document.querySelectorAll('.tab-pane:not(.hidden) .cm-content .cm-line')].map((l) => l.textContent ?? '').join('\n'),
  ) as Promise<string>;

const modeText = () => s.browser.$('.editor-header .view-toggle-btn').getText();
const hasNormalCursor = () => s.browser.$('.tab-pane:not(.hidden) .cm-vimMode').isExisting();

async function openYaml(vimMode: boolean) {
  // La app guarda sus ajustes al arrancar: escribir antes de que termine se perdería
  await s.browser.$('.file-tree-item[data-path="config.yaml"]').waitForExist({ timeout: 30_000 });
  await s.browser.execute((vim: boolean) => {
    localStorage.setItem('synapse_settings', JSON.stringify({ vimMode: vim }));
  }, vimMode);
  await s.browser.refresh();
  const item = s.browser.$('.file-tree-item[data-path="config.yaml"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await paneReady(s);
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').waitForExist({ timeout: 10_000 });
}

async function ensureReading() {
  const toggle = s.browser.$('.editor-header .view-toggle-btn');
  if ((await toggle.getText()).includes('Edición')) {
    await toggle.click();
    await s.browser.waitUntil(async () => (await toggle.getText()).includes('Lectura'), { timeout: 5_000 });
  }
}

beforeAll(async () => {
  s = await startApp({ 'config.yaml': 'name: alpha\nport: 8080\n' });
  await openYaml(true);
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('navegación y comandos no-inserción mantienen el archivo en Lectura', async () => {
  await ensureReading();
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();
  expect(await modeText()).toContain('Lectura');
  await s.browser.waitUntil(hasNormalCursor, { timeout: 5_000, timeoutMsg: 'no apareció el cursor normal de Vim' });

  const before = await lines();
  // Movimiento, búsqueda en línea (`fa`) y borrado (`x`) no deben sacar de Lectura ni modificar el texto
  for (const key of ['Escape', '0', 'j', 'k', 'f', 'a', 'x']) await s.browser.keys([key]);
  await s.browser.pause(200);
  expect(await modeText()).toContain('Lectura');
  expect(await lines()).toBe(before);
}, 60_000);

it('a, i, o, cw y modo visual + c pasan de Lectura a Edición e insertan en Vim', async () => {
  await ensureReading();
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();

  // 1) `a` entra en Edición + inserción justo después del primer carácter (`n` -> `nXame: alpha`)
  for (const key of ['Escape', 'g', 'g', '0', 'a']) await s.browser.keys([key]);
  await s.browser.waitUntil(async () => (await modeText()).includes('Edición'), { timeout: 5_000 });
  expect(await hasNormalCursor()).toBe(false);
  await s.browser.keys(['X']);
  await s.browser.waitUntil(async () => (await lines()).startsWith('nXame: alpha'), { timeout: 5_000 });

  // 2) Volver a Lectura sin pulsar Escape devuelve Vim a modo normal
  await ensureReading();
  await s.browser.waitUntil(() => hasNormalCursor(), { timeout: 5_000 });

  // 3) `i` entra en Edición + inserción en el cursor
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();
  for (const key of ['0', 'i']) await s.browser.keys([key]);
  await s.browser.waitUntil(async () => (await modeText()).includes('Edición'), { timeout: 5_000 });
  await s.browser.keys(['#']);
  await s.browser.waitUntil(async () => (await lines()).startsWith('#nXame: alpha'), { timeout: 5_000 });

  // 4) `o` entra en Edición y abre una línea nueva debajo
  await ensureReading();
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();
  await s.browser.keys(['o']);
  await s.browser.waitUntil(async () => (await modeText()).includes('Edición'), { timeout: 5_000 });
  for (const ch of 'env: dev') await s.browser.keys([ch]);
  await s.browser.waitUntil(async () => (await lines()).includes('\nenv: dev\n'), { timeout: 5_000 });

  // 5) `cw` entra en Edición y reemplaza la palabra
  await ensureReading();
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();
  for (const key of ['g', 'g', 'j', '0', 'c', 'w']) await s.browser.keys([key]);
  await s.browser.waitUntil(async () => (await modeText()).includes('Edición'), { timeout: 5_000 });
  for (const ch of 'mode') await s.browser.keys([ch]);
  await s.browser.waitUntil(async () => (await lines()).includes('\nmode: dev\n'), { timeout: 5_000 });

  // 6) En modo visual: `viw` mantiene Lectura y `c` entra en Edición
  await ensureReading();
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();
  for (const key of ['g', 'g', 'j', '0', 'v', 'i', 'w']) await s.browser.keys([key]);
  await s.browser.pause(150);
  expect(await modeText()).toContain('Lectura');
  await s.browser.keys(['c']);
  await s.browser.waitUntil(async () => (await modeText()).includes('Edición'), { timeout: 5_000 });
  for (const ch of 'stage') await s.browser.keys([ch]);
  await s.browser.waitUntil(async () => (await lines()).includes('\nstage: dev\n'), { timeout: 5_000 });
}, 60_000);

it('sin modo Vim, pulsar i o a en Lectura no cambia a Edición ni modifica el archivo', async () => {
  await openYaml(false);
  await ensureReading();
  await s.browser.$('.tab-pane:not(.hidden) .cm-content .cm-line').click();
  const before = await lines();
  for (const key of ['i', 'a', 'o']) await s.browser.keys([key]);
  await s.browser.pause(200);
  expect(await modeText()).toContain('Lectura');
  expect(await lines()).toBe(before);
}, 60_000);
