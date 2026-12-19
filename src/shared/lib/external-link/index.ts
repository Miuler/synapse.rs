// Enlaces a la web: el webview de Tauri no sigue `target="_blank"` ni `window.open` (los rechaza),
// así que se abren en el navegador del sistema con `open_external_url`.
import { invokeTauri } from '@shared/api/tauri-client';

const EXTERNAL = /^(?:https?:|mailto:)/i;

/** ¿Se abre fuera de la app? Web y correo; lo demás (rutas de la bóveda, `file:`...) no. */
export function isExternalUrl(url: string | null | undefined): url is string {
  return !!url && EXTERNAL.test(url.trim());
}

/** Abre la dirección en el navegador (o el cliente de correo) del sistema. */
export async function openExternalUrl(url: string): Promise<void> {
  if (!isExternalUrl(url)) return;
  // En las e2e no se abre nada de verdad: se anota para comprobarlo
  if (import.meta.env.VITE_SYNAPSE_E2E === '1') {
    ((window as unknown as { __synapseOpenedUrls?: string[] }).__synapseOpenedUrls ??= []).push(url);
    return;
  }
  try {
    await invokeTauri('open_external_url', { url });
  } catch (error) {
    console.warn('No se pudo abrir el enlace externo:', error);
  }
}

/**
 * Los clics en enlaces externos (`<a href="https://…">`) y `window.open` con una dirección web
 * van al navegador del sistema. Quien maneje el clic antes y lo cancele (`preventDefault`) gana.
 */
export function installExternalLinks(): () => void {
  if (!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return () => {};

  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const anchor = (event.target as Element | null)?.closest?.('a[href]');
    const href = anchor?.getAttribute('href');
    if (!isExternalUrl(href)) return;
    event.preventDefault();
    void openExternalUrl(href);
  };
  // Fase de burbuja: los manejadores propios de cada vista van antes
  window.addEventListener('click', onClick);

  const original = window.open;
  window.open = function (url?: string | URL, ...rest) {
    const href = url?.toString();
    if (isExternalUrl(href)) {
      void openExternalUrl(href);
      return null;
    }
    return original.call(window, url, ...rest);
  } as typeof window.open;

  return () => {
    window.removeEventListener('click', onClick);
    window.open = original;
  };
}
