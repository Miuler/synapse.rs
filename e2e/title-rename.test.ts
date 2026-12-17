// Renombrar desde el título conserva la pestaña abierta con el nombre nuevo.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({ 'nota.md': '# Hola\n', 'enlaza.md': '[[nota]]\n' });
  const item = s.browser.$('.file-tree-item[data-path="nota.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await paneReady(s);
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('con Enter la pestaña sigue abierta con el nombre nuevo', async () => {
  const input = s.browser.$('.editor-title-input');
  await input.doubleClick();
  await s.browser.waitUntil(async () => (await input.getAttribute('readonly')) === null, { timeout: 5_000 });
  await s.browser.keys([...'otra', 'Enter']);
  await s.browser.$('.tab-title-container[data-path="otra.md"]').waitForExist({ timeout: 15_000 });
  // El aviso del vigilante de archivos llega después
  await s.browser.pause(3000);
  expect(await s.browser.$('.tab-title-container[data-path="otra.md"]').isExisting()).toBe(true);
});
