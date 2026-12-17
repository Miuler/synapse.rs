import { Marked } from 'marked';
import { noSetextMarked } from '@shared/lib/markdown-no-setext';
import DOMPurify from 'dompurify';
import type { Mention } from '@entities/acp-agent';
import { tableSpanExtension } from '@shared/lib/markdown-tables';
import { splitMentions } from './mentions';

const marked = new Marked({ gfm: true, breaks: true });
marked.use(noSetextMarked());
marked.use(tableSpanExtension());

/** Enlaces permitidos: los de DOMPurify por defecto más `file:` */
const ALLOWED_URIS = /^(?:(?:(?:f|ht)tps?|file|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

/** De los `<input>`, solo se dejan las casillas de tarea de las listas, desactivadas */
function keepOnlyTaskCheckboxes(node: Node) {
  if (node.nodeName !== 'INPUT') return;
  const input = node as HTMLInputElement;
  if (input.type !== 'checkbox') input.remove();
  else input.setAttribute('disabled', '');
}

/** Markdown de las respuestas del agente, ya saneado para insertarlo como HTML. */
export function renderAgentMarkdown(text: string): string {
  const html = marked.parse(text, { async: false }) as string;
  DOMPurify.addHook('afterSanitizeElements', keepOnlyTaskCheckboxes);
  try {
    // Como la lista por defecto de DOMPurify, más `file:` (los agentes enlazan archivos así)
    return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'iframe'], ALLOWED_URI_REGEXP: ALLOWED_URIS });
  } finally {
    DOMPurify.removeHook('afterSanitizeElements', keepOnlyTaskCheckboxes);
  }
}

/** Bloques de primer nivel de un Markdown: su texto original y cuántos elementos pinta cada uno. */
export function markdownBlocks(text: string): { raw: string; elements: number }[] {
  return marked.lexer(text).map(({ raw }) => {
    const box = document.createElement('template');
    box.innerHTML = renderAgentMarkdown(raw);
    return { raw, elements: box.content.childElementCount };
  });
}

/** Ruta relativa a la bóveda de un enlace `file://` que apunta dentro de ella, o `null`. */
export function vaultPathOfLink(href: string, cwd: string | null): string | null {
  if (!cwd || !href.startsWith('file://')) return null;
  let path: string;
  try {
    path = decodeURIComponent(new URL(href).pathname);
  } catch {
    return null;
  }
  const root = cwd.replace(/\/$/, '') + '/';
  return path.startsWith(root) ? path.slice(root.length) : null;
}

/** Valor crudo de una herramienta como texto legible. */
export function formatRaw(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Mensaje del usuario como Markdown (lo básico), con sus menciones `@…` resaltadas. */
export function renderUserMarkdown(text: string, mentions?: Mention[]): string {
  const source = splitMentions(text, mentions)
    .map((part) =>
      'mention' in part
        ? `<span class="acp-mention" title="${escapeHtml(part.mention.title)}">${escapeHtml(part.mention.token)}</span>`
        : part.text,
    )
    .join('');
  return renderAgentMarkdown(source);
}
