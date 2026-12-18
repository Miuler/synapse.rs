const MAX_TAB_HISTORY = 50;

/** Un desplazamiento dentro de un archivo cuenta como salto desde esta distancia, en líneas. */
export const JUMP_MIN_LINES = 30;

export interface TabHistoryEntry {
  path: string;
  /** Línea (1-based) donde estaba el cursor al salir de esta entrada. */
  line?: number;
}

export class TabHistoryState {
  history = $state<TabHistoryEntry[]>([]);
  currentIndex = $state<number>(-1);
  private isNavigating = false;
  private lastNavTime = 0;

  get canGoBack(): boolean {
    return this.currentIndex > 0;
  }

  get canGoForward(): boolean {
    return this.currentIndex >= 0 && this.currentIndex < this.history.length - 1;
  }

  /** Guarda la línea de la entrada actual (para volver a ella). */
  setCurrentLine(line: number | undefined) {
    const e = this.history[this.currentIndex];
    if (e && line) e.line = line;
  }

  /**
   * Salto grande dentro del archivo actual: la entrada actual queda en `from` y se abre otra en `to`.
   * No hace nada si el desplazamiento es corto o si se está navegando por el historial.
   */
  recordJump(path: string, from: number, to: number, minLines = JUMP_MIN_LINES) {
    if (this.isNavigating || !path || Math.abs(to - from) < minLines) return;
    // El archivo puede no estar aún en el historial (pestaña restaurada al arrancar): se añade en `from`
    if (this.history[this.currentIndex]?.path !== path) this.pushEntry({ path, line: from });
    else this.setCurrentLine(from);
    this.pushEntry({ path, line: to });
  }

  recordVisit(path: string) {
    if (this.isNavigating || !path) return;
    if (
      this.currentIndex >= 0 &&
      this.currentIndex < this.history.length &&
      this.history[this.currentIndex].path === path
    ) {
      return;
    }
    this.pushEntry({ path });
  }

  private pushEntry(entry: TabHistoryEntry) {
    let truncated = this.history.slice(0, this.currentIndex + 1);
    truncated.push(entry);
    if (truncated.length > MAX_TAB_HISTORY) {
      truncated = truncated.slice(truncated.length - MAX_TAB_HISTORY);
    }
    this.history = truncated;
    this.currentIndex = truncated.length - 1;
  }

  navigateBack(onSelect: (path: string, line?: number) => void, line?: number) {
    if (this.currentIndex <= 0) return;
    const now = performance.now();
    if (now - this.lastNavTime < 150) return;
    this.lastNavTime = now;

    this.setCurrentLine(line);
    const targetIndex = this.currentIndex - 1;
    this.currentIndex = targetIndex;
    const target = this.history[targetIndex];
    this.isNavigating = true;
    try {
      onSelect(target.path, target.line);
    } finally {
      this.isNavigating = false;
    }
  }

  navigateForward(onSelect: (path: string, line?: number) => void, line?: number) {
    if (this.currentIndex >= this.history.length - 1) return;
    const now = performance.now();
    if (now - this.lastNavTime < 150) return;
    this.lastNavTime = now;

    this.setCurrentLine(line);
    const targetIndex = this.currentIndex + 1;
    this.currentIndex = targetIndex;
    const target = this.history[targetIndex];
    this.isNavigating = true;
    try {
      onSelect(target.path, target.line);
    } finally {
      this.isNavigating = false;
    }
  }

  removeTab(path: string, activeTabPath?: string | null) {
    const newHistory: TabHistoryEntry[] = [];
    let newIndex = -1;
    for (let i = 0; i < this.history.length; i++) {
      const item = this.history[i];
      if (item.path !== path) {
        if (newHistory.length === 0 || newHistory[newHistory.length - 1].path !== item.path) {
          if (i <= this.currentIndex) {
            newIndex = newHistory.length;
          }
          newHistory.push(item);
        }
      }
    }
    this.history = newHistory;
    if (this.history.length === 0) {
      this.currentIndex = -1;
    } else {
      this.currentIndex = Math.max(0, Math.min(newIndex, this.history.length - 1));
      if (activeTabPath) {
        const found = this.history.map((e) => e.path).lastIndexOf(activeTabPath);
        if (found !== -1) {
          this.currentIndex = found;
        }
      }
    }
  }

  replaceTab(oldPath: string, newPath: string) {
    this.history = this.history.map((e) => (e.path === oldPath ? { ...e, path: newPath } : e));
  }

  syncActiveTab(activeTabPath: string | null) {
    if (activeTabPath) {
      const foundIdx = this.history.slice(0, this.currentIndex).map((e) => e.path).lastIndexOf(activeTabPath);
      if (foundIdx !== -1) {
        this.currentIndex = foundIdx;
      }
    }
  }

  clear() {
    this.history = [];
    this.currentIndex = -1;
  }
}
