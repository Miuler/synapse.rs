import { describe, expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { Strikethrough } from '@lezer/markdown';
import { hiddenMarks } from './inline-preview';

/** El texto tal como se ve, con el cursor en `cursor`. */
function shown(doc: string, cursor = doc.length): string {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [markdown({ extensions: [Strikethrough] })] });
  let out = doc;
  for (const r of hiddenMarks(state, [{ from: 0, to: doc.length }]).sort((a, b) => b.from - a.from)) {
    out = out.slice(0, r.from) + out.slice(r.to);
  }
  return out;
}

describe('formato renderizado en vivo', () => {
  test('oculta las marcas lejos del cursor', () => {
    expect(shown('## Uno\n**dos** *tres* ~~cuatro~~ `cinco` [seis](a.md)\nfin')).toBe('Uno\ndos tres cuatro cinco seis\nfin');
  });

  test('muestra solo el elemento bajo el cursor', () => {
    const doc = '**dos** y **tres**\nfin';
    expect(shown(doc, 3)).toBe('**dos** y tres\nfin');
  });

  test('dibuja los separadores, salvo el de la línea del cursor', () => {
    expect(shown('a\n\n---\nfin')).toBe('a\n\n\nfin');
    expect(shown('a\n\n---\nfin', 4)).toBe('a\n\n---\nfin');
  });

  test('las citas muestran sus `>` solo con el cursor dentro', () => {
    expect(shown('> una\n> dos\n\nfin')).toBe('una\ndos\n\nfin');
    expect(shown('> una\n> dos\n\nfin', 3)).toBe('> una\n> dos\n\nfin');
  });

  test('dibuja las viñetas, salvo en la línea del cursor', () => {
    const rendered = (doc: string, cursor?: number) => {
      const state = EditorState.create({ doc, selection: { anchor: cursor ?? doc.length }, extensions: [markdown()] });
      return hiddenMarks(state, [{ from: 0, to: doc.length }]).filter((r) => r.bullet).map((r) => r.bullet);
    };
    expect(rendered('- a\n  - b\nfin')).toEqual(['disc', 'circle']);
    expect(rendered('- a\n  - b\nfin', 1)).toEqual(['circle']);
  });

  test('marca las líneas de lista para la sangría francesa', () => {
    const state = EditorState.create({ doc: '- a\n  1. b\nfin', extensions: [markdown()] });
    const hang = hiddenMarks(state, [{ from: 0, to: 14 }]).filter((r) => r.hang).map((r) => r.hang);
    expect(hang).toEqual([2, 5]);
  });

  test('no toca casillas, enlaces wiki ni bloques de código', () => {
    const doc = '- [ ] a [[b]]\n```\n**c**\n```\nfin';
    expect(shown(doc)).toBe(doc);
  });
});
