<script lang="ts">
  // Botón «Agregar tabla»: abre una cuadrícula para elegir filas y columnas e inserta la tabla en el cursor.
  import type { EditorView } from '@codemirror/view';
  import { Table2 } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { TableGrid } from '@shared/ui/markdown-tools';
  import { applyFormat, insertTable } from '@shared/lib/markdown-format';

  interface Props {
    getView: () => EditorView | null | undefined;
  }
  let { getView }: Props = $props();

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

  let grid: TableGrid | undefined = $state();

  function insert() {
    const view = getView();
    open = false;
    if (!view || view.state.readOnly) return;
    applyFormat(view, insertTable(view.state.doc.toString(), view.state.selection.main.head, rows, cols));
  }

  function onKey(e: KeyboardEvent) {
    if (!open) return;
    if (grid?.handleKey(e)) return;
    if (e.key === 'Escape') {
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
    <TableGrid bind:this={grid} bind:rows bind:cols onPick={(r, c) => { rows = r; cols = c; insert(); }} />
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
</style>
