import { describe, expect, it } from 'bun:test';
import { Text } from '@codemirror/state';
import { Chunk, type Change } from '@codemirror/merge';
import { lineAwareDiff } from './line-diff';

/** Aplica los cambios devueltos a `a` y verifica que reconstruye exactamente `b` y cumple todos los invariantes. */
function assertValidDiff(a: string, b: string, changes: readonly Change[]): void {
  let out = '';
  let posA = 0;
  let posB = 0;

  for (const ch of changes) {
    expect(ch.fromA).toBeGreaterThanOrEqual(posA);
    expect(ch.toA).toBeGreaterThanOrEqual(ch.fromA);
    expect(ch.toA).toBeLessThanOrEqual(a.length);
    expect(ch.fromB).toBeGreaterThanOrEqual(posB);
    expect(ch.toB).toBeGreaterThanOrEqual(ch.fromB);
    expect(ch.toB).toBeLessThanOrEqual(b.length);
    expect(ch.toA - ch.fromA + (ch.toB - ch.fromB)).toBeGreaterThan(0);

    // El tramo sin cambios entre bloques debe ser idéntico en ambos documentos
    const gapA = a.slice(posA, ch.fromA);
    const gapB = b.slice(posB, ch.fromB);
    expect(gapA).toBe(gapB);

    out += gapA + b.slice(ch.fromB, ch.toB);
    posA = ch.toA;
    posB = ch.toB;
  }

  const tailA = a.slice(posA);
  const tailB = b.slice(posB);
  expect(tailA).toBe(tailB);
  out += tailA;
  expect(out).toBe(b);
}

