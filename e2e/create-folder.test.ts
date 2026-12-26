// Crear carpetas desde el explorador (barra y menú contextual) usando PromptDialog
// en lugar de window.prompt (que no funciona en WKWebView de macOS).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Key } from 'webdriverio';
import { startApp, type Session } from './harness';

let s: Session;

beforeAll(async () => {
  s = await startApp({ 'nota.md': '# Nota\n' });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

it('crea una carpeta en la raíz desde el botón del explorador', async () => {
  await s.browser.$('button[aria-label="Nueva carpeta"]').click();
  const input = s.browser.$('.prompt-dialog-input');
  await input.waitForDisplayed({ timeout: 5_000 });
  await input.setValue('proyectos');
  const typed = await input.getValue();
  await s.browser.$('.prompt-dialog-btn.confirm').click();
  await s.browser.$('.prompt-dialog').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.waitUntil(() => existsSync(join(s.vault, 'proyectos')), {
    timeout: 5_000,
    timeoutMsg: `la carpeta proyectos no se creó en disco (typed=${JSON.stringify(typed)}, vault=${JSON.stringify(readdirSync(s.vault))})`,
  });
  await s.browser.$('.file-tree-item[data-path="proyectos"]').waitForExist({ timeout: 10_000 });
  expect(statSync(join(s.vault, 'proyectos')).isDirectory()).toBe(true);
});

it('crea una subcarpeta desde el menú contextual de una carpeta', async () => {
  await s.browser.execute(() => {
    const el = document.querySelector('.file-tree-item[data-path="proyectos"]')!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  });
  await s.browser.$('.context-menu-item').waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => {
    const item = [...document.querySelectorAll<HTMLElement>('.context-menu-item')].find(
      (el) => el.textContent?.trim() === 'Nueva carpeta',
    );
    item?.click();
  });
  const input = s.browser.$('.prompt-dialog-input');
  await input.waitForDisplayed({ timeout: 5_000 });
  await input.setValue('docs');
  await s.browser.keys(Key.Enter);
  await s.browser.$('.prompt-dialog').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.$('.file-tree-item[data-path="proyectos/docs"]').waitForExist({ timeout: 10_000 });
  expect(existsSync(join(s.vault, 'proyectos/docs'))).toBe(true);
  expect(statSync(join(s.vault, 'proyectos/docs')).isDirectory()).toBe(true);
});

async function openContextMenuAndClick(dataPath: string, label: string) {
  await s.browser.execute((p) => {
    const el = document.querySelector(`.file-tree-item[data-path="${p}"]`)!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  }, dataPath);
  await s.browser.$('.context-menu-item').waitForExist({ timeout: 5_000 });
  await s.browser.execute((text) => {
    const item = [...document.querySelectorAll<HTMLElement>('.context-menu-item')].find(
      (el) => el.textContent?.trim() === text,
    );
    item?.click();
  }, label);
}

it('renombra una carpeta usando PromptDialog', async () => {
  await openContextMenuAndClick('proyectos/docs', 'Renombrar');
  const input = s.browser.$('.prompt-dialog-input');
  await input.waitForDisplayed({ timeout: 5_000 });
  await input.setValue('guias');
  await s.browser.keys(Key.Enter);
  await s.browser.$('.prompt-dialog').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.$('.file-tree-item[data-path="proyectos/guias"]').waitForExist({ timeout: 10_000 });
  expect(existsSync(join(s.vault, 'proyectos/guias'))).toBe(true);
  expect(existsSync(join(s.vault, 'proyectos/docs'))).toBe(false);
});

const moveRows = () =>
  s.browser.execute(() =>
    [...document.querySelectorAll('.vault-move-item')].map((el) => ({
      text: el.textContent!.replace(/\s+/g, ' ').trim(),
      active: el.hasAttribute('data-selected'),
    })),
  ) as Promise<{ text: string; active: boolean }[]>;
const waitRows = (check: (rows: { text: string; active: boolean }[]) => boolean, timeoutMsg: string) =>
  s.browser.waitUntil(async () => check(await moveRows()), { timeout: 5_000, timeoutMsg });

async function openMove(path: string) {
  await openContextMenuAndClick(path, 'Mover a…');
  await s.browser.$('.vault-move-dialog .search-box-input').waitForDisplayed({ timeout: 5_000 });
  await s.browser.waitUntil(() => s.browser.execute(() => !!document.activeElement?.matches('.vault-move-dialog input')), {
    timeout: 5_000,
    timeoutMsg: 'el buscador no tomó el foco',
  });
}

it('«Mover a…» autocompleta solo carpetas y se elige con flechas y Enter', async () => {
  await openMove('nota.md');
  // Sin escribir: todas las carpetas (también la recién renombrada) y ningún archivo; la raíz no, ya está ahí
  await waitRows((r) => r.length === 2 && r[0].active, 'no salieron las dos carpetas');
  expect((await moveRows()).map((r) => r.text)).toEqual(['proyectos', 'guias proyectos/']);
  await s.browser.keys(Key.ArrowDown);
  await waitRows((r) => r[1].active, '↓ no pasó a la segunda');
  await s.browser.keys(Key.ArrowUp);
  await waitRows((r) => r[0].active, '↑ no volvió a la primera');
  await s.browser.keys('gui');
  await waitRows((r) => r.length === 1 && r[0].text.startsWith('guias') && r[0].active, 'no filtró por «gui»');
  await s.browser.keys(Key.Enter);
  await s.browser.$('.vault-move-dialog').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.$('.file-tree-item[data-path="proyectos/guias/nota.md"]').waitForExist({ timeout: 10_000 });
  expect(existsSync(join(s.vault, 'proyectos/guias/nota.md'))).toBe(true);
  expect(existsSync(join(s.vault, 'nota.md'))).toBe(false);
});

it('«Mover a…» ofrece la raíz, y no la propia carpeta ni sus subcarpetas', async () => {
  await openMove('proyectos');
  await s.browser.$('.vault-move-empty').waitForExist({ timeout: 5_000 });
  await s.browser.keys(Key.Escape);
  await s.browser.$('.vault-move-dialog').waitForExist({ reverse: true, timeout: 5_000 });

  await openMove('proyectos/guias/nota.md');
  await waitRows((r) => r.length === 2 && r[0].text === 'Raíz de la bóveda' && r[0].active, 'no ofreció la raíz');
  await s.browser.keys(Key.Enter);
  await s.browser.waitUntil(() => existsSync(join(s.vault, 'nota.md')), { timeout: 5_000, timeoutMsg: 'no se movió a la raíz' });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 10_000 });
});

it('Enter antes de que lleguen los resultados mueve a lo escrito, no a lo que se veía', async () => {
  await openMove('nota.md');
  await waitRows((r) => r.length === 2 && r[0].text === 'proyectos', 'no salieron las carpetas');
  await s.browser.execute(() => {
    const input = document.querySelector<HTMLInputElement>('.vault-move-dialog input')!;
    input.value = 'guias';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  await s.browser.waitUntil(() => existsSync(join(s.vault, 'proyectos/guias/nota.md')), { timeout: 5_000, timeoutMsg: 'no fue a guias' });
});
