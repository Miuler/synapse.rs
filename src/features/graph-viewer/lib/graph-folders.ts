import type { GraphNode } from '@entities/vault-item';
import { foldForSearch } from '@shared/lib/text-search';

export interface GraphFolder {
  path: string;
  name: string;
  /** Carpeta que la contiene; vacío en la raíz. */
  parent: string;
  /** Archivos que contiene, contando los de sus subcarpetas. */
  count: number;
}

export const inFolder = (id: string, folder: string) => id.startsWith(`${folder}/`);

/** Todas las carpetas con archivos en el grafo, en orden de árbol. */
export function listFolders(nodes: GraphNode[]): GraphFolder[] {
  const counts = new Map<string, number>();
  for (const { id, is_ghost } of nodes) {
    if (is_ghost) continue;
    for (let i = id.indexOf('/'); i > 0; i = id.indexOf('/', i + 1)) {
      const path = id.slice(0, i);
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
  }
  const order = new Intl.Collator(undefined, { numeric: true });
  return [...counts]
    .map(([path, count]) => {
      const cut = path.lastIndexOf('/');
      return { path, name: path.slice(cut + 1), parent: path.slice(0, Math.max(cut, 0)), count };
    })
    .sort((a, b) => order.compare(a.path.replaceAll('/', '\0'), b.path.replaceAll('/', '\0')));
}

/** Carpetas cuya ruta contiene todas las palabras; primero las que las tienen en su propio nombre. */
export function searchFolders(folders: GraphFolder[], query: string): GraphFolder[] {
  const words = foldForSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return folders;
  const byName: GraphFolder[] = [];
  const byPath: GraphFolder[] = [];
  for (const folder of folders) {
    const name = foldForSearch(folder.name);
    if (words.every((w) => name.includes(w))) byName.push(folder);
    else if (words.every((w) => foldForSearch(folder.path).includes(w))) byPath.push(folder);
  }
  return [...byName, ...byPath];
}
