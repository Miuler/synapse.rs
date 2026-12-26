import { expect, it } from 'bun:test';
import { movablePaths } from './move-targets';

it('descarta lo que ya está en el destino y las carpetas que lo contienen', () => {
  expect(movablePaths(['a/x.md', 'b/y.md', 'z.md'], 'a')).toEqual(['b/y.md', 'z.md']);
  expect(movablePaths(['a/x.md', 'z.md'], '')).toEqual(['a/x.md']);
  expect(movablePaths(['a'], 'a')).toEqual([]);
  expect(movablePaths(['a'], 'a/b/c')).toEqual([]);
  expect(movablePaths(['a'], 'ab')).toEqual(['a']);
});
