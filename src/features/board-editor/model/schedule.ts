// Planificación del Gantt: cascada de dependencias, ruta crítica, resúmenes, filas y línea base.
// Todo son funciones puras sobre las tareas; la vista y el guardado van aparte.
import type { BoardTask } from './board.svelte';
import { addDays, barOf, colOf, moveBar, NO_CALENDAR, stepDays, workdaysBetween, type GanttCalendar } from './gantt';
import { parseDeps, type Dep } from './deps';

/** Hito: duración cero y sin vencimiento. Se dibuja como rombo y no se alarga. */
export const isMilestone = (task: Pick<BoardTask, 'duration' | 'dueDate'>) => task.duration === 0 && !task.dueDate;

/** Primer y último día (incluido) que ocupa la tarea; un hito cae en un solo día. */
export function spanOf(task: BoardTask, cal: GanttCalendar = NO_CALENDAR): { start: string; finish: string } {
  if (isMilestone(task)) return { start: task.start, finish: task.start };
  const bar = barOf(task, cal);
  return { start: bar.start, finish: addDays(bar.start, bar.days - 1) };
}

/** Columnas visibles con signo entre dos fechas (negativo si `to` es anterior a `from`). */
export function colDelta(from: string, to: string, cal: GanttCalendar): number {
  return to >= from ? colOf(to, from, cal) : -colOf(from, to, cal);
}

/** Lo que empuja una dependencia a su sucesora: solo la retrasa, nunca la adelanta. */
function constrain(task: BoardTask, pred: BoardTask, dep: Dep, cal: GanttCalendar): Partial<BoardTask> | null {
  const p = spanOf(pred, cal);
  const t = spanOf(task, cal);
  let shift = 0;
  if (dep.type === 'FS') {
    const need = stepDays(p.finish, (isMilestone(pred) ? 0 : 1) + dep.lag, cal);
    if (need > t.start) shift = colDelta(t.start, need, cal);
  } else if (dep.type === 'SS') {
    const need = stepDays(p.start, dep.lag, cal);
    if (need > t.start) shift = colDelta(t.start, need, cal);
  } else {
    // FF y SF: lo que se alinea es el final de la sucesora
    const need = stepDays(dep.type === 'FF' ? p.finish : p.start, dep.lag, cal);
    if (need > t.finish) shift = colDelta(t.finish, need, cal);
  }
  return shift ? moveBar(task, shift, cal) : null;
}

/** Fechas de un resumen: lo que abarcan sus hijas, recursivo; `null` si no tiene hijas. */
export function rollupSpan(id: string, tasks: ReadonlyMap<string, BoardTask>, cal: GanttCalendar, seen = new Set<string>()): { start: string; finish: string } | null {
  if (seen.has(id)) return null;
  seen.add(id);
  const kids = [...tasks.values()].filter((t) => t.parent === id && t.id !== id);
  if (!kids.length) return null;
  const spans = kids.map((kid) => rollupSpan(kid.id, tasks, cal, seen) ?? spanOf(kid, cal));
  return {
    start: spans.reduce((min, s) => (s.start < min ? s.start : min), spans[0].start),
    finish: spans.reduce((max, s) => (s.finish > max ? s.finish : max), spans[0].finish),
  };
}

/** Lo que cambia para que un resumen abarque a sus hijas; su duración o vencimiento se recalcula. */
function rollupPatch(task: BoardTask, span: { start: string; finish: string }, cal: GanttCalendar): Partial<BoardTask> {
  if (task.dueDate) return { start: span.start, dueDate: span.finish };
  return { start: span.start, duration: Math.max(1, workdaysBetween(span.start, span.finish, cal)) };
}

/**
 * Empuja las sucesoras que incumplen una dependencia y recalcula los resúmenes. Devuelve solo lo que
 * cambia. No adelanta nada: una tarea que empieza antes de lo debido se queda como está.
 */
