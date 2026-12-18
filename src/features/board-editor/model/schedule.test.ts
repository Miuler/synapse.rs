import { expect, test } from 'bun:test';
import type { BoardTask } from './board.svelte';
import { readGantt, writeGantt, type GanttCalendar } from './gantt';
import { buildRows, criticalPath, cascade, normalizeParents, snapshotBaseline, withoutClosedFamilies } from './schedule';

// 2026-03-02 es lunes
const task = (id: string, start: string, duration: number, extra: Partial<BoardTask> = {}) =>
  ({ id, title: id, status: 'todo', start, duration, dependsOn: '-', progress: 0, comments: [], ...extra }) as BoardTask;
const none: GanttCalendar = { hideWeekends: false, holidays: [] };
const weekdays: GanttCalendar = { hideWeekends: true, holidays: [] };

test('la cascada empuja a la sucesora que incumple su dependencia', () => {
  const changes = cascade([task('A', '2026-03-02', 3), task('B', '2026-03-02', 2, { dependsOn: 'A' })], none);
  expect(changes.get('B')?.start).toBe('2026-03-05'); // A termina el miércoles; B empieza el jueves
  expect(changes.has('A')).toBe(false);
});

test('la cascada nunca adelanta una tarea', () => {
  expect(cascade([task('A', '2026-03-02', 1), task('B', '2026-03-10', 2, { dependsOn: 'A' })], none).size).toBe(0);
});

test('la cascada recorre cadenas enteras', () => {
  const tasks = [
    task('A', '2026-03-02', 2),
    task('B', '2026-03-02', 2, { dependsOn: 'A' }),
    task('C', '2026-03-02', 1, { dependsOn: 'B' }),
  ];
  const changes = cascade(tasks, none);
  expect(changes.get('B')?.start).toBe('2026-03-04');
  expect(changes.get('C')?.start).toBe('2026-03-06');
});

test('el retraso y los tipos de dependencia se respetan', () => {
  const ss = cascade([task('A', '2026-03-02', 1), task('B', '2026-03-02', 1, { dependsOn: 'A:SS+2' })], none);
  expect(ss.get('B')?.start).toBe('2026-03-04');
  // Hito de origen: la sucesora puede empezar el mismo día
  const hito = cascade([task('M', '2026-03-09', 0), task('B', '2026-03-02', 1, { dependsOn: 'M' })], none);
  expect(hito.get('B')?.start).toBe('2026-03-09');
});

test('con fines de semana ocultos la sucesora cae en un día laborable', () => {
  const changes = cascade([task('A', '2026-03-05', 1), task('B', '2026-03-05', 1, { dependsOn: 'A' })], weekdays);
  expect(changes.get('B')?.start).toBe('2026-03-06'); // A acaba el jueves: B pasa al viernes
});

test('un ciclo de dependencias termina sin colgarse', () => {
  const changes = cascade([task('A', '2026-03-02', 1, { dependsOn: 'B' }), task('B', '2026-03-02', 1, { dependsOn: 'A' })], none);
  expect(changes).toBeInstanceOf(Map);
});

test('un resumen abarca a sus hijas', () => {
  const tasks = [
    task('P', '2026-03-02', 1),
    task('C1', '2026-03-02', 2, { parent: 'P' }),
    task('C2', '2026-03-09', 1, { parent: 'P' }),
  ];
  expect(cascade(tasks, none).get('P')).toEqual({ start: '2026-03-02', duration: 8 });
});

test('la ruta crítica es la cadena sin holgura', () => {
  const tasks = [
    task('A', '2026-03-02', 2),
    task('B', '2026-03-04', 2, { dependsOn: 'A' }),
    task('C', '2026-03-02', 1),
  ];
  const timing = criticalPath(tasks, none);
  expect(timing.get('A')?.critical).toBe(true);
  expect(timing.get('B')?.critical).toBe(true);
  expect(timing.get('C')?.critical).toBe(false);
  expect(timing.get('C')?.slack).toBeGreaterThan(0);
});

