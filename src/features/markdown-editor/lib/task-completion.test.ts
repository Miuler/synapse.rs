import { describe, expect, it } from 'bun:test';
import { boardNames, taskOptions, type LinkedBoard } from './task-completion';

const task = (id: string, title: string, key: string | null = null) =>
  ({ id, title, key }) as LinkedBoard['tasks'][number];
const boards: LinkedBoard[] = [
  { ref: 'Tablero.board', tasks: [task('ado-3086729', 'Revisión de red', '3086729'), task('t2', 'Otra cosa')] },
  { ref: 'b/Equipo.board', tasks: [task('t3', 'Red interna')] },
];
const targets = (query: string) => taskOptions(boards, query).map((o) => o.target);

describe('taskOptions', () => {
  it('busca por número o título, sin acentos, y escribe el tablero', () => {
    expect(targets('#308')).toEqual(['Tablero.board/ado-3086729']);
    expect(targets('#revision')).toEqual(['Tablero.board/ado-3086729']);
    expect(targets('red')).toEqual(['Tablero.board/ado-3086729', 'b/Equipo.board/t3']);
    expect(taskOptions(boards, '#308')[0].label).toBe('3086729 · Revisión de red');
  });

  it('con el tablero escrito se queda en él', () => {
    expect(targets('Tablero.board/')).toEqual(['Tablero.board/ado-3086729', 'Tablero.board/t2']);
    expect(targets('Equipo.board/red')).toEqual(['b/Equipo.board/t3']);
  });

  it('nombra un tablero de la forma más corta a la más larga', () => {
    expect(boardNames('a/b/X.board.md')).toEqual(['X.board', 'b/X.board', 'a/b/X.board']);
  });
});
