/**
 * Modo En vivo: el frontmatter se edita desde Propiedades, así que su YAML no se muestra y ni el
 * cursor ni la escritura entran en él, salvo que se pida verlo.
 */
import { Annotation, EditorSelection, EditorState, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';
import { extractFrontmatterAndBody } from './frontmatter-extractor';

export const showFrontmatterYaml = StateEffect.define<boolean>();
/** Marca un cambio que sí puede reescribir el frontmatter (Propiedades, recarga desde disco). */
export const frontmatterWrite = Annotation.define<boolean>();

const shownField = StateField.define<boolean>({
  create: () => false,
  update(shown, tr) {
    for (const effect of tr.effects) if (effect.is(showFrontmatterYaml)) return effect.value;
    return shown;
  },
});

/** Final de la línea que cierra un frontmatter con propiedades, o `null`. */
function blockEnd(doc: Text): number | null {
  if (doc.lines < 2 || doc.line(1).text.trim() !== '---') return null;
  for (let ln = 2; ln <= Math.min(doc.lines, 100); ln++) {
    if (doc.line(ln).text.trim() !== '---') continue;
    const end = doc.line(ln).to;
    const { metadata } = extractFrontmatterAndBody(doc.sliceString(0, end));
    return Object.keys(metadata).length > 0 ? end : null;
  }
  return null;
}

/** Final del bloque oculto, o `null` si no se está ocultando nada. */
export function hiddenFrontmatterEnd(state: EditorState): number | null {
  if (state.field(shownField, false) !== false) return null;
  const end = blockEnd(state.doc);
  // Sin una línea debajo no habría dónde dejar el cursor
  return end !== null && end < state.doc.length ? end : null;
}

export const frontmatterGuard = [
  shownField,
  EditorView.decorations.compute(['doc', shownField], (state) => {
    const end = hiddenFrontmatterEnd(state);
    return end === null ? Decoration.none : Decoration.set(Decoration.replace({ block: true }).range(0, end));
  }),
  EditorState.changeFilter.of((tr) => {
    if (tr.annotation(frontmatterWrite) || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return true;
    const end = hiddenFrontmatterEnd(tr.startState);
    // Incluye el salto de línea: borrar al inicio del cuerpo no lo une con el `---`
    return end === null ? true : [0, end + 1];
  }),
  EditorState.transactionFilter.of((tr) => {
    if (!tr.selection && !tr.docChanged && tr.effects.length === 0) return tr;
    const end = hiddenFrontmatterEnd(tr.state);
    if (end === null) return tr;
    const min = end + 1;
    const { ranges, mainIndex } = tr.newSelection;
    if (ranges.every((r) => r.from >= min)) return tr;
    const clamped = ranges.map((r) => EditorSelection.range(Math.max(r.anchor, min), Math.max(r.head, min)));
    return [tr, { selection: EditorSelection.create(clamped, mainIndex), sequential: true }];
  }),
];
