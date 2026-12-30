// Grafo de la bóveda: colores por grupo con leyenda y filtros. Los nodos se pintan en un canvas, así que se mira el
// contador de nodos y enlaces y la leyenda.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'docs/api.md': '---\ntags: [rust]\n---\n# API\n[[guia]] y [[pendiente]]\n',
    'docs/guia.md': '# Guía\n',
    'diario/lunes.md': '# Lunes\n#personal [[api]]\n',
    'sola.md': '# Sola\n',
  });
  await s.browser.$('.file-tree-item[data-path="sola.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.ribbon-btn[aria-label="Vista de gráfico"]').click();
  await s.browser.$('.graph-viewer-wrapper').waitForExist({ timeout: 20_000 });
  await s.browser.$$('.mode-toggles .toggle-btn')[1].click();
}, 120_000);
afterAll(() => s?.close());

const counts = () =>
  s.browser.execute(() => (document.querySelector('.stats-badge')!.textContent!.match(/\d+/g) ?? []).slice(-2).map(Number));
const expectCounts = async (nodes: number, links: number) => {
  let last: number[] = [];
  await s.browser
    .waitUntil(async () => ((last = await counts()), last[0] === nodes && last[1] === links), { timeout: 10_000 })
    .catch(() => {});
  expect(last).toEqual([nodes, links]);
};
const legend = () =>
  s.browser.execute(() => [...document.querySelectorAll('.legend-item')].map((e) => e.textContent!.trim().replace(/\s+/g, ' ')));

it('colorea por carpeta y la leyenda oculta grupos', async () => {
  await expectCounts(5, 3);
  expect((await legend()).slice(0, 2)).toEqual(['docs 2', 'diario 1']);
  const dots = await s.browser.execute(() =>
    [...document.querySelectorAll('.legend-dot')].map((e) => getComputedStyle(e).backgroundColor),
  );
  expect(new Set(dots).size).toBe(3);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/grafo.png`);
  await s.browser.$('.legend-item').click();
  await expectCounts(3, 0);
  await s.browser.$('.legend-item').click();
  await expectCounts(5, 3);
});

it('filtra por etiqueta, exclusión y huérfanas', async () => {
  const input = s.browser.$('.graph-search-bar input');
  await input.setValue('tag:rust');
  await expectCounts(1, 0);
  await input.setValue('-path:docs');
  await expectCounts(3, 0);
  // WebKit no acepta escribir un texto vacío: se borra con el teclado
  await input.click();
  await s.browser.keys(['Control', 'a']);
  await s.browser.keys('Backspace');
  await expectCounts(5, 3);
  await s.browser.$('.orphans-btn').click();
  await expectCounts(4, 3);
  await s.browser.$('.orphans-btn').click();
});

it('al cambiar el criterio cambia la leyenda', async () => {
  await s.browser.$('.color-select').selectByAttribute('value', 'tag');
  await s.browser.waitUntil(async () => (await legend()).includes('#rust 1'), { timeout: 5_000 });
  await s.browser.$('.color-select').selectByAttribute('value', 'age');
  await s.browser.waitUntil(async () => (await legend()).length === 1, { timeout: 5_000 });
});

it('filtra por carpeta con el buscador, con clic y con teclado', async () => {
  await s.browser.$('.folder-filter-btn').click();
  const search = s.browser.$('.graph-folder-popover input');
  await search.waitForExist({ timeout: 5_000 });
  await s.browser.waitUntil(async () => search.isFocused(), { timeout: 3_000, timeoutMsg: 'el buscador no tomó el foco' });
  await search.setValue('doc');
  await s.browser.waitUntil(async () => (await s.browser.$$('.folder-row').length) === 1, { timeout: 5_000 });
  await s.browser.$('.folder-row[data-folder="docs"]').click();
  // api, guia y la pendiente que enlaza api
  await expectCounts(3, 2);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/grafo-carpetas.png`);
  // Con el teclado: ↓ hasta «docs» (la segunda) la quita; ↑ y Enter añade «diario»
  await search.click();
  await s.browser.keys(['Control', 'a']);
  await s.browser.keys('Backspace');
  await s.browser.waitUntil(async () => (await s.browser.$$('.folder-row').length) === 2, { timeout: 5_000 });
  await s.browser.keys(['ArrowDown']);
  await s.browser.keys(['Enter']);
  await expectCounts(5, 3);
  await s.browser.keys(['ArrowUp']);
  await s.browser.keys(['Enter']);
  await expectCounts(1, 0);
  await s.browser.keys(['Escape']);
  await s.browser.$('.graph-folder-popover').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.$('.folder-clear').click();
  await expectCounts(5, 3);
});

it('un enlace nuevo aparece al recargar', async () => {
  writeFileSync(join(s.vault, 'sola.md'), '# Sola\n[[guia]]\n');
  await s.browser.waitUntil(
    async () => {
      await s.browser.$('.graph-toolbar .refresh-btn').click();
      return (await counts())[1] === 4;
    },
    { timeout: 10_000, interval: 500, timeoutMsg: 'no apareció el enlace' },
  );
});
