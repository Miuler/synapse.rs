<script lang="ts">
  import { flushSync, untrack } from 'svelte';
  import { MessageSquare, Trash2, Plus, ArrowUp, ArrowDown, Download, ChevronDown, ChevronRight } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { DateField } from '@shared/ui/date-field';
  import { ConfirmDialog } from '@shared/ui/confirm-dialog';
  import { typeIcon } from '../model/type-icon';
  import { DEFAULT_AGING, urgencyOf, urgencyTags, urgencyTitle, type Aging } from '../model/urgency';
  import { sortTasks, type BoardColumn, type BoardTask, type TaskSort, type TaskSortKey } from '../model/board.svelte';
  import { groupTasks, type GroupBy } from '../model/grouping';
  import { downloadCsv, toCsv, type CsvColumn } from '../model/csv';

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
    /** Varias tareas a la vez, con un solo guardado. */
    onUpdateTasks: (edits: Map<string, Partial<BoardTask>>) => void;
    onDeleteTask: (id: string) => void;
    onDeleteTasks: (ids: string[]) => void;
    onAddTask: () => void;
    onSelectComments: (id: string) => void;
    /** Nombre del archivo CSV que se exporta, sin extensión. */
    exportName: string;
  }

  let {
    tasks,
    columns,
    readOnly = false,
    withDue = false,
    aging = DEFAULT_AGING,
    outside,
    fields,
    sort,
    onSort,
    onUpdateTask,
    onUpdateTasks,
    onDeleteTask,
    onDeleteTasks,
    onAddTask,
    onSelectComments,
    exportName,
  }: Props = $props();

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
    ...(fields.includes('createdAt') ? [{ key: 'createdAt' as const, label: t('board.createdAt'), sortable: true }] : []),
    ...(fields.includes('updatedAt') ? [{ key: 'updatedAt' as const, label: t('board.updatedAt'), sortable: true }] : []),
    ...(fields.includes('stateChangedAt') ? [{ key: 'stateChangedAt' as const, label: t('board.stateChangedAt'), sortable: true }] : []),
    ...EXTRA.filter((key) => fields.includes(key)).map((key) => ({
      key,
      label: t(`board.${key}`),
      sortable: true,
    })),
    ...(fields.includes('progress') ? [{ key: 'progress' as const, label: t('board.columns.progress'), class: 'col-num', sortable: true }] : []),
  ]);

  /** `2026-12-18T10:30:00Z` → `2026-12-18 10:30`. */
  const stamp = (iso?: string) => (iso ? iso.replace('T', ' ').replace(/Z$/, '').slice(0, 16) : '');
  /** Datos de texto que algunos proveedores dan; todos de solo lectura. */
  const EXTRA = [
    'severity', 'parent', 'reason', 'createdBy', 'changedBy', 'originalEstimate', 'remainingWork',
    'completedWork', 'boardColumn', 'boardLane', 'activatedAt', 'resolvedAt', 'closedAt',
  ] as const;
  const isDate = (key: string) => key.endsWith('At');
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

  // Agrupar: cada grupo lleva sus tareas en el orden de la tabla; los plegados se saltan
  let groupBy = $state<GroupBy>('none');
  let folded = $state(new Set<string>());
  const priorityLabel = (priority: string) => `P${priority}`;
  let groups = $derived(
    groupTasks(rows, groupBy, {
      unassigned: t('board.group.unassigned'),
      noType: t('board.group.noType'),
      noPriority: t('board.group.noPriority'),
      column: (id) => columns.find((column) => column.id === id)?.label ?? id,
    }),
  );
  type Item = { kind: 'group'; key: string; label: string; count: number } | { kind: 'task'; task: BoardTask };
  let items = $derived.by<Item[]>(() => {
    const list: Item[] = [];
    for (const group of groups) {
      if (groupBy !== 'none') {
        list.push({ kind: 'group', key: group.key, label: group.label, count: group.tasks.length });
        if (folded.has(`group:${group.key}`)) continue;
      }
      for (const task of group.tasks) list.push({ kind: 'task', task });
    }
    return list;
  });

  // Con muchas tareas, las primeras filas se ven ya y las demás entran en los fotogramas siguientes
  const CHUNK = 100;
  let limit = $state(CHUNK);
  $effect(() => {
    if (limit >= items.length) return;
    const frame = requestAnimationFrame(() => (limit += CHUNK));
    return () => cancelAnimationFrame(frame);
  });
  let shown = $derived(items.slice(0, limit));

  // Selección: solo cuentan las tareas que siguen en el tablero
  let selected = $state(new Set<string>());
  let live = $derived(new Set([...selected].filter((id) => byId.has(id))));
  let colCount = $derived(headers.length + (readOnly ? 0 : 1) + 1);
  let allSelected = $derived(rows.length > 0 && rows.every((task) => live.has(task.id)));
  let bulkStatus = $state('');
  let bulkAssignee = $state('');
  let confirmingDelete = $state(false);

  function toggleSelected(id: string) {
    const next = new Set(live);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected = next;
  }

  function toggleAll() {
    selected = allSelected ? new Set() : new Set(rows.map((task) => task.id));
  }

  function applyToSelected(patch: Partial<BoardTask>) {
    onUpdateTasks(new Map([...live].map((id) => [id, patch])));
  }

  function removeSelected() {
    const ids = [...live];
    confirmingDelete = false;
    selected = new Set();
    onDeleteTasks(ids);
  }

  function toggleFold(key: string) {
    const next = new Set(folded);
    if (next.has(`group:${key}`)) next.delete(`group:${key}`);
    else next.add(`group:${key}`);
    folded = next;
  }

  // Exportar lo que se ve: las columnas de la tabla, con el orden y el filtro actuales
  const valueOf: Record<string, (task: BoardTask) => string | number | undefined> = {
    id: (task) => task.id,
    type: (task) => task.type,
    priority: (task) => (task.priority ? priorityLabel(task.priority) : undefined),
    title: (task) => task.title,
    status: (task) => columns.find((column) => column.id === task.status)?.label ?? task.status,
    assignee: (task) => task.assignee,
    iteration: (task) => task.iteration,
    area: (task) => task.area,
    estimate: (task) => task.estimate,
    dueDate: (task) => task.dueDate,
    tags: (task) => task.tags?.join(', '),
    start: (task) => task.start,
    duration: (task) => task.duration,
    dependsOn: (task) => task.dependsOn,
    progress: (task) => task.progress,
    createdAt: (task) => task.createdAt,
    updatedAt: (task) => task.updatedAt,
    stateChangedAt: (task) => task.stateChangedAt,
    ...Object.fromEntries(EXTRA.map((key) => [key, (task: BoardTask) => task[key]])),
  };

  function exportCsv() {
    const columnsOut: CsvColumn<BoardTask>[] = headers.map((header) => ({
      label: header.label,
      value: valueOf[header.key] ?? (() => undefined),
    }));
    downloadCsv(`${exportName}.csv`, toCsv(rows, columnsOut));
  }

  // «Depende» ofrece todas las demás tareas: creadas en cada fila, con mil tareas serían un millón de
  // opciones. La lista completa se crea al ir a usarla, antes de que se despliegue
  let choosing = $state<string | null>(null);
  const choose = (id: string) => flushSync(() => (choosing = id));

  const priorities = ['1', '2', '3', '4'];

  /** Ascendente, descendente y de vuelta al orden del tablero. */
  function toggleSort(key: TaskSortKey) {
    if (sort?.key !== key) onSort({ key, descending: false });
    else onSort(sort.descending ? null : { key, descending: true });
  }
