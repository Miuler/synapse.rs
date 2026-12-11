import { describe, expect, it } from 'bun:test';
import { Marked } from 'marked';
import { parseSpanRow, tableSpanExtension, type SpanTableCell } from './index';

function render(md: string): string {
  const m = new Marked({ gfm: true });
  m.use(tableSpanExtension());
  return m.parse(md, { async: false }) as string;
}

describe('parseSpanRow', () => {
  it('distingue celdas vacías con espacio (| |) de colspan (||)', () => {
    expect(parseSpanRow('| A |  | C |')).toEqual([
      { text: 'A', escapedCaret: false, colspan: 1 },
      { text: '', escapedCaret: false, colspan: 1 },
      { text: 'C', escapedCaret: false, colspan: 1 },
    ]);
    expect(parseSpanRow('| A || C |')).toEqual([
      { text: 'A', escapedCaret: false, colspan: 2 },
      { text: 'C', escapedCaret: false, colspan: 1 },
    ]);
  });

  it('soporta colspan al final de la fila y múltiples barras (|||)', () => {
    expect(parseSpanRow('| A | B ||')).toEqual([
      { text: 'A', escapedCaret: false, colspan: 1 },
      { text: 'B', escapedCaret: false, colspan: 2 },
    ]);
    expect(parseSpanRow('| Todo |||')).toEqual([
      { text: 'Todo', escapedCaret: false, colspan: 3 },
    ]);
  });

  it('no divide en pipes escapados ni dentro de código en línea', () => {
    expect(parseSpanRow('| a \\| b | `x||y` ||')).toEqual([
      { text: 'a | b', escapedCaret: false, colspan: 1 },
      { text: '`x||y`', escapedCaret: false, colspan: 2 },
    ]);
  });

  it('marca \\^ como caret escapado para renderizarlo literal', () => {
    expect(parseSpanRow('| \\^ | ok |')).toEqual([
      { text: '^', escapedCaret: true, colspan: 1 },
      { text: 'ok', escapedCaret: false, colspan: 1 },
    ]);
  });
});

describe('tableSpanExtension', () => {
  it('renderiza el ejemplo completo con rowspan y colspan', () => {
    const md = [
      '| Categoría | Subcategoría | Métrica A | Métrica B |',
      '| :--- | :--- | :---: | :---: |',
      '| **Grupo 1** | Elemento A | 100 | 200 |',
      '| ^ | Elemento B | 150 | 250 |',
      '| **Subtotal combinado** || **250** | **450** |',
    ].join('\n');

    const html = render(md);
    expect(html).toContain('<td align="left" rowspan="2"><strong>Grupo 1</strong></td>');
    expect(html).toContain('<td align="left" colspan="2"><strong>Subtotal combinado</strong></td>');
    expect(html).not.toContain('<td>^</td>');
    expect(html).not.toContain('<td align="left">^</td>');
    // La segunda fila del cuerpo solo tiene 3 <td> porque la primera está fusionada hacia arriba
    const bodyMatch = html.match(/<tbody>([\s\S]*?)<\/tbody>/);
    expect(bodyMatch).not.toBeNull();
    const trs = bodyMatch![1].match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
    expect(trs.length).toBe(3);
    expect(trs[0].match(/<td/g)?.length).toBe(4);
    expect(trs[1].match(/<td/g)?.length).toBe(3);
    expect(trs[2].match(/<td/g)?.length).toBe(3);
  });

  it('soporta colspan en encabezados y al final de la fila', () => {
    const md = [
      '| Encabezado doble || Col 3 |',
      '| :--- | :---: | ---: |',
      '| A | B ||',
    ].join('\n');

    const html = render(md);
    expect(html).toContain('<th align="left" colspan="2">Encabezado doble</th>');
    expect(html).toContain('<th align="right">Col 3</th>');
    expect(html).toContain('<td align="center" colspan="2">B</td>');
  });

  it('soporta rowspan encadenado de 3 filas', () => {
    const md = [
      '| A | B |',
      '|---|---|',
      '| Grupo | 1 |',
      '| ^ | 2 |',
      '| ^ | 3 |',
    ].join('\n');

    const html = render(md);
    expect(html).toContain('<td rowspan="3">Grupo</td>');
    expect(html).not.toContain('^');
  });

  it('soporta bloques 2x2 tanto con | ^ || como con | ^ | ^ |', () => {
    const mdA = [
      '| A | B | C |',
      '|---|---|---|',
      '| Bloque || 1 |',
      '| ^ || 2 |',
    ].join('\n');

    const mdB = [
      '| A | B | C |',
      '|---|---|---|',
      '| Bloque || 1 |',
      '| ^ | ^ | 2 |',
    ].join('\n');

    for (const md of [mdA, mdB]) {
      const html = render(md);
      expect(html).toContain('<td colspan="2" rowspan="2">Bloque</td>');
      expect(html).not.toContain('^');
    }
  });

  it('degrada de forma segura: ^ en primera fila y \\^ escapado se muestran literales', () => {
    const md = [
      '| A | B |',
      '|---|---|',
      '| ^ | primera |',
      '| \\^ | escapado |',
    ].join('\n');

    const html = render(md);
    expect(html).toContain('<td>^</td>');
    expect(html).not.toContain('rowspan');
  });

  it('preserva renderizadores personalizados de tablecell (ej. checkboxes)', () => {
    const m = new Marked({ gfm: true });
    m.use(tableSpanExtension());
    m.use({
      renderer: {
        tablecell(token: SpanTableCell) {
          if (!token.header && /^\[([ xX])\]$/.test(token.text.trim())) {
            return `<td class="cb">checked</td>\n`;
          }
          return false;
        },
      },
    });

    const md = [
      '| Tarea | Estado |',
      '|---|---|',
      '| Probar ||',
      '| ^ | [x] |',
    ].join('\n');

    const html = m.parse(md, { async: false }) as string;
    expect(html).toContain('<td colspan="2">Probar</td>');
    expect(html).toContain('<td class="cb">checked</td>');
  });
});
