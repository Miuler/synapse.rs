// El id de la cabecera del detalle de una tarea copia lo mismo que «Copiar tarjeta» del kanban, y
// los enlaces al proveedor se abren en el navegador del sistema (en las e2e solo se anotan).
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

const URL_1 = 'https://ejemplo.invalid/org/Demo/_workitems/edit/1';
const board = `---
type: board
format: 2
default_view: kanban
columns:
  - { id: "todo", label: "Por hacer", color: "var(--text-muted)" }
---

## Order

- ado-1
`;

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'Equipo.board.md': board,
    'Equipo.board/ado-1.md': `# Primera\n\n- status: todo\n- type: Task\n- key: AB#1\n- url: ${URL_1}\n- progress: 40%\n`,
  });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').click();
  await s.browser.$('.kanban-view .card').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(() => s?.close());

const clipboard = () => spawnSync('xclip', ['-selection', 'clipboard', '-o'], { encoding: 'utf8', timeout: 5_000 }).stdout;
// xclip se queda sirviendo la selección: sin soltar la salida, spawnSync esperaría para siempre
const resetClipboard = () => spawnSync('sh', ['-c', 'printf x | xclip -selection clipboard >/dev/null 2>&1'], { timeout: 5_000 });
const opened = () => s.browser.execute(() => (window as any).__synapseOpenedUrls ?? []) as Promise<string[]>;

it('el enlace de la tarjeta del kanban se abre en el navegador', async () => {
  await s.browser.$('.tab-pane:not(.hidden) .card-link').click();
  await s.browser.waitUntil(async () => (await opened()).includes(URL_1), { timeout: 5_000, timeoutMsg: 'no se abrió' });
}, 30_000);

it('el id de la cabecera copia la tarjeta y sus iconos copian y abren en el proveedor', async () => {
  await s.browser.$('.tab-pane:not(.hidden) .card[data-task="ado-1"] .card-title').doubleClick();
  await s.browser.$('.task-dialog .task-id').waitForExist({ timeout: 10_000 });
  resetClipboard();
  await s.browser.$('.task-dialog .task-id').click();
  await s.browser.waitUntil(() => clipboard() !== 'x', { timeout: 5_000, timeoutMsg: 'no se copió' });
  const fromId = clipboard();
  expect(fromId.trim().endsWith('(ADO#1): Primera (40%)')).toBe(true);

  resetClipboard();
  await s.browser.$('.task-dialog .task-id-copy').click();
  await s.browser.waitUntil(() => clipboard() !== 'x', { timeout: 5_000, timeoutMsg: 'el icono no copió' });
  expect(clipboard()).toBe(fromId);

  await s.browser.execute(() => ((window as any).__synapseOpenedUrls = []));
  await s.browser.$('.task-dialog .task-id-open').click();
  await s.browser.waitUntil(async () => (await opened()).includes(URL_1), { timeout: 5_000, timeoutMsg: 'el icono no abrió' });

  await s.browser.execute(() => ((window as any).__synapseOpenedUrls = []));
  await s.browser.$('.task-dialog .detail-key a').click();
  await s.browser.waitUntil(async () => (await opened()).includes(URL_1), { timeout: 5_000, timeoutMsg: 'la referencia no abrió' });
}, 60_000);
