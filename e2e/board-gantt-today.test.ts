// Al abrir el Gantt, y al volver a él desde otra vista, el calendario empieza en hoy y se queda ahí.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  const today = new Date().toLocaleDateString('sv-SE');
  s = await startApp({
    'T.board.md': '---\ntype: board\nformat: 2\ndefault_view: gantt\ncolumns:\n  - { id: "todo", label: "Por hacer", color: "" }\n---\n\n## Order\n\n- t1\n- t2\n',
    'T.board/t1.md': '# Vieja\n\n- status: todo\n- start: 2026-01-12\n- duration: 3d\n',
    'T.board/t2.md': `# Hoy\n\n- status: todo\n- start: ${today}\n- duration: 2d\n`,
  });
  await s.browser.$('.file-tree-item[data-path="T.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="T.board.md"]').click();
  await s.browser.$('.gantt-bar').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(() => s?.close());

/** Distancia entre el borde izquierdo de la zona visible y la línea de hoy. */
const todayOffset = () =>
  s.browser.execute(() => {
    const view = document.querySelector('.gantt-view') as HTMLElement;
    const line = document.querySelector('.today-line') as HTMLElement;
    return { left: line.getBoundingClientRect().left - view.getBoundingClientRect().left, scroll: view.scrollLeft, width: view.clientWidth };
  }) as Promise<{ left: number; scroll: number; width: number }>;

const settled = async () => {
  await s.browser.pause(2000);
  return todayOffset();
};

it('abre en hoy', async () => {
  const at = await settled();
  expect(at.scroll).toBeGreaterThan(0);
  expect(at.left).toBeLessThan(at.width);
});

it('al volver desde el Kanban sigue empezando en hoy', async () => {
  await s.browser.$('.view-switcher button:nth-child(2)').click();
  await s.browser.$('.kanban-view').waitForExist({ timeout: 10_000 });
  await s.browser.$('.view-switcher button:nth-child(3)').click();
  await s.browser.$('.gantt-bar').waitForExist({ timeout: 10_000 });
  const at = await settled();
  expect(at.scroll).toBeGreaterThan(0);
  expect(at.left).toBeLessThan(at.width);
});
