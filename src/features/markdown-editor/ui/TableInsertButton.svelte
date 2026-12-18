<script lang="ts">
  // Botón «Agregar tabla»: abre una cuadrícula para elegir filas y columnas e inserta la tabla en el cursor.
  import type { EditorView } from '@codemirror/view';
  import { Table2 } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { applyFormat, insertTable } from '@shared/lib/markdown-format';

  interface Props {
    getView: () => EditorView | null | undefined;
  }
  let { getView }: Props = $props();

  const MAX_ROWS = 8;
  const MAX_COLS = 8;

  let open = $state(false);
  let rows = $state(3);
  let cols = $state(3);
  let pos = $state({ top: 0, left: 0 });
  let button: HTMLButtonElement | undefined = $state();
  let popover: HTMLDivElement | undefined = $state();

  function toggle() {
    if (open) {
      open = false;
      return;
    }
    const r = button?.getBoundingClientRect();
    if (r) pos = { top: r.bottom + 4, left: Math.max(8, r.right - 190) };
    rows = 3;
    cols = 3;
    open = true;
  }

  function insert() {
    const view = getView();
    open = false;
    if (!view || view.state.readOnly) return;
    applyFormat(view, insertTable(view.state.doc.toString(), view.state.selection.main.head, rows, cols));
  }

  function onKey(e: KeyboardEvent) {
    if (!open) return;
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (step[e.key]) {
      e.preventDefault();
      rows = Math.min(MAX_ROWS, Math.max(1, rows + step[e.key][0]));
      cols = Math.min(MAX_COLS, Math.max(1, cols + step[e.key][1]));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      insert();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      open = false;
    }
  }

  $effect(() => {
    if (!open) return;
    popover?.focus();
    const onDown = (e: MouseEvent) => {
      const el = e.target as Node;
      if (!popover?.contains(el) && !button?.contains(el)) open = false;
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  });
</script>

<button
  bind:this={button}
  type="button"
  class="editor-outline-btn table-insert-btn"
  class:active={open}
  aria-label={t('markdownFormat.addTable')}
  title={t('markdownFormat.addTable')}
  data-testid="table-insert-button"
  onclick={toggle}
>
  <Table2 size={16} />
</button>

{#if open}
  <div
    bind:this={popover}
    class="table-picker"
    role="dialog"
    tabindex="-1"
    aria-label={t('markdownFormat.addTable')}
    data-testid="table-picker"
    style:top="{pos.top}px"
    style:left="{pos.left}px"
    onkeydown={onKey}
  >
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
          onclick={insert}
        ></button>
      {/each}
    </div>
    <div class="size">{t('markdownFormat.tableSize', { rows, cols })}</div>
  </div>
{/if}

<style>
  .table-picker {
    position: fixed;
    z-index: 950;
    padding: 8px;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
    outline: none;
  }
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
