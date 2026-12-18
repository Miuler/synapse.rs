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
  /** Línea de una cita: no oculta nada, la marca para dibujarle la barra. */
  quote?: boolean;
  /** Viñeta de lista (`-`, `*`, `+`): en su lugar se dibuja `•` (`◦` si está anidada). */
  bullet?: 'disc' | 'circle';
  /** Línea de un ítem de lista: caracteres de prefijo (sangría + marca + espacio) para la sangría francesa. */
  hang?: number;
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
        if (node.name === 'Blockquote') {
          // Los callouts (`> [!tipo]`) tienen su propia extensión; las anidadas ya van en la de fuera
          if (node.parent?.name === 'Blockquote' || /^\s*>\s*\[!/.test(state.doc.lineAt(node.from).text)) return;
          const last = state.doc.lineAt(node.to).number;
          for (let n = state.doc.lineAt(node.from).number; n <= last; n++) {
            const at = state.doc.line(n).from;
            hidden.push({ from: at, to: at, quote: true });
          }
          return;
        }
        if (node.name === 'QuoteMark') {
          let quote = node.parent;
          let outer = null;
          for (; quote; quote = quote.parent) if (quote.name === 'Blockquote') outer = quote;
          if (!outer || /^\s*>\s*\[!/.test(state.doc.lineAt(outer.from).text)) return;
          // El cursor en cualquier línea de la cita muestra su original
          if (touches(state.doc.lineAt(outer.from).from, state.doc.lineAt(outer.to).to)) return;
          const space = state.doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0;
          hidden.push({ from: node.from, to: node.to + space });
          return;
        }
        if (node.name === 'ListMark') {
          const first = state.doc.lineAt(node.from);
          hidden.push({ from: first.from, to: first.from, hang: node.to - first.from + 1 });
          const item = node.parent;
          const list = item?.parent;
          if (!item || list?.name !== 'BulletList' || item.getChild('Task')) return;
          // El cursor en la línea de la viñeta muestra su original
          const line = state.doc.lineAt(node.from);
          if (touches(line.from, line.to)) return;
          if (/^\s\[[ xX]\]/.test(state.doc.sliceString(node.to, node.to + 4))) return;
          let depth = 0;
          for (let a = list.parent; a; a = a.parent) if (a.name === 'BulletList') depth++;
          hidden.push({ from: node.from, to: node.to, bullet: depth % 2 ? 'circle' : 'disc' });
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

class BulletWidget extends WidgetType {
  constructor(readonly kind: 'disc' | 'circle') {
    super();
  }
  eq(other: BulletWidget) {
    return other.kind === this.kind;
  }
  toDOM() {
    const bullet = document.createElement('span');
    bullet.className = 'cm-md-bullet';
    bullet.textContent = this.kind === 'disc' ? '•' : '◦';
    return bullet;
  }
  ignoreEvent() {
    return false;
  }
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
  '.cm-line.cm-md-quote': {
    borderLeft: '3px solid var(--border-primary, #d0d7de)',
    paddingLeft: '12px',
  },
  // Como en lectura: los títulos 1 y 2 llevan una línea debajo
  '.cm-line.cm-md-h1, .cm-line.cm-md-h2': {
    borderBottom: '1px solid var(--border-primary, #d0d7de)',
    paddingBottom: '0.2em',
  },
  // Código: mismas variables que la vista de lectura (--code-block-bg, --code-inline-bg)
  '.cm-line.cm-md-codeblock': {
    backgroundColor: 'var(--code-block-bg, var(--bg-secondary, #f6f8fa))',
    fontFamily: 'var(--code-font, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace)',
    fontSize: '0.9em',
    paddingLeft: '10px',
    paddingRight: '10px',
  },
  '.cm-line.cm-md-codeblock-first': { borderTopLeftRadius: '6px', borderTopRightRadius: '6px', paddingTop: '6px' },
  '.cm-line.cm-md-codeblock-last': { borderBottomLeftRadius: '6px', borderBottomRightRadius: '6px', paddingBottom: '6px' },
  '.cm-md-code-inline': {
    backgroundColor: 'var(--code-inline-bg, color-mix(in srgb, var(--text-primary, #1f2328) 7%, transparent))',
    borderRadius: '4px',
    padding: '0.1em 0.3em',
    fontSize: '0.9em',
  },
  '.cm-md-bullet': { fontWeight: 'bold' },
  '.cm-md-rule': {
    display: 'inline-block',
    width: '100%',
    verticalAlign: 'middle',
    borderTop: '2px solid var(--border-primary, #d0d7de)',
  },
});

function headingLines(view: EditorView) {
  const out: ReturnType<Decoration['range']>[] = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter(node) {
        const m = /^ATXHeading([12])$/.exec(node.name);
        if (m) out.push(Decoration.line({ class: `cm-md-h${m[1]}` }).range(view.state.doc.lineAt(node.from).from));
        if (node.name === 'InlineCode') out.push(Decoration.mark({ class: 'cm-md-code-inline' }).range(node.from, node.to));
        if (node.name === 'FencedCode') {
          const doc = view.state.doc;
          const first = doc.lineAt(node.from);
          const lang = /^\s*(?:`{3,}|~{3,})\s*([\w-]*)/.exec(first.text)?.[1].toLowerCase() ?? '';
          // Los diagramas tienen su propio widget
          if (/^(mermaid|mermair|mermai|merman|d2)$/.test(lang)) return false;
          const last = doc.lineAt(node.to);
          for (let n = first.number; n <= last.number; n++) {
            const cls = ['cm-md-codeblock', n === first.number ? 'cm-md-codeblock-first' : '', n === last.number ? 'cm-md-codeblock-last' : ''];
            out.push(Decoration.line({ class: cls.filter(Boolean).join(' ') }).range(doc.line(n).from));
          }
          return false;
        }
      },
    });
  }
  return out;
}

function build(view: EditorView): DecorationSet {
  return Decoration.set(
    [...headingLines(view), ...hiddenMarks(view.state, view.visibleRanges).map((r) =>
      r.hang
        ? Decoration.line({
            class: 'cm-md-hang',
            attributes: { style: `padding-left: ${r.hang}ch; text-indent: -${r.hang}ch` },
          }).range(r.from)
        : r.quote
        ? Decoration.line({ class: 'cm-md-quote' }).range(r.from)
        : Decoration.replace(
            r.rule ? { widget: new RuleWidget() } : r.bullet ? { widget: new BulletWidget(r.bullet) } : {},
          ).range(r.from, r.to),
    )],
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
