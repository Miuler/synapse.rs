import { Change, diff } from '@codemirror/merge';

const MAX_LINE_DEPTH = 4096;
const INTRA_HUNK_CHAR_LIMIT = 4000;

interface LineHunk {
  fromA: number;
  toA: number;
  fromB: number;
  toB: number;
}

function splitLinesWithOffsets(text: string): { lines: string[]; offsets: number[] } {
  const lines: string[] = [];
  const offsets: number[] = [0];
  let pos = 0;
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? text.length : nl + 1;
    lines.push(text.slice(pos, end));
    offsets.push(end);
    pos = end;
  }
  return { lines, offsets };
}

function internLines(linesA: string[], linesB: string[]): { idsA: Int32Array; idsB: Int32Array } {
  const map = new Map<string, number>();
  let nextId = 0;
  const idsA = new Int32Array(linesA.length);
  for (let i = 0; i < linesA.length; i++) {
    const line = linesA[i];
    let id = map.get(line);
    if (id === undefined) {
      id = nextId++;
      map.set(line, id);
    }
    idsA[i] = id;
  }
  const idsB = new Int32Array(linesB.length);
  for (let i = 0; i < linesB.length; i++) {
    const line = linesB[i];
    let id = map.get(line);
    if (id === undefined) {
      id = nextId++;
      map.set(line, id);
    }
    idsB[i] = id;
  }
  return { idsA, idsB };
}

function pushHunk(out: LineHunk[], fromA: number, toA: number, fromB: number, toB: number): void {
  if (fromA === toA && fromB === toB) return;
  const last = out[out.length - 1];
  if (last && last.toA === fromA && last.toB === fromB) {
    last.toA = toA;
    last.toB = toB;
  } else {
    out.push({ fromA, toA, fromB, toB });
  }
}

