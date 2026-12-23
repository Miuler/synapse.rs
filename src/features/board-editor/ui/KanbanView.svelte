<script lang="ts">
  import { ResizeHandle } from '@shared/ui/resize-handle';
  import { tick } from 'svelte';
  import { Calendar, Copy, MessageSquare, Plus } from 'lucide-svelte';
  import { tasksHtml, tasksText } from '../model/copy';
  import { writeRichClipboard } from '@shared/lib/rich-copy';
  import { t } from '@shared/lib/i18n';
  import Avatar from './Avatar.svelte';
  import type { IssueSource } from '../model/issue-sync';
  import { typeIcon } from '../model/type-icon';
  import { DEFAULT_AGING, urgencyOf, urgencyTags, urgencyTitle, type Aging } from '../model/urgency';
  import { clampColumnWidth, COLUMN_WIDTH, type BoardColumn, type BoardTask } from '../model/board.svelte';
  import { groupTasks, type GroupBy } from '../model/grouping';
  type LaneBy = Exclude<GroupBy, 'status'>;
  import { DEFAULT_ARCHIVE_DAYS, isOldDone } from '../model/archive';

  interface Props {
    /** El tablero guarda fechas de vencimiento. */
    withDue?: boolean;
    /** Los días desde los que se tiñe una tarea. */
    aging?: Aging;
    /** Días desde los que una tarea hecha va a la sección colapsada; 0, nunca. */
    archiveDays?: number;
    lanesBy?: LaneBy;
    /** De dónde salen las tareas: con él se piden los avatares. */
    source?: IssueSource;
    tasks: BoardTask[];
    columns: BoardColumn[];
    /** En modo lectura solo se mira: nada se mueve, se añade ni se ensancha. */
    readOnly?: boolean;
    /** Ids de las tareas fuera del filtro. */
    outside: Set<string>;
    /** Datos del proveedor que se ven en la tarjeta: `key`, `type`, `assignee`. */
    fields: string[];
    /** Anchos propios, en píxeles, por columna. */
    widths: Record<string, number>;
    onResizeColumn: (id: string, width: number | null) => void;
    /** Cambia de columna y de posición: delante de `before`, o al final con `null`. */
    onMoveTask: (id: string, status: string, before: string | null) => void;
    onOpenTask: (id: string) => void;
    onAddTask: (status?: string) => void;
    onSelectComments: (id: string) => void;
  }

  let {
    tasks, columns, withDue = false, aging = DEFAULT_AGING, archiveDays = DEFAULT_ARCHIVE_DAYS, lanesBy = 'none', source, readOnly = false, outside, fields, widths, onResizeColumn, onMoveTask, onOpenTask, onAddTask, onSelectComments,
  }: Props = $props();

  // Arrastre con eventos de puntero: el de HTML5 no llega a soltar en el webview (Tauri atiende el
  // soltado nativo, para los archivos)
  /** Píxeles que hay que moverse para que sea un arrastre y no un clic. */
  const DRAG_THRESHOLD = 5;
  let root = $state<HTMLDivElement>();
  let drag = $state<{
    id: string;
    title: string;
    /** Dónde se pulsó, y a qué distancia de la esquina de la tarjeta. */
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    width: number;
    x: number;
    y: number;
    moving: boolean;
    /** Dónde caería: la columna y la tarjeta que quedaría debajo (`null`, al final). */
    over: { column: string; before: string | null } | null;
    /** La calle de la tarjeta: solo se suelta en columnas de la misma. */
    lane: string;
  } | null>(null);

  /** Columna que se está ensanchando: el archivo se escribe una sola vez, al soltar. */
  let resize = $state<{ id: string; startX: number; startWidth: number; width: number; moved: boolean } | null>(null);

  const columnWidth = (handle: EventTarget | null) => (handle as HTMLElement).parentElement!.offsetWidth;
  const daysInState = (iso?: string): number | undefined => {
    if (!iso) return undefined;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return undefined;
    const days = Math.floor((Date.now() - ms) / 86_400_000);
    return days >= 0 ? days : undefined;
  };

  function startResize(e: PointerEvent, id: string) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.focus({ preventScroll: true });
    handle.setPointerCapture(e.pointerId);
    const width = columnWidth(handle);
    resize = { id, startX: e.clientX, startWidth: width, width, moved: false };
  }

  function moveResize(e: PointerEvent) {
    if (!resize) return;
    resize.moved ||= e.clientX !== resize.startX;
    resize.width = clampColumnWidth(resize.startWidth + e.clientX - resize.startX);
  }

  function endResize() {
    if (resize?.moved) onResizeColumn(resize.id, resize.width);
    resize = null;
  }

  /** ← / → cambian el ancho; Enter vuelve al normal. */
  function onResizerKey(e: KeyboardEvent, id: string) {
    if (e.key === 'Enter') onResizeColumn(id, null);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const step = e.key === 'ArrowRight' ? 20 : -20;
      onResizeColumn(id, clampColumnWidth(columnWidth(e.currentTarget) + step));
    } else return;
    e.preventDefault();
  }

  function columnAt(x: number, y: number): HTMLElement | null {
    const col = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-column]');
    // Con la vista dividida puede haber otro tablero al lado
    return col && root?.contains(col) ? col : null;
  }

  /** La primera tarjeta, sin contar la arrastrada, cuyo centro queda por debajo del puntero. */
  function cardBelow(col: HTMLElement, y: number, dragged: string): string | null {
    const card = [...col.querySelectorAll<HTMLElement>('[data-task]')].find((card) => {
      const box = card.getBoundingClientRect();
      return card.dataset.task !== dragged && y < box.top + box.height / 2;
    });
    return card?.dataset.task ?? null;
  }

  function startDrag(e: PointerEvent, task: BoardTask) {
    if (readOnly || e.button !== 0 || (e.target as HTMLElement).closest('button, a')) return;
    const card = e.currentTarget as HTMLElement;
    const box = card.getBoundingClientRect();
    // Sin esto, al arrastrar se selecciona el texto por donde pasa el puntero
    e.preventDefault();
    card.focus({ preventScroll: true });
    card.setPointerCapture(e.pointerId);
    drag = {
      id: task.id,
      title: task.title,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - box.left,
      offsetY: e.clientY - box.top,
      width: box.width,
      x: e.clientX,
      y: e.clientY,
      moving: false,
      over: null,
      lane: laneOf.get(task.id) ?? '',
    };
  }

  function moveDrag(e: PointerEvent) {
    if (!drag) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.moving ||= Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > DRAG_THRESHOLD;
    if (!drag.moving || !root) return;
    const col = columnAt(e.clientX, e.clientY);
    // Cerca de un borde, se desplaza para llegar a las tarjetas y columnas que no se ven
    const list = col?.querySelector<HTMLElement>('.col-cards');
    if (list) {
      const { top, bottom } = list.getBoundingClientRect();
      if (e.clientY > bottom - 30) list.scrollTop += 12;
      else if (e.clientY < top + 30) list.scrollTop -= 12;
    }
    drag.over = col && col.dataset.lane === drag.lane ? { column: col.dataset.column!, before: cardBelow(col, e.clientY, drag.id) } : null;
    const box = root.getBoundingClientRect();
    if (e.clientX > box.right - 40) root.scrollLeft += 16;
    else if (e.clientX < box.left + 40) root.scrollLeft -= 16;
  }

  function endDrag() {
    if (drag?.moving && drag.over) onMoveTask(drag.id, drag.over.column, drag.over.before);
    drag = null;
  }

  /** Enter abre el detalle; Shift+flechas mueven la tarjeta enfocada. */
  async function onCardKey(e: KeyboardEvent, task: BoardTask) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.target !== e.currentTarget) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      return onOpenTask(task.id);
    }
    if (readOnly || !e.shiftKey || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const step = e.key === 'ArrowRight' ? 1 : -1;
      const next = columns[columns.findIndex((c) => c.id === task.status) + step];
      if (!next) return;
      onMoveTask(task.id, next.id, null);
    } else {
      const column = tasks.filter((t) => t.status === task.status);
      const i = column.findIndex((t) => t.id === task.id);
      const up = e.key === 'ArrowUp';
      if (up ? i === 0 : i === column.length - 1) return;
      onMoveTask(task.id, task.status, (up ? column[i - 1] : column[i + 2])?.id ?? null);
    }
    // Al moverse, la tarjeta pierde el foco: lo recupera
    await tick();
    root?.querySelector<HTMLElement>(`[data-task="${CSS.escape(task.id)}"]`)?.focus();
  }

  function openOnDoubleClick(e: MouseEvent, id: string) {
    if (!(e.target as HTMLElement).closest('button, a')) onOpenTask(id);
  }

  /** Columnas con la sección de antiguas desplegada. */
  let openOld = $state<Set<string>>(new Set());
  function toggleOld(id: string) {
    const next = new Set(openOld);
    if (!next.delete(id)) next.add(id);
    openOld = next;
  }

  let copied = $state<string | null>(null);
  async function copyText(key: string, list: BoardTask[]) {
    if (!list.length) return;
    await writeRichClipboard({ html: tasksHtml(list), text: tasksText(list) });
    copied = key;
    setTimeout(() => copied === key && (copied = null), 1200);
  }

  /** Tareas vistas sin terminar: al pasarlas a «Hecho» siguen a la vista aunque su fecha sea antigua. */
  const seenOpen = new Set<string>();
  $effect.pre(() => {
    for (const task of tasks) if (task.status !== 'done') seenOpen.add(task.id);
  });

  const leaf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

  // Calles: una fila de columnas por valor del campo. La tarjeta solo cae en columnas de su calle
  let lanes = $derived(
    groupTasks(tasks, lanesBy, {
      unassigned: t('board.group.unassigned'),
      noType: t('board.group.noType'),
      noPriority: t('board.group.noPriority'),
      column: (id) => id,
    }),
  );
  let laneOf = $derived(new Map(lanes.flatMap((group) => group.tasks.map((task) => [task.id, group.key] as const))));
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (drag = resize = null)} />

