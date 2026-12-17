import { describe, expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import { frontmatterGuard, frontmatterWrite, showFrontmatterYaml } from './frontmatter-guard';

const DOC = '---\na: 1\n---\ncuerpo';
const BODY = DOC.indexOf('cuerpo');
const create = () => EditorState.create({ doc: DOC, selection: { anchor: BODY }, extensions: [frontmatterGuard] });

describe('frontmatter oculto', () => {
  test('el cursor no entra en el bloque', () => {
    const state = create().update({ selection: { anchor: 2 } }).state;
    expect(state.selection.main.head).toBe(BODY);
  });

  test('seleccionar todo y borrar conserva el bloque', () => {
    let state = create().update({ selection: { anchor: 0, head: DOC.length } }).state;
    expect(state.selection.main.from).toBe(BODY);
    state = state.update({ changes: { from: 0, to: DOC.length }, userEvent: 'delete' }).state;
    expect(state.doc.toString()).toBe('---\na: 1\n---\n');
  });

  test('borrar hacia atrás al inicio del cuerpo no lo une al bloque', () => {
    const state = create().update({ changes: { from: BODY - 1, to: BODY }, userEvent: 'delete.backward' }).state;
    expect(state.doc.toString()).toBe(DOC);
  });

  test('se escribe al inicio del cuerpo', () => {
    const state = create().update({ changes: { from: BODY, insert: 'x' }, userEvent: 'input.type' }).state;
    expect(state.doc.toString()).toBe('---\na: 1\n---\nxcuerpo');
  });

  test('Propiedades puede reescribirlo y al mostrarlo se edita', () => {
    const written = create().update({ changes: { from: 7, to: 8, insert: '2' }, annotations: frontmatterWrite.of(true) });
    expect(written.state.doc.toString()).toContain('a: 2');
    const shown = create().update({ effects: showFrontmatterYaml.of(true) }).state;
    expect(shown.update({ selection: { anchor: 2 } }).state.selection.main.head).toBe(2);
  });
});
