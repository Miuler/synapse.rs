import type { Attachment } from '@entities/acp-agent';

type Message = { id: number | string; type: string; attachments?: Attachment[] };

/**
 * Nota respecto a la que se resuelven las rutas relativas de cada mensaje: la primera que lleva
 * adjunta, o la del último mensaje del usuario que llevaba una (las respuestas no llevan adjuntos).
 */
export function noteOfMessages(items: Message[]): Map<Message['id'], string> {
  const notes = new Map<Message['id'], string>();
  let note: string | null = null;
  for (const item of items) {
    const own = item.attachments?.find((a) => a.kind !== 'image' && !a.name.endsWith('/'));
    if (own) note = own.path;
    if (note) notes.set(item.id, note);
  }
  return notes;
}

/** Ruta de una imagen local tal como la entiende la bóveda, o `null` si el webview ya sabe cargarla. */
export function localImagePath(src: string): string | null {
  if (/^file:\/\//i.test(src)) return src.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/(?=[a-z]:)/i, '');
  // Una sola letra antes de «:» es una unidad de Windows, no un protocolo
  return !src || src.startsWith('//') || /^[a-z][a-z0-9+.-]+:/i.test(src) ? null : src;
}