</script>

<div class="table-view">
  <div class="table-tools">
    <label class="tool-field">
      {t('board.groupBy')}
      <select bind:value={groupBy}>
        <option value="none">{t('board.group.none')}</option>
        <option value="status">{t('board.group.status')}</option>
        <option value="assignee">{t('board.group.assignee')}</option>
        <option value="type">{t('board.group.type')}</option>
        <option value="priority">{t('board.group.priority')}</option>
      </select>
    </label>
    <button type="button" class="tool-btn" disabled={rows.length === 0} onclick={exportCsv}>
      <Download size={14} /> {t('board.exportCsv')}
    </button>
    {#if !readOnly && live.size > 0}
      <div class="bulk" role="toolbar" aria-label={t('board.bulk.selected', { count: live.size })}>
        <strong>{t('board.bulk.selected', { count: live.size })}</strong>
        <select
          aria-label={t('board.bulk.status')}
          value=""
          onchange={(e) => {
            const status = e.currentTarget.value;
            if (status) applyToSelected({ status });
          }}
        >
          <option value="">{t('board.bulk.status')}</option>
          {#each columns as col (col.id)}
            <option value={col.id}>{col.label}</option>
          {/each}
        </select>
        <input type="text" bind:value={bulkAssignee} placeholder={t('board.bulk.assignee')} aria-label={t('board.bulk.assignee')} />
        <button
          type="button"
          class="tool-btn"
          disabled={!bulkAssignee.trim()}
          onclick={() => {
            applyToSelected({ assignee: bulkAssignee.trim() });
            bulkAssignee = '';
          }}>{t('board.bulk.apply')}</button
        >
        <button type="button" class="tool-btn danger" onclick={() => (confirmingDelete = true)}>
          <Trash2 size={14} /> {t('board.bulk.delete')}
        </button>
        <button type="button" class="tool-btn" onclick={() => (selected = new Set())}>{t('board.bulk.clear')}</button>
      </div>
    {/if}
  </div>
  <table>
    <thead>
      <tr>
        {#if !readOnly}
          <th class="col-select">
            <input type="checkbox" aria-label={t('board.selectAll')} checked={allSelected} onchange={toggleAll} />
          </th>
        {/if}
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
      {#each shown as item (item.kind === 'group' ? `group:${item.key}` : item.task.id)}
        {#if item.kind === 'group'}
          <tr class="group-row">
            <td colspan={colCount}>
              <button type="button" class="group-toggle" onclick={() => toggleFold(item.key)}>
                {#if folded.has(`group:${item.key}`)}<ChevronRight size={14} />{:else}<ChevronDown size={14} />{/if}
                {item.label} <span class="badge">{item.count}</span>
              </button>
            </td>
          </tr>
        {:else}
          {@render taskRow(item.task)}
        {/if}
      {/each}
    </tbody>
  </table>

  {#if !readOnly}
    <button type="button" class="add-row-btn" onclick={onAddTask}>
      <Plus size={14} /> {t('board.addTask')}
    </button>
  {/if}

  <ConfirmDialog
    open={confirmingDelete}
    title={t('board.bulk.deleteTitle')}
    description={t('board.bulk.deleteDescription', { count: live.size })}
    confirmText={t('board.bulk.delete')}
    cancelText={t('common.cancel')}
    onConfirm={removeSelected}
    onCancel={() => (confirmingDelete = false)}
  />
</div>

{#snippet taskRow(task: BoardTask)}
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
          {#if !readOnly}
            <td class="col-select">
              <input
                type="checkbox"
                aria-label={t('board.selectRow')}
                checked={live.has(task.id)}
                onchange={() => toggleSelected(task.id)}
              />
            </td>
          {/if}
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
          {#if fields.includes('priority')}
            <td class="col-num">
              <select
                disabled={readOnly}
                value={task.priority ?? ''}
                aria-label={t('board.priority')}
                onchange={(e) => onUpdateTask(task.id, { priority: e.currentTarget.value || undefined })}
              >
                <option value="">–</option>
                {#each priorities as level (level)}
                  <option value={level}>{priorityLabel(level)}</option>
                {/each}
              </select>
            </td>
          {/if}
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
          {#if fields.includes('assignee')}
            <td class="cell-assignee">
              <input
                disabled={readOnly}
                type="text"
                aria-label={t('board.assignee')}
                value={task.assignee ?? ''}
                onchange={(e) => onUpdateTask(task.id, { assignee: e.currentTarget.value.trim() || undefined })}
              />
            </td>
          {/if}
          {#if fields.includes('iteration')}<td class="cell-meta" title={task.iteration}>{task.iteration ? leaf(task.iteration) : ''}</td>{/if}
          {#if fields.includes('area')}<td class="cell-meta" title={task.area}>{task.area ? leaf(task.area) : ''}</td>{/if}
          {#if fields.includes('estimate')}
            <td class="col-num">
              <input
                disabled={readOnly}
                type="text"
                aria-label={t('board.estimate')}
                value={task.estimate ?? ''}
                onchange={(e) => onUpdateTask(task.id, { estimate: e.currentTarget.value.trim() || undefined })}
              />
            </td>
          {/if}
          {#if fields.includes('dueDate')}
            <td>
              <DateField
                label={t('board.dueDate')}
                disabled={readOnly}
                clearable
                value={task.dueDate ?? ''}
                onChange={(dueDate) => onUpdateTask(task.id, { dueDate: dueDate || undefined })}
              />
            </td>
          {/if}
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
          {#each ['createdAt', 'updatedAt', 'stateChangedAt'] as const as key (key)}
            {#if fields.includes(key)}<td class="cell-meta" title={task[key]}>{stamp(task[key])}</td>{/if}
          {/each}
          {#each EXTRA as key (key)}
            {#if fields.includes(key)}<td class="cell-meta" title={task[key]}>{isDate(key) ? stamp(task[key]) : (task[key] ?? '')}</td>{/if}
          {/each}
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
{/snippet}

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

  .table-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
    font-size: 12px;
  }

  .tool-field {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
  }

  .tool-field select,
  .bulk select,
  .bulk input {
    width: auto;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    padding: 3px 6px;
  }

  .tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    font-size: 12px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    cursor: pointer;
  }

  .tool-btn:hover:not(:disabled) {
    background: var(--bg-tertiary);
  }

  .tool-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .tool-btn.danger:hover:not(:disabled) {
    color: #ef4444;
  }

  .bulk {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .col-select {
    width: 28px;
    text-align: center;
  }

  .group-row td {
    background: var(--bg-tertiary);
    font-weight: 600;
  }

  .group-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 2px 0;
  }
</style>
