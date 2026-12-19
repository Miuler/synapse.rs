// Con «progress_from: remaining_percent», el avance de un tablero de carpeta viaja con Azure DevOps
// en «Remaining Work» como porcentaje restante (avance = 100 − Remaining Work). Azure es de mentira.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

const item = { id: 7, rev: 1, title: 'Documentar API', state: 'In Progress', remaining: 30 };
const writes: unknown[] = [];

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const workItem = () => ({
      id: item.id,
      rev: item.rev,
      fields: {
        'System.Title': item.title,
        'System.State': item.state,
        'System.WorkItemType': 'Task',
        'Microsoft.VSTS.Scheduling.RemainingWork': item.remaining,
      },
    });
    if (request.method === 'GET' && path.endsWith('/comments')) return Response.json({ comments: [] });
    if (request.method === 'GET') return Response.json({ value: [] });
    const body = (await request.json()) as any;
    if (path.endsWith('/wit/wiql')) return Response.json({ workItems: [{ id: item.id }] });
    if (path.endsWith('/wit/workitemsbatch')) return Response.json({ value: [workItem()] });
    if (/\/workitems\/7$/.test(path)) {
      writes.push(body.slice(1));
      for (const op of body) if (op.path === '/fields/Microsoft.VSTS.Scheduling.RemainingWork') item.remaining = op.value;
      item.rev++;
      return Response.json(workItem());
    }
    return Response.json({ message: `ruta inesperada ${path}` }, { status: 500 });
  },
});

const board = `---
type: board
format: 2
default_view: kanban
columns:
  - { id: "todo", label: "Por hacer", color: "var(--text-muted)" }
  - { id: "doing", label: "En progreso", color: "var(--accent)" }
source:
  provider: azure_devops
  connection: pruebas
  scope: ${server.url.origin}/org/Demo
  progress_from: remaining_percent
---

## Order
`;

let s: Session;
const keyring = mkdtempSync(join(tmpdir(), 'synapse-llavero-'));
const saved = process.env.SYNAPSE_KEYRING_FILE;

beforeAll(async () => {
  process.env.SYNAPSE_KEYRING_FILE = keyring;
  writeFileSync(join(keyring, 'issues-pruebas'), 'token-falso');
  s = await startApp({ 'Equipo.board.md': board });
  const config = join(s.home, '.config/synapsers');
  mkdirSync(config, { recursive: true });
  const connection = { id: 'pruebas', provider: 'azure_devops', name: 'Pruebas', server: `${server.url.origin}/org` };
  writeFileSync(join(config, 'config.jsonc'), JSON.stringify({ issues: { connections: [connection] } }));
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="Equipo.board.md"]').click();
  await s.browser.$('.issues-pull').waitForExist({ timeout: 15_000 });
}, 120_000);
afterAll(async () => {
  if (saved === undefined) delete process.env.SYNAPSE_KEYRING_FILE;
  else process.env.SYNAPSE_KEYRING_FILE = saved;
  server.stop(true);
  await s?.close();
  rmSync(keyring, { recursive: true, force: true });
});

const taskPath = () => join(s.vault, 'Equipo.board', readdirSync(join(s.vault, 'Equipo.board')).find((f) => f.includes('7'))!);
const task = () => readFileSync(taskPath(), 'utf8');
const until = (check: () => boolean | Promise<boolean>, what: string) =>
  s.browser.waitUntil(async () => { try { return await check(); } catch { return false; } }, { timeout: 15_000, timeoutMsg: what });
const status = () => s.browser.execute(() => document.querySelector('.issues-status')?.textContent ?? '') as Promise<string>;

it('«Traer» pone 100 − Remaining Work y lo anota en el vínculo', async () => {
  await s.browser.$('.issues-pull').click();
  await until(() => task().includes('- progress: 70%'), 'no se trajo el avance');
  expect(task()).toContain('"progress":70');
  expect(writes).toEqual([]);
}, 60_000);

it('el avance cambiado aquí se revisa y se envía como 100 − avance', async () => {
  writeFileSync(taskPath(), task().replace('- progress: 70%', '- progress: 80%'));
  // El tablero relee lo que cambia por fuera
  await s.browser.pause(2_000);
  await s.browser.$('.issues-push').click();
  await s.browser.$('.issues-confirm').waitForExist({ timeout: 15_000 });
  expect(await s.browser.$('.issues-dialog').getText()).toContain('Avance: 70% → 80%');
  await s.browser.$('.issues-confirm').click();
  await until(async () => (await status()).includes('1 actualizadas'), 'no se envió');
  expect(writes).toEqual([[{ op: 'add', path: '/fields/Microsoft.VSTS.Scheduling.RemainingWork', value: 20 }]]);
  await until(() => task().includes('"progress":80'), 'no se actualizó el vínculo');

  await s.browser.$('.issues-push').click();
  await until(async () => (await status()).includes('No hay nada que enviar'), 'volvió a proponer el avance');
}, 90_000);

it('la opción se quita desde la configuración del tablero', async () => {
  await s.browser.$('.issues-settings').click();
  await s.browser.$('.issues-dialog [role="tab"]:nth-child(2)').waitForExist({ timeout: 15_000 });
  await s.browser.$('.issues-dialog [role="tab"]:nth-child(2)').click();
  const option = await s.browser.$('.issues-dialog input[name="progress_from"]');
  await option.waitForExist({ timeout: 15_000 });
  expect(await option.isSelected()).toBe(true);
  await s.browser.$('.issues-dialog .progress-from').click();
  await s.browser.$('.issues-dialog button[type="submit"]').click();
  await until(() => !readFileSync(join(s.vault, 'Equipo.board.md'), 'utf8').includes('progress_from'), 'no se quitó la opción');
}, 60_000);
