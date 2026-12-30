import type { GraphNode } from '@entities/vault-item';

export const COLOR_MODES = ['folder', 'tag', 'type', 'age'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];

/** Colores distintos disponibles (`--graph-group-1..8`); el resto va a «Otros». */
export const MAX_GROUPS = 8;
export const OTHER = '\0other';
export const NONE = '\0none';

export const AGE_BUCKETS = ['week', 'month', 'year', 'older'] as const;
const DAY = 86_400_000;

export interface GraphGroup {
  key: string;
  count: number;
  /** Variable CSS con su color. */
  color: string;
}

export interface GraphGroups {
  list: GraphGroup[];
  keyOf: (node: GraphNode) => string;
}

function ageBucket(node: GraphNode, now: number): string {
  if (node.mtime_ms == null) return NONE;
  const days = (now - node.mtime_ms) / DAY;
  return days <= 7 ? 'week' : days <= 30 ? 'month' : days <= 365 ? 'year' : 'older';
}

/**
 * Reparte los nodos en grupos de color. Se calcula con todos los nodos, no con los filtrados, para
 * que filtrar no cambie los colores. Los fantasmas tienen su propio aspecto y no cuentan.
 */
export function groupNodes(
  nodes: GraphNode[],
  mode: ColorMode,
  typeOf: (path: string) => string,
  now = Date.now(),
): GraphGroups {
  const real = nodes.filter((n) => !n.is_ghost);

  // Con varias etiquetas manda la más usada en el grafo; `rust/async` cuenta como `rust`
  const tagCounts = new Map<string, number>();
  const rootTags = (n: GraphNode) => new Set(n.tags.map((t) => t.split('/')[0]));
  if (mode === 'tag') for (const n of real) for (const t of rootTags(n)) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
  const mainTag = (n: GraphNode) =>
    [...rootTags(n)].sort((a, b) => tagCounts.get(b)! - tagCounts.get(a)! || a.localeCompare(b))[0] ?? NONE;

  const rawKey = (n: GraphNode): string => {
    if (mode === 'folder') return n.id.includes('/') ? n.id.slice(0, n.id.indexOf('/')) : NONE;
    if (mode === 'tag') return mainTag(n);
    if (mode === 'type') return typeOf(n.id);
    return ageBucket(n, now);
  };

  const keys = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const n of real) {
    const key = rawKey(n);
    keys.set(n.id, key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  if (mode === 'age') {
    const list = [...AGE_BUCKETS, NONE]
      .filter((k) => counts.has(k))
      .map((key) => ({
        key,
        count: counts.get(key)!,
        color: key === NONE ? '--graph-group-other' : `--graph-age-${AGE_BUCKETS.indexOf(key as never) + 1}`,
      }));
    return { list, keyOf: (n) => keys.get(n.id) ?? NONE };
  }

  const ranked = [...counts].filter(([k]) => k !== NONE).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const list: GraphGroup[] = ranked
    .slice(0, MAX_GROUPS)
    .map(([key, count], i) => ({ key, count, color: `--graph-group-${i + 1}` }));
  const own = new Set(list.map((g) => g.key));
  const rest = ranked.slice(MAX_GROUPS).reduce((sum, [, count]) => sum + count, 0);
  if (rest) list.push({ key: OTHER, count: rest, color: '--graph-group-other' });
  if (counts.has(NONE)) list.push({ key: NONE, count: counts.get(NONE)!, color: '--graph-group-other' });
  return {
    list,
    keyOf: (n) => {
      const key = keys.get(n.id) ?? NONE;
      return key === NONE || own.has(key) ? key : OTHER;
    },
  };
}
