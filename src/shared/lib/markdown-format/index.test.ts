import { describe, expect, it } from 'bun:test';
import { buildTable, insertCodeBlock, insertDivider, insertTable, toggleTaskList, makeLink, toggleHeading, toggleInline, toggleQuote, type FormatEdit } from './index';

const apply = (doc: string, e: FormatEdit) => doc.slice(0, e.from) + e.insert + doc.slice(e.to);

describe('toggleInline', () => {
  it('envuelve la selección en negrita', () => {
    const doc = 'Esto es una prueba';
    const e = toggleInline(doc, 12, 18, '**');
    expect(apply(doc, e)).toBe('Esto es una **prueba**');
    expect(apply(doc, e).slice(e.selFrom, e.selTo)).toBe('prueba');
  });
  it('quita la negrita cuando las marcas rodean la selección', () => {
    const doc = 'Esto es una **prueba**';
    expect(apply(doc, toggleInline(doc, 14, 20, '**'))).toBe('Esto es una prueba');
  });
  it('quita la marca cuando está dentro de la selección', () => {
    const doc = '~~hola~~';
    expect(apply(doc, toggleInline(doc, 0, 8, '~~'))).toBe('hola');
  });
  it('sin selección deja el cursor entre las marcas', () => {
    const e = toggleInline('ab', 1, 1, '`');
    expect(apply('ab', e)).toBe('a``b');
    expect(e.selFrom).toBe(2);
  });
  it('la cursiva no confunde la negrita con cursiva', () => {
    const doc = '**hola**';
    expect(apply(doc, toggleInline(doc, 2, 6, '*'))).toBe('***hola***');
  });
  it('mantiene los espacios de los bordes fuera de las marcas', () => {
    expect(apply(' hola ', toggleInline(' hola ', 0, 6, '**'))).toBe(' **hola** ');
  });
});

describe('toggleHeading y toggleQuote', () => {
  it('pone, cambia y quita el título', () => {
    let doc = 'texto';
    doc = apply(doc, toggleHeading(doc, 2, 2, 2));
    expect(doc).toBe('## texto');
    doc = apply(doc, toggleHeading(doc, 3, 3, 1));
    expect(doc).toBe('# texto');
    doc = apply(doc, toggleHeading(doc, 3, 3, 1));
    expect(doc).toBe('texto');
  });
  it('actúa sobre todas las líneas de la selección', () => {
    const doc = 'a\nb\nc';
    expect(apply(doc, toggleQuote(doc, 0, 5))).toBe('> a\n> b\n> c');
    expect(apply('> a\n> b', toggleQuote('> a\n> b', 0, 7))).toBe('a\nb');
  });
  it('no incluye la línea siguiente si la selección acaba en su inicio', () => {
    const doc = 'a\nb';
    expect(apply(doc, toggleHeading(doc, 0, 2, 1))).toBe('# a\nb');
  });
});

describe('makeLink', () => {
  it('deja la url seleccionada', () => {
    const doc = 'ver docs';
    const e = makeLink(doc, 4, 8);
    const out = apply(doc, e);
    expect(out).toBe('ver [docs](url)');
    expect(out.slice(e.selFrom, e.selTo)).toBe('url');
  });
});

describe('tablas', () => {
  it('construye cabecera, separador y filas', () => {
    expect(buildTable(2, 2).split('\n')).toEqual(['| Column 1 | Column 2 |', '| --- | --- |', '|     |     |', '|     |     |']);
  });
  it('limita tamaños absurdos', () => {
    expect(buildTable(1000, 1000).split('\n').length).toBe(52);
  });
  it('se inserta debajo de la línea actual con línea en blanco', () => {
    const doc = 'hola\nfin';
    const out = apply(doc, insertTable(doc, 2, 1, 2));
    expect(out.startsWith('hola\n\n| Column 1 |')).toBe(true);
    expect(out.endsWith('|\n\nfin') || out.endsWith('|\nfin')).toBe(true);
  });
  it('en una línea vacía escribe ahí', () => {
    const doc = 'a\n\nb';
    const out = apply(doc, insertTable(doc, 2, 1, 1));
    expect(out.startsWith('a\n| Column 1 |')).toBe(true);
    expect(out.endsWith('|\n\nb')).toBe(true);
  });
  it('selecciona el primer encabezado', () => {
    const e = insertTable('', 0, 1, 1);
    expect(apply('', e).slice(e.selFrom, e.selTo)).toBe('Column 1');
  });
});

describe('bloques', () => {
  it('bloque de código vacío con el cursor dentro', () => {
    const e = insertCodeBlock('', 0, 0, 'ts');
    expect(apply('', e)).toBe('```ts\n```');
    expect(e.selFrom).toBe(6);
  });
  it('envuelve la selección y respeta la línea', () => {
    const doc = 'a b';
    const out = apply(doc, insertCodeBlock(doc, 2, 3));
    expect(out).toBe('a \n```\nb\n```');
  });
  it('lista de tareas: pone, convierte viñetas y quita', () => {
    expect(apply('a\nb', toggleTaskList('a\nb', 0, 3))).toBe('- [ ] a\n- [ ] b');
    expect(apply('- a', toggleTaskList('- a', 0, 3))).toBe('- [ ] a');
    expect(apply('- [x] a', toggleTaskList('- [x] a', 0, 7))).toBe('a');
  });
  it('separador debajo de la línea o en la línea vacía', () => {
    expect(apply('hola', insertDivider('hola', 1))).toBe('hola\n\n---\n');
    expect(apply('a\n\nb', insertDivider('a\n\nb', 2))).toBe('a\n---\n\nb');
  });
});
