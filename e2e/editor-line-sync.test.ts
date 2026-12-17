// En vivo, la altura que el editor calcula para cada línea coincide con la que se ve, aunque haya
// tablas, diagramas, callouts o imágenes encima.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

const BLOCK = ['| a | b |', '|---|---|', '| 1 | 2 |', '', '> [!note] Aviso', '> texto', '', '```mermaid', 'graph TD; A-->B', '```', ''].join('\n');
const DOC = `Inicio\n\n${BLOCK}\n${BLOCK}\n## Final\n\nultima linea\n`;

let s: Session;
beforeAll(async () => {
  s = await startApp({ 'nota.md': DOC });
  const item = s.browser.$('.file-tree-item[data-path="nota.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await paneReady(s);
  await s.browser.keys(['F2']);
  await s.browser.$('.cm-table-widget-container .interactive-table').waitForExist({ timeout: 15_000 });
  await s.browser.pause(2000);
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('la línea de debajo de los bloques está donde el editor cree', async () => {
  const delta = (await s.browser.execute(() => {
    const content = [...document.querySelectorAll('.cm-content')].find((c) => c.getClientRects().length > 0) as any;
    const view = content.cmView?.view ?? content.cmTile?.view;
    const line = [...content.querySelectorAll('.cm-line')].find((l: any) => l.textContent === 'ultima linea') as HTMLElement;
    const block = view.lineBlockAt(view.state.doc.toString().indexOf('ultima linea'));
    return Math.abs(view.documentTop + block.top - line.getBoundingClientRect().top);
  })) as number;
  expect(delta).toBeLessThan(3);
});
