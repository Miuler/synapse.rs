// El Kanban agrupa en calles por un campo: una fila de columnas por valor, y «sin asignar» aparte.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'Calles.board.md': '---\ntype: board\nformat: 2\ndefault_view: kanban\ncolumns:\n  - { id: "todo", label: "Por hacer", color: "" }\n  - { id: "doing", label: "En curso", color: "" }\n---\n\n## Order\n\n- a\n- b\n- c\n',
    'Calles.board/a.md': '# Alfa\n\n- status: todo\n- assignee: Ana\n',
    'Calles.board/b.md': '# Beta\n\n- status: doing\n',
    'Calles.board/c.md': '# Gamma\n\n- status: todo\n- assignee: Luis\n',
  });
  await s.browser.$('.file-tree-item[data-path="Calles.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Calles.board.md"]').click();
  await s.browser.$('.kanban-view .card').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

it('sin calles hay una sola fila de columnas', async () => {
  expect(await s.browser.execute(() => document.querySelectorAll('.tab-pane:not(.hidden) .kanban-view .lane').length)).toBe(1);
});

it('por responsable hay una calle por valor, con sus tarjetas en cada columna', async () => {
  await s.browser.execute(() => {
    const select = document.querySelector('.tab-pane:not(.hidden) .board-toolbar .board-group select') as HTMLSelectElement;
    select.value = 'assignee';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelectorAll('.tab-pane:not(.hidden) .kanban-view .lane').length)) === 3,
    { timeout: 10_000, timeoutMsg: 'no salieron las tres calles' },
  );
  const titles = await s.browser.execute(() =>
    [...document.querySelectorAll('.tab-pane:not(.hidden) .kanban-view .lane-title')].map((el) => el.textContent?.trim()),
  );
  // En el orden de la primera tarea de cada calle
  expect(titles).toEqual(['Ana 1', 'Sin asignar 1', 'Luis 1']);
});
