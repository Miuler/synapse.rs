// Las tareas que el tablero escribe (comentar, cambiar de columna) no entran en «Recientes»: no se
// abrieron, solo cambiaron en disco. Lo abierto en una pestaña sí entra.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

const board = `---
type: board
format: 2
default_view: kanban
columns:
  - { id: "todo", label: "Por hacer", color: "var(--text-muted)" }
  - { id: "doing", label: "En progreso", color: "var(--accent)" }
---

## Order

- ado-1
- ado-2
`;

const task = (title: string) => `# ${title}\n\n- status: todo\n\n## Description\n\nTexto\n\n## Activity\n`;

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'Equipo.board.md': board,
    'Equipo.board/ado-1.md': task('Primera'),
    'Equipo.board/ado-2.md': task('Segunda'),
    'Nota.md': '# Nota\n',
  });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').click();
  await s.browser.$('.kanban-view .card').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(() => s?.close());

const pane = '.tab-pane:not(.hidden)';
const recents = () =>
  s.browser.execute(() => (window as any).__TAURI_INTERNALS__.invoke('get_recent_notes_command', { limit: 15 })) as Promise<string[]>;

it('comentar y mover tarjetas no mete sus archivos en recientes', async () => {
  await s.browser.$(`${pane} .card[data-task="ado-1"] .card-title`).doubleClick();
  await s.browser.$('.task-dialog .comment-form .cm-content').waitForExist({ timeout: 10_000 });
  await s.browser.$('.task-dialog .comment-form .cm-content').click();
  await s.browser.keys('hola');
  await s.browser.keys(['Enter']);
  await s.browser.$('.task-dialog .resizable-dialog-close').click();
  await s.browser.$('.task-dialog').waitForExist({ reverse: true, timeout: 5_000 });

  await s.browser.execute((p) => (document.querySelector(`${p} .card[data-task="ado-2"]`) as HTMLElement).focus(), pane);
  await s.browser.keys(['Shift', 'ArrowRight']);
  await s.browser.waitUntil(
    () => s.browser.execute(() => !!document.querySelector('.tab-pane:not(.hidden) .kanban-col:nth-child(2) .card[data-task="ado-2"]')),
    { timeout: 10_000, timeoutMsg: 'no se movió la tarjeta' },
  );
  // Da tiempo a que el vigilante avise de los cambios y se relean
  await s.browser.pause(2500);
  expect(await recents()).toEqual(['Equipo.board.md']);

  await s.browser.$('.file-tree-item[data-path="Nota.md"]').click();
  await s.browser.waitUntil(async () => (await recents())[0] === 'Nota.md', { timeout: 10_000, timeoutMsg: 'abrir una nota no la anota' });
}, 90_000);
