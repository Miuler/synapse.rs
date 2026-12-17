// El buscador de un tablero mira también la descripción, y las columnas de la tabla se eligen y se
// guardan en el frontmatter.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

const files: Record<string, string> = {
  'Equipo.board.md': `---
type: board
format: 2
default_view: table
columns:
  - { id: "todo", label: "Por hacer", color: "" }
---

## Order

- t1
- t2
`,
  'Equipo.board/t1.md': '# Primera\n\n- status: todo\n\n## Description\n\nRevisar el emisor\n',
  'Equipo.board/t2.md': '# Segunda\n\n- status: todo\n- tags: receptor\n',
};

let s: Session;
beforeAll(async () => {
  s = await startApp(files);
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').click();
  await s.browser.$('.table-view tbody tr').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(() => s?.close());

const titles = () =>
  s.browser.execute(() =>
    [...document.querySelectorAll<HTMLInputElement>('.table-view .col-title input')].map((i) => i.value),
  ) as Promise<string[]>;
const until = (check: () => boolean | Promise<boolean>, what: string) =>
  s.browser.waitUntil(async () => check(), { timeout: 15_000, timeoutMsg: what });

it('busca por descripción y por etiqueta, sin tildes ni mayúsculas', async () => {
  const search = s.browser.$('.board-search input');
  for (const [query, found] of [['EMISOR', 'Primera'], ['receptor', 'Segunda']]) {
    await search.setValue(query);
    await until(async () => (await titles()).join() === found, `solo ${found}`);
  }
  await search.setValue('nada de nada');
  await until(async () => (await titles()).length === 0, 'sin resultados');
}, 60_000);

it('ocultar una columna la quita y queda en el frontmatter', async () => {
  await s.browser.$('.column-picker summary').click();
  await s.browser.$('//div[@class[contains(.,"column-list")]]//label[contains(.,"Inicio")]/input').click();
  await until(() => readFileSync(join(s.vault, 'Equipo.board.md'), 'utf8').includes('fields:'), 'guardado');
  const saved = readFileSync(join(s.vault, 'Equipo.board.md'), 'utf8');
  expect(saved).toMatch(/table:[\s\S]*title/);
  expect(saved).not.toMatch(/\bstart\b/);
  expect(await s.browser.$('.table-view th [data-sort="start"]').isExisting()).toBe(false);
}, 60_000);
