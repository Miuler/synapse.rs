import type { VaultItem } from './types';
import { VaultItemIndex } from './vault-item-index';

/**
 * Elementos de la bóveda abierta: fuente única para el explorador, las pestañas y el Quick Open.
 *
 * Usa `$state.raw` (sin proxies por elemento): con miles de notas, un `$state` profundo cuesta
 * unas 6 veces más memoria. Cada cambio reemplaza el índice completo.
 */
class VaultItemStore {
  private index = $state.raw(new VaultItemIndex());
  private resolveLoaded!: () => void;
  private loaded = new Promise<void>((resolve) => (this.resolveLoaded = resolve));

  /** Resuelve cuando la lista de la bóveda se cargó por primera vez. */
  whenLoaded(): Promise<void> {
    return this.loaded;
  }

  get items(): readonly VaultItem[] {
    return this.index.items;
  }

  get count(): number {
    return this.index.count;
  }

  get(path: string): VaultItem | undefined {
    return this.index.get(path);
  }

  has(path: string): boolean {
    return this.index.has(path);
  }

  set(items: VaultItem[]): void {
    this.index = new VaultItemIndex(items);
    this.resolveLoaded();
  }

  clear(): void {
    this.index = new VaultItemIndex();
  }

  patch(path: string, patch: Partial<VaultItem>): void {
    this.index = this.index.patch(path, patch);
  }

  apply(updated: readonly VaultItem[], deleted: readonly string[]): void {
    this.index = this.index.apply(updated, deleted);
  }

  add(item: VaultItem): void {
    this.index = this.index.add(item);
  }
}

export const vaultItemStore = new VaultItemStore();
