/**
 * Lo que sustituye al aceptar un destino: `rest` es lo que sigue al cursor en la línea. Los `]]` que
 * ya estén (los pone el editor, o el enlace se está cambiando) se reemplazan en vez de duplicarse,
 * y ante un alias o un apartado (`|`, `#`) solo se escribe el destino.
 */
export function wikilinkInsertion(label: string, rest: string): { insert: string; replaced: number } {
  if (/^[|#]/.test(rest)) return { insert: label, replaced: 0 };
  const closing = /^[^\[\]\n|#]*\]\]/.exec(rest) ?? /^\]{1,2}/.exec(rest);
  return { insert: `${label}]]`, replaced: closing?.[0].length ?? 0 };
}
