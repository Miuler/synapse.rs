import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { TabHistoryState } from './tab-history.svelte';

// El historial ignora navegaciones a menos de 150 ms de la anterior: el reloj avanza en cada lectura
// Se restaura al terminar: `bun test` comparte proceso entre archivos y otros tests miden tiempos reales
const realNow = performance.now;
let clock = 0;
beforeAll(() => {
  performance.now = () => (clock += 1000);
});
afterAll(() => {
  performance.now = realNow;
});

describe('TabHistoryState con posición', () => {
  test('un salto grande se puede deshacer y rehacer a su línea', () => {
    const h = new TabHistoryState();
    h.recordVisit('a.md');
    h.recordJump('a.md', 700, 10);
    const seen: Array<[string, number | undefined]> = [];
    h.navigateBack((p, l) => seen.push([p, l]), 10);
    expect(seen).toEqual([['a.md', 700]]);
    h.navigateForward((p, l) => seen.push([p, l]), 700);
    expect(seen[1]).toEqual(['a.md', 10]);
  });

  test('un desplazamiento corto no crea entrada', () => {
    const h = new TabHistoryState();
    h.recordVisit('a.md');
    h.recordJump('a.md', 5, 20);
    expect(h.canGoBack).toBe(false);
  });

  test('entre archivos recuerda la línea de salida', () => {
    const h = new TabHistoryState();
    h.recordVisit('a.md');
    h.recordVisit('b.md');
    let got: [string, number | undefined] | null = null;
    h.navigateBack((p, l) => (got = [p, l]), 4);
    h.navigateForward(() => {}, 120);
    h.navigateBack((p, l) => (got = [p, l]), 4);
    expect(got).toEqual(['a.md', 120]);
  });

  test('el umbral se puede bajar (saltos entre títulos en lectura)', () => {
    const h = new TabHistoryState();
    h.recordVisit('a.md');
    h.recordJump('a.md', 1, 12, 5);
    expect(h.canGoBack).toBe(true);
  });

  test('un salto en un archivo que aún no está en el historial también se puede deshacer', () => {
    const h = new TabHistoryState();
    h.recordJump('a.md', 3, 40, 1);
    let got: [string, number | undefined] | null = null;
    h.navigateBack((p, l) => (got = [p, l]), 40);
    expect(got).toEqual(['a.md', 3]);
  });
});
