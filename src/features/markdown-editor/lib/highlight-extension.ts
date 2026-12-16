import { startCompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { RangeSetBuilder, StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import {
  HIGHLIGHT_COLORS,
  parseHighlightColor,
  highlightMarkedExtension,
  type HighlightColorDef,
} from '@shared/lib/markdown-render';

export { HIGHLIGHT_COLORS, parseHighlightColor, highlightMarkedExtension, type HighlightColorDef };

const HIGHLIGHT_RE = /==((?:🔴|🟠|🟡|🟢|🔵|🟣)?)([^=\n]+)==/gu;

/**
 * Autocompletado de CodeMirror: al escribir `==` sugiere los 6 colores de resaltado.
 */
export function highlightCompletionSource(context: CompletionContext): CompletionResult | null {
  const before = context.matchBefore(/==$/);
  if (!before) return null;
  return {
    from: before.from,
    options: [
      ...HIGHLIGHT_COLORS.map((c) => ({
        label: `==${c.emoji}`,
        displayLabel: `${c.emoji} ${c.label}`,
        detail: 'Highlight',
        apply(view: EditorView, _completion: unknown, from: number, to: number) {
          const lineEnd = view.state.doc.lineAt(to).to;
          const hasClosing = view.state.doc.sliceString(to, lineEnd).includes('==');
          const insert = hasClosing ? `==${c.emoji}` : `==${c.emoji}==`;
          const cursorPos = from + 2 + c.emoji.length;
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: cursorPos },
          });
        },
      })),
      {
        label: '====',
        displayLabel: 'Default highlight',
        detail: 'Highlight',
        apply(view: EditorView, _completion: unknown, from: number, to: number) {
          const lineEnd = view.state.doc.lineAt(to).to;
          const hasClosing = view.state.doc.sliceString(to, lineEnd).includes('==');
          view.dispatch({
            changes: { from, to, insert: hasClosing ? '==' : '====' },
            selection: { anchor: from + 2 },
          });
        },
      },
    ],
  };
}

function buildHighlightDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const selection = view.state.selection.main;

  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    HIGHLIGHT_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = HIGHLIGHT_RE.exec(text)) !== null) {
      const start = from + m.index;
      const end = start + m[0].length;
      const emoji = m[1] || '';
      const color = parseHighlightColor(emoji);
      const cls = color ? `synapse-hl synapse-hl-${color}` : 'synapse-hl';
      const cursorInside = selection.from <= end && selection.to >= start;

      if (cursorInside) {
        builder.add(start, end, Decoration.mark({ class: cls }));
      } else {
        const openEnd = start + 2 + emoji.length;
        const closeStart = end - 2;
        if (openEnd < closeStart) {
          builder.add(start, openEnd, Decoration.replace({}));
          builder.add(openEnd, closeStart, Decoration.mark({ class: cls }));
          builder.add(closeStart, end, Decoration.replace({}));
        }
      }
    }
  }
  return builder.finish();
}

/**
 * Plugin de Live Preview en CodeMirror para `==texto==` y `==🟠texto==`,
 * más disparo automático del menú de colores al escribir `==`.
 */
export function highlightLivePreviewPlugin() {
  const autoTrigger = EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;
    const sel = update.state.selection.main;
    if (!sel.empty || sel.head < 2) return;
    if (update.state.doc.sliceString(sel.head - 2, sel.head) === '==') {
      startCompletion(update.view);
    }
  });

  const livePreview = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildHighlightDecorations(view);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet) {
          this.decorations = buildHighlightDecorations(update.view);
        }
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );

  return [livePreview, autoTrigger];
}

function buildHiddenFrontmatter(doc: Text): DecorationSet {
  if (doc.lines < 2 || doc.line(1).text.trim() !== '---') return Decoration.none;
  for (let ln = 2; ln <= Math.min(doc.lines, 100); ln++) {
    const t = doc.line(ln).text.trim();
    if (t === '---' || t === '...') {
      const endPos = ln < doc.lines ? doc.line(ln + 1).from : doc.line(ln).to;
      const builder = new RangeSetBuilder<Decoration>();
      builder.add(0, endPos, Decoration.replace({ block: true }));
      return builder.finish();
    }
  }
  return Decoration.none;
}

/**
 * Oculta el bloque YAML frontmatter en CodeMirror cuando se está en modo Live Preview
 * (ya que se edita desde el panel visual de Propiedades).
 */
export const hideFrontmatterInLivePreview = StateField.define<DecorationSet>({
  create(state) {
    return buildHiddenFrontmatter(state.doc);
  },
  update(value, tr) {
    return tr.docChanged ? buildHiddenFrontmatter(tr.state.doc) : value;
  },
  provide: (f) => EditorView.decorations.from(f),
});
