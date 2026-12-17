<script lang="ts">
  import { flushSync, untrack } from 'svelte';
  import { MessageSquare, Trash2, Plus, ArrowUp, ArrowDown } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { DateField } from '@shared/ui/date-field';
  import { typeIcon } from '../model/type-icon';
  import { DEFAULT_AGING, urgencyOf, urgencyTags, urgencyTitle, type Aging } from '../model/urgency';
  import { sortTasks, type BoardColumn, type BoardTask, type TaskSort, type TaskSortKey } from '../model/board.svelte';

  interface Props {
    tasks: BoardTask[];
    columns: BoardColumn[];
    /** En modo lectura los campos no se cambian; ordenar sí, que solo es mirar. */
    readOnly?: boolean;
    /** Ids de las tareas fuera del filtro. */
    outside: Set<string>;
    /** El tablero guarda fechas de vencimiento. */
    withDue?: boolean;
    /** Los días desde los que se tiñe una tarea. */
    aging?: Aging;
    /** Datos del proveedor que se ven: `key`, `type`, `assignee`. */
    fields: string[];
    sort: TaskSort | null;
    onSort: (sort: TaskSort | null) => void;
    onUpdateTask: (id: string, patch: Partial<BoardTask>) => void;
    onDeleteTask: (id: string) => void;
    onAddTask: () => void;
    onSelectComments: (id: string) => void;
  }

  let { tasks, columns, readOnly = false, withDue = false, aging = DEFAULT_AGING, outside, fields, sort, onSort, onUpdateTask, onDeleteTask, onAddTask, onSelectComments }: Props = $props();

  type TableColumn = { key: TaskSortKey | 'tags'; label: string; class?: string; sortable?: boolean };
  let headers = $derived<TableColumn[]>([
    { key: 'id', label: 'ID', class: 'col-id', sortable: true },
    ...(fields.includes('type') ? [{ key: 'type' as const, label: t('board.type'), sortable: true }] : []),
    ...(fields.includes('priority') ? [{ key: 'priority' as const, label: t('board.priority'), class: 'col-num', sortable: true }] : []),
    { key: 'title', label: t('board.columns.task'), sortable: true },
    ...(fields.includes('status') ? [{ key: 'status' as const, label: t('board.columns.status'), sortable: true }] : []),
    ...(fields.includes('assignee') ? [{ key: 'assignee' as const, label: t('board.assignee'), sortable: true }] : []),
    ...(fields.includes('iteration') ? [{ key: 'iteration' as const, label: t('board.iteration'), sortable: true }] : []),
    ...(fields.includes('area') ? [{ key: 'area' as const, label: t('board.area'), sortable: true }] : []),
    ...(fields.includes('estimate') ? [{ key: 'estimate' as const, label: t('board.estimate'), class: 'col-num', sortable: true }] : []),
    ...(fields.includes('dueDate') ? [{ key: 'dueDate' as const, label: t('board.dueDate'), sortable: true }] : []),
    ...(fields.includes('tags') ? [{ key: 'tags' as const, label: t('board.tags'), sortable: false }] : []),
    ...(fields.includes('start') ? [{ key: 'start' as const, label: t('board.columns.start'), sortable: true }] : []),
    ...(fields.includes('duration') ? [{ key: 'duration' as const, label: t('board.columns.duration'), class: 'col-num', sortable: true }] : []),
    ...(fields.includes('dependsOn') ? [{ key: 'dependsOn' as const, label: t('board.columns.dependsOn'), sortable: true }] : []),
    ...(fields.includes('progress') ? [{ key: 'progress' as const, label: t('board.columns.progress'), class: 'col-num', sortable: true }] : []),
  ]);

  const leaf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

  // Se ordena al elegir columna y al añadir o quitar tareas, no mientras se escribe: la fila no salta
  let ids = $derived(tasks.map((task) => task.id).join('\n'));
  let order = $derived.by(() => {
    const by = sort;
    void ids;
    return untrack(() => sortTasks(tasks, by, columns).map((task) => task.id));
  });
  let byId = $derived(new Map(tasks.map((task) => [task.id, task])));
  let rows = $derived(order.map((id) => byId.get(id)).filter((task) => task !== undefined));

  // Con muchas tareas, las primeras filas se ven ya y las demás entran en los fotogramas siguientes
  const CHUNK = 100;
  let limit = $state(CHUNK);
  $effect(() => {
    if (limit >= rows.length) return;
    const frame = requestAnimationFrame(() => (limit += CHUNK));
    return () => cancelAnimationFrame(frame);
  });
  let shown = $derived(rows.slice(0, limit));

  // «Depende» ofrece todas las demás tareas: creadas en cada fila, con mil tareas serían un millón de
  // opciones. La lista completa se crea al ir a usarla, antes de que se despliegue
  let choosing = $state<string | null>(null);
  const choose = (id: string) => flushSync(() => (choosing = id));

  /** Ascendente, descendente y de vuelta al orden del tablero. */
  function toggleSort(key: TaskSortKey) {
    if (sort?.key !== key) onSort({ key, descending: false });
    else onSort(sort.descending ? null : { key, descending: true });
  }
