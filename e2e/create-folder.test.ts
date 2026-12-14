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

it('mueve un archivo a una carpeta usando PromptDialog', async () => {
  await openContextMenuAndClick('nota.md', 'Mover a…');
  const input = s.browser.$('.prompt-dialog-input');
  await input.waitForDisplayed({ timeout: 5_000 });
  await input.setValue('proyectos/guias');
  await s.browser.keys(Key.Enter);
  await s.browser.$('.prompt-dialog').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.$('.file-tree-item[data-path="proyectos/guias/nota.md"]').waitForExist({ timeout: 10_000 });
  expect(existsSync(join(s.vault, 'proyectos/guias/nota.md'))).toBe(true);
  expect(existsSync(join(s.vault, 'nota.md'))).toBe(false);
});
