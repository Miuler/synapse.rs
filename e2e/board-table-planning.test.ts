// La tabla: responsable y prioridad se editan en la fila, se agrupa por responsable, la selección en
// lote cambia varias tareas en un solo guardado y el borrado en lote pide confirmación.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'Plan.board.md': '---\ntype: board\nformat: 2\ndefault_view: table\ncolumns:\n  - { id: "todo", label: "Por hacer", color: "" }\n  - { id: "doing", label: "En curso", color: "" }\n---\n\n## Order\n\n- a\n- b\n- c\n',
    'Plan.board/a.md': '# Alfa\n\n- status: todo\n- assignee: Ana\n- priority: 2\n',
    'Plan.board/b.md': '# Beta\n\n- status: todo\n- priority: 1\n',
    'Plan.board/c.md': '# Gamma\n\n- status: doing\n- assignee: Ana\n',
  });
  await s.browser.$('.file-tree-item[data-path="Plan.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Plan.board.md"]').click();
  await s.browser.$('.table-view tbody tr').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

const file = (id: string) => join(s.vault, `Plan.board/${id}.md`);
const read = (id: string) => readFileSync(file(id), 'utf8');
const until = (check: () => boolean | Promise<boolean>, what: string) =>
  s.browser.waitUntil(async () => check(), { timeout: 15_000, timeoutMsg: what });

/** Fila de la tabla de una tarea, buscada por su id en la primera celda. */
const rowScript = `const rowOf = (id) => [...document.querySelectorAll('.tab-pane:not(.hidden) .table-view tbody tr')].find((r) => r.querySelector('td.col-id code')?.textContent === id);`;

const setSelect = (selector: string, value: string) =>
  s.browser.execute(
    (selector, value) => {
      const select = document.querySelector(`.tab-pane:not(.hidden) ${selector}`) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    selector,
    value,
  );
const countRows = (selector: string) =>
  s.browser.execute((selector) => document.querySelectorAll(`.tab-pane:not(.hidden) .table-view ${selector}`).length, selector) as Promise<number>;

it('responsable se edita en la fila y se guarda en la tarea', async () => {
  await s.browser.execute((script) => {
    const rowOf = new Function(`${script}; return rowOf;`)();
    const input = rowOf('b').querySelector('td.cell-assignee input') as HTMLInputElement;
    input.value = 'Luis';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, rowScript);
  await until(() => read('b').includes('assignee: Luis'), 'no se guardó el responsable');
  // La vista también lo recoge: la fila de b muestra el nuevo responsable
  await until(
    () =>
      s.browser.execute((script) => {
        const rowOf = new Function(`${script}; return rowOf;`)();
        return (rowOf('b')?.querySelector('td.cell-assignee input') as HTMLInputElement | undefined)?.value === 'Luis';
      }, rowScript),
    'la tabla no muestra el responsable nuevo',
  );
});

it('agrupar por responsable muestra un grupo por valor y plegar oculta sus filas', async () => {
  await setSelect('.table-tools select', 'assignee');
  await until(async () => (await countRows('tr.group-row')) === 2, 'no salieron los dos grupos');
  await s.browser.execute(() => (document.querySelector('.tab-pane:not(.hidden) .table-view tr.group-row .group-toggle') as HTMLElement).click());
  try {
    expect(await countRows('tbody tr:not(.group-row)')).toBe(1);
  } finally {
    await s.browser.execute(() => (document.querySelector('.tab-pane:not(.hidden) .table-view tr.group-row .group-toggle') as HTMLElement).click());
    await setSelect('.table-tools select', 'none');
  }
});

it('la selección en lote cambia el estado de varias tareas a la vez', async () => {
  await s.browser.execute((script) => {
    const rowOf = new Function(`${script}; return rowOf;`)();
    for (const id of ['a', 'b']) (rowOf(id).querySelector('td.col-select input') as HTMLInputElement).click();
  }, rowScript);
  await s.browser.$('.tab-pane:not(.hidden) .bulk').waitForExist({ timeout: 5_000 });
  await setSelect('.bulk select', 'doing');
  await until(() => read('a').includes('status: doing') && read('b').includes('status: doing'), 'no cambió el estado en lote');
});

it('el borrado en lote pide confirmación y quita las tareas marcadas', async () => {
  // La selección de antes sigue puesta: se quita para que solo cuente c
  await s.browser.$('.tab-pane:not(.hidden) .bulk .tool-btn:last-child').click();
  await s.browser.$('.tab-pane:not(.hidden) .bulk').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.execute((script) => {
    const rowOf = new Function(`${script}; return rowOf;`)();
    (rowOf('c').querySelector('td.col-select input') as HTMLInputElement).click();
  }, rowScript);
  await s.browser.$('.tab-pane:not(.hidden) .bulk .danger').click();
  await s.browser.$('.confirm-dialog-btn.confirm').waitForClickable({ timeout: 5_000 });
  await s.browser.$('.confirm-dialog-btn.confirm').click();
  await until(() => !existsSync(file('c')), 'no se borró la tarea marcada');
  expect(existsSync(file('a'))).toBe(true);
});
