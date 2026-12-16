// Ctrl+F en el visor de diagramas: busca en el texto dibujado, resalta y centra la coincidencia.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Key } from 'webdriverio';
import { startApp, type Session } from './harness';

let s: Session;
const nodes = Array.from({ length: 40 }, (_, i) => `  N${i}[Paso ${i}] --> N${i + 1}[Paso ${i + 1}]`).join('\n');

beforeAll(async () => {
  s = await startApp({
    'flujo.mmd': `graph LR\n  A[Canción<br/>inicial] -->|canción| N0\n${nodes}\n  N40 --> Z[Última canción]\n`,
    'texto.mmd': '%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false}}}%%\ngraph TD\n  A[Servicio web] --> B[Otro servicio]\n',
    'd2.d2': 'a: Servicio de pagos\nb: Base de datos\na -> b: guarda\n',
    'secuencia.mmd': 'sequenceDiagram\n  Cliente->>Servidor: Pide datos\n  Servidor-->>Cliente: Responde datos\n',
  });
  await s.browser.$('.file-tree-item[data-path="flujo.mmd"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

const INPUT = '.diagram-find .find-input';
async function open(path: string, label: string) {
  await s.browser.$(`.file-tree-item[data-path="${path}"]`).click();
  await s.browser.waitUntil(
    () =>
      s.browser.execute(
        (l: string) => [...document.querySelectorAll<HTMLElement>('.svg-container')].some((e) => e.offsetParent && e.textContent!.includes(l)),
        label,
      ) as Promise<boolean>,
    { timeout: 20_000, timeoutMsg: `no se dibujó ${path}` },
  );
}
/** Barra y marca activa del visor a la vista. */
const state = () =>
  s.browser.execute(() => {
    const pane = [...document.querySelectorAll<HTMLElement>('.preview-pane')].find((e) => e.offsetParent)!;
    const p = pane.getBoundingClientRect();
    const m = pane.querySelector('.match.active')?.getBoundingClientRect();
    return {
      count: pane.querySelector('.find-count')?.textContent?.trim() ?? '',
      inside: !!m && m.width > 0 && m.left >= p.left && m.right <= p.right && m.top >= p.top && m.bottom <= p.bottom,
      height: m?.height ?? 0,
      x: m ? m.left : 0,
    };
  }) as Promise<{ count: string; inside: boolean; height: number; x: number }>;
const waitCount = (count: string) =>
  s.browser.waitUntil(async () => (await state()).count === count, { timeout: 5_000, timeoutMsg: `el contador no llegó a ${count}` });
async function find(text: string) {
  await s.browser.keys([Key.Ctrl, 'f']);
  await s.browser.waitUntil(
    () => s.browser.execute(() => !!document.activeElement?.closest('.diagram-find')) as Promise<boolean>,
    { timeout: 5_000, timeoutMsg: 'la barra no tomó el foco' },
  );
  await s.browser.keys([Key.Ctrl, 'a']);
  await s.browser.keys(text.split(''));
}
const shot = async (name: string) => {
  if (process.env.SHOTS) await s.browser.saveScreenshot(`${process.env.SHOTS}/${name}.png`);
};

it('busca sin tildes, recorre las coincidencias y las deja legibles y a la vista', async () => {
  await open('flujo.mmd', 'Paso 40');
  await find('cancion');
  await waitCount('1/3');
  await s.browser.waitUntil(async () => (await state()).inside, { timeout: 5_000, timeoutMsg: 'coincidencia fuera de la vista' });
  expect((await state()).height).toBeGreaterThan(10);
  await shot('html');
  await s.browser.keys(['Enter']);
  await waitCount('2/3');
  await s.browser.keys(['Enter']);
  await waitCount('3/3');
  expect((await state()).inside).toBe(true);
  await s.browser.keys([Key.Shift, 'Enter']);
  await waitCount('2/3');
});

it('una etiqueta partida en dos líneas se encuentra como una frase, y Esc cierra', async () => {
  await find('cancion inicial');
  await waitCount('1/1');
  await s.browser.keys(['Escape']);
  await s.browser.$(INPUT).waitForExist({ reverse: true, timeout: 5_000 });
});

it('encuentra el texto SVG (sin etiquetas HTML) y la marca cae sobre él', async () => {
  for (const [file, label, query, total] of [
    ['texto.mmd', 'Otro', 'servicio web', 1],
    ['secuencia.mmd', 'Responde', 'datos', 2],
    ['d2.d2', 'Base', 'pagos', 1],
  ] as const) {
    await open(file, label);
    await find(query);
    await waitCount(`1/${total}`);
    await shot(file);
    const gap = (await s.browser.execute((q: string) => {
      const pane = [...document.querySelectorAll<HTMLElement>('.preview-pane')].find((e) => e.offsetParent)!;
      const m = pane.querySelector('.match.active')!.getBoundingClientRect();
      const gaps = [...pane.querySelectorAll('.svg-container text')]
        .filter((e) => e.textContent!.toLowerCase().includes(q))
        .map((e) => e.getBoundingClientRect())
        .map((r) => Math.max(r.left - m.left, m.right - r.right, r.top - m.top, m.bottom - r.bottom));
      return Math.min(...gaps);
    }, query)) as number;
    expect(gap).toBeLessThan(6);
    await s.browser.keys(['Escape']);
  }
});

it('con el foco en el código, Ctrl+F busca en el código', async () => {
  await s.browser.keys([Key.Alt, 'e']);
  const editor = s.browser.$('.editor-pane .cm-content[contenteditable="true"]');
  await editor.waitForExist({ timeout: 10_000 });
  await editor.click();
  await s.browser.keys([Key.Ctrl, 'f']);
  await s.browser.$('.editor-pane .cm-search').waitForExist({ timeout: 5_000 });
  expect(await s.browser.$(INPUT).isExisting()).toBe(false);
});
