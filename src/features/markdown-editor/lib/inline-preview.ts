/**
 * Modo En vivo: oculta las marcas de formato (`**`, `*`, `~~`, `` ` ``, `[](…)`, `#`) y muestra el
 * original solo del elemento que toca el cursor. `==resaltado==` y `[[enlaces]]` tienen su extensión.
 */
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';

export interface Range {
  from: number;
  to: number;
  /** Separador (`---`, `***`): en su lugar se dibuja una línea. */
  rule?: boolean;
}

const INLINE_MARKS: Record<string, string> = {
  StrongEmphasis: 'EmphasisMark',
  Emphasis: 'EmphasisMark',
  Strikethrough: 'StrikethroughMark',
  InlineCode: 'CodeMark',
};

/** Rangos que se ocultan dentro de `visible`, según dónde esté la selección. */
export function hiddenMarks(state: EditorState, visible: readonly Range[]): Range[] {
  const hidden: Range[] = [];
  const touches = (from: number, to: number) => state.selection.ranges.some((r) => r.from <= to && r.to >= from);

  for (const { from, to } of visible) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(ref) {
        const node = ref.node;
        if (node.name === 'HorizontalRule') {
          const line = state.doc.lineAt(node.from);
          if (!touches(line.from, line.to)) hidden.push({ from: node.from, to: node.to, rule: true });
          return;
        }
        const mark = INLINE_MARKS[node.name];
        if (mark) {
          if (!touches(node.from, node.to)) {
            for (const child of node.getChildren(mark)) hidden.push({ from: child.from, to: child.to });
          }
        } else if (node.name === 'Link') {
          // Solo `[texto](url)`: sin URL es un `[x]` o el interior de un `[[enlace]]`
          const [open, close] = node.getChildren('LinkMark');
          if (!node.getChild('URL') || !close || close.from <= open.to || touches(node.from, node.to)) return;
          if (state.doc.lineAt(node.from).to < node.to) return;
          hidden.push({ from: open.from, to: open.to }, { from: close.from, to: node.to });
        } else if (node.name.startsWith('ATXHeading')) {
          const line = state.doc.lineAt(node.from);
          if (touches(line.from, line.to)) return;
          for (const child of node.getChildren('HeaderMark')) {
            const opening = child.from === node.from;
            // Con el espacio que separa la marca del texto
            const start = !opening && state.doc.sliceString(child.from - 1, child.from) === ' ' ? child.from - 1 : child.from;
            const end = opening && state.doc.sliceString(child.to, child.to + 1) === ' ' ? child.to + 1 : child.to;
            hidden.push({ from: start, to: end });
          }
        }
      },
    });
  }
  return hidden;
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const rule = document.createElement('span');
    rule.className = 'cm-md-rule';
    return rule;
  }
  ignoreEvent() {
    // El clic lleva el cursor a la línea y muestra el original
    return false;
  }
}

const theme = EditorView.baseTheme({
  '.cm-md-rule': {
    display: 'inline-block',
    width: '100%',
    verticalAlign: 'middle',
    borderTop: '2px solid var(--border-primary, #d0d7de)',
  },
});

function build(view: EditorView): DecorationSet {
  return Decoration.set(
    hiddenMarks(view.state, view.visibleRanges).map((r) => Decoration.replace(r.rule ? { widget: new RuleWidget() } : {}).range(r.from, r.to)),
    true,
  );
}

export const inlinePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      ) {
        this.decorations = build(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations, provide: () => theme },
);
