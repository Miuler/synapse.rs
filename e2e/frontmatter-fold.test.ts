// El frontmatter se abre plegado, y el margen permite desplegarlo y volver a plegarlo.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

let s: Session;
const text = () =>
  s.browser.execute(() => document.querySelector('.cm-editor .cm-content')?.textContent ?? '') as Promise<string>;

beforeAll(async () => {
  s = await startApp({ 'nota.md': '---\nautor: Ana\n---\n\nTexto del cuerpo\n' });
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
  // De En vivo a Fuente con el selector de la barra de estado
  await s.browser.$('.md-view-btn').click();
  await s.browser.$('.view-item.mode-source').click();
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('en Fuente se abre plegado, se despliega y se vuelve a plegar', async () => {
  await s.browser.$('.cm-foldPlaceholder').waitForExist({ timeout: 5_000 });
  expect(await text()).not.toContain('autor: Ana');
  // Clic desde la página: el driver no siempre considera clicable el `…`, un span en línea
  await s.browser.execute(() => (document.querySelector('.cm-foldPlaceholder') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await text()).includes('autor: Ana'), { timeout: 5_000 });
  await s.browser.execute(() => (document.querySelector('.cm-foldGutter span[title="Plegar"], .cm-foldGutter span[title="Fold line"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => !(await text()).includes('autor: Ana'), { timeout: 5_000 });
});
