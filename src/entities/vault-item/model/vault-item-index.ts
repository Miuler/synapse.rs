import type { VaultItem } from './types';

/**
 * Lista de elementos de la bóveda con búsqueda por ruta en O(1).
 *
 * Es inmutable: cada cambio devuelve una lista nueva, para que la capa reactiva
 * (`vault-item-store.svelte.ts`) solo tenga que reemplazar la referencia.
 */
export class VaultItemIndex {
  readonly items: readonly VaultItem[];
  private readonly byPath: Map<string, VaultItem>;

  constructor(items: readonly VaultItem[] = []) {
    this.items = items;
    this.byPath = new Map(items.map((item) => [item.relative_path, item]));
  }

  get count(): number {
    return this.items.length;
  }

  get(path: string): VaultItem | undefined {
    return this.byPath.get(path);
  }

  has(path: string): boolean {
    return this.byPath.has(path);
  }

  /** Lista con los campos de un elemento cambiados; la misma lista si la ruta no existe. */
  patch(path: string, patch: Partial<VaultItem>): VaultItemIndex {
    const current = this.byPath.get(path);
    if (!current) return this;
    const updated = { ...current, ...patch };
    return new VaultItemIndex(this.items.map((item) => (item === current ? updated : item)));
  }

  /** Lista con `updated` añadidos o reemplazados y sin `deleted` (archivos o carpetas con su contenido). */
  apply(updated: readonly VaultItem[], deleted: readonly string[]): VaultItemIndex {
    const gone = new Set([...deleted, ...updated.map((item) => item.relative_path)]);
    const isGone = (path: string) => {
      for (let i = path.indexOf('/'); i > 0; i = path.indexOf('/', i + 1)) if (gone.has(path.slice(0, i))) return true;
      return gone.has(path);
    };
    const items = [...this.items.filter((item) => !isGone(item.relative_path)), ...updated];
    return new VaultItemIndex(items.sort((a, b) => (a.relative_path < b.relative_path ? -1 : 1)));
  }

  /** Lista con un elemento más al final. */
  add(item: VaultItem): VaultItemIndex {
    return new VaultItemIndex([...this.items, item]);
  }
}
