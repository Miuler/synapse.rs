// Archivos .dbml: se renderizan localmente en Rust con charts-rs como diagrama ER,
// los errores de sintaxis se muestran en el editor, y se pueden exportar a SVG y PNG.
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

let s: Session;

const SAMPLE_DBML = `Table users {
  id integer [pk]
  email varchar [unique]
}

Table orders {
  id integer [pk]
  user_id integer
}

Ref: orders.user_id > users.id
`;

const BROKEN_DBML = `Table broken {
  id integer [pk]
`;

beforeAll(async () => {
  s = await startApp({
    'esquema.dbml': SAMPLE_DBML,
    'roto.dbml': BROKEN_DBML,
  });
  await s.browser.$('.file-tree-item[data-path="esquema.dbml"]').waitForExist({ timeout: 30_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
});

const svgText = () =>
  s.browser.execute(() =>
    [...document.querySelectorAll('svg text')].map((t) => t.textContent ?? '').join('\n'),
  ) as Promise<string>;

it('renderiza un archivo .dbml localmente como diagrama ER SVG', async () => {
  await s.browser.$('.file-tree-item[data-path="esquema.dbml"]').click();
  await s.browser.waitUntil(
    async () => {
      const txt = await svgText();
      return txt.includes('users') && txt.includes('orders');
    },
    { timeout: 15_000, timeoutMsg: 'no se renderizó el diagrama ER de esquema.dbml' },
  );
}, 60_000);

it('al editar el DBML se vuelve a renderizar en vivo', async () => {
  const content = s.browser.$('.cm-editor .cm-content');
  if (!(await content.isExisting())) await s.browser.keys(['F2']);
  await content.waitForExist({ timeout: 10_000 });
  await s.browser.$('.cm-content .cm-line').click();
  await s.browser.keys(['Control', 'End']);
  await s.browser.keys(['Enter']);
  await s.browser.keys('Table pagos { id int }'.split(''));
  await s.browser.waitUntil(async () => (await svgText()).includes('pagos'), {
    timeout: 15_000,
    timeoutMsg: 'no se actualizó el diagrama DBML tras editar',
  });
}, 60_000);

it('muestra diagnóstico en el editor cuando el archivo .dbml tiene un error de sintaxis', async () => {
  await s.browser.$('.file-tree-item[data-path="roto.dbml"]').click();
  const content = s.browser.$('.cm-editor .cm-content');
  if (!(await content.isExisting())) await s.browser.keys(['F2']);
  await content.waitForExist({ timeout: 10_000 });
  await s.browser.waitUntil(
    () =>
      s.browser.execute(
        () => document.querySelectorAll('.cm-lintRange-error, .cm-lint-marker-error').length > 0,
      ) as Promise<boolean>,
    { timeout: 15_000, timeoutMsg: 'no apareció diagnóstico de error en el editor DBML' },
  );
}, 60_000);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

it('exporta un archivo .dbml a SVG y PNG desde el explorador', async () => {
  for (const [label, rel] of [
    ['Exportar como SVG', 'esquema.svg'],
    ['Exportar como PNG', 'esquema.png'],
  ]) {
    await s.browser.$('.file-tree-item[data-path="esquema.dbml"]').click({ button: 'right' });
    const item = s.browser.$(`//div[@role="menuitem"][contains(., "${label}")]`);
    await item.waitForExist({ timeout: 5_000 });
    await item.click();
    await s.browser.waitUntil(async () => existsSync(join(s.vault, rel)), { timeout: 20_000 });
  }
  const svg = readFileSync(join(s.vault, 'esquema.svg'), 'utf8');
  expect(svg).toContain('<svg');
  expect(svg).toContain('users');
  expect(readFileSync(join(s.vault, 'esquema.png')).subarray(0, 4).equals(PNG_SIGNATURE)).toBe(true);
}, 60_000);
