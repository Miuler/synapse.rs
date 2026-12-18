import { describe, expect, it } from 'bun:test';
import { csvCell, toCsv } from './csv';

describe('CSV', () => {
  it('no entrecomilla lo simple y sí lo que lleva separador, comillas o saltos', () => {
    expect(csvCell('hola', ';')).toBe('hola');
    expect(csvCell('a;b', ';')).toBe('"a;b"');
    expect(csvCell('di "sí"', ';')).toBe('"di ""sí"""');
    expect(csvCell('uno\ndos', ';')).toBe('"uno\ndos"');
  });

  it('neutraliza textos que empiezan como fórmula, pero no los números', () => {
    expect(csvCell('=SUMA(A1)', ';')).toBe("'=SUMA(A1)");
    expect(csvCell('+1', ';')).toBe("'+1");
    expect(csvCell(-3, ';')).toBe('-3');
  });

  it('vacío para lo que no tiene valor y cabecera primero', () => {
    const rows = [{ id: '1', owner: undefined as string | undefined }];
    const text = toCsv(rows, [
      { label: 'ID', value: (r) => r.id },
      { label: 'Resp', value: (r) => r.owner },
    ]);
    expect(text).toBe('ID;Resp\r\n1;');
  });
});
