// Visor de cuadernos de Jupyter: celdas y resultados, sin ejecutar nada, y se refresca al cambiar.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>';

const notebook = (result: string) =>
  JSON.stringify({
    nbformat: 4,
    metadata: { language_info: { name: 'python' } },
    cells: [
      {
        cell_type: 'markdown',
        source: ['# Ventas\n', '\n', '![](img/dibujo.svg) ![](attachment:pegada.png) [otra](nota.md)\n', '<img src=x onerror="window.__hacked=1">'],
        attachments: { 'pegada.png': { 'image/png': PNG } },
      },
      {
        cell_type: 'code',
        execution_count: 7,
        source: 'def total(x):\n    return "suma"',
        outputs: [
          { output_type: 'stream', name: 'stdout', text: [`${result}\n`] },
          { output_type: 'display_data', data: { 'image/png': PNG, 'text/plain': '<Figure>' } },
          { output_type: 'execute_result', data: { 'text/html': '<table><tr><td>celda</td></tr></table><style>body{display:none}</style>' } },
          { output_type: 'error', traceback: ['\u001b[0;31mValueError\u001b[0m: mal'] },
          { output_type: 'display_data', data: { 'text/html': '<div></div><script>window.__hacked=1</script>' } },
        ],
      },
    ],
  });

let s: Session;
let base: string;
let file: string;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-notebook-'));
  const vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  mkdirSync(join(vault, 'img'));
  writeFileSync(join(vault, 'img', 'dibujo.svg'), SVG);
  writeFileSync(join(vault, 'nota.md'), '# Nota\n');
  file = join(vault, 'analisis.ipynb');
  writeFileSync(file, notebook('resultado uno'));
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="analisis.ipynb"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const text = () => s.browser.$('.notebook-viewer .notebook-scroll').getText();

it('muestra el texto, el código coloreado y los resultados', async () => {
  await s.browser.$('.file-tree-item[data-path="analisis.ipynb"]').click();
  await s.browser.$('.notebook-viewer[data-state="ready"]').waitForExist({ timeout: 15_000 });
  await s.browser.$('.nb-source .hljs-keyword').waitForExist({ timeout: 10_000 });
  const shown = await text();
  for (const part of ['Ventas', '[7]', 'def total', 'resultado uno', 'celda', 'ValueError', 'solo se puede ver en Jupyter']) expect(shown).toContain(part);
  expect(shown).not.toContain('\u001b');
  const widths = () => s.browser.execute(() => [...document.querySelectorAll<HTMLImageElement>('.nb-markdown img, .nb-output img')].map((i) => i.naturalWidth));
  // La de la bóveda, la pegada en la celda, la que no existe y la del resultado
  await s.browser.waitUntil(async () => JSON.stringify(await widths()) === '[40,1,0,1]', { timeout: 10_000, timeoutMsg: 'faltan imágenes' });
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/cuaderno.png`);
});

it('no ejecuta nada del cuaderno ni aplica sus estilos', async () => {
  const state = await s.browser.execute(() => ({
    hacked: '__hacked' in window,
    display: getComputedStyle(document.body).display,
  }));
  expect(state.hacked).toBe(false);
  expect(state.display).not.toBe('none');
});

it('se actualiza al cambiar en disco, y avisa si está dañado', async () => {
  writeFileSync(file, notebook('resultado dos'));
  await s.browser.waitUntil(async () => (await text()).includes('resultado dos'), { timeout: 15_000 });
  writeFileSync(file, notebook('x').slice(0, 200));
  await s.browser.$('.notebook-viewer[data-state="error"]').waitForExist({ timeout: 15_000 });
  expect(await text()).toContain('dañado');
  writeFileSync(file, notebook('resultado tres'));
  await s.browser.waitUntil(async () => (await text()).includes('resultado tres'), { timeout: 15_000 });
}, 60_000);

it('un enlace a una nota la abre en Synapse', async () => {
  await s.browser.$('.nb-markdown a[href="nota.md"]').click();
  await s.browser.$('.tab-title-container[data-path="nota.md"]').waitForExist({ timeout: 10_000 });
});