// Myers O((N+M)D) divide y vencerás en espacio lineal sobre líneas
function diffLineRange(
  a: Int32Array,
  startA: number,
  endA: number,
  b: Int32Array,
  startB: number,
  endB: number,
  vf: Int32Array,
  vb: Int32Array,
  offset: number,
  out: LineHunk[],
): void {
  while (startA < endA && startB < endB && a[startA] === b[startB]) {
    startA++;
    startB++;
  }
  while (startA < endA && startB < endB && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const n = endA - startA;
  const m = endB - startB;
  if (n === 0 && m === 0) return;
  if (n === 0 || m === 0) {
    pushHunk(out, startA, endA, startB, endB);
    return;
  }

  const delta = n - m;
  const odd = (delta & 1) !== 0;
  const maxD = Math.min(Math.ceil((n + m) / 2), MAX_LINE_DEPTH);

  // Al haber recortado prefijo y sufijo comunes, el paso d=0 no avanza en diagonal
  vf[offset] = 0;
  vb[offset] = 0;

  for (let d = 1; d <= maxD; d++) {
    // Frontera hacia adelante
    for (let k = -d; k <= d; k += 2) {
      const rawDown = k === d ? -1 : vf[k + 1 + offset];
      const xDown = rawDown >= 0 && rawDown - k <= m ? rawDown : -1;
      const prevRight = k === -d ? -1 : vf[k - 1 + offset];
      const rawRight = prevRight >= 0 ? prevRight + 1 : -1;
      const xRight = rawRight >= 0 && rawRight <= n ? rawRight : -1;
      let x = xRight > xDown ? xRight : xDown;
      if (x < 0) {
        vf[k + offset] = -1;
        continue;
      }
      let y = x - k;
      const xStart = x;
      const yStart = y;
      while (x < n && y < m && a[startA + x] === b[startB + y]) {
        x++;
        y++;
      }
      vf[k + offset] = x;

      if (odd) {
        const rk = delta - k;
        if (rk >= -(d - 1) && rk <= d - 1) {
          const bx = vb[rk + offset];
          if (bx >= 0 && x + bx >= n) {
            if ((xStart === n && yStart === m) || (x === 0 && y === 0)) {
              pushHunk(out, startA, endA, startB, endB);
              return;
            }
            diffLineRange(a, startA, startA + xStart, b, startB, startB + yStart, vf, vb, offset, out);
            diffLineRange(a, startA + x, endA, b, startB + y, endB, vf, vb, offset, out);
            return;
          }
        }
      }
    }

    // Frontera hacia atrás (bx = n - x, by = m - y)
    for (let rk = -d; rk <= d; rk += 2) {
      const rawDown = rk === d ? -1 : vb[rk + 1 + offset];
      const bxDown = rawDown >= 0 && rawDown - rk <= m ? rawDown : -1;
      const prevRight = rk === -d ? -1 : vb[rk - 1 + offset];
      const rawRight = prevRight >= 0 ? prevRight + 1 : -1;
      const bxRight = rawRight >= 0 && rawRight <= n ? rawRight : -1;
      let bx = bxRight > bxDown ? bxRight : bxDown;
      if (bx < 0) {
        vb[rk + offset] = -1;
        continue;
      }
      let by = bx - rk;
      const bxStart = bx;
      const byStart = by;
      while (bx < n && by < m && a[endA - 1 - bx] === b[endB - 1 - by]) {
        bx++;
        by++;
      }
      vb[rk + offset] = bx;

      if (!odd) {
        const k = delta - rk;
        if (k >= -d && k <= d) {
          const fx = vf[k + offset];
          if (fx >= 0 && fx + bx >= n) {
            const x1 = n - bx;
            const y1 = m - by;
            const x2 = n - bxStart;
            const y2 = m - byStart;
            if ((x1 === n && y1 === m) || (x2 === 0 && y2 === 0)) {
              pushHunk(out, startA, endA, startB, endB);
              return;
            }
            diffLineRange(a, startA, startA + x1, b, startB, startB + y1, vf, vb, offset, out);
            diffLineRange(a, startA + x2, endA, b, startB + y2, endB, vf, vb, offset, out);
            return;
          }
        }
      }
    }
  }

  // Límite de profundidad alcanzado: tratar el tramo restante como un único bloque
  pushHunk(out, startA, endA, startB, endB);
}

function refineRange(
  a: string,
  fromA: number,
  toA: number,
  b: string,
  fromB: number,
  toB: number,
  changes: Change[],
): void {
  const lenA = toA - fromA;
  const lenB = toB - fromB;
  if (lenA === 0 && lenB === 0) return;
  if (lenA === 0 || lenB === 0) {
    changes.push(new Change(fromA, toA, fromB, toB));
    return;
  }

  if (Math.max(lenA, lenB) <= INTRA_HUNK_CHAR_LIMIT) {
    const sub = diff(a.slice(fromA, toA), b.slice(fromB, toB), { scanLimit: 500 });
    for (const ch of sub) {
      if (ch.fromA < ch.toA || ch.fromB < ch.toB) {
        changes.push(new Change(ch.fromA + fromA, ch.toA + fromA, ch.fromB + fromB, ch.toB + fromB));
      }
    }
    return;
  }

  // Bloque muy grande sin líneas idénticas: recortar prefijo/sufijo comunes por carácter
  let pre = 0;
  const minLen = Math.min(lenA, lenB);
  while (pre < minLen && a.charCodeAt(fromA + pre) === b.charCodeAt(fromB + pre)) {
    pre++;
  }
  let suf = 0;
  while (
    suf < minLen - pre &&
    a.charCodeAt(toA - 1 - suf) === b.charCodeAt(toB - 1 - suf)
  ) {
    suf++;
  }
  const cFromA = fromA + pre;
  const cToA = toA - suf;
  const cFromB = fromB + pre;
  const cToB = toB - suf;
  if (cFromA < cToA || cFromB < cToB) {
    changes.push(new Change(cFromA, cToA, cFromB, cToB));
  }
}

/**
 * Diff en dos fases para `@codemirror/merge` (`diffConfig.override`):
 * 1. Alinea primero por líneas con Myers exacto (evita que archivos grandes superen el `scanLimit`
 *    de caracteres de CodeMirror y colapsen en un solo bloque gigante).
 * 2. Refina carácter a carácter solo dentro de cada bloque modificado.
 */
export function lineAwareDiff(a: string, b: string): Change[] {
  if (a === b) return [];

  const { lines: linesA, offsets: offsetsA } = splitLinesWithOffsets(a);
  const { lines: linesB, offsets: offsetsB } = splitLinesWithOffsets(b);
  const { idsA, idsB } = internLines(linesA, linesB);

  const maxD = Math.min(Math.ceil((idsA.length + idsB.length) / 2), MAX_LINE_DEPTH);
  const offset = maxD + 1;
  const bufSize = 2 * maxD + 3;
  const vf = new Int32Array(bufSize);
  const vb = new Int32Array(bufSize);

  const hunks: LineHunk[] = [];
  diffLineRange(idsA, 0, idsA.length, idsB, 0, idsB.length, vf, vb, offset, hunks);

  const changes: Change[] = [];
  for (const hunk of hunks) {
    const fromA = offsetsA[hunk.fromA];
    const toA = offsetsA[hunk.toA];
    const fromB = offsetsB[hunk.fromB];
    const toB = offsetsB[hunk.toB];
    const countA = hunk.toA - hunk.fromA;
    const countB = hunk.toB - hunk.fromB;

    if (
      countA > 0 &&
      countA === countB &&
      Math.max(toA - fromA, toB - fromB) > INTRA_HUNK_CHAR_LIMIT
    ) {
      // Bloque extenso con correspondencia 1-a-1 de líneas: refinar línea a línea
      for (let i = 0; i < countA; i++) {
        refineRange(
          a,
          offsetsA[hunk.fromA + i],
          offsetsA[hunk.fromA + i + 1],
          b,
          offsetsB[hunk.fromB + i],
          offsetsB[hunk.fromB + i + 1],
          changes,
        );
      }
    } else {
      refineRange(a, fromA, toA, b, fromB, toB, changes);
    }
  }

  return changes;
}
