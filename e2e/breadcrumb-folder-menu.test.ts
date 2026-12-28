// Menú contextual de las carpetas del breadcrumb: copiar la ruta de esa carpeta, no la del archivo.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;

beforeAll(async () => {
  s = await startApp({ 'uno/dos tres/nota.md': '# Nota\n' });
  await s.browser.$('.file-tree-item[data-path="uno"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

it('clic derecho en una carpeta del breadcrumb ofrece copiar su ruta', async () => {
  for (const p of ['uno', 'uno/dos tres', 'uno/dos tres/nota.md']) {
    const row = s.browser.$(`.file-tree-item[data-path="${p}"]`);
    await row.waitForExist({ timeout: 5_000 });
    await row.click();
  }
  const folder = s.browser.$('.tab-pane:not(.hidden) .synapse-breadcrumb').$('button*=dos tres');
  await folder.waitForDisplayed({ timeout: 10_000 });
  // Se anota lo copiado: leer el portapapeles real depende del entorno gráfico
  await s.browser.execute(() => {
    navigator.clipboard.writeText = async (t: string) => void ((window as any).__copied = t);
  });
  const copy = async (label: string) => {
    await folder.click({ button: 'right' });
    const menu = s.browser.$('.breadcrumb-context-menu');
    await menu.waitForDisplayed({ timeout: 5_000 });
    await menu.$(`.context-menu-item*=${label}`).click();
    await menu.waitForExist({ reverse: true, timeout: 5_000 });
    return (await s.browser.execute(() => (window as any).__copied)) as string;
  };
  expect(await copy('Copiar ruta relativa')).toBe('uno/dos tres');
  expect(await copy('Copiar ruta completa')).toBe(`${s.vault}/uno/dos tres`);
  expect(await copy('Copiar ruta Synapse')).toMatch(/^`@[^:]+:\/uno\/dos tres`$/);
});
