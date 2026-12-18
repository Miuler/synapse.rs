<script lang="ts">
  // Cuadrícula para elegir filas × columnas de una tabla; se maneja con el ratón o con las flechas y Enter.
  import { t } from '@shared/lib/i18n';

  interface Props {
    rows?: number;
    cols?: number;
    onPick: (rows: number, cols: number) => void;
  }
  let { rows = $bindable(3), cols = $bindable(3), onPick }: Props = $props();

  const MAX_ROWS = 8;
  const MAX_COLS = 8;

  /** Devuelve true si la tecla se ha gestionado. */
  export function handleKey(e: KeyboardEvent): boolean {
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (step[e.key]) {
      e.preventDefault();
      rows = Math.min(MAX_ROWS, Math.max(1, rows + step[e.key][0]));
      cols = Math.min(MAX_COLS, Math.max(1, cols + step[e.key][1]));
      return true;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      onPick(rows, cols);
      return true;
    }
    return false;
  }
</script>

<div class="grid" style:grid-template-columns="repeat({MAX_COLS}, 20px)">
  {#each Array.from({ length: MAX_ROWS * MAX_COLS }, (_, i) => i) as i (i)}
    {@const r = Math.floor(i / MAX_COLS) + 1}
    {@const c = (i % MAX_COLS) + 1}
    <button
      type="button"
      class="cell"
      class:on={r <= rows && c <= cols}
      aria-label={t('markdownFormat.tableSize', { rows: r, cols: c })}
      onmouseenter={() => {
        rows = r;
        cols = c;
      }}
      onclick={() => onPick(r, c)}
    ></button>
  {/each}
</div>
<div class="size">{t('markdownFormat.tableSize', { rows, cols })}</div>

<style>
  .grid {
    display: grid;
    gap: 2px;
  }
  .cell {
    width: 20px;
    height: 20px;
    padding: 0;
    background: transparent;
    border: 1px solid var(--border-primary);
    border-radius: 2px;
    cursor: pointer;
  }
  .cell.on {
    background: var(--accent);
    border-color: var(--accent);
    opacity: 0.8;
  }
  .size {
    margin-top: 6px;
    font-size: 12px;
    text-align: center;
    color: var(--text-secondary);
  }
</style>