describe('lineAwareDiff', () => {
  it('devuelve lista vacía para documentos idénticos o vacíos', () => {
    expect(lineAwareDiff('', '')).toEqual([]);
    expect(lineAwareDiff('openapi: 3.0.1\n', 'openapi: 3.0.1\n')).toEqual([]);
  });

  it('maneja inserciones y eliminaciones puras desde/hacia vacío', () => {
    const ins = lineAwareDiff('', 'a\nb\n');
    assertValidDiff('', 'a\nb\n', ins);
    expect(ins.length).toBe(1);

    const del = lineAwareDiff('a\nb\n', '');
    assertValidDiff('a\nb\n', '', del);
    expect(del.length).toBe(1);
  });

  it('mantiene diff intralínea preciso en líneas modificadas', () => {
    const a = 'openapi: 3.0.1\ninfo:\n  title: API BS ACH Operations V2\n  description: Igual\n';
    const b = 'openapi: 3.0.1\ninfo:\n  title: API BS Ach Operations V2\n  description: Igual\n';
    const changes = lineAwareDiff(a, b);
    assertValidDiff(a, b, changes);
    expect(changes.length).toBe(1);
    expect(a.slice(changes[0].fromA, changes[0].toA)).toBe('CH');
    expect(b.slice(changes[0].fromB, changes[0].toB)).toBe('ch');
  });

  it('maneja cambios de salto de línea final sin corrupción', () => {
    const cases: [string, string][] = [
      ['uno\ndos', 'uno\ndos\n'],
      ['uno\ndos\n', 'uno\ndos'],
      ['uno', 'uno\n'],
      ['a\nb\nc', 'a\nB\nc'],
    ];
    for (const [a, b] of cases) {
      assertValidDiff(a, b, lineAwareDiff(a, b));
    }
  });

  it('no colapsa archivos grandes (> 40 KB) con cientos de cambios dispersos en un solo bloque', () => {
    // Reproducción del caso OpenAPI YAML (+500 / -440 líneas en un archivo grande)
    const linesA: string[] = [
      'openapi: 3.0.1',
      'info:',
      '  title: API BS ACH Operations V2',
      '  description: Permite las Transferencias Interbancarias, la consulta, transferencia y confirmacion.',
      '  version: 2.0.0',
      'servers:',
      '  - url: /business-ach-operations/v2',
    ];
    const linesB: string[] = [
      'openapi: 3.0.1',
      'info:',
      '  title: API BS Ach Operations V2',
      '  description: Permite las Transferencias Interbancarias, la consulta, transferencia y confirmacion.',
      '  version: 2.0.0',
      'servers:',
      '  - url: /business-ach-operations/v2',
    ];

    // Añadir 60 secciones separadas por bloques idénticos (> 45 KB en total)
    for (let s = 0; s < 60; s++) {
      for (let k = 0; k < 8; k++) {
        const same = `  # Sección ${s} línea sin cambios número ${k} con texto realista de esquema OpenAPI`;
        linesA.push(same);
        linesB.push(same);
      }
      // Bloque con cambios (~8 líneas modificadas/insertadas/borradas por sección)
      for (let c = 0; c < 6; c++) {
        linesA.push(`      oldField_${s}_${c}: string # valor antiguo ${s}-${c}`);
      }
      for (let c = 0; c < 7; c++) {
        linesB.push(`      newField_${s}_${c}: integer # valor nuevo ${s}-${c}`);
      }
    }

    const a = linesA.join('\n') + '\n';
    const b = linesB.join('\n') + '\n';
    expect(a.length).toBeGreaterThan(40_000);

    // Con el diff por defecto de MergeView/unifiedMergeView (scanLimit: 500) esto colapsa en 1 único bloque
    const defaultChunks = Chunk.build(Text.of(linesA), Text.of(linesB), { scanLimit: 500 });
    expect(defaultChunks.length).toBe(1);

    // Con lineAwareDiff se detectan todos los bloques reales (1 en title + 60 secciones = 61)
    const t0 = performance.now();
    const changes = lineAwareDiff(a, b);
    const elapsedMs = performance.now() - t0;
    assertValidDiff(a, b, changes);
    expect(elapsedMs).toBeLessThan(500);

    const chunks = Chunk.build(Text.of(linesA), Text.of(linesB), { override: lineAwareDiff });
    expect(chunks.length).toBe(61);

    // El primer bloque cubre únicamente la línea 3 (title), NO description/version/servers
    const docA = Text.of(linesA);
    expect(docA.lineAt(chunks[0].fromA).number).toBe(3);
    expect(docA.lineAt(chunks[0].endA).number).toBe(3);
  });

  it('refina línea a línea bloques extensos con reemplazo 1-a-1 (> 4 KB)', () => {
    const linesA: string[] = [];
    const linesB: string[] = [];
    for (let i = 0; i < 120; i++) {
      linesA.push(`  property_${i}: "prefix_old_value_with_long_description_text_${i}"`);
      linesB.push(`  property_${i}: "prefix_new_value_with_long_description_text_${i}"`);
    }
    const a = linesA.join('\n') + '\n';
    const b = linesB.join('\n') + '\n';
    expect(a.length).toBeGreaterThan(6000);

    const changes = lineAwareDiff(a, b);
    assertValidDiff(a, b, changes);
    expect(changes.length).toBe(120);
    expect(a.slice(changes[0].fromA, changes[0].toA)).toBe('old');
    expect(b.slice(changes[0].fromB, changes[0].toB)).toBe('new');
  });

  it('cumple invariantes en casos aleatorios variados (inserciones, borrados, reemplazos)', () => {
    // PRNG determinista (LCG)
    let seed = 1337;
    const rand = (max: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };
    const vocab = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', '', '  indent: 1', '  indent: 2'];

    for (let trial = 0; trial < 80; trial++) {
      const lenA = rand(30);
      const lenB = rand(30);
      const a = Array.from({ length: lenA }, () => vocab[rand(vocab.length)]).join('\n');
      const b = Array.from({ length: lenB }, () => vocab[rand(vocab.length)]).join('\n');
      assertValidDiff(a, b, lineAwareDiff(a, b));
    }
  });
});
