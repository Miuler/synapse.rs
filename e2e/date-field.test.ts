// El calendario de las fechas de una tarea es el propio y lo elegido queda en el archivo.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'Equipo.board.md': '---\ntype: board\nformat: 2\ndefault_view: table\ncolumns:\n  - { id: "todo", label: "Por hacer", color: "" }\n---\n\n## Order\n\n- t1\n',
    'Equipo.board/t1.md': '# Primera\n\n- status: todo\n- start: 2026-11-26\n',
  });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').click();
  await s.browser.$('.table-view tbody tr').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(() => s?.close());

it('elegir un día en el calendario lo guarda', async () => {
  expect(await s.browser.$('.table-view .date-field input').getValue()).toBe('26/11/2026');
  await s.browser.$('.table-view .date-field button').click();
  await s.browser.$('.date-popup').waitForExist({ timeout: 5_000 });
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/calendario.png`);
  await s.browser.$('.date-popup [data-bits-day][data-value="2026-11-10"]').click();
  await s.browser.waitUntil(async () => readFileSync(join(s.vault, 'Equipo.board/t1.md'), 'utf8').includes('start: 2026-11-10'), { timeout: 10_000 });
}, 60_000);

it('el calendario queda por encima del detalle de la tarea', async () => {
  await s.browser.$('.table-view .col-actions .icon-btn:not(.danger)').click();
  // El segundo campo es «Inicio», con fecha: el calendario abre en su mes
  await s.browser.$('.resizable-dialog .date-field button').waitForClickable({ timeout: 5_000 });
  await s.browser.$$('.resizable-dialog .date-field button')[1].click();
  const day = s.browser.$('.date-popup [data-bits-day][data-value="2026-11-12"]');
  await day.waitForExist({ timeout: 5_000 });
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/calendario-dialogo.png`);
  // WebDriver rechaza el clic si otro elemento tapa el día
  await day.click();
  await s.browser.waitUntil(async () => /2026-11-12/.test(readFileSync(join(s.vault, 'Equipo.board/t1.md'), 'utf8')), { timeout: 10_000 });
  expect(await s.browser.$('.resizable-dialog').isExisting()).toBe(true);
}, 60_000);
