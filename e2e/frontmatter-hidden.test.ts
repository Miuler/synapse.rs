// En vivo el frontmatter queda oculto, el cursor no entra en él y «Ver YAML» lo muestra.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

let s: Session;
const text = () =>
  s.browser.execute(() => [...document.querySelectorAll('.cm-content')].find((c) => c.getClientRects().length > 0)?.textContent ?? '') as Promise<string>;

beforeAll(async () => {
  s = await startApp({ 'nota.md': '---\nautor: Ana\n---\n\nTexto del cuerpo\n' });
  const item = s.browser.$('.file-tree-item[data-path="nota.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await paneReady(s);
  await s.browser.keys(['F2']);
  await s.browser.waitUntil(async () => (await text()).includes('Texto del cuerpo'), { timeout: 15_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('no muestra el YAML ni deja el cursor en él', async () => {
  expect(await text()).not.toContain('---');
  const head = (await s.browser.execute(() => {
    const content = [...document.querySelectorAll('.cm-content')].find((c) => c.getClientRects().length > 0) as any;
    const view = content.cmView?.view ?? content.cmTile?.view;
    view.dispatch({ selection: { anchor: 0 } });
    return view.state.doc.lineAt(view.state.selection.main.head).number;
  })) as number;
  expect(head).toBe(4);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/frontmatter-hidden.png`);
});

it('«Ver YAML» lo muestra', async () => {
  await s.browser.$('.yaml-toggle').click();
  await s.browser.waitUntil(async () => (await text()).includes('autor: Ana'), { timeout: 5_000 });
});
