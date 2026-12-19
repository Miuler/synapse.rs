import { Marked, type MarkedExtension } from 'marked';
import { noSetextMarked } from '@shared/lib/markdown-no-setext';
import { calloutMarkedExtension } from '@shared/lib/markdown-callouts';
import { tableSpanExtension } from '@shared/lib/markdown-tables';

export interface HighlightColorDef {
  id: 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple';
  emoji: string;
  label: string;
}

export const HIGHLIGHT_COLORS: HighlightColorDef[] = [
  { id: 'red', emoji: '🔴', label: 'Red' },
  { id: 'orange', emoji: '🟠', label: 'Orange' },
  { id: 'yellow', emoji: '🟡', label: 'Yellow' },
  { id: 'green', emoji: '🟢', label: 'Green' },
  { id: 'blue', emoji: '🔵', label: 'Blue' },
  { id: 'purple', emoji: '🟣', label: 'Purple' },
];

const EMOJI_TO_COLOR = new Map<string, HighlightColorDef['id']>(
  HIGHLIGHT_COLORS.map((c) => [c.emoji, c.id]),
);

export function parseHighlightColor(prefix: string): HighlightColorDef['id'] | null {
  return EMOJI_TO_COLOR.get(prefix) ?? null;
}

/**
 * Extensión de `marked` para resaltar texto con `==texto==` y `==🟠texto==` (6 colores).
 */
export function highlightMarkedExtension(): MarkedExtension {
  return {
    extensions: [
      {
        name: 'highlight',
        level: 'inline',
        start(src: string) {
          return src.indexOf('==');
        },
        tokenizer(src: string) {
          const match = /^==((?:🔴|🟠|🟡|🟢|🔵|🟣)?)([^=\n]+)==/u.exec(src);
          if (!match) return undefined;
          const color = parseHighlightColor(match[1]);
          return {
            type: 'highlight',
            raw: match[0],
            color,
            text: match[2],
            tokens: this.lexer.inlineTokens(match[2]),
          };
        },
        renderer(token) {
          const color = (token as { color?: string | null }).color;
          const cls = color ? `synapse-hl synapse-hl-${color}` : 'synapse-hl';
          return `<mark class="${cls}">${this.parser.parseInline(token.tokens ?? [])}</mark>`;
        },
      },
    ],
  };
}

/** Instancia compartida; quien necesite los tokens (`lexer`) o sanear el HTML la usa directamente. */
export const sharedMarked = new Marked({ gfm: true, breaks: true });
sharedMarked.use(noSetextMarked());
sharedMarked.use(tableSpanExtension());
sharedMarked.use(calloutMarkedExtension());
sharedMarked.use(highlightMarkedExtension());

/** Renderiza Markdown a HTML usando las mismas extensiones compartidas (tablas, callouts y resaltados). */
export function renderMarkdownHtml(markdown: string): string {
  return sharedMarked.parse(markdown, { async: false }) as string;
}
