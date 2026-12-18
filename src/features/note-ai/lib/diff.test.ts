import { describe, expect, test } from 'bun:test';
import { wordDiff } from './diff';

describe('wordDiff', () => {
  test('marca las palabras cambiadas y deja igual el resto', () => {
    expect(wordDiff('el gato negro', 'el perro negro')).toEqual([
      { kind: 'same', text: 'el ' },
      { kind: 'removed', text: 'gato ' },
      { kind: 'added', text: 'perro ' },
      { kind: 'same', text: 'negro' },
    ]);
  });

  test('un texto nuevo sale entero como añadido', () => {
    expect(wordDiff('', 'Resumen corto')).toEqual([{ kind: 'added', text: 'Resumen corto' }]);
  });

  test('reconstruye ambos textos', () => {
    const before = 'Linea uno\n\nlinea dos con erores';
    const after = 'Línea uno\n\nlínea dos con errores';
    const parts = wordDiff(before, after);
    expect(parts.filter((p) => p.kind !== 'added').map((p) => p.text).join('')).toBe(before);
    expect(parts.filter((p) => p.kind !== 'removed').map((p) => p.text).join('')).toBe(after);
  });
});
