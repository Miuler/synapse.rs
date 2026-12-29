// Visor de cuadernos de Jupyter (jupyter-kit): celdas, fórmulas y resultados; no ejecuta nada, no toca
// los estilos de la app, sigue el tema, se carga al abrir el primero y se refresca al cambiar.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>';

/** Todo lo que un cuaderno podría usar para ejecutar código o alterar la app. */
const HOSTILE = [
  '<script>window.__hacked="script"</script>',
  '<img src=x onerror="window.__hacked=\'img\'">',
  '<svg onload="window.__hacked=\'svg\'"><style>body{display:none}</style></svg>',
  '<iframe srcdoc="<script>parent.__hacked=\'iframe\'</script>"></iframe>',
  '<details open ontoggle="window.__hacked=\'toggle\'"><summary>x</summary></details>',
  '<style>body, .synapse-main { display: none !important }</style>',
  '<a class="trampa" href="javascript:window.__hacked=\'link\'">pulsa</a>',
  '<form action="https://example.com"><input name="clave"><button>Enviar</button></form>',
].join('\n');

const hostileNotebook = JSON.stringify({
  nbformat: 4,
  metadata: { language_info: { name: 'python' } },
  cells: [
    { cell_type: 'markdown', source: `${HOSTILE}\n\n<div class="tapa" style="position:fixed;inset:0;background:red">tapa</div>\n\n[enlace](javascript:window.__hacked='md')` },
    {
      cell_type: 'code',
      source: '</code><img src=x onerror="window.__hacked=\'source\'">',
      outputs: [
        { output_type: 'execute_result', data: { 'text/html': HOSTILE.replace(/<script.*?<\/script>/s, '') } },
        { output_type: 'display_data', data: { 'text/html': HOSTILE } },
        { output_type: 'display_data', data: { 'application/javascript': 'window.__hacked="js"' } },
        { output_type: 'display_data', data: { 'image/svg+xml': '<svg xmlns="http://www.w3.org/2000/svg" onload="window.__hacked=1"><style>body{display:none}</style></svg>' } },
        { output_type: 'display_data', data: { 'text/latex': HOSTILE } },
        { output_type: 'display_data', data: { 'text/markdown': HOSTILE } },
        { output_type: 'stream', name: 'stdout', text: HOSTILE },
        { output_type: 'error', traceback: [HOSTILE] },
      ],
    },
  ],
});

