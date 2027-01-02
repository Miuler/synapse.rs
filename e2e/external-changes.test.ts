// Cambios hechos por otro programa: la lista y el explorador se actualizan sin volver a pedir toda
// la bóveda (`get_vault_notes`).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

let s: Session;

beforeAll(async () => {
  s = await startApp({
    'inicio.md': '# Inicio\n',
    'borrar/uno.md': '# Uno\n',
    'borrar/dos.md': '# Dos\n',
  });
  await s.browser.$('.file-tree-item[data-path="inicio.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

const resetLog = () => s.browser.execute(() => void ((window as any).__synapseIpcLog = []));
const commands = () =>
  s.browser.execute(() => ((window as any).__synapseIpcLog ?? []).map((e: { cmd: string }) => e.cmd)) as Promise<string[]>;
const node = (path: string) => s.browser.$(`.file-tree-item[data-path="${path}"]`);
const folder = (path: string) => s.browser.$(`.file-tree-item.folder[data-path="${path}"]`);

/** Espera a que la lista haya pedido los elementos cambiados y comprueba que no recargó todo. */
async function appliedWithoutReload() {
  await s.browser.waitUntil(async () => (await commands()).includes('get_vault_git_status'), {
    timeout: 15_000,
    timeoutMsg: 'no se aplicaron los cambios',
  });
  expect(await commands()).not.toContain('get_vault_notes');
}

/** Abre con Ctrl+O el primer resultado de `query` y espera su pestaña. */
async function quickOpen(query: string, path: string) {
  await s.browser.keys(['Control', 'o']);
  const dialog = '.quick-open-container:not(.is-inline)';
  const input = s.browser.$(`${dialog} .quick-open-command-root input`);
  await input.waitForExist({ timeout: 10_000 });
  await input.setValue(query);
  await s.browser.waitUntil(
    async () => (await s.browser.$$(`${dialog} .quick-open-results-container [data-command-item]`).length) > 0,
    { timeout: 10_000, timeoutMsg: `Ctrl+O no encuentra ${path}` },
  );
  await s.browser.keys(['Enter']);
  await s.browser.$(`.tab-title-container[data-path="${path}"]`).waitForExist({ timeout: 10_000 });
}

it('muestra una nota creada dentro de carpetas que no existían', async () => {
  await resetLog();
  mkdirSync(join(s.vault, 'a/b/c'), { recursive: true });
  writeFileSync(join(s.vault, 'a/b/c/nueva.md'), '# Nueva\n');
  await folder('a').waitForExist({ timeout: 15_000 });
  await appliedWithoutReload();
  for (const path of ['a', 'a/b', 'a/b/c']) {
    await folder(path).waitForExist({ timeout: 10_000 });
    await folder(path).click();
  }
  await node('a/b/c/nueva.md').waitForExist({ timeout: 10_000 });
  await quickOpen('nueva', 'a/b/c/nueva.md');
  expect(await commands()).not.toContain('get_vault_notes');
});

it('al modificar una nota no recarga la lista', async () => {
  await resetLog();
  writeFileSync(join(s.vault, 'inicio.md'), '# Inicio cambiado\n');
  await s.browser.waitUntil(async () => (await commands()).includes('get_vault_entries'), {
    timeout: 15_000,
    timeoutMsg: 'no pidió la nota cambiada',
  });
  await appliedWithoutReload();
  await node('inicio.md').waitForExist();
});

it('quita del explorador una carpeta borrada con sus notas', async () => {
  await folder('borrar').click();
  await node('borrar/uno.md').waitForExist({ timeout: 10_000 });
  await resetLog();
  rmSync(join(s.vault, 'borrar'), { recursive: true });
  await folder('borrar').waitForExist({ reverse: true, timeout: 15_000 });
  await node('borrar/uno.md').waitForExist({ reverse: true, timeout: 5_000 });
  await appliedWithoutReload();
  await node('a/b/c/nueva.md').waitForExist();
});
