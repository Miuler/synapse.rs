// El frontmatter se abre plegado, y el margen permite desplegarlo y volver a plegarlo.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
const text = () =>
  s.browser.execute(() => document.querySelector('.cm-editor .cm-content')?.textContent ?? '') as Promise<string>;

beforeAll(async () => {
  s = await startApp({ 'nota.md': '---\nautor: Ana\n---\n\nTexto del cuerpo\n' });
  const item = s.browser.$('.file-tree-item[data-path="nota.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await s.browser.$('.cm-editor .cm-content').waitForExist({ timeout: 10_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('se abre plegado, se despliega y se vuelve a plegar', async () => {
  await s.browser.$('.cm-foldPlaceholder').waitForExist({ timeout: 5_000 });
  expect(await text()).not.toContain('autor: Ana');
  // El `…` es un span en línea que el driver no considera clicable: clic desde la página
  await s.browser.execute(() => (document.querySelector('.cm-foldPlaceholder') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await text()).includes('autor: Ana'), { timeout: 5_000 });
  await s.browser.execute(() => (document.querySelector('.cm-foldGutter span[title="Plegar"], .cm-foldGutter span[title="Fold line"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => !(await text()).includes('autor: Ana'), { timeout: 5_000 });
});
