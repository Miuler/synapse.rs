import { describe, expect, it } from 'bun:test';
import type { BoardTask } from './board.svelte';
import { DEFAULT_AGING, isUndated, readAging, urgencyOf, writeAging } from './urgency';

const now = new Date(2026, 11, 17, 12).getTime();
const task = (extra: Partial<BoardTask>): BoardTask => ({
  id: 't', title: 't', status: 'todo', start: '2026-12-17', duration: 1, dependsOn: '-', progress: 0, comments: [], ...extra,
});

describe('urgencyOf', () => {
  it('no marca las cerradas', () => {
    expect(urgencyOf(task({ status: 'done' }), true, undefined, now)).toBeNull();
    expect(urgencyOf(task({ closedAt: '2026-12-01' }), true, undefined, now)).toBeNull();
  });

  it('el rojo crece con los días sin avance, salvo en «Por hacer»', () => {
    const at = (day: number, extra: Partial<BoardTask> = {}) =>
      urgencyOf(task({ status: 'doing', stateChangedAt: `2026-12-${day}T12:00:00`, ...extra }), true, undefined, now)!;
    expect(at(15).age).toBe(0);
    expect(at(14).age).toBeGreaterThan(0);
    expect(at(10).age).toBe(1);
    expect(at(10, { status: 'todo' }).age).toBe(0);
  });

  it('un comentario de quien la tiene cuenta como avance; uno ajeno, no', () => {
    const commented = (author: string) =>
      urgencyOf(
        task({ status: 'doing', assignee: 'Ana', stateChangedAt: '2026-12-01T12:00:00', comments: [{ timestamp: '2026-12-17T10:00:00', text: 'x', author }] }),
        true,
        undefined,
        now,
      )!.days;
    expect(commented('Ana')).toBe(0);
    expect(commented('Luis')).toBe(16);
  });

  it('cuenta las abiertas a las que les falta una fecha', () => {
    expect(isUndated(task({}))).toBe(true);
    expect(isUndated(task({ dueDate: '2027-01-01', autoStart: '2026-12-17' }))).toBe(true);
    expect(isUndated(task({ dueDate: '2027-01-01' }))).toBe(false);
    expect(isUndated(task({ status: 'done' }))).toBe(false);
  });

  it('avisa de la que va a vencer', () => {
    expect(urgencyOf(task({ dueDate: '2026-12-19' }), true, undefined, now)).toMatchObject({ due: 'soon', dueDays: 2 });
    expect(urgencyOf(task({ dueDate: '2026-12-15' }), true, undefined, now)).toMatchObject({ due: 'overdue', dueDays: 2 });
  });

  it('marca la que no tiene fecha de inicio propia', () => {
    expect(urgencyOf(task({ autoStart: '2026-12-17' }), true, undefined, now)!.noStart).toBe(true);
    expect(urgencyOf(task({ autoStart: '2026-12-01' }), true, undefined, now)!.noStart).toBe(false);
  });

  it('distingue vencida, sin fecha y al día', () => {
    expect(urgencyOf(task({ dueDate: '2026-12-16' }), true, undefined, now)!.due).toBe('overdue');
    expect(urgencyOf(task({ dueDate: '2026-12-25' }), true, undefined, now)!.due).toBeNull();
    expect(urgencyOf(task({}), true, undefined, now)!.due).toBe('none');
    expect(urgencyOf(task({}), false, undefined, now)!.due).toBeNull();
  });
});

describe('días del tablero', () => {
  it('se guardan en el frontmatter sin tocar el resto', () => {
    const written = writeAging('otra: 1', { from: 7, to: 30 });
    expect(written).toBe('otra: 1\naging: { from: 7, to: 30 }');
    expect(readAging(written)).toEqual({ from: 7, to: 30 });
    expect(writeAging(written, DEFAULT_AGING)).toBe('otra: 1');
    expect(readAging('aging:\n  from: 3\n  to: 9\notra: 1')).toEqual({ from: 3, to: 9 });
  });

  it('con valores que no sirven usa los habituales', () => {
    expect(readAging('aging: { from: 30, to: 10 }')).toEqual(DEFAULT_AGING);
    expect(readAging('aging: [')).toEqual(DEFAULT_AGING);
  });

  it('cambian cuándo se tiñe', () => {
    const old = task({ status: 'doing', stateChangedAt: '2026-12-07T12:00:00' });
    expect(urgencyOf(old, true, { from: 20, to: 30 }, now)!.age).toBe(0);
    expect(urgencyOf(old, true, undefined, now)!.age).toBe(1);
  });
});
