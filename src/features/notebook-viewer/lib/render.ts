// Pintado de cuadernos con jupyter-kit. Se importa de forma diferida, al abrir el primero: trae sus
// estilos, KaTeX y los analizadores de cada lenguaje.
import DOMPurify from 'dompurify';
import { buildMarkdownProcessor, createRenderer, renderMarkdown, type Ipynb, type Plugin } from '@jupyter-kit/core';
import { javascript } from '@jupyter-kit/core/langs/javascript';
import { julia } from '@jupyter-kit/core/langs/julia';
import { python } from '@jupyter-kit/core/langs/python';
import { r } from '@jupyter-kit/core/langs/r';
import { ruby } from '@jupyter-kit/core/langs/ruby';
import { createKatexPlugin } from '@jupyter-kit/katex';
import '@jupyter-kit/theme-default/default.css';
import 'katex/dist/katex.min.css';
import { t } from '@shared/lib/i18n';
import { ansiToHtml } from './ansi';
import { describeOutput, type Json, type Notebook } from './notebook';

/** Sin `style`: sus reglas afectarían a toda la app. Sin campos: no hay quien los atienda. */
const FORBID_TAGS = ['style', 'form', 'iframe', 'input', 'button', 'textarea', 'select'];

/**
 * Sustituye al filtro de jupyter-kit, que deja pasar `<style>` y `<use>`. Las imágenes locales quedan en
 * `data-vault-src`, para pedirlas a la bóveda y no a la app.
 */
export function sanitizeNotebookHtml(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = DOMPurify.sanitize(html, { FORBID_TAGS });
  for (const img of template.content.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    if (/^(?:https?:|data:)/i.test(src)) continue;
    img.removeAttribute('src');
    if (src) img.dataset.vaultSrc = src;
  }
  return template.innerHTML;
}

/** Los resultados que jupyter-kit no muestra, o no como hace falta: colores de terminal, SVG, avisos… */
function outputsPlugin(markdown: ReturnType<typeof buildMarkdownProcessor>, onImages: (root: HTMLElement) => void): Plugin {
  return {
    name: 'synapse-outputs',
    onMarkdownRendered: onImages,
    renderOutput(raw, slot) {
      const output = describeOutput(raw as Json);
      if (output.type === 'default') return false;
      slot.className = `output_subarea nb-output-${output.type}`;
      switch (output.type) {
        case 'text':
        case 'error': {
          const pre = document.createElement('pre');
          pre.innerHTML = ansiToHtml(output.text);
          slot.classList.toggle('nb-stderr', output.type === 'text' && output.stream === 'stderr');
          slot.append(pre);
          break;
        }
        case 'image':
          slot.append(Object.assign(document.createElement('img'), { src: output.src, alt: t('notebookViewer.outputImage') }));
          break;
        case 'markdown':
          slot.classList.add('text_cell_render');
          void renderMarkdown(markdown, output.text).then((html) => {
            slot.innerHTML = sanitizeNotebookHtml(html);
            onImages(slot);
          });
          break;
        case 'unsupported':
          slot.textContent = t('notebookViewer.unsupportedOutput', { type: output.mime });
      }
      return true;
    },
  };
}

export interface NotebookView {
  update(notebook: Notebook): void;
  destroy(): void;
}

/** `onImages` recibe cada trozo pintado que puede llevar imágenes de la bóveda. */
export function mountNotebook(host: HTMLElement, notebook: Notebook, onImages: (root: HTMLElement) => void): NotebookView {
  // Solo la salida visual: la copia en MathML no pasa entera por el filtro y dejaría texto suelto
  const katex = createKatexPlugin({ katexOptions: { output: 'html', throwOnError: false } });
  const markdown = buildMarkdownProcessor({ remarkPlugins: katex.remarkPlugins, rehypePlugins: katex.rehypePlugins });
  const handle = createRenderer({
    language: notebook.language,
    languages: [python, javascript, r, julia, ruby],
    htmlFilter: sanitizeNotebookHtml,
    plugins: [katex, outputsPlugin(markdown, onImages)],
    onSave: () => {}, // sin esto, Ctrl+S descargaría una copia
  }).mount(host, notebook as unknown as Ipynb);
  onImages(host);
  return {
    update(next) {
      handle.update(next as unknown as Ipynb);
      onImages(host);
    },
    destroy: () => handle.destroy(),
  };
}
