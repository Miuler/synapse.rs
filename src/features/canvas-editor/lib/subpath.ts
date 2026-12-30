/** Título sin marcas ni diferencias de mayúsculas, para compararlo con el de un enlace. */
const plain = (title: string) => title.replace(/[*_`#[\]]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * La parte de una nota que muestra una tarjeta: entera (sin el frontmatter), la sección de `#Título`
 * o el bloque `#^id`. Si no se encuentra, la nota entera.
 */
export function notePart(markdown: string, subpath?: string): string {
  const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
  // `#Título#Subtítulo`: manda el último
  const target = subpath?.split('#').filter(Boolean).pop();
  if (!target) return body;

  if (target.startsWith('^')) {
    const block = body.split(/\r?\n[ \t]*\r?\n/).find((part) => part.trimEnd().endsWith(target));
    return block ? block.trimEnd().slice(0, -target.length).trim() : body;
  }

  const lines = body.split(/\r?\n/);
  let fence = '';
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = '';
      continue;
    }
    const heading = fence ? null : /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (!heading) continue;
    if (start >= 0 && heading[1].length <= level) return lines.slice(start, i).join('\n');
    if (start < 0 && plain(heading[2]) === plain(target)) {
      start = i;
      level = heading[1].length;
    }
  }
  return start >= 0 ? lines.slice(start).join('\n') : body;
}
