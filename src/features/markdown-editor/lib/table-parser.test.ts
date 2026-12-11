import { describe, expect, it } from 'bun:test';
import { parseMarkdownTableString, serializeMarkdownTable } from './table-parser';
import { markdownToCleanHtml } from '@shared/lib/markdown-export';

describe('table-parser con colspan y rowspan', () => {
  it('preserva colspan (||) y rowspan (^) al parsear y serializar', () => {
    const md = [
      '| Categoría | Subcategoría | Métrica A | Métrica B |',
      '| :--- | :--- | :---: | :---: |',
      '| **Grupo 1** | Elemento A | 100 | 200 |',
      '| ^ | Elemento B | 150 | 250 |',
      '| **Subtotal combinado** || **250** | **450** |',
    ].join('\n');

    const parsed = parseMarkdownTableString(md);
    expect(parsed).not.toBeNull();
    expect(parsed!.rowColSpans).toEqual([
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [2, 0, 1, 1],
    ]);

    const serialized = serializeMarkdownTable(parsed!);
    expect(serialized).toContain('| **Subtotal combinado** || **250** | **450** |');
    expect(serialized).toContain('| ^ | Elemento B | 150 | 250 |');
  });

  it('mantiene formato estándar sin headerColSpans/rowColSpans en tablas normales', () => {
    const md = ['| A | B |', '|---|---|', '| 1 | 2 |'].join('\n');
    const parsed = parseMarkdownTableString(md);
    expect(parsed).not.toBeNull();
    expect(parsed!.headerColSpans).toBeUndefined();
    expect(parsed!.rowColSpans).toBeUndefined();
    expect(serializeMarkdownTable(parsed!)).toBe(['| A | B |', '| --- | --- |', '| 1 | 2 |'].join('\n'));
  });

  it('markdownToCleanHtml renderiza colspan y rowspan para exportación y copiado enriquecido', () => {
    const md = [
      '| A | B | C |',
      '| :--- | :---: | ---: |',
      '| Grupo | x | 1 |',
      '| ^ | y | 2 |',
      '| Total || 3 |',
    ].join('\n');

    const html = markdownToCleanHtml(md);
    expect(html).toContain('<td align="left" rowspan="2">Grupo</td>');
    expect(html).toContain('<td align="left" colspan="2">Total</td>');
  });
});
