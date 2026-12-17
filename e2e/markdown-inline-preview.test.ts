// En vivo las marcas de formato se ocultan y solo aparecen en el elemento bajo el cursor.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

let s: Session;
const text = () =>
  s.browser.execute(() => document.querySelector('.cm-editor .cm-content')?.textContent ?? '') as Promise<string>;

beforeAll(async () => {
  s = await startApp({ 'nota.md': 'Inicio\n\n---\n\n## Titulo\n\nUna **fuerte** y ~~fuera~~ palabra\n' });
  const item = s.browser.$('.file-tree-item[data-path="nota.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await paneReady(s);
  await s.browser.$('.cm-editor .cm-content').waitForExist({ timeout: 10_000 });
  // Markdown se abre en Lectura (con un editor oculto en el DOM): F2 muestra el editor
  const shown = () =>
    s.browser.execute(() => [...document.querySelectorAll('.cm-content')].some((c) => c.getClientRects().length > 0)) as Promise<boolean>;
  if (!(await shown())) await s.browser.keys(['F2']);
  await s.browser.waitUntil(shown, { timeout: 15_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('muestra el formato sin las marcas', async () => {
  await s.browser.waitUntil(async () => (await text()).includes('Una fuerte y fuera palabra'), { timeout: 5_000 });
  expect(await text()).not.toContain('##');
  await s.browser.$('.cm-md-rule').waitForExist({ timeout: 5_000 });
  // Con la numeración activa, el título la muestra
  await s.browser.execute(() => (document.querySelector('[aria-label*="Estilo de títulos"], [aria-label*="Heading style"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await text()).includes('1. Titulo'), { timeout: 5_000 });
  // Con el cursor sobre la negrita aparece su original, y solo el suyo
  await s.browser.execute(() => {
    const content = [...document.querySelectorAll('.cm-content')].find((c) => c.getClientRects().length > 0) as any;
    const view = content.cmView?.view ?? content.cmTile?.view;
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf('fuerte') + 2 } });
    view.focus();
  });
  await s.browser.waitUntil(async () => (await text()).includes('Una **fuerte** y fuera palabra'), { timeout: 5_000 });
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/inline-preview.png`);
});
