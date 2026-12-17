<script lang="ts">
  import { t } from '@shared/lib/i18n';
  import type { BoardTask } from '../model/board.svelte';
  import { addDays, barOf, diffDays, moveBar } from '../model/gantt';

  interface Props {
    tasks: BoardTask[];
    readOnly?: boolean;
    onUpdateTask: (id: string, patch: Partial<BoardTask>) => void;
    onSelectComments: (id: string) => void;
  }

  let { tasks, readOnly = false, onUpdateTask, onSelectComments }: Props = $props();

  const DAY_WIDTH = 36;
  const ROW_HEIGHT = 36;

  // Mientras se arrastra, la barra se mueve solo a la vista: se guarda al soltar
  let dragging = $state<{ id: string; startX: number; delta: number; from: string } | null>(null);

  let bars = $derived(new Map(tasks.map((task) => [task.id, barOf(task)])));

  let earliest = $derived(
    [...bars.values()].reduce((min, bar) => (bar.start < min ? bar.start : min), bars.values().next().value?.start ?? new Date().toLocaleDateString('sv-SE')),
  );
  // El eje no se desplaza bajo el puntero al mover la barra más antigua
  let minDate = $derived(dragging?.from ?? earliest);

  let totalDays = $derived(
    [...bars.values()].reduce((max, bar) => Math.max(max, diffDays(minDate, bar.start) + bar.days + 3), 14),
  );

  let days = $derived(Array.from({ length: totalDays }, (_, i) => addDays(minDate, i)));

  /** Dónde va la barra, en días desde el primero, contando lo arrastrado. */
  const offset = (id: string) => diffDays(minDate, bars.get(id)!.start) + (dragging?.id === id ? dragging.delta : 0);

  function onBarPointerDown(e: PointerEvent, task: BoardTask) {
    if (readOnly || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging = { id: task.id, startX: e.clientX, delta: 0, from: minDate };
  }

  function onBarPointerMove(e: PointerEvent) {
    if (dragging) dragging.delta = Math.round((e.clientX - dragging.startX) / DAY_WIDTH);
  }

  function onBarPointerUp() {
    const dropped = dragging;
    dragging = null;
    const task = tasks.find((t) => t.id === dropped?.id);
    if (dropped?.delta && task) onUpdateTask(task.id, moveBar(task, dropped.delta));
  }
</script>

<div class="gantt-view">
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

  <div class="gantt-timeline" style="min-width: {totalDays * DAY_WIDTH}px">
    <div class="timeline-header">
      {#each days as day (day)}
        <div class="day-cell" style="width: {DAY_WIDTH}px">{day.slice(5)}</div>
      {/each}
    </div>

    <div class="timeline-body" style="height: {Math.max(tasks.length, 1) * ROW_HEIGHT}px">
      <svg class="dep-layer" width={totalDays * DAY_WIDTH} height={tasks.length * ROW_HEIGHT}>
        {#each tasks as task, idx (task.id)}
          {#if task.dependsOn && task.dependsOn !== '-'}
            {@const depIdx = tasks.findIndex((t) => t.id === task.dependsOn)}
            {#if depIdx !== -1}
              {@const depTask = tasks[depIdx]}
              {@const x1 = (offset(depTask.id) + bars.get(depTask.id)!.days) * DAY_WIDTH}
              {@const y1 = depIdx * ROW_HEIGHT + ROW_HEIGHT / 2}
              {@const x2 = offset(task.id) * DAY_WIDTH}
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
        {@const left = offset(task.id) * DAY_WIDTH}
        {@const width = bars.get(task.id)!.days * DAY_WIDTH}
        <div
          class="gantt-bar"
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
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .gantt-view {
    display: flex;
    height: 100%;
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
    height: 32px;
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

  .timeline-header {
    display: flex;
    height: 32px;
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
