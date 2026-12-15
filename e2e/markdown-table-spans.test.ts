// Tablas Markdown con celdas combinadas: colspan (||, |||) y rowspan (^) en Modo Lectura y Editor Visual.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session, paneReady } from './harness';

const DOC = [
  '# Reporte de métricas',
  '',
  '| Categoría | Subcategoría | Métrica A | Métrica B |',
  '| :--- | :--- | :---: | :---: |',
  '| **Grupo 1** | Elemento A | 100 | 200 |',
  '| ^ | Elemento B | 150 | 250 |',
  '| **Subtotal combinado** || **250** | **450** |',
  '',
].join('\n');

let s: Session;
beforeAll(async () => {
  s = await startApp({ 'metricas.md': DOC });
  const item = s.browser.$('.file-tree-item[data-path="metricas.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
  await paneReady(s);
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it('renderiza rowspan y colspan correctamente en Modo Lectura', async () => {
  await s.browser.$('.markdown-body table').waitForExist({ timeout: 15_000 });

  const info = (await s.browser.execute(() => {
    const table = document.querySelector('.markdown-body table');
    if (!table) return null;
    const rows = [...table.querySelectorAll('tbody tr')];
    const rowspanCell = table.querySelector('td[rowspan="2"]');
    const colspanCell = table.querySelector('td[colspan="2"]');
    return {
      rowCount: rows.length,
      cellsPerRow: rows.map((r) => r.querySelectorAll('td').length),
      rowspanText: rowspanCell?.textContent?.trim() ?? null,
      colspanText: colspanCell?.textContent?.trim() ?? null,
      hasLiteralCaret: table.textContent?.includes('^') ?? false,
    };
  })) as {
    rowCount: number;
    cellsPerRow: number[];
    rowspanText: string | null;
    colspanText: string | null;
    hasLiteralCaret: boolean;
  } | null;

  expect(info).not.toBeNull();
  expect(info!.rowCount).toBe(3);
  expect(info!.cellsPerRow).toEqual([4, 3, 3]);
  expect(info!.rowspanText).toBe('Grupo 1');
  expect(info!.colspanText).toBe('Subtotal combinado');
  expect(info!.hasLiteralCaret).toBe(false);
});

it('el editor visual de tablas muestra los spans sin corromper || ni ^', async () => {
  // Cambiar a editor con F2
  const shown = () =>
    s.browser.execute(() => [...document.querySelectorAll('.cm-content')].some((c) => c.getClientRects().length > 0)) as Promise<boolean>;
  if (!(await shown())) await s.browser.keys(['F2']);
  await s.browser.waitUntil(shown, { timeout: 15_000 });

  // Abrir el editor visual de la tabla
  await s.browser.execute(() => (document.querySelector('.cm-md-table-visual-btn') as HTMLElement).click());
  await s.browser.$('.cm-table-widget-container .interactive-table').waitForExist({ timeout: 15_000 });

  const visualInfo = (await s.browser.execute(() => {
    const table = document.querySelector('.cm-table-widget-container .interactive-table');
    if (!table) return null;
    const rowspanTd = table.querySelector('tbody td[rowspan="2"]');
    const colspanTd = table.querySelector('tbody td[colspan="2"]');
    return {
      hasRowspan: !!rowspanTd,
      hasColspan: !!colspanTd,
      rowspanVal:
        rowspanTd?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input')?.value ??
        rowspanTd?.querySelector('.cell-preview')?.getAttribute('title') ??
        null,
      colspanVal:
        colspanTd?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea, input')?.value ??
        colspanTd?.querySelector('.cell-preview')?.getAttribute('title') ??
        null,
    };
  })) as { hasRowspan: boolean; hasColspan: boolean; rowspanVal: string | null; colspanVal: string | null } | null;

  expect(visualInfo).not.toBeNull();
  expect(visualInfo!.hasRowspan).toBe(true);
  expect(visualInfo!.hasColspan).toBe(true);
  expect(visualInfo!.rowspanVal).toBe('**Grupo 1**');
  expect(visualInfo!.colspanVal).toBe('**Subtotal combinado**');
});
