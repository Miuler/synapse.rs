<script lang="ts">
  // Insertar tareas de un tablero en la nota: un enlace a una (`[[Tablero.board/id]]`) o un bloque `board` con filtros.
  // Primero se elige el tablero; ↑/↓ mueven y Enter acepta, igual que en el resto de listas con buscador.
  import { tick } from 'svelte';
  import type { EditorView } from '@codemirror/view';
  import { LayoutDashboard } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { applyFormat, insertBlock, insertInline } from '@shared/lib/markdown-format';
  import { linkedBoards } from '../lib/wikilink-autocomplete';
  import { activeFilePathFacet } from '../lib/mermaid-extension';
  import { taskOptions, type LinkedBoard } from '../lib/task-completion';
  import { GROUPS, SORTS, VIEWS, buildBoardBlock, filterValues, type BoardFilterValues } from '../lib/board-insert';

  interface Props {
    view: EditorView;
    /** `task`: un enlace a una tarea; `block`: un bloque `board` con filtros. */
    mode: 'task' | 'block';
    onClose: () => void;
  }
  let { view, mode, onClose }: Props = $props();

  let step = $state<'board' | 'task' | 'filters'>('board');
  let boards = $state<LinkedBoard[] | null>(null);
  let board = $state<LinkedBoard | null>(null);
  let query = $state('');
  let index = $state(0);
  let input: HTMLInputElement | undefined = $state();
  let form: HTMLDivElement | undefined = $state();

  let chosenView = $state<(typeof VIEWS)[number]>('list');
  let groupBy = $state<'' | (typeof GROUPS)[number]>('');
  let sort = $state('');
  let limit = $state<number | null>(null);
  let picked = $state<{ state: string[]; type: string[]; assignee: string[] }>({ state: [], type: [], assignee: [] });
  let values = $derived<BoardFilterValues>(board ? filterValues(board.columns ?? [], board.tasks) : { state: [], type: [], assignee: [] });

  $effect(() => {
    linkedBoards(view.state.facet(activeFilePathFacet)).then((list) => (boards = list));
    void tick().then(() => input?.focus());
  });

  const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  let boardList = $derived((boards ?? []).filter((b) => plain(b.ref).includes(plain(query.trim()))));
  let taskList = $derived(board ? taskOptions([board], query) : []);
  let count = $derived(step === 'board' ? boardList.length : taskList.length);

  async function chooseBoard(b: LinkedBoard) {
    board = b;
    query = '';
    index = 0;
    step = mode === 'task' ? 'task' : 'filters';
    await tick();
    (step === 'task' ? input : form?.querySelector<HTMLElement>('select'))?.focus();
  }

  function finish(edit: Parameters<typeof applyFormat>[1]) {
    onClose();
    applyFormat(view, edit);
  }

  function chooseTask(target: string) {
    const { from, to } = view.state.selection.main;
    finish(insertInline(from, to, `[[${target}]]`));
  }

  function insertFilters() {
    if (!board) return;
    const text = buildBoardBlock({ board: board.ref, view: chosenView, ...picked, groupBy, sort, limit });
    finish(insertBlock(view.state.doc.toString(), view.state.selection.main.head, text));
  }

  function toggle(key: 'state' | 'type' | 'assignee', value: string) {
    picked[key] = picked[key].includes(value) ? picked[key].filter((v) => v !== value) : [...picked[key], value];
  }

  function back() {
    if (step === 'board') return onClose();
    step = 'board';
    query = '';
    index = 0;
    void tick().then(() => input?.focus());
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      back();
      return;
    }
    if (step === 'filters') {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        insertFilters();
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (count) index = (index + (e.key === 'ArrowDown' ? 1 : -1) + count) % count;
      void tick().then(() => document.querySelector('.board-insert [aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (step === 'board' && boardList[index]) void chooseBoard(boardList[index]);
      else if (step === 'task' && taskList[index]) chooseTask(taskList[index].target);
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="board-insert"
    role="dialog"
    tabindex="-1"
    aria-label={mode === 'task' ? t('markdownFormat.issueTitle') : t('markdownFormat.issuesTitle')}
    data-testid="board-insert-dialog"
    onclick={(e) => e.stopPropagation()}
    onkeydown={onKey}
  >
    <div class="head">
      <LayoutDashboard size={14} />
      <strong>{mode === 'task' ? t('markdownFormat.issueTitle') : t('markdownFormat.issuesTitle')}</strong>
      <span class="step">
        {step === 'board' ? t('markdownFormat.pickBoard') : board?.ref}
      </span>
    </div>

    {#if step !== 'filters'}
      <input
        bind:this={input}
        bind:value={query}
        class="search"
        type="text"
        placeholder={step === 'board' ? t('markdownFormat.searchBoard') : t('markdownFormat.searchTask')}
        oninput={() => (index = 0)}
      />
      <div class="list" role="listbox">
        {#if step === 'board'}
          {#if boards === null}
            <div class="empty">{t('markdownFormat.loading')}</div>
          {:else if boardList.length === 0}
            <div class="empty">{t('markdownFormat.noBoards')}</div>
          {/if}
          {#each boardList as b, i (b.ref)}
            <div role="option" tabindex="-1" aria-selected={i === index} class="item" class:active={i === index} onmouseenter={() => (index = i)} onclick={() => chooseBoard(b)}>
              <span>{b.ref}</span>
              <span class="detail">{t('markdownFormat.taskCount', { count: b.tasks.length })}</span>
            </div>
          {/each}
        {:else}
          {#if taskList.length === 0}
            <div class="empty">{t('markdownFormat.noTasks')}</div>
          {/if}
          {#each taskList as o, i (o.target)}
            <div role="option" tabindex="-1" aria-selected={i === index} class="item" class:active={i === index} onmouseenter={() => (index = i)} onclick={() => chooseTask(o.target)}>
              <span>{o.label}</span>
            </div>
          {/each}
        {/if}
      </div>
    {:else}
      <div class="form" bind:this={form}>
        <label>
          {t('markdownFormat.view')}
          <select bind:value={chosenView}>
            {#each VIEWS as v (v)}<option value={v}>{v}</option>{/each}
          </select>
        </label>
        {#each [['state', 'filterState'], ['type', 'filterType'], ['assignee', 'filterAssignee']] as const as [key, label] (key)}
          {#if values[key].length}
            <fieldset>
              <legend>{t(`markdownFormat.${label}`)}</legend>
              <div class="chips">
                {#each values[key] as v (v)}
                  <button type="button" class="chip" aria-pressed={picked[key].includes(v)} onclick={() => toggle(key, v)}>{v}</button>
                {/each}
              </div>
            </fieldset>
          {/if}
        {/each}
        <div class="row">
          <label>
            {t('markdownFormat.groupBy')}
            <select bind:value={groupBy}>
              <option value="">—</option>
              {#each GROUPS as g (g)}<option value={g}>{g}</option>{/each}
            </select>
          </label>
          <label>
            {t('markdownFormat.sort')}
            <select bind:value={sort}>
              <option value="">—</option>
              {#each SORTS as s (s)}<option value={s}>{s}</option>{/each}
            </select>
          </label>
          <label>
            {t('markdownFormat.limit')}
            <input type="number" min="1" bind:value={limit} />
          </label>
        </div>
        <div class="actions">
          <button type="button" onclick={back}>{t('markdownFormat.back')}</button>
          <button type="button" class="primary" data-testid="board-insert-confirm" onclick={insertFilters}>{t('markdownFormat.insertBlock')}</button>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 12vh;
    background: rgba(0, 0, 0, 0.25);
  }
  .board-insert {
    width: min(560px, 92vw);
    max-height: 70vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-primary);
    color: var(--text-primary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    overflow: hidden;
    font-size: 13px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border-primary);
  }
  .step {
    margin-left: auto;
    color: var(--text-secondary);
  }
  .search {
    margin: 8px;
    padding: 6px 8px;
    color: var(--text-primary);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 5px;
  }
  .list {
    overflow: auto;
    padding: 0 4px 4px;
  }
  .item {
    display: flex;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 5px;
    cursor: pointer;
    color: var(--text-secondary);
  }
  .item.active {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .detail {
    margin-left: auto;
    font-size: 11px;
  }
  .empty {
    padding: 10px 12px;
    color: var(--text-secondary);
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    overflow: auto;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    color: var(--text-secondary);
  }
  select,
  .form input {
    padding: 4px 6px;
    color: var(--text-primary);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 4px;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: none;
  }
  legend {
    padding: 0;
    margin-bottom: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chip {
    padding: 2px 8px;
    font-size: 12px;
    color: var(--text-primary);
    background: transparent;
    border: 1px solid var(--border-primary);
    border-radius: 10px;
    cursor: pointer;
  }
  .chip[aria-pressed='true'] {
    color: var(--accent);
    background: var(--accent-bg, var(--bg-hover));
    border-color: var(--accent);
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 1fr 80px;
    gap: 8px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .actions button {
    padding: 5px 12px;
    color: var(--text-primary);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 5px;
    cursor: pointer;
  }
  .actions .primary {
    color: #fff;
    background: var(--accent);
    border-color: var(--accent);
  }
</style>
