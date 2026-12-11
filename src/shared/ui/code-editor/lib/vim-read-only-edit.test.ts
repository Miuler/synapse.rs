import { describe, expect, it } from 'bun:test';
import { willEnterVimInsertMode, type VimReadOnlyState } from './vim-read-only-edit';

const normal = (extra: Partial<VimReadOnlyState> = {}): VimReadOnlyState => ({
  insertMode: false,
  visualMode: false,
  expectLiteralNext: false,
  inputState: { keyBuffer: [], operator: undefined },
  ...extra,
});

const visual = (extra: Partial<VimReadOnlyState> = {}): VimReadOnlyState => ({
  insertMode: false,
  visualMode: true,
  expectLiteralNext: false,
  inputState: { keyBuffer: [], operator: undefined },
  ...extra,
});

describe('willEnterVimInsertMode', () => {
  it('detecta comandos directos de modo normal que entran en inserción o reemplazo', () => {
    for (const key of ['i', 'a', 'I', 'A', 'o', 'O', 's', 'S', 'C', 'R', '<Ins>']) {
      expect(willEnterVimInsertMode(normal(), key)).toBe(true);
    }
  });

  it('acepta conteo numérico previo en modo normal', () => {
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: ['3'] } }), 'a')).toBe(true);
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: ['1', '0'] } }), 'i')).toBe(true);
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: ['1'] } }), '0')).toBe(false);
  });

  it('detecta gi y gI pero no otros comandos con prefijo g', () => {
    const withG = normal({ inputState: { keyBuffer: ['g'] } });
    expect(willEnterVimInsertMode(withG, 'i')).toBe(true);
    expect(willEnterVimInsertMode(withG, 'I')).toBe(true);
    expect(willEnterVimInsertMode(withG, 'g')).toBe(false);
    expect(willEnterVimInsertMode(withG, 'a')).toBe(false);
    expect(willEnterVimInsertMode(withG, 'u')).toBe(false);
  });

  it('ignora navegación, búsqueda, plegado, marcas, registros y ediciones que no entran en inserción', () => {
    for (const key of ['h', 'j', 'k', 'l', 'w', 'b', '0', '$', 'G', '/', '?', ':', 'v', 'V', 'y', 'd', 'c', 'x', 'X', 'p', 'P', 'u', 'r', 'J', '~', '<C-a>', '<C-i>', '<C-o>']) {
      expect(willEnterVimInsertMode(normal(), key)).toBe(false);
    }
    // Prefijos pendientes: f/F/t/T/r/m/'/`/"/q/@/z
    for (const prefix of ['f', 'F', 't', 'T', 'r', 'm', "'", '`', '"', 'q', '@', 'z']) {
      expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [prefix] } }), 'a')).toBe(false);
      expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [prefix] } }), 'i')).toBe(false);
      expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [prefix] } }), 'o')).toBe(false);
    }
    expect(willEnterVimInsertMode(normal({ expectLiteralNext: true }), 'a')).toBe(false);
  });

  it('ignora i/a como objetos de texto bajo operadores distintos de change (ej. yiw, diw)', () => {
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [], operator: 'yank' } }), 'i')).toBe(false);
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [], operator: 'yank' } }), 'a')).toBe(false);
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [], operator: 'delete' } }), 'i')).toBe(false);
    expect(willEnterVimInsertMode(normal({ inputState: { keyBuffer: [], operator: 'delete' } }), 'a')).toBe(false);
  });

  it('detecta el cierre de operador change (cc, cw, c$, ciw, ci", cfa, c2w) sin falsos positivos', () => {
    const ch = (keyBuffer: string[] = []) => normal({ inputState: { keyBuffer, operator: 'change' } });
    // Cancelaciones y prefijos incompletos no desbloquean
    expect(willEnterVimInsertMode(ch(), '<Esc>')).toBe(false);
    expect(willEnterVimInsertMode(ch(), '<C-c>')).toBe(false);
    expect(willEnterVimInsertMode(ch(), 'i')).toBe(false);
    expect(willEnterVimInsertMode(ch(), 'a')).toBe(false);
    expect(willEnterVimInsertMode(ch(), 'f')).toBe(false);
    expect(willEnterVimInsertMode(ch(), '2')).toBe(false);
    expect(willEnterVimInsertMode(ch(['1']), '0')).toBe(false);
    // Comandos inválidos o destructivos no-change no desbloquean
    expect(willEnterVimInsertMode(ch(), 'q')).toBe(false);
    expect(willEnterVimInsertMode(ch(), 'x')).toBe(false);
    expect(willEnterVimInsertMode(ch(), 'd')).toBe(false);
    expect(willEnterVimInsertMode(ch(), 'p')).toBe(false);
    expect(willEnterVimInsertMode(ch([']']), 'p')).toBe(false);
    // Movimientos y objetos de texto válidos sí desbloquean
    expect(willEnterVimInsertMode(ch(), 'c')).toBe(true);
    expect(willEnterVimInsertMode(ch(), 'w')).toBe(true);
    expect(willEnterVimInsertMode(ch(), '$')).toBe(true);
    expect(willEnterVimInsertMode(ch(), '0')).toBe(true);
    expect(willEnterVimInsertMode(ch(['2']), 'w')).toBe(true);
    expect(willEnterVimInsertMode(ch(['g']), 'g')).toBe(true);
    expect(willEnterVimInsertMode(ch(['i']), 'w')).toBe(true);
    expect(willEnterVimInsertMode(ch(['i']), '"')).toBe(true);
    expect(willEnterVimInsertMode(ch(['a']), '(')).toBe(true);
    expect(willEnterVimInsertMode(ch(['f']), 'a')).toBe(true);
  });

  it('en modo visual solo activa comandos que pasan a inserción (I, A, c, s, C, S, R)', () => {
    for (const key of ['I', 'A', 'c', 's', 'C', 'S', 'R']) {
      expect(willEnterVimInsertMode(visual(), key)).toBe(true);
    }
    // En visual, i/a inician objetos de texto (viw, va") y o/O intercambian extremos
    for (const key of ['i', 'a', 'o', 'O', 'y', 'd', 'h', 'j', 'k', 'l', '<Esc>']) {
      expect(willEnterVimInsertMode(visual(), key)).toBe(false);
    }
    // Con prefijo pendiente (vf + a, vi + w) no activa
    expect(willEnterVimInsertMode(visual({ inputState: { keyBuffer: ['i'] } }), 'A')).toBe(false);
    expect(willEnterVimInsertMode(visual({ inputState: { keyBuffer: ['f'] } }), 'c')).toBe(false);
  });

  it('no dispara si ya está en modo inserción', () => {
    expect(willEnterVimInsertMode(normal({ insertMode: true }), 'i')).toBe(false);
  });
});
