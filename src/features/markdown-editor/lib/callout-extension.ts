import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import { StateField, type EditorState, type Range } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { Marked } from 'marked';
import { noSetextMarked } from '@shared/lib/markdown-no-setext';
import { calloutMarkedExtension, parseCalloutHeader } from '@shared/lib/markdown-callouts';
import { tableSpanExtension } from '@shared/lib/markdown-tables';

const calloutMarked = new Marked();
calloutMarked.use(noSetextMarked());
calloutMarked.use(tableSpanExtension());
calloutMarked.use(calloutMarkedExtension());

class CalloutWidget extends WidgetType {
  constructor(
    readonly rawMarkdown: string,
    readonly blockFrom: number,
  ) {
    super();
  }

  eq(other: CalloutWidget): boolean {
    return other.rawMarkdown === this.rawMarkdown && other.blockFrom === this.blockFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'cm-md-callout-widget';
    wrapper.innerHTML = calloutMarked.parse(this.rawMarkdown) as string;

    wrapper.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      // Permitir plegar/desplegar <summary> sin entrar en modo edición
      if (target.closest('summary')) return;
      view.dispatch({
        selection: { anchor: this.blockFrom },
        scrollIntoView: true,
      });
      view.focus();
    });

    return wrapper;
  }

  ignoreEvent(e: Event): boolean {
    const target = e.target as HTMLElement | null;
    return Boolean(target?.closest('summary'));
  }
}

function buildCalloutDecorations(state: EditorState): DecorationSet {
  const decos: Range<Decoration>[] = [];
  const selection = state.selection;
  let skipUntil = -1;

  syntaxTree(state).iterate({
    enter(node) {
      if (node.from < skipUntil) return false;
      if (node.name !== 'Blockquote') return;

      const raw = state.doc.sliceString(node.from, node.to);
      const firstLine = raw.split('\n')[0]?.replace(/^\s*>\s?/, '') ?? '';
      if (!parseCalloutHeader(firstLine)) return;

      const cursorInside = selection.ranges.some(
        (r) => r.from <= node.to && r.to >= node.from,
      );
      if (cursorInside) {
        skipUntil = node.to;
        return false;
      }

      decos.push(
        Decoration.replace({
          widget: new CalloutWidget(raw, node.from),
          block: true,
        }).range(node.from, node.to),
      );
      skipUntil = node.to;
      return false;
    },
  });

  return Decoration.set(decos, true);
}

export const calloutLiveExtension = StateField.define<DecorationSet>({
  create(state) {
    return buildCalloutDecorations(state);
  },
  update(value, tr) {
    if (tr.docChanged || tr.selection) {
      return buildCalloutDecorations(tr.state);
    }
    return value;
  },
  provide(field) {
    return EditorView.decorations.from(field);
  },
});
