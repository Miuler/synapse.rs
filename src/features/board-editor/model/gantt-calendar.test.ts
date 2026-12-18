import { expect, test } from 'bun:test';
import type { BoardTask } from './board.svelte';
import { barOf, colOf, isOff, moveBar, readHideWeekends, resizeBar, stepDays, writeHideWeekends, type GanttCalendar } from './gantt';
import { cleanHolidays, isIsoDay } from '../../../shared/lib/holidays';

// 2026-03-02 es lunes; 03-04 es un feriado de prueba (miércoles)
const cal: GanttCalendar = { hideWeekends: true, holidays: ['2026-03-04'] };
const task = (start: string, dueDate?: string, duration = 3) => ({ start, dueDate, duration }) as BoardTask;

test('sin calendario activo todo sigue en días corridos', () => {
  const off: GanttCalendar = { hideWeekends: false, holidays: ['2026-03-04'] };
  expect(isOff('2026-03-07', off)).toBe(false);
  expect(stepDays('2026-03-06', 1, off)).toBe('2026-03-07');
  expect(barOf(task('2026-03-06'), off)).toEqual({ start: '2026-03-06', days: 3 });
});

test('avanzar en días laborables salta fines de semana y feriados', () => {
  expect(stepDays('2026-03-06', 1, cal)).toBe('2026-03-09'); // viernes → lunes
  expect(stepDays('2026-03-03', 1, cal)).toBe('2026-03-05'); // martes → jueves, el miércoles es feriado
  expect(stepDays('2026-03-06', -1, cal)).toBe('2026-03-05');
});

test('la barra de una tarea sin vencimiento cuenta días laborables', () => {
  // viernes y lunes: la duración de 2 laborables acaba el lunes, así que son 4 días corridos
  expect(barOf(task('2026-03-06', undefined, 2), cal)).toEqual({ start: '2026-03-06', days: 4 });
});

test('mover en columnas visibles no cae en un fin de semana oculto', () => {
  expect(moveBar(task('2026-03-06'), 1, cal)).toEqual({ start: '2026-03-09' });
  expect(moveBar(task('2026-03-06', '2026-03-09'), 1, cal)).toEqual({ start: '2026-03-09', dueDate: '2026-03-10' });
});

test('alargar una tarea sin vencimiento suma días laborables', () => {
  // lunes 03-02 a martes 03-03; una columna más pasa el feriado y llega al jueves
  expect(resizeBar(task('2026-03-02', undefined, 2), 1, cal)).toEqual({ duration: 3 });
  expect(resizeBar(task('2026-03-02', '2026-03-03'), 1, cal)).toEqual({ dueDate: '2026-03-05' });
});

test('colOf cuenta solo las columnas visibles', () => {
  expect(colOf('2026-03-07', '2026-03-06', cal)).toBe(1); // solo el viernes queda antes del sábado
  expect(colOf('2026-03-09', '2026-03-06', cal)).toBe(1); // el sábado y el domingo no cuentan
});

test('el ajuste del tablero se lee y se escribe sin tocar el resto del frontmatter', () => {
  expect(readHideWeekends('gantt: { hideWeekends: true }')).toBe(true);
  expect(readHideWeekends('title: x')).toBe(false);
  expect(readHideWeekends('gantt: no es yaml: [')).toBe(false);
  expect(writeHideWeekends(undefined, true)).toBe('gantt: {"hideWeekends":true}');
  expect(writeHideWeekends('title: x\ngantt: {"hideWeekends":true}', false)).toBe('title: x');
  expect(writeHideWeekends(undefined, false)).toBeUndefined();
});

test('los feriados guardados son fechas válidas, sin repetir y ordenadas', () => {
  expect(isIsoDay('2026-02-30')).toBe(false);
  expect(cleanHolidays(['2026-03-04', '2026-03-04', 'mañana', '2026-01-01', 7])).toEqual(['2026-01-01', '2026-03-04']);
  expect(cleanHolidays('no es una lista')).toEqual([]);
});
