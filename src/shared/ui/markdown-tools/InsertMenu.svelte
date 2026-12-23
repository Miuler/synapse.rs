<script lang="ts">
  // Menú «Insertar» del clic derecho sobre una línea en blanco del editor: tabla, nota, cita, código…
  import type { EditorView } from '@codemirror/view';
  import { startCompletion } from '@codemirror/autocomplete';
  import { Code, FileText, LayoutDashboard, ListChecks, ListFilter, Minus, Quote, Table2 } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { applyFormat, insertCodeBlock, insertDivider, insertTable, toggleQuote, toggleTaskList } from '@shared/lib/markdown-format';
  import TableGrid from './TableGrid.svelte';

  interface Props {
    view: EditorView;
    x: number;
    y: number;
    onClose: () => void;
    /** Abre el diálogo para insertar tareas de un tablero; sin él, el menú no ofrece los issues. */
    onBoard?: (mode: 'task' | 'block') => void;
    /** Ofrece «Enlace a nota» (solo donde existe el autocompletado de enlaces). */
    noteLink?: boolean;
  }
  let { view, x, y, onClose, onBoard, noteLink = false }: Props = $props();

  type ItemId = 'table' | 'note' | 'quote' | 'codeBlock' | 'taskList' | 'issue' | 'issues' | 'divider';
  type Item = { id: ItemId; icon: typeof Table2; run: () => void };

  let mode = $state<'menu' | 'table'>('menu');
  let active = $state(0);
  let rows = $state(3);
  let cols = $state(3);
  let root: HTMLDivElement | undefined = $state();
  let grid: TableGrid | undefined = $state();

  const sel = () => view.state.selection.main;
  const doc = () => view.state.doc.toString();

  const all: Item[] = [
    { id: 'table', icon: Table2, run: () => (mode = 'table') },
    { id: 'note', icon: FileText, run: insertNote },
    { id: 'quote', icon: Quote, run: () => done(() => applyFormat(view, toggleQuote(doc(), sel().from, sel().to))) },
    { id: 'codeBlock', icon: Code, run: () => done(() => applyFormat(view, insertCodeBlock(doc(), sel().from, sel().to))) },
    { id: 'taskList', icon: ListChecks, run: () => done(() => applyFormat(view, toggleTaskList(doc(), sel().from, sel().to))) },
    { id: 'issue', icon: LayoutDashboard, run: () => done(() => onBoard?.('task')) },
    { id: 'issues', icon: ListFilter, run: () => done(() => onBoard?.('block')) },
    { id: 'divider', icon: Minus, run: () => done(() => applyFormat(view, insertDivider(doc(), sel().head))) },
  ];

  const items = all.filter((i) => (i.id === 'note' ? noteLink : i.id === 'issue' || i.id === 'issues' ? !!onBoard : true));

  function done(action: () => void) {
    onClose();
    action();
  }

  /** Escribe `[[` y abre el autocompletado de enlaces (notas y tareas), que ya se maneja con flechas y Enter. */
  function insertNote() {
    done(() => {
      const { from, to } = sel();
      view.dispatch({ changes: { from, to, insert: '[[' }, selection: { anchor: from + 2 } });
      view.focus();
      startCompletion(view);
    });
  }

  function pickTable(r: number, c: number) {
    done(() => applyFormat(view, insertTable(doc(), sel().head, r, c)));
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (mode === 'table') mode = 'menu';
      else {
        onClose();
        view.focus();
      }
      return;
    }
    if (mode === 'table') {
      grid?.handleKey(e);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      active = (active + 1) % items.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active - 1 + items.length) % items.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[active].run();
    }
  }

  // Dentro de la ventana aunque se pulse cerca del borde
  let left = $derived(Math.max(8, Math.min(x, window.innerWidth - 230)));
  let top = $derived(Math.max(8, Math.min(y, window.innerHeight - 330)));

  $effect(() => {
    root?.focus();
    const onDown = (e: MouseEvent) => {
      if (!root?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  });
</script>

<div
  bind:this={root}
  class="insert-menu"
  role="menu"
  tabindex="-1"
  aria-label={t('markdownFormat.insert')}
  data-testid="insert-menu"
  style:top="{top}px"
  style:left="{left}px"
  onkeydown={onKey}
>
  {#if mode === 'menu'}
    <div class="title">{t('markdownFormat.insert')}</div>
    {#each items as item, i (item.id)}
      <button type="button" role="menuitem" class:active={i === active} data-item={item.id} onmouseenter={() => (active = i)} onclick={item.run}>
        <item.icon size={14} />
        {t(`markdownFormat.${item.id}`)}
      </button>
    {/each}
  {:else}
    <div class="table-mode">
      <TableGrid bind:this={grid} bind:rows bind:cols onPick={pickTable} />
    </div>
  {/if}
</div>

<style>
  .insert-menu {
    position: fixed;
    z-index: 950;
    min-width: 200px;
    padding: 4px;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
    outline: none;
  }
  .title {
    padding: 4px 8px;
    font-size: 11px;
    text-transform: uppercase;
    color: var(--text-secondary);
  }
  button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    font-size: 13px;
    text-align: left;
    color: var(--text-primary);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  button.active {
    background: var(--bg-tertiary);
  }
  .table-mode {
    padding: 4px;
  }
</style>
