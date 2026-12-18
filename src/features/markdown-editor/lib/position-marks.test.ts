import { describe, expect, test } from 'bun:test';
import { MarkKeyReader, PositionMarks } from './position-marks';

describe('MarkKeyReader', () => {
  test('m + letra marca', () => {
    const r = new MarkKeyReader();
    expect(r.feed('m')).toEqual({ kind: 'pending' });
    expect(r.feed('a')).toEqual({ kind: 'set', letter: 'a' });
    expect(r.pending).toBe(false);
  });

  test("' salta a la línea y ` a la posición exacta", () => {
    const r = new MarkKeyReader();
    r.feed("'");
    expect(r.feed('b')).toEqual({ kind: 'jump', letter: 'b', exact: false });
    r.feed('`');
    expect(r.feed('b')).toEqual({ kind: 'jump', letter: 'b', exact: true });
  });

  test('Shift para una mayúscula no rompe la secuencia', () => {
    const r = new MarkKeyReader();
    r.feed('m');
    expect(r.feed('Shift')).toEqual({ kind: 'pending' });
    expect(r.feed('A')).toEqual({ kind: 'set', letter: 'A' });
  });

  test('otras teclas no son suyas y una tecla inválida cancela', () => {
    const r = new MarkKeyReader();
    expect(r.feed('j')).toBeNull();
    expect(r.feed('Shift')).toBeNull();
    r.feed('m');
    expect(r.feed('Escape')).toEqual({ kind: 'cancel' });
    expect(r.feed('j')).toBeNull();
  });
});

describe('PositionMarks', () => {
  test('guarda, sobrescribe y recoloca marcas', () => {
    const m = new PositionMarks();
    m.set('a', { line: 10, ch: 2 });
    m.set('a', { line: 12, ch: 0 });
    m.set('b', { line: 3, ch: 1 });
    expect(m.get('a')).toEqual({ line: 12, ch: 0 });
    expect(m.get('z')).toBeUndefined();
    m.remap((p) => (p.line > 5 ? { ...p, line: p.line + 2 } : p));
    expect(m.get('a')).toEqual({ line: 14, ch: 0 });
    expect(m.get('b')).toEqual({ line: 3, ch: 1 });
  });
});
