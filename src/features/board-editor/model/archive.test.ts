import { describe, expect, test } from 'bun:test';
import { isOldDone, readArchiveDays, writeArchiveDays } from './archive';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const done = (closedAt: string) => ({ status: 'done', closedAt, start: '2026-01-01', duration: 1 }) as never;

describe('archive', () => {
  test('lee y escribe los días', () => {
    expect(readArchiveDays(undefined)).toBe(14);
    expect(readArchiveDays('doneArchiveDays: 30')).toBe(30);
    expect(writeArchiveDays(undefined, 14)).toBeUndefined();
    expect(readArchiveDays(writeArchiveDays('a: 1', 0))).toBe(0);
  });
  test('solo archiva hechas antiguas', () => {
    expect(isOldDone(done('2026-11-01T00:00:00Z'), 14, NOW)).toBe(true);
    expect(isOldDone(done('2026-12-10T00:00:00Z'), 14, NOW)).toBe(false);
    expect(isOldDone(done('2026-11-01T00:00:00Z'), 0, NOW)).toBe(false);
  });
});
