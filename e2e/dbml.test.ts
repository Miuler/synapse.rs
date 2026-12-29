// Archivos .dbml: lienzo interactivo ER con Svelte Flow + dbml-rs (tablas arrastrables,
// agrupación por namespace/TableGroup, comentarios Note, persistencia de layout, edición en vivo,
// diagnósticos de sintaxis y exportación a SVG/PNG).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

let s: Session;

const SAMPLE_DBML = `Project ecommerce {
  database_type: 'PostgreSQL'
}

Enum billing.order_status {
  pending [note: 'Esperando pago']
  paid
}

Table auth.users {
  id integer [pk, increment]
  email varchar [unique, not null, note: 'Correo principal']
  Note: 'Cuentas registradas'
}

Table billing.orders {
  id integer [pk]
  user_id integer [not null]
  status billing.order_status
}

Ref: billing.orders.user_id > auth.users.id [delete: cascade]
`;

// Notas en la cabecera (`[note: ...]`), la del grupo lo bastante larga para ocupar varias líneas.
const HEADER_NOTES_DBML = `Table platform.operator [note: 'Nota de tabla en cabecera'] {
  id integer [pk]
}

TableGroup platform [color: #E67E22, note: 'HL7 FHIR R4: Organization, Practitioner, Patient. Incluye tablas de apoyo de la plataforma'] {
  platform.operator
}
`;

const BROKEN_DBML = `Table broken {
  id integer [pk]
`;

beforeAll(async () => {
  s = await startApp({
    'esquema.dbml': SAMPLE_DBML,
    'notas.dbml': HEADER_NOTES_DBML,
    'roto.dbml': BROKEN_DBML,
  });
  await s.browser.$('.file-tree-item[data-path="esquema.dbml"]').waitForExist({ timeout: 30_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('renderiza tablas agrupadas por namespace, enums y comentarios Note en el lienzo interactivo', async () => {
  await s.browser.$('.file-tree-item[data-path="esquema.dbml"]').click();
  await s.browser.$('[data-dbml-table="auth.users"]').waitForExist({ timeout: 15_000 });
  await s.browser.$('[data-dbml-table="billing.orders"]').waitForExist({ timeout: 15_000 });
  await s.browser.$('[data-dbml-group="auth"]').waitForExist({ timeout: 10_000 });
  await s.browser.$('[data-dbml-group="billing"]').waitForExist({ timeout: 10_000 });
  await s.browser.$('[data-dbml-enum="billing.order_status"]').waitForExist({ timeout: 10_000 });

  const notesVisible = await s.browser.execute(() => {
    const text = document.body.textContent ?? '';
    return text.includes('Cuentas registradas') && text.includes('Correo principal');
  });
  expect(notesVisible).toBe(true);
}, 60_000);

it('permite alternar agrupación (Plano / Namespace) y ocultar o mostrar notas', async () => {
  await s.browser.$('[data-dbml-group-mode="none"]').click();
  await s.browser.waitUntil(
    () => s.browser.execute(() => document.querySelectorAll('[data-dbml-group]').length === 0) as Promise<boolean>,
    { timeout: 10_000, timeoutMsg: 'los grupos deben desaparecer en modo plano' },
  );

  await s.browser.$('[data-dbml-group-mode="schema"]').click();
  await s.browser.$('[data-dbml-group="auth"]').waitForExist({ timeout: 10_000 });

  await s.browser.$('[data-dbml-toggle-notes]').click();
  await s.browser.waitUntil(
    () => s.browser.execute(() => document.querySelectorAll('.dbml-col-note').length === 0) as Promise<boolean>,
    { timeout: 10_000, timeoutMsg: 'las notas inline deben ocultarse' },
  );
  await s.browser.$('[data-dbml-toggle-notes]').click();
  await s.browser.waitUntil(
    () => s.browser.execute(() => document.querySelectorAll('.dbml-col-note').length > 0) as Promise<boolean>,
    { timeout: 10_000, timeoutMsg: 'las notas inline deben reaparecer' },
  );
}, 60_000);

it('al editar el DBML se agregan nuevas tablas en vivo', async () => {
  const content = s.browser.$('.cm-editor .cm-content');
  if (!(await content.isExisting())) await s.browser.keys(['F2']);
  await content.waitForExist({ timeout: 10_000 });
  await s.browser.$('.cm-content .cm-line').click();
  await s.browser.keys(['Home', 'Enter', 'ArrowUp']);
  await s.browser.$('.cm-content').addValue('Table pagos { id int');
  await s.browser.$('[data-dbml-table="pagos"]').waitForExist({
    timeout: 15_000,
    timeoutMsg: 'no apareció la tabla pagos tras editar',
  });
}, 60_000);

it('muestra diagnóstico en el editor cuando el archivo .dbml tiene un error de sintaxis', async () => {
  await s.browser.$('.file-tree-item[data-path="roto.dbml"]').click();
  await s.browser.$('.dbml-error-banner').waitForExist({
    timeout: 15_000,
    timeoutMsg: 'no apareció diagnóstico de error en el visor DBML',
  });
}, 60_000);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

it('exporta un archivo .dbml a SVG y PNG desde el explorador', async () => {
  for (const [label, rel] of [
    ['SVG', 'esquema.svg'],
    ['PNG', 'esquema.png'],
  ]) {
    await s.browser.$('.file-tree-item[data-path="esquema.dbml"]').click({ button: 'right' });
    const item = s.browser.$(`//div[@role="menuitem"][contains(., "${label}")]`);
    await item.waitForExist({ timeout: 5_000 });
    await item.click();
    await s.browser.waitUntil(async () => existsSync(join(s.vault, rel)), {
      timeout: 20_000,
      timeoutMsg: `no se creó el archivo exportado ${rel}`,
    });
  }
  const svg = readFileSync(join(s.vault, 'esquema.svg'), 'utf8');
  expect(svg).toContain('<svg');
  expect(svg).toContain('users');
  expect(readFileSync(join(s.vault, 'esquema.png')).subarray(0, 4).equals(PNG_SIGNATURE)).toBe(true);
}, 60_000);

it('muestra las notas de cabecera de tablas y grupos sin que las tablas las tapen', async () => {
  await s.browser.$('.file-tree-item[data-path="notas.dbml"]').click();
  await s.browser.$('[data-dbml-table="platform.operator"]').waitForExist({ timeout: 15_000 });
  await s.browser.$('.dbml-group-note').waitForExist({ timeout: 10_000 });
  const r = await s.browser.execute(() => {
    const note = document.querySelector('[data-dbml-group="platform"] .dbml-group-note')!;
    const span = note.querySelector('span')!;
    const table = document.querySelector('[data-dbml-table="platform.operator"]')!;
    return {
      group: note.textContent ?? '',
      table: table.textContent ?? '',
      gap: table.getBoundingClientRect().top - note.getBoundingClientRect().bottom,
      clipped: span.scrollHeight - span.clientHeight,
    };
  });
  expect(r.group).toContain('Incluye tablas de apoyo de la plataforma');
  expect(r.table).toContain('Nota de tabla en cabecera');
  expect(r.gap).toBeGreaterThanOrEqual(0);
  expect(r.clipped).toBeLessThanOrEqual(1);
}, 60_000);
