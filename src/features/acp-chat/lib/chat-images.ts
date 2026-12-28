import { resolveVaultImageUrl } from '@features/markdown-editor';
import { localImagePath } from './image-paths';

/**
 * Carga las imágenes locales de un mensaje ya pintado, como la nota. La ruta original queda en
 * `data-chat-src`; si no se encuentra el archivo, se ve el texto alternativo.
 * Recibe el texto para volver a ejecutarse cuando la respuesta crece.
 */
export function chatImages(_text: string, note: string | undefined) {
  return (el: HTMLElement) => {
    for (const img of el.querySelectorAll<HTMLImageElement>('img[src]:not([data-chat-src])')) {
      const src = img.getAttribute('src') ?? '';
      const path = localImagePath(src);
      if (!path) continue;
      img.dataset.chatSrc = src;
      img.removeAttribute('src');
      void resolveVaultImageUrl(path, note).then((url) => {
        if (url) img.src = url;
      });
    }
  };
}
