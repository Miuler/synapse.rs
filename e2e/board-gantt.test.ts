// En el Gantt la barra llega al vencimiento y arrastrarla mueve las dos fechas, guardando al soltar.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'G.board.md': '---\ntype: board\nformat: 2\ndefault_view: gantt\ncolumns:\n  - { id: "todo", label: "Por hacer", color: "" }\n---\n\n## Order\n\n- t1\n',
    'G.board/t1.md': '# Primera\n\n- status: todo\n- start: 2026-03-02\n- duration: 1d\n- due: 2026-03-06\n',
  });
  await s.browser.$('.file-tree-item[data-path="G.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="G.board.md"]').click();
  await s.browser.$('.gantt-bar').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(() => s?.close());

const task = () => readFileSync(join(s.vault, 'G.board/t1.md'), 'utf8');

it('la barra ocupa hasta el vencimiento y al soltarla guarda las dos fechas', async () => {
  const width = () => s.browser.execute(() => (document.querySelector('.gantt-bar') as HTMLElement).offsetWidth) as Promise<number>;
  expect(await width()).toBe(5 * 36);
  const pointer = (type: string, dx: number) =>
    s.browser.execute(
      (type, dx) => {
        const bar = document.querySelector('.gantt-bar') as HTMLElement;
        bar.setPointerCapture = () => {};
        bar.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: 500 + dx }));
      },
      type,
      dx,
    );
  await pointer('pointerdown', 0);
  await pointer('pointermove', 72);
  await s.browser.pause(800);
  expect(task()).toContain('start: 2026-03-02');
  await pointer('pointerup', 72);
  await s.browser.waitUntil(async () => task().includes('start: 2026-03-04'), { timeout: 10_000 });
  expect(task()).toContain('due: 2026-03-08');
}, 60_000);

it('el borde derecho cambia el vencimiento, se amplía el periodo y el doble clic abre la tarea', async () => {
  await s.browser.execute(() => {
    // Solo el de la barra: el explorador tiene otro tirador con la misma clase
    const handle = document.querySelector('.gantt .resize-handle') as HTMLElement;
    handle.setPointerCapture = () => {};
    (document.querySelector('.gantt-bar') as HTMLElement).setPointerCapture = () => {};
    for (const [type, x] of [['pointerdown', 500], ['pointermove', 572], ['pointerup', 572]] as const) {
      handle.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: x }));
    }
  });
  await s.browser.waitUntil(async () => task().includes('due: 2026-03-10'), { timeout: 10_000 });
  expect(task()).toContain('start: 2026-03-04');
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/gantt-dias.png`);
  await s.browser.$('.gantt-tools [data-zoom="month"]').click();
  expect(await s.browser.execute(() => (document.querySelector('.gantt-bar') as HTMLElement).offsetWidth)).toBe(7 * 7);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/gantt-meses.png`);
  // El Gantt abre en hoy y la barra es de marzo: se trae a la vista
  await s.browser.$('.gantt-bar').scrollIntoView({ block: 'center', inline: 'center' });
  await s.browser.$('.gantt-bar').doubleClick();
  await s.browser.$('.task-dialog').waitForExist({ timeout: 10_000 });
}, 60_000);
