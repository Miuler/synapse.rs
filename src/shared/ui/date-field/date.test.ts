import { expect, test } from 'bun:test';
import { readDate, showDate } from './date';

test('lee día/mes/año e ISO y rechaza lo que no existe', () => {
  expect(showDate('2026-11-26')).toBe('26/11/2026');
  expect(readDate('6/3/2026')).toBe('2026-03-06');
  expect(readDate('2026-03-04')).toBe('2026-03-04');
  for (const bad of ['', '31/02/2026', '26/11', 'mañana']) expect(readDate(bad)).toBeNull();
});
