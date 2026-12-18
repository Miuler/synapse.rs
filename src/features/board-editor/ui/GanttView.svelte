<script lang="ts">
  import { i18n, t } from '@shared/lib/i18n';
  import { appSettings } from '@entities/settings';
  import { DEFAULT_AGING, urgencyOf, urgencyTitle, type Aging } from '../model/urgency';
  import type { BoardTask } from '../model/board.svelte';
  import { addDays, colOf, diffDays, isOff, moveBar, resizeBar, type GanttCalendar } from '../model/gantt';
  import { formatDeps, parseDeps, wouldCycle, type DepType } from '../model/deps';
  import { isOldDone, DEFAULT_ARCHIVE_DAYS } from '../model/archive';
  import { buildRows, criticalPath, isMilestone, normalizeParents, rollupSpan, withoutClosedFamilies, snapshotBaseline, spanOf, type Baseline, type GroupBy } from '../model/schedule';
  import GanttCalendarSettings from './GanttCalendarSettings.svelte';

  interface Props {
    tasks: BoardTask[];
    /** Cómo se agrupan las filas; se elige en la barra del tablero, a la izquierda de las vistas. */
    groupBy?: GroupBy;
    /** Días desde los que una hecha se considera antigua (los mismos del Kanban); 0, nunca. */
    archiveDays?: number;
    readOnly?: boolean;
    /** El tablero guarda fechas de vencimiento. */
    withDue?: boolean;
    aging?: Aging;
    columns?: { id: string; label: string }[];
    /** Oculta fines de semana y feriados en el eje; lo guarda el tablero. */
    hideWeekends?: boolean;
    onHideWeekendsChange?: (hideWeekends: boolean) => void;
    baseline?: Baseline;
    onBaselineChange?: (baseline: Baseline | null) => void;
    /** Único camino de escritura: cambios por tarea. Quien guarda aplica la cascada y el deshacer. */
    onEdit: (edits: Map<string, Partial<BoardTask>>) => void;
    onOpenTask: (id: string) => void;
    /** Doble clic en un hueco vacío del eje: una tarea nueva que empieza ese día. */
    onCreateAt?: (start: string) => void;
    /** Mueve `id` justo antes de `beforeId` en el orden del tablero. */
    onReorder?: (id: string, beforeId: string) => void;
    onUndo?: () => void;
    onRedo?: () => void;
    canUndo?: boolean;
    canRedo?: boolean;
  }

  let {
    tasks: allTasks,
    groupBy = 'none',
    archiveDays = DEFAULT_ARCHIVE_DAYS,
    readOnly = false,
    withDue = false,
    aging = DEFAULT_AGING,
    columns = [],
    hideWeekends = false,
    onHideWeekendsChange,
    baseline,
    onBaselineChange,
    onEdit,
    onOpenTask,
    onCreateAt,
    onReorder,
    onUndo,
    onRedo,
    canUndo = false,
    canRedo = false,
  }: Props = $props();

  /** Ancho de un día según cuánto se quiera ver. */
  const ZOOMS = { day: 36, week: 18, month: 7 } as const;
  const ROW_HEIGHT = 36;
  const SIDEBAR_WIDTH = 220;
  const HEADER_HEIGHT = 44;
  let zoom = $state<keyof typeof ZOOMS>('day');
  let dayWidth = $derived(ZOOMS[zoom]);

  let collapsed = $state(new Set<string>());
  let showCritical = $state(false);
  const today = new Date().toLocaleDateString('sv-SE');
  let view = $state<HTMLDivElement>();
  let root = $state<HTMLDivElement>();
  let body = $state<HTMLDivElement>();

  let cal: GanttCalendar = $derived({ hideWeekends, holidays: appSettings.ganttHolidays });
  /** Las hechas hace tiempo se esconden (familias enteras); el botón las vuelve a mostrar. */
  let hideOld = $state(true);
  let linked = $derived(normalizeParents(allTasks));
  let oldCount = $derived(linked.length - withoutClosedFamilies(linked, (task) => isOldDone(task, archiveDays)).length);
  let tasks = $derived(hideOld ? withoutClosedFamilies(linked, (task) => isOldDone(task, archiveDays)) : linked);
  let byId = $derived(new Map(tasks.map((task) => [task.id, task])));
  let parents = $derived(new Set(tasks.flatMap((task) => (task.parent && task.parent !== task.id ? [task.parent] : []))));
  let timing = $derived(criticalPath(tasks, cal));

  /** Lo que se dibuja: los resúmenes abarcan a sus hijas; el resto, sus propias fechas. */
  let spans = $derived(
    new Map(
      tasks.map((task) => {
        const rolled = parents.has(task.id) ? rollupSpan(task.id, byId, cal) : null;
        return [task.id, rolled ?? spanOf(task, cal)];
      }),
    ),
  );

  // Mientras se arrastra, el eje no se desplaza bajo el puntero: se guarda el primer día
  type Drag = {
    kind: 'move' | 'resize' | 'progress' | 'link' | 'reorder';
    id: string;
    startX: number;
    startY: number;
    delta: number;
    from: string;
    /** Progreso: el borde de la barra en pantalla, para convertir el puntero en porcentaje. */
    left: number;
    width: number;
    progress: number;
    /** Enlace y reordenar: lo que hay bajo el puntero al soltar. */
    pointerX: number;
    pointerY: number;
    moved: boolean;
  };
  let drag = $state<Drag | null>(null);

  let baselineStarts = $derived(Object.values(baseline ?? {}).map(([start, finish]) => ({ start, finish })));
  let earliest = $derived(
    [...spans.values(), ...baselineStarts].reduce((min: string, span) => (span.start < min ? span.start : min), today),
  );
  /** Ancho visible del calendario. */
  let viewWidth = $state(0);
  let minDate = $derived(drag?.from ?? earliest);
  let totalDays = $derived(
    [...spans.values(), ...baselineStarts].reduce(
      (max, span) => Math.max(max, diffDays(minDate, span.finish) + 4),
      // Hoy tiene que poder quedar a la izquierda de la pantalla: sin días de sobra a su derecha no hay por dónde desplazar
      Math.max(14, diffDays(minDate, today) + 7, diffDays(minDate, today) + Math.ceil(viewWidth / dayWidth)),
    ),
  );

  /** Los días que se ven (sin los ocultos) y la columna de cada fecha; una oculta cae en la visible siguiente. */
  let axis = $derived.by(() => {
    const index = new Map<string, number>();
    const visible: { iso: string; weekend: boolean; holiday: boolean; monday: boolean }[] = [];
    for (let i = 0; i < totalDays; i++) {
      const iso = addDays(minDate, i);
      const weekday = new Date(iso).getUTCDay();
      index.set(iso, visible.length);
      if (isOff(iso, cal)) continue;
      visible.push({ iso, weekend: weekday === 0 || weekday === 6, holiday: cal.holidays.includes(iso), monday: weekday === 1 });
    }
    return { days: visible, index };
  });
  let days = $derived(axis.days);
  let cols = $derived(days.length);
  const colAt = (iso: string) => axis.index.get(iso) ?? colOf(iso, minDate, cal);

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

  const labelOf = (key: string) => (groupBy === 'status' ? (columns.find((c) => c.id === key)?.label ?? key) : key);
  let rows = $derived(buildRows(tasks, groupBy, collapsed, labelOf));
  let rowIndex = $derived(new Map(rows.flatMap((row, i) => (row.kind === 'task' ? [[row.task.id, i] as const] : []))));

  /** Columna y ancho de una barra, contando lo que se está arrastrando. */
  function geom(id: string) {
    const task = byId.get(id)!;
    const span = spans.get(id)!;
    let start = colAt(span.start);
    let width = isMilestone(task) ? 1 : Math.max(1, colAt(addDays(span.finish, 1)) - start);
    if (drag?.id === id) {
      if (drag.kind === 'move') start += drag.delta;
      if (drag.kind === 'resize' && !isMilestone(task)) width = Math.max(1, width + drag.delta);
    }
    return { start, width };
  }

  /** Lo que se puede tocar con el ratón: un resumen se deduce de sus hijas. */
  const movable = (task: BoardTask) => !readOnly && !parents.has(task.id);

  const todayLeft = () => Math.max(0, (colAt(today) - 3) * dayWidth);
  function showToday() {
    view?.scrollTo({ left: todayLeft(), behavior: 'smooth' });
  }
  /** Sin animación y sin `behavior`: WebKitGTK no acepta el valor `instant` y lanza un error. */
  function jumpToToday() {
    if (view) view.scrollLeft = todayLeft();
  }

  $effect(() => {
    const el = view;
    if (!el) return;
    const measure = () => (viewWidth = el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });

  // Al abrir, el calendario empieza en hoy y no en la tarea más antigua. El panel puede no tener aún su tamaño
  // (al volver de otra vista), y entonces el desplazamiento se queda en 0: se repite mientras el área cambia de
  // tamaño, hasta que el usuario la toca o pasa un momento.
  let opened = false;
  $effect(() => {
    const el = view;
    if (!el || opened) return;
    opened = true;
    let settled = false;
    const stop = () => {
      settled = true;
      observer.disconnect();
      for (const type of ['wheel', 'pointerdown', 'keydown'] as const) el.removeEventListener(type, stop);
    };
    const observer = new ResizeObserver(() => !settled && jumpToToday());
    observer.observe(el);
    for (const type of ['wheel', 'pointerdown', 'keydown'] as const) el.addEventListener(type, stop, { passive: true });
    requestAnimationFrame(() => !settled && jumpToToday());
    // El ancho del eje crece cuando se mide el panel: se repite un par de veces más
    const retries = [60, 200, 500].map((ms) => setTimeout(() => !settled && jumpToToday(), ms));
    const timer = setTimeout(stop, 1500);
    return () => {
      retries.forEach(clearTimeout);
      clearTimeout(timer);
      stop();
    };
  });

  function toggleCollapsed(key: string) {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    collapsed = next;
  }

  function startDrag(e: PointerEvent, kind: Drag['kind'], id: string, left = 0, width = 0) {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { kind, id, startX: e.clientX, startY: e.clientY, delta: 0, from: minDate, left, width, progress: byId.get(id)?.progress ?? 0, pointerX: e.clientX, pointerY: e.clientY, moved: false };
  }

  function onBarPointerDown(e: PointerEvent, task: BoardTask, resize = false) {
    if (!movable(task) || (resize && isMilestone(task))) return;
    startDrag(e, resize ? 'resize' : 'move', task.id);
  }

  // Arrastrar sobre una zona vacía desplaza el diagrama (horizontal y vertical).
  let pan: { x: number; y: number; left: number; top: number } | null = null;

  function onPanDown(e: PointerEvent) {
    if (e.button !== 0 || !view || drag) return;
    const el = e.target as Element;
    if (el.closest('.gantt-bar, .gantt-row-label, .gantt-group-label, button, input, select, a, .progress-handle, .link-handle')) return;
    const r = view.getBoundingClientRect();
    if (e.clientX - r.left >= view.clientWidth || e.clientY - r.top >= view.clientHeight) return; // barras de scroll
    pan = { x: e.clientX, y: e.clientY, left: view.scrollLeft, top: view.scrollTop };
    view.classList.add('panning');
  }

  function onPanMove(e: PointerEvent) {
    if (!pan || !view) return;
    view.scrollLeft = pan.left - (e.clientX - pan.x);
    view.scrollTop = pan.top - (e.clientY - pan.y);
  }

  function endPan() {
    pan = null;
    view?.classList.remove('panning');
  }

  function onPointerMove(e: PointerEvent) {
    onPanMove(e);
    if (!drag) return;
    drag.pointerX = e.clientX;
    drag.pointerY = e.clientY;
    if (Math.abs(e.clientX - drag.startX) > 3 || Math.abs(e.clientY - drag.startY) > 3) drag.moved = true;
    if (drag.kind === 'move' || drag.kind === 'resize') drag.delta = Math.round((e.clientX - drag.startX) / dayWidth);
    if (drag.kind === 'progress' && drag.width) {
      const pct = Math.round(((e.clientX - drag.left) / drag.width) * 100);
      drag.progress = Math.min(100, Math.max(0, pct));
    }
  }

  function onPointerUp() {
    const dropped = drag;
    drag = null;
    if (!dropped) return;
    const task = byId.get(dropped.id);
    if (!task) return;
    if (dropped.kind === 'move' || dropped.kind === 'resize') {
        if (!dropped.delta) return;
      const patch = dropped.kind === 'resize' ? resizeBar(task, dropped.delta, cal) : moveBar(task, dropped.delta, cal);
      if (Object.keys(patch).length) onEdit(new Map([[task.id, patch]]));
    } else if (dropped.kind === 'progress') {
      if (dropped.progress !== task.progress) onEdit(new Map([[task.id, { progress: dropped.progress }]]));
    } else if (dropped.kind === 'link') {
      // Lo soltado sobre otra barra pasa a ser su predecesora
      const target = document.elementFromPoint(dropped.pointerX, dropped.pointerY)?.closest<HTMLElement>('[data-task]')?.dataset.task;
      if (!target || target === task.id || wouldCycle(tasks, task.id, target)) return;
      const deps = parseDeps(task.dependsOn);
      if (deps.some((dep) => dep.id === target)) return;
      onEdit(new Map([[task.id, { dependsOn: formatDeps([...deps, { id: target, type: 'FS', lag: 0 }]) }]]));
    } else if (dropped.kind === 'reorder' && dropped.moved && onReorder) {
      const over = document.elementFromPoint(dropped.pointerX, dropped.pointerY)?.closest<HTMLElement>('[data-row-task]')?.dataset.rowTask;
      if (!over || over === task.id) return;
      // Solo dentro del mismo grupo: en otro, la fila no cambia de sitio
      const group = (t: BoardTask) => (groupBy === 'none' ? '' : groupBy === 'assignee' ? (t.assignee ?? '') : t.status);
      const other = byId.get(over);
      if (other && group(other) === group(task)) onReorder(task.id, over);
    }
  }

  function onLinkPointerDown(e: PointerEvent, task: BoardTask) {
    if (readOnly) return;
    e.stopPropagation();
    startDrag(e, 'link', task.id);
  }

  function onProgressPointerDown(e: PointerEvent, task: BoardTask) {
    if (readOnly) return;
    e.stopPropagation();
    const bar = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect();
    startDrag(e, 'progress', task.id, bar.left, bar.width);
  }

  function onRowPointerDown(e: PointerEvent, task: BoardTask) {
    if (readOnly || !onReorder || e.button !== 0) return;
    startDrag(e, 'reorder', task.id);
  }

  /** Teclado sobre una barra: flechas la mueven o la alargan; Enter abre la tarea. */
  function onBarKey(e: KeyboardEvent, task: BoardTask) {
    if (e.key === 'Enter') return onOpenTask(task.id);
    if (!movable(task) || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const patch = e.shiftKey ? (isMilestone(task) ? {} : resizeBar(task, step, cal)) : moveBar(task, step, cal);
    if (Object.keys(patch).length) onEdit(new Map([[task.id, patch]]));
  }

  function onRootKey(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      onUndo?.();
    } else if ((key === 'z' && e.shiftKey) || key === 'y') {
      e.preventDefault();
      onRedo?.();
    }
  }

  /** Doble clic en un hueco de una fila: una tarea nueva que empieza ese día. */
  function onBandDoubleClick(e: MouseEvent) {
    if (readOnly || !onCreateAt) return;
    const col = Math.floor(e.offsetX / dayWidth);
    const iso = days[col]?.iso;
    if (iso) onCreateAt(iso);
  }

  /** Fechas en texto, para el tooltip y la exportación. */
  const dates = (id: string) => {
    const span = spans.get(id)!;
    return span.start === span.finish ? span.start : `${span.start} → ${span.finish}`;
  };

  // Dependencias: de dónde sale y dónde entra cada tipo
  function depPath(pred: string, succ: string, type: DepType): string | null {
    const [p, s] = [rowIndex.get(pred), rowIndex.get(succ)];
    if (p === undefined || s === undefined) return null;
    const pg = geom(pred);
    const sg = geom(succ);
    const x1 = (type === 'FS' || type === 'FF' ? pg.start + pg.width : pg.start) * dayWidth;
    const x2 = (type === 'FF' || type === 'SF' ? sg.start + sg.width : sg.start) * dayWidth;
    const y1 = p * ROW_HEIGHT + ROW_HEIGHT / 2;
    const y2 = s * ROW_HEIGHT + ROW_HEIGHT / 2;
    return `M ${x1} ${y1} C ${x1 + 16} ${y1}, ${x2 - 16} ${y2}, ${x2} ${y2}`;
  }

  let dependencies = $derived(
    tasks.flatMap((task) =>
      parseDeps(task.dependsOn)
        .filter((dep) => byId.has(dep.id))
        .map((dep) => ({ key: `${dep.id}>${task.id}`, pred: dep.id, succ: task.id, type: dep.type, critical: showCritical && !!timing.get(dep.id)?.critical && !!timing.get(task.id)?.critical })),
    ),
  );

  /** Línea de lo que se está enlazando, desde la barra hasta el puntero. */
  let linkLine = $derived.by(() => {
    if (drag?.kind !== 'link' || !body) return null;
    const rect = body.getBoundingClientRect();
    const sg = geom(drag.id);
    const row = rowIndex.get(drag.id);
    if (row === undefined) return null;
    const x1 = sg.start * dayWidth;
    const y1 = row * ROW_HEIGHT + ROW_HEIGHT / 2;
    return { x1, y1, x2: drag.pointerX - rect.left, y2: drag.pointerY - rect.top };
  });

  /** Lo que el puntero pide para una barra en el progreso que se está cambiando. */
  const progressOf = (task: BoardTask) => (drag?.kind === 'progress' && drag.id === task.id ? drag.progress : task.progress);

  // Exportar a PNG: el mismo eje y las mismas barras, dibujados en un SVG sencillo
  const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function svgOfGantt(): string {
    const width = SIDEBAR_WIDTH + cols * dayWidth;
    const height = HEADER_HEIGHT + Math.max(rows.length, 1) * ROW_HEIGHT;
    const out: string[] = [`<rect width="100%" height="100%" fill="#ffffff"/>`];
    days.forEach((day, i) => {
      out.push(`<text x="${SIDEBAR_WIDTH + i * dayWidth + dayWidth / 2}" y="30" font-size="11" text-anchor="middle" fill="#555">${Number(day.iso.slice(8))}</text>`);
    });
    rows.forEach((row, r) => {
      const y = HEADER_HEIGHT + r * ROW_HEIGHT;
      if (row.kind === 'group') {
        out.push(`<rect x="0" y="${y}" width="${width}" height="${ROW_HEIGHT}" fill="#f3f4f6"/>`);
        out.push(`<text x="10" y="${y + 22}" font-size="12" font-weight="600" fill="#222">${escape(`${row.label} (${row.count})`)}</text>`);
        return;
      }
      out.push(`<text x="${10 + row.depth * 12}" y="${y + 22}" font-size="12" fill="#222">${escape(`${row.task.id} ${row.task.title}`)}</text>`);
      const g = geom(row.task.id);
      const x = SIDEBAR_WIDTH + g.start * dayWidth;
      if (isMilestone(row.task)) {
        const cx = x + dayWidth / 2;
        const cy = y + ROW_HEIGHT / 2;
        out.push(`<polygon points="${cx},${cy - 8} ${cx + 8},${cy} ${cx},${cy + 8} ${cx - 8},${cy}" fill="#7c3aed"/>`);
      } else {
        out.push(`<rect x="${x}" y="${y + 8}" width="${g.width * dayWidth}" height="20" rx="5" fill="#e8eefc" stroke="${timing.get(row.task.id)?.critical && showCritical ? '#dc2626' : '#3b6fd4'}"/>`);
        out.push(`<rect x="${x}" y="${y + 8}" width="${(g.width * dayWidth * progressOf(row.task)) / 100}" height="20" rx="5" fill="#3b6fd4" opacity="0.25"/>`);
      }
    });
    // Las flechas se dibujan en el sistema del eje; aquí se desplaza ese sistema bajo la cabecera
    const arrows = dependencies.flatMap((dep) => {
      const d = depPath(dep.pred, dep.succ, dep.type);
      return d ? [`<path d="${d}" stroke="${dep.critical ? '#dc2626' : '#888'}"/>`] : [];
    });
    out.push(`<g transform="translate(${SIDEBAR_WIDTH},${HEADER_HEIGHT})" fill="none" stroke-width="1.5">${arrows.join('')}</g>`);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${out.join('')}</svg>`;
  }

  async function exportPng() {
    const svg = svgOfGantt();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = image.width * scale;
      canvas.height = image.height * scale;
      const context = canvas.getContext('2d')!;
      context.scale(scale, scale);
      context.drawImage(image, 0, 0);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!png) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(png);
      link.download = 'gantt.png';
      link.click();
      URL.revokeObjectURL(link.href);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function setBaseline() {
    onBaselineChange?.(baseline ? null : snapshotBaseline(tasks, cal));
  }
</script>

<svelte:window onpointermove={onPointerMove} onpointerup={() => { endPan(); onPointerUp(); }} onpointercancel={() => { endPan(); drag = null; }} />

<div class="gantt" bind:this={root} onkeydown={onRootKey} role="application" aria-label={t('board.gantt.title')}>
<div class="gantt-tools">
  {#each Object.keys(ZOOMS) as key (key)}
    <button type="button" data-zoom={key} class:active={zoom === key} onclick={() => (zoom = key as keyof typeof ZOOMS)}>
      {t(`board.gantt.${key as keyof typeof ZOOMS}`)}
    </button>
  {/each}
  {#if archiveDays > 0 && (oldCount > 0 || !hideOld)}
    <button type="button" class:active={hideOld} title={t('board.archive.hint')} onclick={() => (hideOld = !hideOld)}>
      {hideOld ? t('board.gantt.showOld', { count: oldCount, days: archiveDays }) : t('board.gantt.hideOld', { days: archiveDays })}
    </button>
  {/if}
  <button type="button" class:active={showCritical} onclick={() => (showCritical = !showCritical)}>{t('board.gantt.critical')}</button>
  {#if onBaselineChange}
    <button type="button" class:active={!!baseline} disabled={readOnly} onclick={setBaseline}>
      {baseline ? t('board.gantt.clearBaseline') : t('board.gantt.setBaseline')}
    </button>
  {/if}
  {#if onUndo}
    <button type="button" disabled={!canUndo || readOnly} title={t('board.gantt.undo')} onclick={() => onUndo?.()}>↶</button>
    <button type="button" disabled={!canRedo || readOnly} title={t('board.gantt.redo')} onclick={() => onRedo?.()}>↷</button>
  {/if}
  <button type="button" onclick={exportPng}>{t('board.gantt.exportPng')}</button>
  <button type="button" onclick={() => window.print()}>{t('board.gantt.print')}</button>
  <button type="button" class="today-btn" onclick={() => showToday()}>{t('board.gantt.today')}</button>
  <GanttCalendarSettings hideWeekends={hideWeekends} {readOnly} onChange={(on) => onHideWeekendsChange?.(on)} />
</div>
<div class="gantt-view" bind:this={view} onpointerdown={onPanDown} role="presentation">
  <div class="gantt-sidebar">
    <div class="gantt-header-cell">{t('board.columns.task')}</div>
    {#each rows as row (row.kind === 'group' ? `g:${row.key}` : row.task.id)}
      {#if row.kind === 'group'}
        <button type="button" class="gantt-group-label" onclick={() => toggleCollapsed(`group:${row.key}`)}>
          <span>{row.collapsed ? '▸' : '▾'}</span> {row.label} <span class="count">{row.count}</span>
        </button>
      {:else}
        <!-- Doble clic, como en las otras vistas; con el teclado, `detail` es 0 -->
        <button
          type="button"
          class="gantt-row-label"
          data-row-task={row.task.id}
          style="padding-left: {10 + row.depth * 14}px"
          onpointerdown={(e) => onRowPointerDown(e, row.task)}
          onclick={(e) => e.detail !== 1 && onOpenTask(row.task.id)}
        >
          {#if row.summary}
            <span
              class="fold"
              role="button"
              tabindex="-1"
              onclick={(e) => {
                e.stopPropagation();
                toggleCollapsed(row.task.id);
              }}>{row.collapsed ? '▸' : '▾'}</span
            >
          {/if}
          <span class="task-id">{row.task.id}</span>
          <span class="task-title">{row.task.title}</span>
        </button>
      {/if}
    {/each}
  </div>

  <div class="gantt-timeline" style="min-width: {cols * dayWidth}px">
    <div class="timeline-header">
      <div class="month-row">
        {#each months as month (month.key)}
          <div class="month-cell" style="width: {month.days * dayWidth}px">{month.label}</div>
        {/each}
      </div>
      <div class="day-row">
        {#each days as day (day.iso)}
          <div
            class="day-cell"
            class:weekend={day.weekend}
            class:holiday={day.holiday}
            class:today={day.iso === today}
            class:narrow={zoom === 'month'}
            title={day.holiday ? t('board.gantt.holidayDay') : undefined}
            style="width: {dayWidth}px"
          >
            {zoom !== 'month' || day.monday ? Number(day.iso.slice(8)) : ''}
          </div>
        {/each}
      </div>
    </div>

    <div class="timeline-body" bind:this={body} style="height: {Math.max(rows.length, 1) * ROW_HEIGHT}px">
      {#each rows as row, r (row.kind === 'group' ? `g:${row.key}` : row.task.id)}
        <div
          class="row-band"
          class:group-row={row.kind === 'group'}
          style="top: {r * ROW_HEIGHT}px; height: {ROW_HEIGHT}px; width: {cols * dayWidth}px"
          ondblclick={onBandDoubleClick}
          role="presentation"
        ></div>
      {/each}
      {#each days as day, i (day.iso)}
        {#if day.weekend}<div class="weekend-band" style="left: {i * dayWidth}px; width: {dayWidth}px"></div>{/if}
        {#if day.holiday}<div class="holiday-band" style="left: {i * dayWidth}px; width: {dayWidth}px"></div>{/if}
      {/each}
      <div class="today-line" style="left: {colAt(today) * dayWidth + dayWidth / 2}px"></div>

      {#if baseline}
        {#each tasks as task (task.id)}
          {#if baseline[task.id] && rowIndex.has(task.id)}
            {@const [bs, bf] = baseline[task.id]}
            <div
              class="baseline-ghost"
              style="left: {colAt(bs) * dayWidth}px; width: {Math.max(1, colAt(addDays(bf, 1)) - colAt(bs)) * dayWidth}px; top: {rowIndex.get(task.id)! * ROW_HEIGHT + ROW_HEIGHT - 8}px"
            ></div>
          {/if}
        {/each}
      {/if}

      <svg class="dep-layer" width={cols * dayWidth} height={rows.length * ROW_HEIGHT}>
        {#each dependencies as dep (dep.key)}
          {@const d = depPath(dep.pred, dep.succ, dep.type)}
          {#if d}
            <path {d} fill="none" stroke={dep.critical ? '#dc2626' : 'var(--text-muted)'} stroke-width="1.5" />
          {/if}
        {/each}
        {#if linkLine}
          <line x1={linkLine.x1} y1={linkLine.y1} x2={linkLine.x2} y2={linkLine.y2} stroke="var(--accent)" stroke-dasharray="4 3" />
        {/if}
      </svg>

      {#each tasks as task (task.id)}
        {#if rowIndex.has(task.id)}
          {@const g = geom(task.id)}
          {@const urgency = urgencyOf(task, withDue, aging)}
          {@const milestone = isMilestone(task)}
          {@const summary = parents.has(task.id)}
          {@const critical = showCritical && timing.get(task.id)?.critical}
          <div
            class="gantt-bar"
            data-task={task.id}
            class:milestone
            class:summary
            class:done={task.status === 'done'}
            class:critical
            class:aging={urgency?.age}
            class:due-alert={urgency?.due === 'overdue' || urgency?.due === 'none' || urgency?.noStart}
            title={[task.title, dates(task.id), `${progressOf(task)}%`, urgencyTitle(urgency)].filter(Boolean).join('\n')}
            style:--age={urgency?.age ? `${Math.round(urgency.age * 60)}%` : null}
            ondblclick={() => onOpenTask(task.id)}
            onkeydown={(e) => onBarKey(e, task)}
            role="slider"
            tabindex="0"
            aria-label={task.title}
            aria-valuenow={progressOf(task)}
            style="left: {g.start * dayWidth}px; top: {rowIndex.get(task.id)! * ROW_HEIGHT + 6}px; width: {milestone ? dayWidth : g.width * dayWidth}px;"
            onpointerdown={(e) => onBarPointerDown(e, task)}
          >
            {#if !milestone}
              <div class="gantt-bar-progress" style="width: {progressOf(task)}%"></div>
            {/if}
            {#if !milestone}<span class="gantt-bar-label">{task.title}</span>{/if}
            {#if !readOnly && !milestone && !summary}
              <div class="progress-handle" style="left: {progressOf(task)}%" title={t('board.gantt.progress')} onpointerdown={(e) => onProgressPointerDown(e, task)}></div>
            {/if}
            {#if !readOnly && !summary}
              <!-- Captura el puntero la propia asa: los eventos suben a la barra -->
              <span class="link-handle" aria-hidden="true" title={t('board.gantt.link')} onpointerdown={(e) => onLinkPointerDown(e, task)}></span>
            {/if}
            {#if !readOnly && !milestone && !summary}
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
        {/if}
      {/each}
      {#each tasks as task (task.id)}
        {#if rowIndex.has(task.id) && isMilestone(task)}
          {@const g = geom(task.id)}
          <span class="milestone-name" style="left: {(g.start + 1) * dayWidth + 8}px; top: {rowIndex.get(task.id)! * ROW_HEIGHT + 8}px">{task.title}</span>
        {/if}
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
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border-primary);
  }

  .gantt-tools button,
  .gantt-tools select {
    padding: 2px 10px;
    font-size: 12px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .gantt-tools button:disabled {
    opacity: 0.45;
    cursor: default;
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
    cursor: grab;
  }

  .gantt-view:global(.panning) {
    cursor: grabbing;
    user-select: none;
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

  .gantt-row-label,
  .gantt-group-label {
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

  .gantt-group-label {
    font-weight: 600;
    background: var(--bg-tertiary);
  }

  .gantt-row-label:hover,
  .gantt-group-label:hover {
    background: var(--bg-tertiary);
  }

  .fold {
    width: 12px;
    color: var(--text-muted);
  }

  .count {
    color: var(--text-muted);
    font-weight: 400;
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

  .holiday-band {
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
    background: color-mix(in srgb, #a855f7 14%, transparent);
  }

  .day-cell.holiday {
    color: #a855f7;
    font-weight: 600;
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
  .today-line,
  .row-band {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .weekend-band,
  .today-line {
    pointer-events: none;
  }

  .row-band {
    left: 0;
    top: auto;
    bottom: auto;
    border-bottom: 1px solid var(--border-secondary);
  }

  .row-band.group-row {
    background: var(--bg-tertiary);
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

  .baseline-ghost {
    position: absolute;
    height: 4px;
    border-radius: 2px;
    background: var(--text-muted);
    opacity: 0.6;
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

  .gantt-bar.done {
    opacity: 0.5;
    filter: grayscale(0.9);
    border-style: dotted;
  }

  .gantt-bar.done .gantt-bar-label {
    text-decoration: line-through;
  }

  .gantt-bar.summary {
    cursor: default;
    border-style: dashed;
    background: transparent;
  }

  .gantt-bar.critical {
    border-color: #dc2626;
  }

  .gantt-bar.milestone {
    background: #7c3aed;
    border-color: #7c3aed;
    border-radius: 3px;
    transform: rotate(45deg) scale(0.6);
    overflow: visible;
    padding: 0;
    cursor: grab;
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

  .link-handle {
    position: absolute;
    top: 50%;
    left: -5px;
    width: 9px;
    height: 9px;
    margin-top: -4px;
    border-radius: 50%;
    background: var(--accent);
    z-index: 2;
    cursor: crosshair;
    opacity: 0;
  }

  .gantt-bar:hover .link-handle,
  .gantt-bar:focus-visible .link-handle {
    opacity: 1;
  }

  .progress-handle {
    position: absolute;
    top: 2px;
    bottom: 2px;
    width: 4px;
    margin-left: -2px;
    border-radius: 2px;
    background: var(--text-primary);
    z-index: 2;
    cursor: ew-resize;
    opacity: 0;
  }

  .gantt-bar:hover .progress-handle {
    opacity: 0.6;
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

  .milestone-name {
    position: absolute;
    white-space: nowrap;
    font-size: 11px;
    color: var(--text-primary);
    pointer-events: none;
  }

  @media print {
    .gantt-tools,
    .gantt-sidebar .fold {
      display: none;
    }
  }
</style>
