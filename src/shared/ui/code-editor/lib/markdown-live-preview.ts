import { RangeSetBuilder } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { parseHighlightColor } from '@shared/lib/markdown-render';

const INLINE_RE = /(\*\*\*|___|\*\*|__|~~|==|\*|_)(?!\s)([^*\n_~=]+?)(?<!\s)\1/gu;
const HEADING_RE = /^(#{1,6})\s+/;
const FENCE_RE = /^(`{3,}|~{3,})/;

class HeadingNumberWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly level: number,
  ) {
    super();
  }
  eq(other: HeadingNumberWidget) {
    return other.label === this.label && other.level === this.level;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = `cm-heading-number cm-heading-number-${this.level}`;
    span.textContent = this.label;
    return span;
  }
}

function buildNumberedHeadingDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  const headings: Array<{ pos: number; level: number }> = [];
  let inFence = false;
  let minLevel = 6;

  // El frontmatter no tiene títulos: sus `#` son comentarios de YAML
  let first = 1;
  if (doc.line(1).text.trim() === '---') {
    for (let i = 2; i <= doc.lines; i++) {
      if (['---', '...'].includes(doc.line(i).text.trim())) {
        first = i + 1;
        break;
      }
    }
  }

  for (let i = first; i <= doc.lines; i++) {
    const line = doc.line(i);
    if (FENCE_RE.test(line.text.trimStart())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = HEADING_RE.exec(line.text);
    if (!match) continue;
    const level = match[1].length;
    if (level < minLevel) minLevel = level;
    headings.push({ pos: line.from + match[0].length, level });
  }

  const counters = [0, 0, 0, 0, 0, 0];
  for (const h of headings) {
    counters[h.level - 1] += 1;
    for (let j = h.level; j < 6; j++) counters[j] = 0;
    const label = `${counters.slice(minLevel - 1, h.level).join('.')}. `;
    builder.add(h.pos, h.pos, Decoration.widget({ widget: new HeadingNumberWidget(label, h.level), side: -1 }));
  }

  return builder.finish();
}

export function markdownNumberedHeadingsExtension() {
  return [
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(view: EditorView) {
          this.decorations = buildNumberedHeadingDecorations(view);
        }
        update(update: ViewUpdate) {
          if (update.docChanged) {
            this.decorations = buildNumberedHeadingDecorations(update.view);
          }
        }
      },
      { decorations: (v) => v.decorations },
    ),
    EditorView.baseTheme({
      // Como en lectura: mismo tamaño y color que el título, atenuado
      '.cm-heading-number': {
        opacity: '0.55',
        fontVariantNumeric: 'tabular-nums',
        userSelect: 'none',
      },
      '.cm-heading-number-1': {
        fontFamily: 'var(--h1-font, inherit)',
        fontSize: 'var(--h1-size, 1.8em)',
        fontWeight: 'var(--h1-weight, 700)',
        color: 'var(--h1-color, var(--text-primary, #1f2328))',
      },
      '.cm-heading-number-2': {
        fontFamily: 'var(--h2-font, inherit)',
        fontSize: 'var(--h2-size, 1.45em)',
        fontWeight: 'var(--h2-weight, 700)',
        color: 'var(--h2-color, var(--text-primary, #1f2328))',
      },
      '.cm-heading-number-3': {
        fontFamily: 'var(--h3-font, inherit)',
        fontSize: 'var(--h3-size, 1.25em)',
        fontWeight: 'var(--h3-weight, 600)',
        color: 'var(--h3-color, var(--text-primary, #1f2328))',
      },
      '.cm-heading-number-4': {
        fontFamily: 'var(--h4-font, inherit)',
        fontSize: 'var(--h4-size, 1em)',
        fontWeight: 'var(--h4-weight, 600)',
        color: 'var(--h4-color, var(--text-primary, #1f2328))',
      },
      '.cm-heading-number-5': {
        fontFamily: 'var(--h5-font, inherit)',
        fontSize: 'var(--h5-size, 1em)',
        fontWeight: 'var(--h5-weight, 600)',
        color: 'var(--h5-color, var(--text-primary, #1f2328))',
      },
      '.cm-heading-number-6': {
        fontFamily: 'var(--h6-font, inherit)',
        fontSize: 'var(--h6-size, 1em)',
        fontWeight: 'var(--h6-weight, 600)',
        color: 'var(--h6-color, var(--text-primary, #1f2328))',
      },
    }),
  ];
}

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