</script>

<div class="table-view">
  <table>
    <thead>
      <tr>
        {#each headers as header (header.key)}
          {@const active = header.sortable && sort?.key === header.key ? sort : null}
          <th class={header.class} aria-sort={active ? (active.descending ? 'descending' : 'ascending') : 'none'}>
            {#if header.sortable}
              <button
                type="button"
                class="sort-btn"
                data-sort={header.key}
                title={t('board.sortHint')}
                onclick={() => toggleSort(header.key as TaskSortKey)}
              >
                {header.label}
                {#if active?.descending}<ArrowDown size={12} />{:else if active}<ArrowUp size={12} />{/if}
              </button>
            {:else}
              {header.label}
            {/if}
          </th>
        {/each}
        <th class="col-actions"></th>
      </tr>
    </thead>
    <tbody>
      {#each shown as task (task.id)}
        <!-- Los campos editables conservan su doble clic (seleccionar texto) -->
        {@const urgency = urgencyOf(task, withDue, aging)}
        <tr
          class:aging={urgency?.age}
          class:due-alert={urgency?.due === 'overdue' || urgency?.due === 'none' || urgency?.noStart}
          style:--age={urgency?.age ? `${Math.round(urgency.age * 30)}%` : null}
          title={urgencyTitle(urgency)}
          ondblclick={(e) =>
            !(e.target as HTMLElement).closest('input, select, button, a') && onSelectComments(task.id)}
        >
          <td class="col-id">
            <code>{task.id}</code>
            {#if fields.includes('key') && task.key}
              {#if task.url}
                <a
                  class="task-key task-link"
                  href={task.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={t('board.openInProvider')}
                >{task.key}</a>
              {:else}
                <small class="task-key">{task.key}</small>
              {/if}
            {/if}
            {#if outside.has(task.id)}<small class="outside-badge">{t('issues.outside')}</small>{/if}
            {#each urgencyTags(urgency) as tag (tag.label)}<span class="urgency-tag {tag.kind}">{tag.label}</span>{/each}
          </td>
          {#if fields.includes('type')}<td class="cell-type">{task.type ?? ''}</td>{/if}
          {#if fields.includes('priority')}<td class="col-num cell-meta">{task.priority ? `P${task.priority}` : ''}</td>{/if}
          <td class="col-title">
            {#if typeIcon(task.type)}<span class="type-icon" aria-hidden="true">{typeIcon(task.type)}</span>{/if}
            <input
              disabled={readOnly}
              type="text"
              value={task.title}
              onchange={(e) => onUpdateTask(task.id, { title: e.currentTarget.value })}
            />
          </td>
          {#if fields.includes('status')}
            <td class="col-status">
              <select
                disabled={readOnly}
                value={task.status}
                onchange={(e) => onUpdateTask(task.id, { status: e.currentTarget.value })}
              >
                {#each columns as col (col.id)}
                  <option value={col.id}>{col.label}</option>
                {/each}
              </select>
            </td>
          {/if}
          {#if fields.includes('assignee')}<td class="cell-assignee">{task.assignee ?? ''}</td>{/if}
          {#if fields.includes('iteration')}<td class="cell-meta" title={task.iteration}>{task.iteration ? leaf(task.iteration) : ''}</td>{/if}
          {#if fields.includes('area')}<td class="cell-meta" title={task.area}>{task.area ? leaf(task.area) : ''}</td>{/if}
          {#if fields.includes('estimate')}<td class="col-num cell-meta">{task.estimate ?? ''}</td>{/if}
          {#if fields.includes('dueDate')}<td class="cell-meta">{task.dueDate ?? ''}</td>{/if}
          {#if fields.includes('tags')}
            <td class="cell-tags">
              {#if task.tags?.length}
                {#each task.tags as tag (tag)}
                  <span class="table-tag">{tag}</span>
                {/each}
              {/if}
            </td>
          {/if}
          {#if fields.includes('start')}
            <td>
              <DateField
                label={t('board.columns.start')}
                disabled={readOnly}
                value={task.start}
                onChange={(start) => onUpdateTask(task.id, { start })}
              />
            </td>
          {/if}
          {#if fields.includes('duration')}
            <td class="col-num">
              <input
                disabled={readOnly}
                type="number"
                min="1"
                value={task.duration}
                onchange={(e) =>
                  onUpdateTask(task.id, { duration: Math.max(1, parseInt(e.currentTarget.value || '1', 10)) })}
              />
            </td>
          {/if}
          {#if fields.includes('dependsOn')}
            <td>
              <select
                disabled={readOnly}
                class="depends"
                value={task.dependsOn}
                onfocus={() => choose(task.id)}
                onpointerdown={() => choose(task.id)}
                onchange={(e) => onUpdateTask(task.id, { dependsOn: e.currentTarget.value })}
              >
                <option value="-">-</option>
                {#if choosing === task.id}
                  {#each tasks as other (other.id)}
                    {#if other.id !== task.id}<option value={other.id}>{other.id}</option>{/if}
                  {/each}
                {:else if task.dependsOn !== '-'}
                  <option value={task.dependsOn}>{task.dependsOn}</option>
                {/if}
              </select>
            </td>
          {/if}
          {#if fields.includes('progress')}
            <td class="col-num">
              <input
                disabled={readOnly}
                type="number"
                min="0"
                max="100"
                value={task.progress}
                onchange={(e) =>
                  onUpdateTask(task.id, {
                    progress: Math.min(100, Math.max(0, parseInt(e.currentTarget.value || '0', 10))),
                  })}
              />
            </td>
          {/if}
          <td class="col-actions">
            <button
              type="button"
              class="icon-btn"
              title={t('board.commentsCount', { count: task.comments.length })}
              onclick={() => onSelectComments(task.id)}
            >
              <MessageSquare size={14} />
              {#if task.comments.length > 0}
                <span class="badge">{task.comments.length}</span>
              {/if}
            </button>
            {#if !readOnly}<button
              type="button"
              class="icon-btn danger"
              title={t('board.deleteTask')}
              onclick={() => onDeleteTask(task.id)}
            >
              <Trash2 size={14} />
            </button>{/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>

  {#if !readOnly}
    <button type="button" class="add-row-btn" onclick={onAddTask}>
      <Plus size={14} /> {t('board.addTask')}
    </button>
  {/if}
</div>

<style>
  .sort-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    font: inherit;
    color: inherit;
    background: transparent;
    border: none;
    cursor: pointer;
  }

  .sort-btn:hover {
    color: var(--text-primary);
  }

  .task-key {
    display: block;
    color: var(--text-secondary);
  }

  .task-link {
    font-size: 11px;
    text-decoration: none;
  }

  .task-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .cell-type,
  .cell-assignee,
  .cell-meta {
    padding: 4px 8px;
    white-space: nowrap;
  }

  .cell-tags {
    padding: 4px 6px;
    white-space: nowrap;
  }

  .table-tag {
    display: inline-block;
    font-size: 11px;
    padding: 0 5px;
    margin-right: 4px;
    border-radius: 4px;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    color: var(--text-secondary);
  }

  .urgency-tag {
    display: inline-block;
    padding: 0 6px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 600;
    color: #fff;
  }

  .urgency-tag.overdue {
    background: #7e22ce;
  }

  .urgency-tag.soon {
    background: #b45309;
  }

  .urgency-tag.undated {
    background: transparent;
    border: 1px solid #a855f7;
    color: #7e22ce;
  }

  .urgency-tag.stuck {
    background: #b91c1c;
  }

  .outside-badge {
    display: block;
    color: var(--warning, #d97706);
  }

  .table-view {
    padding: 12px 16px;
    overflow: auto;
    height: 100%;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  th,
  td {
    border: 1px solid var(--border-primary);
    padding: 4px 6px;
    text-align: left;
  }

  th {
    background: var(--bg-secondary);
    color: var(--text-secondary);
    font-weight: 600;
    position: sticky;
    top: 0;
    z-index: 1;
    /* Los temas translúcidos dejaban leer las filas por debajo */
    backdrop-filter: blur(12px);
  }

  /* Cuanto más antigua y abierta, más roja; vencida o sin vencimiento, borde morado */
  tr.aging {
    background: color-mix(in srgb, #ef4444 var(--age), var(--bg-primary));
  }

  tr.due-alert td:first-child {
    box-shadow: inset 4px 0 0 #a855f7;
  }

  .type-icon {
    margin-right: 4px;
  }

  td:has(> .type-icon) {
    white-space: nowrap;
  }

  td:has(> .type-icon) input {
    width: calc(100% - 24px);
  }

  .col-id {
    width: 64px;
    color: var(--text-muted);
  }

  .col-num {
    width: 96px;
  }

  /* Sin un mínimo, las columnas de texto fijo dejan el título sin sitio */
  .col-title input {
    min-width: 280px;
  }

  .col-status select {
    min-width: 120px;
  }

  .col-actions {
    width: 76px;
    white-space: nowrap;
  }

  input,
  .table-view :global(.date-field input),
  select {
    width: 100%;
    background: transparent;
    color: var(--text-primary);
    border: none;
    outline: none;
    font-size: 13px;
    padding: 2px 4px;
    border-radius: 3px;
  }

  input:focus,
  select:focus {
    background: var(--bg-tertiary);
    box-shadow: inset 0 0 0 1px var(--accent);
  }

  .icon-btn {
    background: transparent;
    border: none;
    color: var(--text-secondary);
    cursor: pointer;
    padding: 3px 5px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }

  .icon-btn:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .icon-btn.danger:hover {
    color: #ef4444;
  }

  .badge {
    font-size: 11px;
    color: var(--accent);
  }

  .add-row-btn {
    margin-top: 10px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    font-size: 12px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    cursor: pointer;
  }

  .add-row-btn:hover {
    background: var(--bg-tertiary);
  }
</style>
