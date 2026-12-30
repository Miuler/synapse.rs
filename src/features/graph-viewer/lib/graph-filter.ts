import type { GraphEdge, GraphNode } from '@entities/vault-item';
import { inFolder } from './graph-folders';

/** `tag:rust`, `path:docs/` o texto suelto; con `-` delante, lo que se excluye. */
interface Term {
  field: 'tag' | 'path' | 'text';
  value: string;
  exclude: boolean;
}

export function parseGraphQuery(query: string): Term[] {
  const terms: Term[] = [];
  // Comillas para valores con espacios: `path:"mis notas"`
  for (const [, minus, field, quoted, plain] of query.matchAll(/(-?)(?:(tag|path):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const value = (quoted ?? plain).toLowerCase();
    const kind = (field?.toLowerCase() ?? 'text') as Term['field'];
    const clean = kind === 'tag' ? value.replace(/^#/, '') : value;
    // A medio escribir (`tag:`, `-`) no filtra nada
    if (clean && clean !== '-' && !(kind === 'text' && /^(tag|path):$/.test(clean))) {
      terms.push({ field: kind, value: clean, exclude: minus === '-' });
    }
  }
  return terms;
}

function matches(node: GraphNode, { field, value }: Term): boolean {
  if (field === 'path') return node.id.toLowerCase().includes(value);
  if (field === 'tag') {
    // `tag:rust` incluye las hijas (`rust/async`)
    return node.tags.some((t) => t.toLowerCase() === value || t.toLowerCase().startsWith(`${value}/`));
  }
  return node.label.toLowerCase().includes(value) || node.id.toLowerCase().includes(value);
}

export interface GraphFilter {
  query: string;
  ghosts: boolean;
  orphans: boolean;
  /** Solo lo que está dentro de alguna de estas carpetas; vacío, todo. */
  folders?: string[];
  /** Descarta un nodo por su grupo de color. */
  hidden?: (node: GraphNode) => boolean;
  /** Nota centrada: nunca se oculta. */
  focus?: string | null;
}

export function filterGraph(
  nodes: GraphNode[],
  links: GraphEdge[],
  { query, ghosts, orphans, folders = [], hidden, focus }: GraphFilter,
): { nodes: GraphNode[]; links: GraphEdge[] } {
  const terms = parseGraphQuery(query);
  const inside = (id: string) => folders.length === 0 || folders.some((folder) => inFolder(id, folder));
  // Una nota pendiente no tiene carpeta propia: acompaña a las notas que la enlazan
  const fromInside = new Set(folders.length ? links.filter((l) => inside(l.source)).map((l) => l.target) : []);
  let kept = nodes.filter(
    (n) =>
      n.id === focus ||
      ((ghosts || !n.is_ghost) &&
        (inside(n.id) || (n.is_ghost && fromInside.has(n.id))) &&
        !hidden?.(n) &&
        terms.every((term) => matches(n, term) !== term.exclude)),
  );
  const ids = new Set(kept.map((n) => n.id));
  const keptLinks = links.filter((l) => ids.has(l.source) && ids.has(l.target));
  if (!orphans) {
    // Huérfana: sin ningún enlace en la bóveda, no solo entre lo que se ve
    const linked = new Set(links.flatMap((l) => [l.source, l.target]));
    kept = kept.filter((n) => n.id === focus || linked.has(n.id));
  }
  return { nodes: kept, links: keptLinks };
}
