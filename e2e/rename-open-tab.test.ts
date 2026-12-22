// Renombrar un archivo abierto (desde la ruta o el explorador) conserva su pestaña con el nombre nuevo.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

const tableBoard = `---
type: board
default_view: table
---

| id | title | status |
| --- | --- | --- |
| t1 | Una | todo |
`;

const folderBoard = `---
type: board
format: 2
default_view: kanban
columns:
  - { id: "todo", label: "Por hacer", color: "var(--text-muted)" }
---

## Order

- t1
`;

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'sub/t.board.md': tableBoard,
    'enlaza.md': '[[plan.board]] y [la tarea](plan.board/t1.md) y [[plan.board/t1]]\n',
    'plan.board.md': folderBoard,
    'plan.board/t1.md': '# Una\n\n- status: todo\n',
    'table.board.md': tableBoard,
    'carpeta.board.md': folderBoard,
    'carpeta.board/t1.md': '# Una\n\n- status: todo\n',
  });
}, 120_000);

afterAll(async () => {
  await s?.close();
});

const tab = (path: string) => s.browser.$(`.tab-title-container[data-path="${path}"]`);

async function open(path: string) {
  const item = s.browser.$(`.file-tree-item[data-path="${path}"]`);
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await tab(path).waitForExist({ timeout: 15_000 });
  await s.browser.$('.tab-pane:not(.hidden) .breadcrumb-btn.file-btn').waitForExist({ timeout: 15_000 });
  await s.browser.pause(1500);
}

async function renameFromBreadcrumb(path: string, newName: string) {
  await s.browser.$('.tab-pane:not(.hidden) .breadcrumb-btn.file-btn').click();
  const input = s.browser.$('.breadcrumb-rename-input');
  await input.waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => document.querySelector<HTMLInputElement>('.breadcrumb-rename-input')!.select());
  await s.browser.keys([...newName, 'Enter']);
  await s.browser.waitUntil(() => existsSync(join(s.vault, newName)), { timeout: 15_000 });
  // El aviso del vigilante de archivos llega después
  await s.browser.pause(3000);
  expect(existsSync(join(s.vault, path))).toBe(false);
}

for (const [from, to] of [['table.board.md', 'tabla2.board.md'], ['carpeta.board.md', 'carpeta2.board.md']]) {
  it(`${from} sigue abierto tras renombrarlo`, async () => {
    await open(from);
    await renameFromBreadcrumb(from, to);
    expect(await tab(to).isExisting()).toBe(true);
    expect(await tab(from).isExisting()).toBe(false);
  }, 60_000);
}

it('renombrar desde el explorador un tablero editado dentro de una carpeta', async () => {
  const folder = s.browser.$('.file-tree-item[data-path="sub"]');
  await folder.click();
  await open('sub/t.board.md');
  // Editar (cambiar el filtro escribe el tablero) y renombrar enseguida
  const item = s.browser.$('.file-tree-item[data-path="sub/t.board.md"]');
  await item.click();
  await s.browser.keys(['Shift', 'F6']);
  const prompt = s.browser.$('[role="dialog"] input, .prompt-dialog input');
  await prompt.waitForExist({ timeout: 5_000 });
  await prompt.setValue('u.board.md');
  await s.browser.keys(['Enter']);
  await s.browser.waitUntil(() => existsSync(join(s.vault, 'sub/u.board.md')), { timeout: 15_000 });
  await s.browser.pause(5000);
  expect(await tab('sub/u.board.md').isExisting()).toBe(true);
}, 90_000);

it('renombrar la carpeta que contiene un tablero abierto', async () => {
  await s.browser.$('.file-tree-item[data-path="sub"]').click();
  await s.browser.keys(['Shift', 'F6']);
  const prompt = s.browser.$('[role="dialog"] input, .prompt-dialog input');
  await prompt.waitForExist({ timeout: 5_000 });
  await prompt.setValue('sub2');
  await s.browser.keys(['Enter']);
  await s.browser.waitUntil(() => existsSync(join(s.vault, 'sub2')), { timeout: 15_000 });
  await s.browser.pause(5000);
  expect(await tab('sub2/u.board.md').isExisting()).toBe(true);
}, 90_000);

it('los enlaces de otras notas siguen al nombre nuevo', async () => {
  await open('plan.board.md');
  await renameFromBreadcrumb('plan.board.md', 'plan2.board.md');
  expect(await tab('plan2.board.md').isExisting()).toBe(true);
  expect(readFileSync(join(s.vault, 'enlaza.md'), 'utf8')).toBe(
    '[[plan2.board]] y [la tarea](plan2.board/t1.md) y [[plan2.board/t1]]\n',
  );
}, 90_000);
