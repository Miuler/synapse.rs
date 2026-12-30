// Markdown de las tarjetas del lienzo: lo escribe cualquiera, así que se sanea antes de pintarlo.
import DOMPurify from 'dompurify';
import { sharedMarked } from '@shared/lib/markdown-render';
import '@shared/lib/markdown-callouts/callouts.css';

/** Más texto no cabe en una tarjeta, y un archivo enorme frenaría el lienzo entero. */
const MAX_CHARS = 20_000;

const WIKILINK = /(!?)\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\]/g;

/** `[[nota|alias]]` como enlace e `![[imagen.png]]` como imagen, salvo dentro de código o de otro enlace. */
function linkWikilinks(root: DocumentFragment) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (!text.data.includes('[[') || text.parentElement?.closest('code, pre, a')) continue;
    const parts: (string | Node)[] = [];
    let last = 0;
    for (const match of text.data.matchAll(WIKILINK)) {
      const [raw, embed, target, alias] = match;
      parts.push(text.data.slice(last, match.index));
      if (embed && /\.(?:png|jpe?g|webp|gif|svg|bmp|avif)$/i.test(target)) {
        const img = document.createElement('img');
        img.dataset.vaultSrc = target;
        parts.push(img);
      } else {
        const link = document.createElement('a');
        link.dataset.vaultLink = target;
        link.href = '#';
        link.textContent = alias || target;
        parts.push(link);
      }
      last = match.index + raw.length;
    }
    if (last) text.replaceWith(...parts, text.data.slice(last));
  }
}

/**
 * HTML saneado. Las imágenes de la bóveda quedan en `data-vault-src` y los enlaces a sus archivos en
 * `data-vault-link`: quien lo pinta los resuelve.
 */
export function renderCardMarkdown(markdown: string): string {
  const template = document.createElement('template');
  template.innerHTML = DOMPurify.sanitize(sharedMarked.parse(markdown.slice(0, MAX_CHARS), { async: false }) as string, {
    FORBID_TAGS: ['style', 'form', 'iframe', 'button', 'textarea', 'select'],
    FORBID_ATTR: ['id', 'name'],
    ALLOW_DATA_ATTR: false,
  });
  for (const input of template.content.querySelectorAll('input')) {
    if (input.type === 'checkbox') input.disabled = true;
    else input.remove();
  }
  for (const img of template.content.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (/^(?:https?:|data:)/i.test(src)) continue;
    img.removeAttribute('src');
    if (src) img.dataset.vaultSrc = src;
  }
  for (const link of template.content.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href')!;
    if (/^(?:https?:|mailto:)/i.test(href)) continue;
    (link as HTMLAnchorElement).dataset.vaultLink = href;
    link.setAttribute('href', '#');
  }
  linkWikilinks(template.content);
  return template.innerHTML;
}
