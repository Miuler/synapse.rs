import { describe, expect, it } from 'bun:test';
import { buildDeletedTree, buildGitTree, childrenAt, collectFolderPaths, folderGitStatuses, foldersWithUnstaged, mergeDeleted } from './git-tree';

const parse = (raw: unknown) => raw as { worktree?: string; index?: string };
const statuses = {
  'notas/borrada.md': { worktree: 'D' },
  'notas/nueva.md': { worktree: '?' },
  'build/app.bin': { worktree: '?' },
  'viejo/sub/x.md': { index: 'D' },
  'limpia.md': {},
};

describe('git-tree', () => {
  it('el árbol de Git incluye todo tipo de archivo y marca los borrados', () => {
    const tree = buildGitTree(statuses, parse);
    expect(tree.map((n) => n.name)).toEqual(['build', 'notas', 'viejo']);
    const notas = childrenAt(tree, 'notas');
    expect(notas.find((n) => n.name === 'borrada.md')?.deleted).toBe(true);
    expect(notas.find((n) => n.name === 'nueva.md')?.deleted).toBe(false);
    expect(tree.find((n) => n.name === 'notas')?.deleted).toBe(false);
    expect(tree.find((n) => n.name === 'viejo')?.deleted).toBe(true);
    expect(collectFolderPaths(tree)).toEqual(['build', 'notas', 'viejo', 'viejo/sub']);
  });

  it('señala las carpetas con algo sin preparar a cualquier profundidad', () => {
    const folders = foldersWithUnstaged(
      { ...statuses, 'mixta/a.md': { index: 'D' }, 'mixta/sub/b.bin': { worktree: 'D' } },
      parse,
    );
    expect([...folders].sort()).toEqual(['build', 'mixta', 'mixta/sub', 'notas']);
  });

  it('suma los borrados a los hijos reales sin duplicar carpetas', () => {
    const deleted = buildDeletedTree(statuses, parse, (p) => p.endsWith('.md'));
    const real = [{ name: 'notas', isFolder: true }, { name: 'a.md', isFolder: false }];
    const merged = mergeDeleted(real, deleted, (n) => ({ name: n.name, isFolder: n.isFolder }));
    expect(merged.map((n) => n.name)).toEqual(['notas', 'viejo', 'a.md']);
    expect(childrenAt(deleted, 'notas').map((n) => n.name)).toEqual(['borrada.md']);
  });

  it('propaga M y A a carpetas ancestro (A solo si todo es nuevo, M si hay modificados)', () => {
    const map = folderGitStatuses(
      {
        'nuevos/sub/a.md': { index: 'A' },
        'nuevos/sub/b.md': { worktree: '?' },
        'mixta/sub/nuevo.md': { index: 'A' },
        'mixta/editado.md': { worktree: 'M' },
      },
      parse,
    );
    expect(map.get('nuevos/sub')).toEqual({ index: 'A' });
    expect(map.get('nuevos')).toEqual({ index: 'A' });
    expect(map.get('mixta/sub')).toEqual({ index: 'A' });
    expect(map.get('mixta')).toEqual({ worktree: 'M' });
  });
});
