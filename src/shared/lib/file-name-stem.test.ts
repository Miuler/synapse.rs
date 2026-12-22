import { expect, it } from 'bun:test';
import { stemLength } from './file-name-stem';

it('no incluye las extensiones compuestas', () => {
  expect('table.board.md'.slice(0, stemLength('table.board.md'))).toBe('table');
  expect('v1.2 notas.md'.slice(0, stemLength('v1.2 notas.md'))).toBe('v1.2 notas');
  expect('.env'.slice(0, stemLength('.env'))).toBe('.env');
});
