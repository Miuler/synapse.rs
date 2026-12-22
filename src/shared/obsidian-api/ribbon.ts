import { createDiv } from './dom';
import { getIcon, setIcon } from './utils';

/** Pieza de puzle: para los iconos que el plugin no registró con `addIcon`. */
const PLUGIN_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h4a2.5 2.5 0 1 1 5 0h4v4a2.5 2.5 0 1 1 0 5v4H4z"/></svg>';

export interface RibbonIconItem {
  id: string;
  icon: string;
  title: string;
  callback: (evt: MouseEvent) => any;
  element: HTMLElement;
}

/**
 * Gestor de iconos de la barra lateral Ribbon de Synapse.
 */
export class SynapseRibbonManager {
  readonly icons: RibbonIconItem[] = [];
  private containerEl: HTMLElement | null = null;

  /** Barra lateral de la app donde se montan los iconos. */
  setContainer(container: HTMLElement | null): void {
    this.containerEl = container;
    for (const item of this.icons) container?.appendChild(item.element);
  }

  addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => any): HTMLElement {
    const el = createDiv({ cls: 'side-dock-ribbon-action clickable-icon', title });
    el.setAttribute('aria-label', title);
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    if (getIcon(icon)) setIcon(el, icon);
    else el.innerHTML = PLUGIN_ICON;
    el.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      el.click();
    });
    el.addEventListener('click', callback as any);

    const item: RibbonIconItem = {
      id: `ribbon-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      icon,
      title,
      callback,
      element: el,
    };

    this.icons.push(item);
    this.containerEl?.appendChild(el);
    return el;
  }

  removeRibbonIcon(el: HTMLElement): void {
    const idx = this.icons.findIndex((i) => i.element === el);
    if (idx !== -1) {
      this.icons.splice(idx, 1);
      el.remove();
    }
  }
}

/**
 * Gestor de elementos de la barra de estado inferior (StatusBar) de Synapse.
 */
export class SynapseStatusBarManager {
  readonly items: HTMLElement[] = [];
  private containerEl: HTMLElement | null = null;

  setContainer(container: HTMLElement | null): void {
    this.containerEl = container;
    if (this.containerEl) {
      for (const item of this.items) {
        if (!this.containerEl.contains(item)) {
          this.containerEl.appendChild(item);
        }
      }
    }
  }

  addStatusBarItem(): HTMLElement {
    const el = createDiv({ cls: 'status-bar-item plugin-status-item' });
    this.items.push(el);
    if (this.containerEl && !this.containerEl.contains(el)) {
      this.containerEl.appendChild(el);
    }
    return el;
  }

  removeStatusBarItem(el: HTMLElement): void {
    const idx = this.items.indexOf(el);
    if (idx !== -1) {
      this.items.splice(idx, 1);
      el.remove();
    }
  }
}
