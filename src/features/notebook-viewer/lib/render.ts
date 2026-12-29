import DOMPurify from 'dompurify';
import { sharedMarked } from '@shared/lib/markdown-render';

/** Sin `style`: sus reglas afectarían a toda la app. Sin campos: no hay quien los atienda. */
const FORBID_TAGS = ['style', 'form', 'iframe', 'input', 'button', 'textarea', 'select'];

/** Las imágenes locales quedan en `data-vault-src`, para pedirlas a la bóveda y no a la app. */
function prepare(html: string, attachments: Record<string, string> = {}): string {
  const template = document.createElement('template');
  template.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS, ADD_DATA_URI_TAGS: ['img'], ALLOWED_URI_REGEXP: ALLOWED_URIS });
  for (const img of template.content.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (/^(?:https?:|data:)/i.test(src)) continue;
    img.removeAttribute('src');
    if (/^attachment:/i.test(src)) {
      const name = src.slice('attachment:'.length);
      const data = attachments[name] ?? attachments[safeDecode(name)];
      if (data) img.setAttribute('src', data);
    } else if (src) {
      img.dataset.vaultSrc = src;
    }
  }
  return template.innerHTML;
}

/** Lo que admite DOMPurify por defecto, más las imágenes pegadas en la celda (`attachment:`). */
const ALLOWED_URIS = /^(?:(?:https?|mailto|tel|attachment):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function renderNotebookMarkdown(source: string, attachments?: Record<string, string>): string {
  return prepare(sharedMarked.parse(source, { async: false }) as string, attachments);
}

export const renderNotebookHtml = (html: string): string => prepare(html);

export type Highlighter = (code: string, language: string) => string | null;

/** Coloreado del código; la librería se carga al abrir el primer cuaderno. */
export async function loadHighlighter(): Promise<Highlighter> {
  const { default: hljs } = await import('highlight.js/lib/common');
  return (code, language) => (hljs.getLanguage(language) ? hljs.highlight(code, { language, ignoreIllegals: true }).value : null);
}

/** Lenguaje de una celda: el del cuaderno, o el que pide su primera línea (`%%bash`). */
export function cellLanguage(source: string, language: string): string {
  const magic = /^\s*%%(\w+)/.exec(source)?.[1].toLowerCase();
  const known: Record<string, string> = { bash: 'bash', sh: 'bash', html: 'xml', javascript: 'javascript', js: 'javascript', sql: 'sql', latex: 'latex', r: 'r', perl: 'perl', ruby: 'ruby' };
  if (magic && known[magic]) return known[magic];
  return language === 'ipython' ? 'python' : language;
}