{#snippet card(task: BoardTask)}
    {@const showIteration = fields.includes('iteration') && task.iteration}
    {@const showArea = fields.includes('area') && task.area}
    {@const showParent = fields.includes('parent') && task.parent}
    {@const showDue = fields.includes('dueDate') && task.dueDate}
    {@const inState = task.status !== 'done' ? daysInState(task.stateChangedAt) : undefined}
    {@const urgency = urgencyOf(task, withDue, aging)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="card"
      class:aging={urgency?.age}
      class:due-alert={urgency?.due === 'overdue' || urgency?.due === 'none' || urgency?.noStart}
      style:--age={urgency?.age ? `${Math.round(urgency.age * 30)}%` : null}
      title={urgencyTitle(urgency)}
      class:dragging={drag?.moving && drag.id === task.id}
      class:drop-before={drag?.moving && drag.over?.before === task.id}
      role="listitem"
      tabindex={0}
      data-task={task.id}
      onpointerdown={(e) => startDrag(e, task)}
      onpointermove={moveDrag}
      onpointerup={endDrag}
      onpointercancel={() => (drag = null)}
      onkeydown={(e) => onCardKey(e, task)}
      ondblclick={(e) => openOnDoubleClick(e, task.id)}
    >
      <div class="card-top">
        <div class="card-top-left">
          {#if task.url}
            <a
              class="card-id card-link"
              href={task.url}
              target="_blank"
              rel="noopener noreferrer"
              title={t('board.openInProvider')}
            >{(fields.includes('key') && task.key) || task.id}</a>
          {:else}
            <span class="card-id">{(fields.includes('key') && task.key) || task.id}</span>
          {/if}
          {#if fields.includes('priority') && task.priority}
            <span
              class="priority-badge"
              class:priority-high={task.priority === '1' || task.priority === '2'}
              title="{t('board.priority')}: {task.priority}"
            >P{task.priority}</span>
          {/if}
          {#if fields.includes('estimate') && task.estimate}
            <span class="estimate-badge" title="{t('board.estimate')}: {task.estimate}">{task.estimate} pt</span>
          {/if}
        </div>
        {#if outside.has(task.id)}<span class="outside-badge">{t('issues.outside')}</span>{/if}
        {#if task.dependsOn !== '-'}
          <span class="dep-badge">↳ {task.dependsOn}</span>
        {/if}
      </div>
      <div class="card-title" data-icon={typeIcon(task.type)}>{task.title}</div>
      {#if urgencyTags(urgency).length}
        <div class="card-tags">{#each urgencyTags(urgency) as tag (tag.label)}<span class="urgency-tag {tag.kind}">{tag.label}</span>{/each}</div>
      {/if}
      {#if (fields.includes('type') && task.type) || (fields.includes('severity') && task.severity)}
        <div class="card-data">
          <div class="card-data-badges">
            {#if fields.includes('type') && task.type}<span class="card-type">{task.type}</span>{/if}
            {#if fields.includes('severity') && task.severity}<span class="card-severity">{task.severity}</span>{/if}
          </div>
        </div>
      {/if}
      {#if showIteration || showArea || showParent || showDue || inState !== undefined}
        <div class="card-meta">
          {#if showIteration}
            <span class="meta-item" title="{t('board.iteration')}: {task.iteration}">{leaf(task.iteration!)}</span>
          {/if}
          {#if showArea}
            <span class="meta-item" title="{t('board.area')}: {task.area}">{leaf(task.area!)}</span>
          {/if}
          {#if showParent}
            <span class="meta-item" title="{t('board.parent')}: {task.parent}">↑ {task.parent}</span>
          {/if}
          {#if showDue}
            <span class="meta-item meta-due" title="{t('board.dueDate')}: {task.dueDate}">
              <Calendar size={10} />
              <span>{task.dueDate}</span>
            </span>
          {/if}
          {#if inState !== undefined}
            <span class="meta-item" title={t('board.daysInState', { days: inState })}>{inState}d</span>
          {/if}
        </div>
      {/if}
      {#if fields.includes('tags') && task.tags?.length}
        <div class="card-tags">
          {#each task.tags as tag (tag)}
            <span class="tag-chip">{tag}</span>
          {/each}
        </div>
      {/if}
      <div class="progress-bar">
        <div class="progress-fill" style="width: {task.progress}%"></div>
      </div>
      <div class="card-footer">
        <span class="dates">{task.start} · {task.duration}d</span>
        <div class="card-people">
          <button
            type="button"
            class="comment-btn"
            title={copied === task.id ? t('board.copy.done') : t('board.copy.card')}
            aria-label={t('board.copy.card')}
            onclick={() => copyText(task.id, [task])}
          >
            <Copy size={12} />
          </button>
          <button type="button" class="comment-btn" onclick={() => onSelectComments(task.id)}>
            <MessageSquare size={12} />
            <span>{task.comments.length}</span>
          </button>
          {#if fields.includes('assignee') && task.assignee}
            <span class="card-assignee" title="{t('board.assignee')}: {task.assignee}">
              <Avatar name={task.assignee} url={task.assigneeAvatar} {source} />
              <span class="sr-only">{task.assignee}</span>
            </span>
          {/if}
        </div>
      </div>
    </div>
{/snippet}

{#snippet lane(laneTasks: BoardTask[], laneKey: string, laneLabel: string | null)}
  <div class="lane">
    {#if laneLabel !== null}
      <div class="lane-title">{laneLabel} <span class="col-count">{laneTasks.length}</span></div>
    {/if}
    <div class="lane-cols">
  {#each columns as col (col.id)}
    {@const colTasks = laneTasks.filter((t) => t.status === col.id)}
    {@const oldTasks = col.id === 'done' ? colTasks.filter((t) => isOldDone(t, archiveDays) && !seenOpen.has(t.id)) : []}
    {@const recentTasks = oldTasks.length ? colTasks.filter((t) => !oldTasks.includes(t)) : colTasks}
    {@const oldKey = `${laneKey}|${col.id}`}
    {@const oldOpen = openOld.has(oldKey) || (drag?.moving && drag.over?.column === col.id)}
    {@const dropHere = drag?.moving && drag.over?.column === col.id ? drag.over : null}
    {@const width = resize?.id === col.id ? resize.width : widths[col.id]}
    {@const wipExceeded = col.wipLimit !== undefined && col.wipLimit > 0 && colTasks.length > col.wipLimit}
    <div
      class="kanban-col"
      class:drag-over={dropHere}
      class:resized={width !== undefined}
      style:--col-width={width === undefined ? null : `${width}px`}
      data-column={col.id}
      data-lane={laneKey}
      role="list"
    >
      <div class="col-header">
        <span class="dot" style="background: {col.color}"></span>
        <span class="col-title">{col.label}</span>
        <span class="col-count" class:wip-exceeded={wipExceeded}>
          {colTasks.length}{col.wipLimit ? ` / ${col.wipLimit}` : ''}
        </span>
        <button
          type="button"
          class="comment-btn col-copy"
          title={copied === oldKey ? t('board.copy.done') : t('board.copy.column')}
          aria-label={t('board.copy.column')}
          onclick={() => copyText(oldKey, oldOpen ? colTasks : recentTasks)}
        >
          <Copy size={12} />
        </button>
      </div>

      <div class="col-cards" class:drop-end={dropHere && dropHere.before === null}>
        {#each recentTasks as task (task.id)}
          {@render card(task)}
        {/each}
        {#if oldTasks.length}
          <button type="button" class="old-toggle" aria-expanded={oldOpen} onclick={() => toggleOld(oldKey)}>
            <span class="old-line"></span>
            <span class="old-label">{oldOpen ? '▾' : '▸'} {t('board.archive.old', { count: oldTasks.length, days: archiveDays })}</span>
            <span class="old-line"></span>
          </button>
          {#if oldOpen}
            {#each oldTasks as task (task.id)}
              {@render card(task)}
            {/each}
          {/if}
        {/if}
      </div>

      {#if !readOnly}
        <button type="button" class="add-card-btn" onclick={() => onAddTask(col.id)}>
          <Plus size={13} /> {t('board.addCard')}
        </button>
      {/if}
      {#if !readOnly}
        <!-- Un separador que se puede enfocar es un control (WAI-ARIA «window splitter») -->
        <ResizeHandle
          class="col-resizer"
          style="right: -15px; z-index: 1"
          active={resize?.id === col.id}
          aria-label={t('board.resizeColumn', { column: col.label })}
          aria-valuemin={COLUMN_WIDTH.min}
          aria-valuemax={COLUMN_WIDTH.max}
          aria-valuenow={width}
          title={t('board.resizeColumnHint')}
          tabindex={0}
          onpointerdown={(e) => startResize(e, col.id)}
          onpointermove={moveResize}
          onpointerup={endResize}
          onpointercancel={() => (resize = null)}
          ondblclick={() => onResizeColumn(col.id, null)}
          onkeydown={(e) => onResizerKey(e, col.id)}
        />
      {/if}
    </div>
  {/each}
    </div>
  </div>
{/snippet}

<div class="kanban-wrap">
  <div class="kanban-view" bind:this={root}>
    {#if lanesBy === 'none'}
      {@render lane(tasks, '', null)}
    {:else}
      {#each lanes as group (group.key)}
        {@render lane(group.tasks, group.key, group.label)}
      {/each}
    {/if}
  </div>
</div>

{#if drag?.moving}
  <div
    class="kanban-ghost"
    style="left: {drag.x - drag.offsetX}px; top: {drag.y - drag.offsetY}px; width: {drag.width}px"
  >
    {drag.title}
  </div>
{/if}

<style>
  .kanban-wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .col-copy {
    margin-left: auto;
  }

  .kanban-view {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 16px;
    overflow: auto;
  }

  .lane-title {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
    font-size: 13px;
    font-weight: 600;
  }

  .lane-cols {
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }

  .kanban-col {
    position: relative;
    flex-shrink: 0;
    min-width: 260px;
    max-width: 280px;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 100%;
  }

  .kanban-col.resized {
    width: var(--col-width);
    min-width: var(--col-width);
    max-width: var(--col-width);
  }

  .kanban-col.drag-over {
    border-color: var(--accent);
    background: var(--bg-tertiary);
  }

  .card:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }

  .card.dragging {
    opacity: 0.4;
  }

  /* No estorba al buscar la columna que hay bajo el puntero */
  .kanban-ghost {
    position: fixed;
    z-index: 1000;
    pointer-events: none;
    padding: 10px;
    border: 1px solid var(--accent);
    border-radius: 6px;
    background: var(--bg-primary);
    box-shadow: var(--modal-shadow);
    font-size: 13px;
    color: var(--text-primary);
    transform: rotate(1.5deg);
    /* Deja ver debajo la marca de dónde caerá */
    opacity: 0.75;
  }

  .col-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 4px;
    font-size: 13px;
    font-weight: 600;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }

  .col-title {
    flex: 1;
    color: var(--text-primary);
  }

  .col-count {
    font-size: 11px;
    color: var(--text-muted);
    background: var(--bg-tertiary);
    padding: 1px 6px;
    border-radius: 10px;
  }

  .col-count.wip-exceeded {
    color: #ef4444;
    background: color-mix(in srgb, #ef4444 15%, transparent);
    font-weight: 600;
  }

  .col-cards {
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
    /* Sitio para la marca de destino encima de la primera tarjeta, sin mover nada */
    padding-block: 6px;
    margin-block: -6px;
    /* La barra de scroll va en el margen de la columna, no encima de las tarjetas */
    padding-right: 10px;
    margin-right: -10px;
  }

  .card.drop-before::before {
    content: '';
    position: absolute;
    top: -6px;
    left: 0;
    right: 0;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  .col-cards.drop-end::after {
    content: '';
    flex-shrink: 0;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }

  .card {
    position: relative;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    padding: 10px;
    cursor: grab;
    user-select: none;
    touch-action: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }


  /* Cuanto más antigua y abierta, más roja; vencida o sin vencimiento, borde morado */
  .card.aging {
    background: color-mix(in srgb, #ef4444 var(--age), var(--bg-primary));
  }

  .card.due-alert {
    border-color: #a855f7;
    box-shadow: inset 4px 0 0 #a855f7;
  }

  .card:hover {
    border-color: var(--accent);
  }

  .card-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .card-top-left {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }

  .card-link {
    color: inherit;
    text-decoration: none;
  }

  .card-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .priority-badge,
  .estimate-badge {
    padding: 0 5px;
    border-radius: 4px;
    background: var(--bg-tertiary);
    color: var(--text-secondary);
    font-size: 10px;
    font-weight: 600;
  }

  .priority-badge.priority-high {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
  }

  .card-data {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-secondary);
  }

  .card-data-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .card-type,
  .card-severity {
    padding: 0 5px;
    border-radius: 4px;
    background: var(--bg-tertiary);
  }

  .card-people {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .card-assignee {
    display: inline-flex;
  }

  /* El nombre sigue ahí para lectores de pantalla */
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .card-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    font-size: 10px;
    color: var(--text-muted);
  }

  .meta-item {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .tag-chip {
    font-size: 10px;
    padding: 0 5px;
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
    padding: 0 5px;
    border: 1px dashed var(--warning, #d97706);
    border-radius: 4px;
    color: var(--warning, #d97706);
  }

  .dep-badge {
    background: var(--bg-tertiary);
    padding: 0 5px;
    border-radius: 4px;
  }

  /* Con CSS: el texto del título sigue siendo solo el de la tarea */
  .card-title[data-icon]::before {
    content: attr(data-icon) ' ';
  }

  .card-title {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-primary);
  }

  .progress-bar {
    height: 4px;
    background: var(--bg-tertiary);
    border-radius: 2px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--accent);
  }

  .card-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11px;
    color: var(--text-muted);
  }

  .comment-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    cursor: pointer;
    padding: 2px 4px;
    border-radius: 4px;
  }

  .comment-btn:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .old-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    background: transparent;
    border: none;
    color: var(--text-muted);
    font-size: 11px;
    cursor: pointer;
  }

  .old-toggle:hover {
    color: var(--text-primary);
  }

  .old-line {
    flex: 1;
    height: 1px;
    background: var(--border-primary);
  }

  .add-card-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 6px;
    font-size: 12px;
    background: transparent;
    color: var(--text-secondary);
    border: 1px dashed var(--border-primary);
    border-radius: 6px;
    cursor: pointer;
  }

  .add-card-btn:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }
</style>
