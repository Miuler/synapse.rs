import { expect, it } from 'bun:test';
import { edgeScrollSpeed } from './edge-scroll';

it('solo desplaza junto a los bordes, y más rápido cuanto más cerca', () => {
  expect(edgeScrollSpeed(300, 100, 500)).toBe(0);
  expect(edgeScrollSpeed(140, 100, 500)).toBe(0);
  expect(edgeScrollSpeed(130, 100, 500)).toBeLessThan(0);
  expect(edgeScrollSpeed(105, 100, 500)).toBeLessThan(edgeScrollSpeed(130, 100, 500));
  expect(edgeScrollSpeed(470, 100, 500)).toBeGreaterThan(0);
  expect(edgeScrollSpeed(495, 100, 500)).toBeGreaterThan(edgeScrollSpeed(470, 100, 500));
});