const notebook = (result: string) =>
  JSON.stringify({
    nbformat: 4,
    metadata: { language_info: { name: 'python' } },
    cells: [
      {
        cell_type: 'markdown',
        source: ['# Ventas\n', '\n', 'Fórmula $x^2$\n', '\n', '![](img/dibujo.svg) ![](attachment:pegada.png) [otra](nota.md)\n', '<img src=x onerror="window.__hacked=1">'],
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
let rewriteLong: () => void;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-notebook-'));
  const vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  mkdirSync(join(vault, 'img'));
  writeFileSync(join(vault, 'img', 'dibujo.svg'), SVG);
  writeFileSync(join(vault, 'nota.md'), '# Nota\n\ntexto `código` y [enlace](x.md)\n\n> cita\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nbloque\n```\n');
  writeFileSync(join(vault, 'hostil.ipynb'), hostileNotebook);
  const long = (last: string) =>
    JSON.stringify({ nbformat: 4, cells: [...Array.from({ length: 60 }, (_, i) => ({ cell_type: 'markdown', source: `## Parte ${i}\n\ntexto` })), { cell_type: 'markdown', source: last }] });
  writeFileSync(join(vault, 'largo.ipynb'), long('final uno'));
  rewriteLong = () => writeFileSync(join(vault, 'largo.ipynb'), long('final dos'));
  file = join(vault, 'analisis.ipynb');
  writeFileSync(file, notebook('resultado uno'));
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="analisis.ipynb"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const pane = '.tab-pane:not(.hidden)';
const text = () => s.browser.$(`${pane} .notebook-scroll`).getText();
const openFile = (name: string) => s.browser.$(`.file-tree-item[data-path="${name}"]`).click();
const ready = (name: string) => s.browser.$(`.notebook-viewer[data-path="${name}"][data-state="ready"]`).waitForExist({ timeout: 15_000 });
/** Estilos del cuaderno ya aplicados en la página. */
const notebookStyles = () =>
  s.browser.execute(() =>
    [...document.styleSheets].flatMap((sheet) => {
      try {
        return [...sheet.cssRules].map((rule) => (rule as CSSStyleRule).selectorText ?? '').filter((sel) => /jknb|katex/.test(sel) && !/svelte-/.test(sel));
      } catch {
        return [];
      }
    }).length,
  );
/** Todos los estilos calculados de lo que no es el cuaderno: barras, explorador y la nota. */
const appStyles = () =>
  s.browser.execute((visible: string) => {
    const out: Record<string, string> = {};
    const all = [document.documentElement, document.body, ...document.querySelectorAll(`.synapse-main, .file-tree-item, button, input, ${visible} .markdown-body, ${visible} .markdown-body *`)];
    all.forEach((el, i) => {
      if (el.closest('.notebook-viewer')) return;
      const css = getComputedStyle(el);
      for (const name of ['display', 'color', 'background-color', 'font-family', 'font-size', 'line-height', 'margin', 'padding', 'border', 'white-space', 'position', 'max-width', 'overflow'])
        out[`${i} ${el.tagName}.${el.getAttribute('class')} ${name}`] = css.getPropertyValue(name);
    });
    return out;
  }, pane);

it('sus estilos se cargan al abrir el primer cuaderno y no cambian la app', async () => {
  const openNote = async () => {
    await openFile('nota.md');
    await s.browser.$(`${pane} .markdown-body table`).waitForExist({ timeout: 10_000 });
    await Bun.sleep(500);
  };
  const compare = (styles: Record<string, string>) => Object.fromEntries(Object.entries(styles).filter(([key]) => !/tab|nav-/i.test(key)));
  await openNote();
  expect(await notebookStyles()).toBe(0);
  const before = compare(await appStyles());
  expect(Object.keys(before).length).toBeGreaterThan(300);
  await openFile('hostil.ipynb');
  await ready('hostil.ipynb');
  await s.browser.waitUntil(async () => (await notebookStyles()) > 50, { timeout: 5_000 });
  await openNote();
  const after = compare(await appStyles());
  // Por posición no coinciden si cambian los botones: se comparan los valores de cada elemento
  const strip = (o: Record<string, string>) => [...new Set(Object.entries(o).map(([k, v]) => `${k.replace(/^\d+ /, '')}: ${v}`))].sort();
  expect(strip(after).filter((x) => !strip(before).includes(x))).toEqual([]);
}, 60_000);

it('muestra el texto, el código coloreado y los resultados', async () => {
  await s.browser.$('.file-tree-item[data-path="analisis.ipynb"]').click();
  await s.browser.$('.notebook-viewer[data-state="ready"]').waitForExist({ timeout: 15_000 });
  await s.browser.$('.input_area .tok-keyword').waitForExist({ timeout: 10_000 });
  const shown = await text();
  for (const part of ['Ventas', 'In [7]', 'def total', 'resultado uno', 'celda', 'ValueError', 'solo se puede ver en Jupyter']) expect(shown).toContain(part);
  expect(shown).not.toContain('\u001b');
  const widths = () => s.browser.execute(() => [...document.querySelectorAll<HTMLImageElement>('.notebook-viewer[data-path="analisis.ipynb"] :is(.text_cell_render, .output_subarea) img')].map((i) => i.naturalWidth));
  // La de la bóveda, la pegada en la celda, la que no existe y la del resultado
  await s.browser.waitUntil(async () => JSON.stringify(await widths()) === '[40,1,0,1]', { timeout: 10_000, timeoutMsg: 'faltan imágenes' });
  // La fórmula, dibujada y sin su texto repetido
  expect(await s.browser.execute(() => document.querySelector('.text_cell_render .katex')?.textContent)).toBe('x2');
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/cuaderno.png`);
});

it('no ejecuta nada del cuaderno ni aplica sus estilos', async () => {
  await openFile('hostil.ipynb');
  await ready('hostil.ipynb');
  await s.browser.waitUntil(async () => (await text()).includes('pulsa'), { timeout: 10_000 });
  await s.browser.execute((sel: string) => document.querySelectorAll<HTMLElement>(`${sel} .notebook-body a, ${sel} .notebook-body summary`).forEach((a) => a.click()), pane);
  await Bun.sleep(1000);
  const state = await s.browser.execute((sel: string) => {
    const root = document.querySelector(`${sel} .notebook-body`)!;
    return {
      hacked: (window as unknown as { __hacked?: string }).__hacked ?? null,
      display: getComputedStyle(document.body).display,
      forbidden: root.querySelectorAll('script, style, iframe, form, input, button, object, embed').length,
      handlers: [...root.querySelectorAll('*')].flatMap((el) => el.getAttributeNames()).filter((n) => n.startsWith('on')),
      links: [...root.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter((h) => h?.includes('javascript')),
      // Lo que se ve arriba a la izquierda sigue siendo la app, no la capa que intenta taparla
      covered: !!document.elementFromPoint(5, 5)?.closest('.tapa'),
    };
  }, pane);
  expect(state).toEqual({ hacked: null, display: expect.not.stringMatching('none'), forbidden: 0, handlers: [], links: [], covered: false });
});

it('sigue el tema claro u oscuro', async () => {
  await openFile('analisis.ipynb');
  const original = await s.browser.execute(() => document.documentElement.getAttribute('data-theme'));
  const luma = (color: string) => (color.match(/[\d.]+/g) ?? []).slice(0, 3).reduce((a, b) => a + Number(b), 0);
  for (const theme of ['dark', 'light']) {
    await s.browser.execute((value) => document.documentElement.setAttribute('data-theme', value), theme);
    await Bun.sleep(400);
    const colors = (await s.browser.execute((sel: string) => {
      const of = (q: string) => getComputedStyle(document.querySelector(`${sel} ${q}`)!);
      return { text: of('.text_cell_render h1').color, code: of('.input_area code').color, area: of('.input_area').backgroundColor, output: of('.output_subarea pre').color, back: of('.notebook-viewer').backgroundColor };
    }, pane)) as Record<string, string>;
    const dark = theme === 'dark';
    for (const key of ['text', 'code', 'output']) expect(luma(colors[key]) > 380, `${theme} ${key} ${colors[key]}`).toBe(dark);
    for (const key of ['area', 'back']) expect(luma(colors[key]) < 380, `${theme} ${key} ${colors[key]}`).toBe(dark);
    if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/cuaderno-${theme}.png`);
  }
  await s.browser.execute((value) => document.documentElement.setAttribute('data-theme', value ?? 'light'), original);
});

it('al recargar no pierde el desplazamiento', async () => {
  await openFile('largo.ipynb');
  await ready('largo.ipynb');
  await s.browser.waitUntil(async () => (await text()).includes('Parte 59'), { timeout: 10_000 });
  const top = (value?: number) =>
    s.browser.execute((sel: string, v?: number) => {
      const el = document.querySelector(`${sel} .notebook-scroll`)!;
      if (v != null) el.scrollTop = v;
      return el.scrollTop;
    }, pane, value);
  await top(1500);
  rewriteLong();
  await s.browser.waitUntil(async () => (await text()).includes('final dos'), { timeout: 15_000 });
  expect(await top()).toBe(1500);
}, 40_000);

it('Ctrl+F busca en el cuaderno', async () => {
  await s.browser.keys(['Control', 'f']);
  await s.browser.$(`${pane} .notebook-viewer input`).waitForExist({ timeout: 5_000 });
  await s.browser.keys('Escape');
});

it('se actualiza al cambiar en disco, y avisa si está dañado', async () => {
  await openFile('analisis.ipynb');
  writeFileSync(file, notebook('resultado dos'));
  await s.browser.waitUntil(async () => (await text()).includes('resultado dos'), { timeout: 15_000 });
  writeFileSync(file, notebook('x').slice(0, 200));
  await s.browser.$('.notebook-viewer[data-path="analisis.ipynb"][data-state="error"]').waitForExist({ timeout: 15_000 });
  expect(await text()).toContain('dañado');
  writeFileSync(file, notebook('resultado tres'));
  await s.browser.waitUntil(async () => (await text()).includes('resultado tres'), { timeout: 15_000 });
}, 60_000);

it('un enlace a una nota la abre en Synapse', async () => {
  await s.browser.$(`${pane} .text_cell_render a[href="nota.md"]`).click();
  await s.browser.$(`${pane} .markdown-body table`).waitForExist({ timeout: 10_000 });
});
