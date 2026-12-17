import { describe, expect, it } from 'bun:test';
import { nestBoardFolders } from './board-folders';

type Node = { relativePath: string; isFolder: boolean; taskFolder?: Node };
const file = (relativePath: string): Node => ({ relativePath, isFolder: false });
const folder = (relativePath: string): Node => ({ relativePath, isFolder: true });

describe('nestBoardFolders', () => {
  it('cuelga la carpeta de su tablero y deja lo demás', () => {
    const nested = nestBoardFolders([folder('a/X.board'), folder('a/Y.board'), folder('a/otra'), file('a/X.board.md')]);
    expect(nested.map((n) => n.relativePath)).toEqual(['a/Y.board', 'a/otra', 'a/X.board.md']);
    expect(nested[2].taskFolder?.relativePath).toBe('a/X.board');
  });
});
