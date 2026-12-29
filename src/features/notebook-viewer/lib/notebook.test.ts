import { describe, expect, it } from 'bun:test';
import { ansiToHtml } from './ansi';
import { describeOutput, parseNotebook, reuseCells } from './notebook';

const nb = (cells: unknown[], extra = {}) => parseNotebook(JSON.stringify({ nbformat: 4, cells, ...extra }));
const outputs = (...list: unknown[]) => nb([{ cell_type: 'code', source: '', outputs: list }]).cells[0].outputs.map(describeOutput);

describe('parseNotebook', () => {
  it('lee las celdas, el lenguaje y los textos en lista de líneas', () => {
    const { language, cells } = nb(
      [
        { cell_type: 'markdown', source: ['# Uno\n', 'dos'], attachments: { 'a.png': { 'image/png': 'QUJD\n' } } },
        { cell_type: 'code', source: 'x', execution_count: 3, outputs: [] },
        { cell_type: 'raw', source: 'crudo' },
      ],
      { metadata: { language_info: { name: 'R' } } },
    );
    expect(language).toBe('r');
    expect(cells.map((c) => [c.cell_type, c.source, c.execution_count])).toEqual([
      ['markdown', '# Uno\ndos', null],
      ['code', 'x', 3],
      ['markdown', '```\ncrudo\n```', null],
    ]);
    expect(cells[0].attachments).toEqual({ 'a.png': { 'image/png': 'QUJD' } });
  });

  it('junta la salida de texto seguida y separa la de errores', () => {
    const stream = (name: string, text: string) => ({ output_type: 'stream', name, text });
    expect(outputs(stream('stdout', 'a\n'), stream('stdout', 'b\n'), stream('stderr', 'c'))).toEqual([
      { type: 'text', text: 'a\nb\n', stream: 'stdout' },
      { type: 'text', text: 'c', stream: 'stderr' },
    ]);
  });

  it('elige la versión más fiel de cada resultado', () => {
    const data = (d: object) => outputs({ output_type: 'display_data', data: d })[0];
    expect(data({ 'text/plain': '<Figure>', 'image/png': 'QUJD' })).toEqual({ type: 'image', src: 'data:image/png;base64,QUJD' });
    expect(data({ 'text/plain': 'df', 'text/html': '<table></table>' })).toEqual({ type: 'default' });
    expect(data({ 'text/latex': '$x$', 'text/plain': 'x' })).toEqual({ type: 'default' });
    expect(data({ 'text/plain': '42' })).toEqual({ type: 'text', text: '42' });
    // Gráfico interactivo: no se ejecuta
    expect(data({ 'text/html': '<div></div><script>1</script>', 'text/plain': 'x' })).toEqual({ type: 'unsupported', mime: 'text/html' });
    expect(data({ 'application/vnd.jupyter.widget-view+json': {}, 'text/plain': 'x' }).type).toBe('unsupported');
  });

  it('lee nbformat 3', () => {
    const { cells } = parseNotebook(
      JSON.stringify({
        nbformat: 3,
        worksheets: [
          { cells: [{ cell_type: 'heading', level: 2, source: 'T' }, { cell_type: 'code', input: 'x', prompt_number: 1, outputs: [{ output_type: 'pyout', text: ['1'] }] }] },
        ],
      }),
    );
    expect(cells[0].source).toBe('## T');
    expect(cells[1]).toMatchObject({ source: 'x', execution_count: 1 });
    expect(cells[1].outputs.map(describeOutput)).toEqual([{ type: 'text', text: '1' }]);
  });

  it('al recargar conserva las celdas que no cambiaron, también las repetidas', () => {
    const code = (source: string) => ({ cell_type: 'code', source, outputs: [] });
    const before = nb([code('a'), code('a'), code('b')]);
    const after = reuseCells(nb([code('a'), code('c'), code('a')]), before);
    expect(after.cells[0]).toBe(before.cells[0]);
    expect(after.cells[2]).toBe(before.cells[1]);
    expect(after.cells[1].source).toBe('c');
  });

  it('rechaza lo que no es un cuaderno', () => {
    for (const text of ['', '{"cells": [', '[]', '{"a":1}']) expect(() => parseNotebook(text)).toThrow();
  });
});

describe('ansiToHtml', () => {
  it('escapa el HTML, colorea y quita las demás secuencias', () => {
    expect(ansiToHtml('<b>\x1b[1;31mError\x1b[0m\x1b[2K fin')).toBe('&lt;b&gt;<span class="ansi-1 ansi-bold">Error</span> fin');
    expect(ansiToHtml('\x1b[38;5;34mx\x1b[39my')).toBe('xy');
  });

  it('un retorno de carro reescribe la línea', () => {
    expect(ansiToHtml('10%\r50%\r100%\nfin\r\n')).toBe('100%\nfin\n');
  });
});
