import { describe, expect, it } from 'bun:test';
import { classifyInputType, TextUndoStack } from './text-undo';

const snap = (value: string, start = value.length, end = start) => ({ value, start, end });

describe('classifyInputType', () => {
  it('clasifica inserciones, borrados y ediciones discretas', () => {
    expect(classifyInputType('insertText')).toBe('insert');
    expect(classifyInputType('insertCompositionText')).toBe('insert');
    expect(classifyInputType('deleteContentBackward')).toBe('delete');
    expect(classifyInputType('deleteContentForward')).toBe('delete');
    expect(classifyInputType('deleteWordBackward')).toBe('delete');
    expect(classifyInputType('insertFromPaste')).toBe('other');
    expect(classifyInputType('deleteByCut')).toBe('other');
    expect(classifyInputType('insertLineBreak')).toBe('other');
    expect(classifyInputType('')).toBe('other');
  });
});

describe('TextUndoStack', () => {
  it('agrupa tecleo rápido y deshace/rehace al estado inicial', () => {
    const s = new TextUndoStack(snap(''), 600);
    s.record(snap('h'), 'insert', 1000);
    s.record(snap('ho'), 'insert', 1080);
    s.record(snap('hol'), 'insert', 1160);
    s.record(snap('hola'), 'insert', 1240);

    expect(s.undo(snap('hola'))).toEqual(snap(''));
    expect(s.undo(snap(''))).toBeNull();
    expect(s.redo()).toEqual(snap('hola'));
    expect(s.redo()).toBeNull();
  });

  it('separa pasos cuando pasa la ventana de agrupación', () => {
    const s = new TextUndoStack(snap(''), 600);
    s.record(snap('hola'), 'insert', 1000);
    s.record(snap('hola mundo'), 'insert', 2000);

    expect(s.undo(snap('hola mundo'))).toEqual(snap('hola'));
    expect(s.undo(snap('hola'))).toEqual(snap(''));
    expect(s.redo()).toEqual(snap('hola'));
    expect(s.redo()).toEqual(snap('hola mundo'));
  });

  it('separa inserciones de borrados y de pegados', () => {
    const s = new TextUndoStack(snap(''), 600);
    s.record(snap('hola'), 'insert', 1000);
    s.record(snap('hol'), 'delete', 1100);
    s.record(snap('ho'), 'delete', 1150);
    s.record(snap('ho pegado'), 'other', 1200);

    expect(s.undo(snap('ho pegado'))).toEqual(snap('ho'));
    expect(s.undo(snap('ho'))).toEqual(snap('hola'));
    expect(s.undo(snap('hola'))).toEqual(snap(''));
  });

  it('separa inserciones en posiciones no contiguas aunque sean rápidas', () => {
    const s = new TextUndoStack(snap(''), 600);
    s.record(snap('abc', 3), 'insert', 1000);
    // El usuario mueve el cursor al inicio y escribe «x»
    s.record(snap('xabc', 1), 'insert', 1100);
    s.record(snap('xyabc', 2), 'insert', 1150);

    expect(s.undo(snap('xyabc', 2))).toEqual(snap('abc', 3));
    expect(s.undo(snap('abc', 3))).toEqual(snap(''));
  });

  it('descarta la rama de rehacer al escribir tras un deshacer', () => {
    const s = new TextUndoStack(snap(''), 600);
    s.record(snap('uno'), 'insert', 1000);
    s.record(snap('uno dos'), 'insert', 2000);

    expect(s.undo(snap('uno dos'))).toEqual(snap('uno'));
    s.record(snap('uno tres'), 'insert', 2100);

    expect(s.redo()).toBeNull();
    expect(s.undo(snap('uno tres'))).toEqual(snap('uno'));
  });

  it('permite deshacer cambios programáticos (ej. autocompletado o limpieza)', () => {
    const s = new TextUndoStack(snap(''), 600);
    s.record(snap('revisa @no'), 'insert', 1000);
    // Svelte actualiza el valor directamente al elegir una mención
    expect(s.undo(snap('revisa @nota.md '))).toEqual(snap('revisa @no'));
    expect(s.redo()).toEqual(snap('revisa @nota.md '));
  });

  it('respeta el límite máximo de entradas', () => {
    const s = new TextUndoStack(snap('0'), 600, 3);
    s.record(snap('1'), 'other', 100);
    s.record(snap('2'), 'other', 200);
    s.record(snap('3'), 'other', 300);

    expect(s.undo(snap('3'))).toEqual(snap('2'));
    expect(s.undo(snap('2'))).toEqual(snap('1'));
    expect(s.undo(snap('1'))).toBeNull();
  });
});