test('los hitos entran en la ruta crítica como cualquier tarea enlazada', () => {
  const tasks = [task('A', '2026-03-02', 2), task('M', '2026-03-04', 0, { dependsOn: 'A' })];
  expect(criticalPath(tasks, none).get('M')?.critical).toBe(true);
});

test('las filas siguen el árbol y se pliegan', () => {
  const tasks = [task('P', '2026-03-02', 1), task('K', '2026-03-02', 1, { parent: 'P' }), task('Q', '2026-03-02', 1)];
  const ids = (rows: ReturnType<typeof buildRows>) => rows.map((r) => (r.kind === 'task' ? r.task.id : r.key));
  expect(ids(buildRows(tasks, 'none', new Set(), (k) => k))).toEqual(['P', 'K', 'Q']);
  expect(ids(buildRows(tasks, 'none', new Set(['P']), (k) => k))).toEqual(['P', 'Q']);
});

test('las filas se agrupan por responsable y el grupo se pliega', () => {
  const tasks = [task('A1', '2026-03-02', 1, { assignee: 'Ana' }), task('B1', '2026-03-02', 1)];
  const rows = buildRows(tasks, 'assignee', new Set(), (k) => k);
  expect(rows.map((r) => (r.kind === 'group' ? `grupo:${r.label}:${r.count}` : r.task.id))).toEqual(['grupo:Ana:1', 'A1', 'grupo:—:1', 'B1']);
  expect(buildRows(tasks, 'assignee', new Set(['group:Ana']), (k) => k).length).toBe(3);
});

test('la línea base guarda inicio y fin de cada tarea', () => {
  expect(snapshotBaseline([task('A', '2026-03-02', 3), task('M', '2026-03-09', 0)], none)).toEqual({
    A: ['2026-03-02', '2026-03-04'],
    M: ['2026-03-09', '2026-03-09'],
  });
});

test('los ajustes del Gantt se leen y escriben sin perder el resto del frontmatter', () => {
  const settings = { hideWeekends: true, baseline: { 'AB#1': ['2026-03-02', '2026-03-04'] as [string, string] } };
  expect(readGantt(writeGantt('title: x', settings))).toEqual(settings);
  expect(writeGantt('title: x', { hideWeekends: false })).toBe('title: x');
  expect(writeGantt(undefined, { hideWeekends: false })).toBeUndefined();
});

const at = (id: string, extra: Partial<BoardTask> = {}) => task(id, '2026-01-05', 3, extra);

test('el padre dado como referencia se reescribe al id de la tarea', () => {
  const issue = at('ado-10', { key: 'AB#10' });
  const kid = at('ado-11', { parent: 'AB#10' });
  const lost = at('ado-12', { parent: 'AB#99' });
  expect(normalizeParents([issue, kid, lost]).map((t) => t.parent)).toEqual([undefined, 'ado-10', 'AB#99']);
  const rows = buildRows(normalizeParents([issue, kid]), 'none', new Set(), (k) => k);
  expect(rows.map((r) => (r.kind === 'task' ? `${r.task.id}:${r.depth}` : ''))).toEqual(['ado-10:0', 'ado-11:1']);
});

test('solo se esconden las familias enteras cerradas', () => {
  const parent = at('P', { status: 'done' });
  const closedKid = at('K', { status: 'done', parent: 'P' });
  const openKid = at('O', { status: 'todo', parent: 'P' });
  const loose = at('L', { status: 'done' });
  const closed = (t: BoardTask) => t.status === 'done';
  const ids = (list: BoardTask[]) => list.map((t) => t.id);
  expect(ids(withoutClosedFamilies([parent, closedKid, loose], closed))).toEqual([]);
  expect(ids(withoutClosedFamilies([parent, closedKid, openKid, loose], closed))).toEqual(['P', 'K', 'O']);
});
