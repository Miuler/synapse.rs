<script lang="ts">
  import { i18n, t } from '@shared/lib/i18n';
  import { DEFAULT_AGING, urgencyOf, urgencyTitle, type Aging } from '../model/urgency';
  import type { BoardTask } from '../model/board.svelte';
  import { addDays, barOf, diffDays, moveBar, resizeBar } from '../model/gantt';

  interface Props {
    tasks: BoardTask[];
    readOnly?: boolean;
    /** El tablero guarda fechas de vencimiento. */
    withDue?: boolean;
    aging?: Aging;
    onUpdateTask: (id: string, patch: Partial<BoardTask>) => void;
    onSelectComments: (id: string) => void;
  }

  let { tasks, readOnly = false, withDue = false, aging = DEFAULT_AGING, onUpdateTask, onSelectComments }: Props = $props();

  /** Ancho de un día según cuánto se quiera ver. */
  const ZOOMS = { day: 36, week: 18, month: 7 } as const;
  let zoom = $state<keyof typeof ZOOMS>('day');
  let dayWidth = $derived(ZOOMS[zoom]);
  const today = new Date().toLocaleDateString('sv-SE');
  let view = $state<HTMLDivElement>();
  const ROW_HEIGHT = 36;

  // Mientras se arrastra, la barra se mueve solo a la vista: se guarda al soltar
  let dragging = $state<{ id: string; startX: number; delta: number; from: string; resize: boolean } | null>(null);

  let bars = $derived(new Map(tasks.map((task) => [task.id, barOf(task)])));

  // Hoy entra siempre en el eje
  let earliest = $derived([...bars.values()].reduce((min, bar) => (bar.start < min ? bar.start : min), today));
  // El eje no se desplaza bajo el puntero al mover la barra más antigua
  let minDate = $derived(dragging?.from ?? earliest);

  let totalDays = $derived(
    [...bars.values()].reduce((max, bar) => Math.max(max, diffDays(minDate, bar.start) + bar.days + 3), Math.max(14, diffDays(minDate, today) + 7)),
  );

  let days = $derived(
    Array.from({ length: totalDays }, (_, i) => {
      const iso = addDays(minDate, i);
      const weekday = new Date(iso).getUTCDay();
      return { iso, weekend: weekday === 0 || weekday === 6, monday: weekday === 1 };
    }),
  );
  /** Cada mes del eje con los días que ocupa. */
  let months = $derived.by(() => {
    const found: { key: string; label: string; days: number }[] = [];
    for (const { iso } of days) {
      const key = iso.slice(0, 7);
      if (found.at(-1)?.key === key) found.at(-1)!.days++;
      else found.push({ key, days: 1, label: new Date(iso).toLocaleDateString(i18n.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }) });
    }
    return found;
  });

  /** Dónde va la barra, en días desde el primero, y cuántos ocupa, contando lo arrastrado. */
  const offset = (id: string) =>
    diffDays(minDate, bars.get(id)!.start) + (dragging?.id === id && !dragging.resize ? dragging.delta : 0);
  const span = (id: string) =>
    Math.max(1, bars.get(id)!.days + (dragging?.id === id && dragging.resize ? dragging.delta : 0));

  function showToday() {
    view?.scrollTo({ left: Math.max(0, (diffDays(minDate, today) - 3) * dayWidth), behavior: 'smooth' });
  }

  function onBarPointerDown(e: PointerEvent, task: BoardTask, resize = false) {
    if (readOnly || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging = { id: task.id, startX: e.clientX, delta: 0, from: minDate, resize };
  }

  function onBarPointerMove(e: PointerEvent) {
    if (dragging) dragging.delta = Math.round((e.clientX - dragging.startX) / dayWidth);
  }

  function onBarPointerUp() {
    const dropped = dragging;
    dragging = null;
    const task = tasks.find((t) => t.id === dropped?.id);
    if (dropped?.delta && task) onUpdateTask(task.id, (dropped.resize ? resizeBar : moveBar)(task, dropped.delta));
  }
</script>

<div class="gantt">
<div class="gantt-tools">
  {#each Object.keys(ZOOMS) as key (key)}
    <button type="button" data-zoom={key} class:active={zoom === key} onclick={() => (zoom = key as keyof typeof ZOOMS)}>
      {t(`board.gantt.${key as keyof typeof ZOOMS}`)}
    </button>
  {/each}
  <button type="button" class="today-btn" onclick={showToday}>{t('board.gantt.today')}</button>
</div>
<div class="gantt-view" bind:this={view}>
  <div class="gantt-sidebar">
    <div class="gantt-header-cell">{t('board.columns.task')}</div>
    {#each tasks as task (task.id)}
      <!-- Doble clic, como en las otras vistas; con el teclado, `detail` es 0 -->
      <button
        type="button"
        class="gantt-row-label"
        onclick={(e) => e.detail !== 1 && onSelectComments(task.id)}
      >
        <span class="task-id">{task.id}</span>
        <span class="task-title">{task.title}</span>
      </button>
    {/each}
  </div>

  <div class="gantt-timeline" style="min-width: {totalDays * dayWidth}px">
    <div class="timeline-header">
      <div class="month-row">
        {#each months as month (month.key)}
          <div class="month-cell" style="width: {month.days * dayWidth}px">{month.label}</div>
        {/each}
      </div>
      <div class="day-row">
        {#each days as day (day.iso)}
          <div class="day-cell" class:weekend={day.weekend} class:today={day.iso === today} class:narrow={zoom === 'month'} style="width: {dayWidth}px">
            {zoom !== 'month' || day.monday ? Number(day.iso.slice(8)) : ''}
          </div>
        {/each}
      </div>
    </div>

    <div class="timeline-body" style="height: {Math.max(tasks.length, 1) * ROW_HEIGHT}px">
      {#each days as day, i (day.iso)}
        {#if day.weekend}<div class="weekend-band" style="left: {i * dayWidth}px; width: {dayWidth}px"></div>{/if}
      {/each}
      <div class="today-line" style="left: {diffDays(minDate, today) * dayWidth + dayWidth / 2}px"></div>

      <svg class="dep-layer" width={totalDays * dayWidth} height={tasks.length * ROW_HEIGHT}>
        {#each tasks as task, idx (task.id)}
          {#if task.dependsOn && task.dependsOn !== '-'}
            {@const depIdx = tasks.findIndex((t) => t.id === task.dependsOn)}
            {#if depIdx !== -1}
              {@const depTask = tasks[depIdx]}
              {@const x1 = (offset(depTask.id) + span(depTask.id)) * dayWidth}
              {@const y1 = depIdx * ROW_HEIGHT + ROW_HEIGHT / 2}
              {@const x2 = offset(task.id) * dayWidth}
              {@const y2 = idx * ROW_HEIGHT + ROW_HEIGHT / 2}
              <path
                d="M {x1} {y1} C {x1 + 16} {y1}, {x2 - 16} {y2}, {x2} {y2}"
                fill="none"
                stroke="var(--text-muted)"
                stroke-width="1.5"
              />
            {/if}
          {/if}
        {/each}
      </svg>

      {#each tasks as task, idx (task.id)}
        {@const left = offset(task.id) * dayWidth}
        {@const width = span(task.id) * dayWidth}
        {@const urgency = urgencyOf(task, withDue, aging)}
        <div
          class="gantt-bar"
          data-task={task.id}
          class:aging={urgency?.age}
          class:due-alert={urgency?.due === 'overdue' || urgency?.due === 'none' || urgency?.noStart}
          title={[task.title, urgencyTitle(urgency)].filter(Boolean).join('\n')}
          style:--age={urgency?.age ? `${Math.round(urgency.age * 60)}%` : null}
          ondblclick={() => onSelectComments(task.id)}
          role="slider"
          tabindex="0"
          aria-label={task.title}
          aria-valuenow={task.progress}
          style="left: {left}px; top: {idx * ROW_HEIGHT + 6}px; width: {width}px;"
          onpointerdown={(e) => onBarPointerDown(e, task)}
          onpointermove={onBarPointerMove}
          onpointerup={onBarPointerUp}
          onpointercancel={() => (dragging = null)}
        >
          <div class="gantt-bar-progress" style="width: {task.progress}%"></div>
          <span class="gantt-bar-label">{task.title}</span>
          {#if !readOnly}
            <!-- Captura el puntero la propia asa: los eventos suben a la barra -->
            <span
              class="resize-handle"
              aria-hidden="true"
              title={t('board.gantt.resize')}
              onpointerdown={(e) => {
                e.stopPropagation();
                onBarPointerDown(e, task, true);
              }}
            ></span>
          {/if}
        </div>
      {/each}
    </div>
  </div>
</div>
</div>

<style>
  .gantt {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .gantt-tools {
    display: flex;
    gap: 4px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border-primary);
  }

  .gantt-tools button {
    padding: 2px 10px;
    font-size: 12px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .gantt-tools button.active {
    border-color: var(--accent);
    color: var(--text-primary);
  }

  .today-btn {
    margin-left: auto;
  }

  .gantt-view {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: auto;
    font-size: 12px;
  }

  .gantt-sidebar {
    min-width: 200px;
    max-width: 220px;
    border-right: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    position: sticky;
    left: 0;
    z-index: 3;
  }

  .gantt-header-cell {
    height: 44px;
    display: flex;
    align-items: center;
    padding: 0 10px;
    font-weight: 600;
    border-bottom: 1px solid var(--border-primary);
    color: var(--text-secondary);
  }

  .gantt-row-label {
    height: 36px;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border: none;
    border-bottom: 1px solid var(--border-secondary);
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    text-align: left;
  }

  .gantt-row-label:hover {
    background: var(--bg-tertiary);
  }

  .task-id {
    color: var(--text-muted);
    font-size: 11px;
  }

  .task-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .gantt-timeline {
    flex: 1;
    position: relative;
  }

  .month-row,
  .day-row {
    display: flex;
    height: 22px;
  }

  .month-cell {
    flex-shrink: 0;
    overflow: hidden;
    white-space: nowrap;
    padding-left: 4px;
    line-height: 22px;
    font-weight: 600;
    font-size: 11px;
    color: var(--text-secondary);
    border-right: 1px solid var(--border-primary);
  }

  .day-cell.weekend,
  .weekend-band {
    background: color-mix(in srgb, var(--text-muted) 12%, transparent);
  }

  .day-cell.today {
    background: var(--accent);
    color: white;
  }

  .day-cell.narrow {
    justify-content: flex-start;
    font-size: 9px;
    border-right: none;
    white-space: nowrap;
  }

  .weekend-band,
  .today-line {
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
  }

  .today-line {
    width: 2px;
    background: var(--accent);
    opacity: 0.7;
  }

  .timeline-header {
    height: 44px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
  }

  .day-cell {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border-right: 1px solid var(--border-secondary);
    color: var(--text-muted);
    font-size: 11px;
  }

  .timeline-body {
    position: relative;
  }

  .dep-layer {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
  }

  .gantt-bar {
    position: absolute;
    height: 24px;
    background: var(--bg-tertiary);
    border: 1px solid var(--accent);
    border-radius: 5px;
    cursor: grab;
    overflow: hidden;
    display: flex;
    align-items: center;
    padding: 0 6px;
    user-select: none;
  }

  .gantt-bar.aging {
    background: color-mix(in srgb, #ef4444 var(--age), var(--bg-tertiary));
  }

  .gantt-bar.due-alert {
    border-color: #a855f7;
    box-shadow: inset 4px 0 0 #a855f7;
  }

  .resize-handle {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 7px;
    z-index: 2;
    cursor: ew-resize;
    border-right: 3px solid var(--accent);
  }

  .gantt-bar-progress {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: var(--accent);
    opacity: 0.25;
    pointer-events: none;
  }

  .gantt-bar-label {
    position: relative;
    z-index: 1;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
  }
</style>