export function cascade(tasks: readonly BoardTask[], cal: GanttCalendar = NO_CALENDAR): Map<string, Partial<BoardTask>> {
  const current = new Map(tasks.map((t) => [t.id, { ...t }]));
  const summaries = new Set(tasks.flatMap((t) => (t.parent && t.parent !== t.id ? [t.parent] : [])));
  const changes = new Map<string, Partial<BoardTask>>();
  const apply = (id: string, patch: Partial<BoardTask>) => {
    Object.assign(current.get(id)!, patch);
    changes.set(id, { ...changes.get(id), ...patch });
  };

  // Un ciclo no se estabiliza nunca: el límite de pasadas lo corta
  for (let pass = 0; pass <= tasks.length; pass++) {
    let moved = false;
    for (const task of current.values()) {
      if (summaries.has(task.id)) continue;
      for (const dep of parseDeps(task.dependsOn)) {
        const pred = current.get(dep.id);
        if (!pred || pred.id === task.id) continue;
        const patch = constrain(task, pred, dep, cal);
        if (patch) {
          apply(task.id, patch);
          moved = true;
        }
      }
    }
    for (const id of summaries) {
      const span = rollupSpan(id, current, cal);
      const task = current.get(id);
      if (!span || !task) continue;
      const patch = rollupPatch(task, span, cal);
      const differs =
        patch.start !== task.start || (patch.dueDate !== undefined && patch.dueDate !== task.dueDate) || (patch.duration !== undefined && patch.duration !== task.duration);
      if (differs) {
        apply(id, patch);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return changes;
}

export interface Timing {
  /** Columnas desde la primera tarea del tablero. */
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
  /** Holgura nula (o negativa) y con alguna dependencia: va en la ruta crítica. */
  critical: boolean;
}

/** Ruta crítica con pasadas hacia adelante y hacia atrás, en columnas visibles. */
export function criticalPath(tasks: readonly BoardTask[], cal: GanttCalendar = NO_CALENDAR): Map<string, Timing> {
  const out = new Map<string, Timing>();
  if (!tasks.length) return out;
  const base = tasks.reduce((min, t) => (spanOf(t, cal).start < min ? spanOf(t, cal).start : min), spanOf(tasks[0], cal).start);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const dur = new Map<string, number>();
  const es = new Map<string, number>();
  for (const task of tasks) {
    const span = spanOf(task, cal);
    dur.set(task.id, isMilestone(task) ? 0 : Math.max(1, colDelta(span.start, addDays(span.finish, 1), cal)));
    es.set(task.id, colDelta(base, span.start, cal));
  }
  // Restricciones: [predecesora, sucesora, dependencia]
  const links: [string, string, Dep][] = tasks.flatMap((task) =>
    parseDeps(task.dependsOn)
      .filter((dep) => dep.id !== task.id && byId.has(dep.id))
      .map((dep): [string, string, Dep] => [dep.id, task.id, dep]),
  );
  const n = tasks.length + 1;
  for (let pass = 0; pass < n; pass++) {
    let changed = false;
    for (const [p, s, dep] of links) {
      const ep = es.get(p)! + dur.get(p)! - 1; // última columna de la predecesora
      const need =
        dep.type === 'FS' ? ep + 1 + dep.lag
        : dep.type === 'SS' ? es.get(p)! + dep.lag
        : dep.type === 'FF' ? ep + dep.lag - (dur.get(s)! - 1)
        : es.get(p)! + dep.lag - (dur.get(s)! - 1);
      if (need > es.get(s)!) {
        es.set(s, need);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const ef = new Map(tasks.map((t) => [t.id, es.get(t.id)! + dur.get(t.id)! - 1]));
  const projectEnd = Math.max(...ef.values());
  const lf = new Map(tasks.map((t) => [t.id, projectEnd]));
  for (let pass = 0; pass < n; pass++) {
    let changed = false;
    for (const [p, s, dep] of links) {
      const ls = (id: string) => lf.get(id)! - dur.get(id)! + 1;
      const bound =
        dep.type === 'FS' ? ls(s) - 1 - dep.lag
        : dep.type === 'SS' ? ls(s) - dep.lag + dur.get(p)! - 1
        : dep.type === 'FF' ? lf.get(s)! - dep.lag
        : lf.get(s)! - dep.lag + dur.get(p)! - 1;
      if (bound < lf.get(p)!) {
        lf.set(p, bound);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const linked = new Set(links.flatMap(([p, s]) => [p, s]));
  for (const task of tasks) {
    const id = task.id;
    const slack = lf.get(id)! - ef.get(id)!;
    out.set(id, {
      es: es.get(id)!,
      ef: ef.get(id)!,
      ls: lf.get(id)! - dur.get(id)! + 1,
      lf: lf.get(id)!,
      slack,
      critical: slack <= 0 && linked.has(id),
    });
  }
  return out;
}

/** Filas del eje: con agrupación opcional y resúmenes plegables. `collapsed` guarda ids y `group:<clave>`. */
export type GroupBy = 'none' | 'assignee' | 'status';
export type Row =
  | { kind: 'group'; key: string; label: string; count: number; collapsed: boolean }
  | { kind: 'task'; task: BoardTask; depth: number; summary: boolean; collapsed: boolean };

export function buildRows(
  tasks: readonly BoardTask[],
  groupBy: GroupBy,
  collapsed: ReadonlySet<string>,
  labelOf: (key: string) => string,
): Row[] {
  const groups = new Map<string, BoardTask[]>();
  for (const task of tasks) {
    const key = groupBy === 'none' ? '' : groupBy === 'assignee' ? (task.assignee ?? '') : task.status;
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  const rows: Row[] = [];
  for (const [key, members] of groups) {
    if (groupBy !== 'none') {
      const isCollapsed = collapsed.has(`group:${key}`);
      rows.push({ kind: 'group', key, label: labelOf(key) || '—', count: members.length, collapsed: isCollapsed });
      if (isCollapsed) continue;
    }
    const ids = new Set(members.map((t) => t.id));
    const children = new Map<string, BoardTask[]>();
    const roots: BoardTask[] = [];
    for (const task of members) {
      if (task.parent && task.parent !== task.id && ids.has(task.parent)) children.set(task.parent, [...(children.get(task.parent) ?? []), task]);
      else roots.push(task);
    }
    // Lo que cuelga de una raíz; un ciclo de padres no tiene raíz y se trata como raíz
    const reach = new Set<string>();
    const mark = (task: BoardTask) => {
      if (reach.has(task.id)) return;
      reach.add(task.id);
      for (const kid of children.get(task.id) ?? []) mark(kid);
    };
    for (const root of roots) mark(root);
    for (const task of members) if (!reach.has(task.id)) { roots.push(task); mark(task); }

    const seen = new Set<string>();
    const walk = (task: BoardTask, depth: number) => {
      if (seen.has(task.id)) return;
      seen.add(task.id);
      const kids = children.get(task.id) ?? [];
      const isCollapsed = collapsed.has(task.id);
      rows.push({ kind: 'task', task, depth, summary: kids.length > 0, collapsed: isCollapsed });
      if (!isCollapsed) for (const kid of kids) walk(kid, depth + 1);
    };
    for (const root of roots) walk(root, 0);
  }
  return rows;
}

/** Línea base: fechas de inicio y fin de cada tarea en el momento de fijarla. */
export type Baseline = Record<string, [string, string]>;

export function snapshotBaseline(tasks: readonly BoardTask[], cal: GanttCalendar = NO_CALENDAR): Baseline {
  return Object.fromEntries(tasks.map((task) => {
    const span = spanOf(task, cal);
    return [task.id, [span.start, span.finish]];
  }));
}

/**
 * El `parent` de una tarea de proveedor llega como referencia (`AB#12`) y las tareas se identifican por
 * su id (`ado-12`): se reescribe a ese id para que cada hija cuelgue de su padre. Lo que no se encuentra queda igual.
 */
export function normalizeParents(tasks: readonly BoardTask[]): BoardTask[] {
  const byRef = new Map<string, string>();
  for (const task of tasks) {
    byRef.set(task.id, task.id);
    if (task.key) byRef.set(task.key, task.id);
  }
  return tasks.map((task) => {
    const id = task.parent ? byRef.get(task.parent) : undefined;
    return id && id !== task.parent ? { ...task, parent: id } : task;
  });
}

/** Sin las familias enteras ya cerradas (un padre y todo lo que cuelga de él): un padre con algo abierto se queda con todas sus hijas. */
export function withoutClosedFamilies(tasks: readonly BoardTask[], closed: (task: BoardTask) => boolean): BoardTask[] {
  const ids = new Set(tasks.map((task) => task.id));
  const kids = new Map<string, BoardTask[]>();
  const roots: BoardTask[] = [];
  for (const task of tasks) {
    if (task.parent && task.parent !== task.id && ids.has(task.parent)) kids.set(task.parent, [...(kids.get(task.parent) ?? []), task]);
    else roots.push(task);
  }
  const hidden = new Set<string>();
  const family = (task: BoardTask, seen = new Set<string>()): BoardTask[] => {
    if (seen.has(task.id)) return [];
    seen.add(task.id);
    return [task, ...(kids.get(task.id) ?? []).flatMap((kid) => family(kid, seen))];
  };
  for (const root of roots) {
    const members = family(root);
    if (members.every(closed)) for (const member of members) hidden.add(member.id);
  }
  return tasks.filter((task) => !hidden.has(task.id));
}
