/** Anclas a encabezados de una nota: `[[nota#Título]]`, `![[nota#Título]]` y `[texto](nota.md#Título)`. */

/** Petición de ir a un encabezado; el `id` distingue pulsar dos veces el mismo enlace. */
export interface HeadingTarget {
  text: string;
  id: number;
}

export interface NavigationTarget {
  path: string;
  anchor?: string;
}

/**
 * Separa `ruta#ancla`. Con anclas encadenadas (`nota#Título#Subtítulo`) vale la última,
 * como en Obsidian. `#etiqueta` devuelve ruta vacía.
 */
export function splitNavigationTarget(target: string): NavigationTarget {
  const parts = target.split('#');
  const path = parts[0].trim();
  const anchor = parts.length > 1 ? parts[parts.length - 1].trim() : '';
  return anchor ? { path, anchor } : { path };
}

/** Texto de un encabezado sin marcado ni mayúsculas, para comparar el ancla con el título. */
export function normalizeHeadingText(text: string): string {
  return text
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target: string, alias?: string) => alias ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~=]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .normalize('NFC');
}

/** Ancla al estilo de GitHub (`#catálogo-de-códigos`): sin signos y con guiones por espacios. */
export function headingSlug(text: string): string {
  return text
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target: string, alias?: string) => alias ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .normalize('NFC')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/**
 * Posición del encabezado al que apunta un ancla, o -1. Vale su texto o su ancla de GitHub;
 * los títulos repetidos se distinguen con `-1`, `-2`…
 */
export function findHeadingIndex(headings: readonly string[], wanted: string): number {
  const text = normalizeHeadingText(wanted);
  if (!text) return -1;
  const exact = headings.findIndex((h) => normalizeHeadingText(h) === text);
  if (exact !== -1) return exact;

  let anchor = wanted.trim();
  try {
    anchor = decodeURIComponent(anchor);
  } catch {
    // Un `%` literal se queda como está
  }
  anchor = anchor.normalize('NFC').toLowerCase();
  const seen = new Map<string, number>();
  return headings.findIndex((h) => {
    const slug = headingSlug(h);
    const repeated = seen.get(slug) ?? 0;
    seen.set(slug, repeated + 1);
    return (repeated ? `${slug}-${repeated}` : slug) === anchor;
  });
}

const HEADING_LINE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE_LINE = /^ {0,3}(```|~~~)/;

/**
 * Índice (base 0) de la primera línea que es un encabezado con ese texto, o -1.
 * Ignora el frontmatter y los bloques de código, donde un `# comentario` no es un título.
 */
export function findHeadingLine(lines: Iterable<string>, heading: string): number {
  const headings: { text: string; line: number }[] = [];
  let index = 0;
  let inFence = false;
  let inFrontmatter = false;
  for (const line of lines) {
    if (index === 0 && line.trim() === '---') {
      inFrontmatter = true;
    } else if (inFrontmatter) {
      if (line.trim() === '---' || line.trim() === '...') inFrontmatter = false;
    } else if (FENCE_LINE.test(line)) {
      inFence = !inFence;
    } else if (!inFence) {
      const match = HEADING_LINE.exec(line);
      if (match) headings.push({ text: match[2], line: index });
    }
    index++;
  }
  const found = findHeadingIndex(headings.map((h) => h.text), heading);
  return found === -1 ? -1 : headings[found].line;
}

/**
 * Líneas `[start, end)` de la sección de un encabezado: desde el propio encabezado hasta el
 * siguiente de su mismo nivel o superior (los subtítulos de nivel inferior forman parte de la sección).
 */
export function findHeadingSection(lines: string[], heading: string): { start: number; end: number } | null {
  const start = findHeadingLine(lines, heading);
  if (start === -1) return null;

  const level = HEADING_LINE.exec(lines[start])![1].length;
  let inFence = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (FENCE_LINE.test(lines[i])) {
      inFence = !inFence;
    } else if (!inFence) {
      const match = HEADING_LINE.exec(lines[i]);
      if (match && match[1].length <= level) return { start, end: i };
    }
  }
  return { start, end: lines.length };
}

export interface HeadingNode {
  level: number;
  /** Texto legible del encabezado (sin marcado de enlaces ni énfasis). */
  text: string;
  /** Texto tal como está en el archivo, para ir a él con `HeadingTarget`. */
  raw: string;
  line: number;
  children: HeadingNode[];
}

function displayHeadingText(text: string): string {
  return text
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, target: string, alias?: string) => alias ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~=]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Encabezados de una nota en árbol: cada uno cuelga del anterior de nivel menor. Ignora el
 * frontmatter y los bloques de código, igual que `findHeadingLine`.
 */
export function extractHeadingTree(content: string): HeadingNode[] {
  const roots: HeadingNode[] = [];
  const stack: HeadingNode[] = [];
  let inFence = false;
  let inFrontmatter = false;
  content.split(/\r?\n/).forEach((line, index) => {
    if (index === 0 && line.trim() === '---') {
      inFrontmatter = true;
      return;
    }
    if (inFrontmatter) {
      if (line.trim() === '---' || line.trim() === '...') inFrontmatter = false;
      return;
    }
    if (FENCE_LINE.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = HEADING_LINE.exec(line);
    if (!match) return;
    const node: HeadingNode = {
      level: match[1].length,
      text: displayHeadingText(match[2]) || match[2],
      raw: match[2],
      line: index,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1].level >= node.level) stack.pop();
    if (stack.length > 0) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    stack.push(node);
  });
  return roots;
}

/** Títulos en orden del documento. */
export function flattenHeadings(nodes: HeadingNode[], out: HeadingNode[] = []): HeadingNode[] {
  for (const n of nodes) {
    out.push(n);
    flattenHeadings(n.children, out);
  }
  return out;
}

/** Ruta de títulos (del primer nivel al actual) hasta el título de esa línea. */
export function headingPathAt(nodes: HeadingNode[], line: number): HeadingNode[] {
  for (const n of nodes) {
    if (n.line === line) return [n];
    const sub = headingPathAt(n.children, line);
    if (sub.length > 0) return [n, ...sub];
  }
  return [];
}

/** Numeración jerárquica por línea (1., 1.1., …) desde H1 si existe, o desde H2 si no hay H1. */
export function computeHeadingNumbers(nodes: HeadingNode[]): Map<number, string> {
  const baseLevel = flattenHeadings(nodes).some((n) => n.level === 1) ? 1 : 2;
  const counts = new Array<number>(7 - baseLevel).fill(0);
  const numbers = new Map<number, string>();
  const visit = (list: HeadingNode[]) => {
    for (const node of list) {
      if (node.level >= baseLevel && node.level <= 6) {
        const idx = node.level - baseLevel;
        counts[idx]++;
        for (let i = idx + 1; i < counts.length; i++) counts[i] = 0;
        numbers.set(node.line, `${counts.slice(0, idx + 1).join('.')}.`);
      }
      if (node.children.length > 0) visit(node.children);
    }
  };
  visit(nodes);
  return numbers;
}
