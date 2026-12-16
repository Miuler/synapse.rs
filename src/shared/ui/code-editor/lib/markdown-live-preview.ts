import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { parseHighlightColor } from '@shared/lib/markdown-render';

const INLINE_RE = /(\*\*\*|___|\*\*|__|~~|==|\*|_)(?!\s)([^*\n_~=]+?)(?<!\s)\1/gu;
const HEADING_RE = /^(#{1,6})\s+/;

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const cursorLine = view.state.doc.lineAt(view.state.selection.main.head).number;
  const marks: Array<{ from: number; to: number; deco: Decoration }> = [];

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const isCursorLine = line.number === cursorLine;
      const text = line.text;

      const hMatch = HEADING_RE.exec(text);
      if (hMatch) {
        const level = hMatch[1].length;
        marks.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: `cm-live-h cm-live-h${level}` }),
        });
        if (!isCursorLine) {
          marks.push({
            from: line.from,
            to: line.from + hMatch[0].length,
            deco: Decoration.replace({}),
          });
        }
      }

      INLINE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = INLINE_RE.exec(text)) !== null) {
        const delim = match[1];
        const inner = match[2];
        const start = line.from + match.index;
        const end = start + match[0].length;
        const innerStart = start + delim.length;
        const innerEnd = end - delim.length;

        if (delim === '==') {
          const firstChar = [...inner][0] ?? '';
          const color = parseHighlightColor(firstChar);
          const emojiLen = color ? firstChar.length : 0;
          const cls = color ? `synapse-hl synapse-hl-${color}` : 'synapse-hl';
          marks.push({ from: innerStart + emojiLen, to: innerEnd, deco: Decoration.mark({ class: cls }) });
          if (!isCursorLine) {
            marks.push({ from: start, to: innerStart + emojiLen, deco: Decoration.replace({}) });
            marks.push({ from: innerEnd, to: end, deco: Decoration.replace({}) });
          }
          continue;
        }

        const cls =
          delim === '***' || delim === '___'
            ? 'cm-live-strong cm-live-em'
            : delim === '**' || delim === '__'
              ? 'cm-live-strong'
              : delim === '~~'
                ? 'cm-live-strike'
                : 'cm-live-em';
        marks.push({ from: innerStart, to: innerEnd, deco: Decoration.mark({ class: cls }) });
        if (!isCursorLine) {
          marks.push({ from: start, to: innerStart, deco: Decoration.replace({}) });
          marks.push({ from: innerEnd, to: end, deco: Decoration.replace({}) });
        }
      }

      pos = line.to + 1;
    }
  }

  marks.sort((a, b) => a.from - b.from || a.to - b.to);
  for (const m of marks) builder.add(m.from, m.to, m.deco);
  return builder.finish();
}

export function markdownLivePreviewExtension() {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = buildDecorations(view);
        }
        update(update: ViewUpdate) {
          if (update.docChanged || update.viewportChanged || update.selectionSet) {
            this.decorations = buildDecorations(update.view);
          }
        }
      },
      { decorations: (v) => v.decorations },
    ),
    EditorView.baseTheme({
      '.cm-live-h': { fontWeight: '700' },
      '.cm-live-h1': { fontSize: '1.4em' },
      '.cm-live-h2': { fontSize: '1.25em' },
      '.cm-live-h3': { fontSize: '1.1em' },
      '.cm-live-strong': { fontWeight: '700' },
      '.cm-live-em': { fontStyle: 'italic' },
      '.cm-live-strike': { textDecoration: 'line-through' },
    }),
  ];
}
