// La carpeta de tareas de un tablero no se lista aparte: se despliega desde su archivo.
import { boardFolder } from '@shared/lib/board-protection';

interface TreeNode<T> {
  relativePath: string;
  isFolder: boolean;
  taskFolder?: T;
}

/** Entre hermanos, la carpeta de cada tablero presente pasa a colgar de su `.board.md`. */
export function nestBoardFolders<T extends TreeNode<T>>(siblings: T[]): T[] {
  const boards = new Set(siblings.flatMap((n) => (n.isFolder ? [] : (boardFolder(n.relativePath) ?? []))));
  if (!boards.size) return siblings;
  const folders = new Map(siblings.filter((n) => n.isFolder && boards.has(n.relativePath)).map((n) => [n.relativePath, n]));
  if (!folders.size) return siblings;
  return siblings.flatMap((node) => {
    if (node.isFolder) return folders.has(node.relativePath) ? [] : [node];
    const taskFolder = folders.get(boardFolder(node.relativePath) ?? '');
    return [taskFolder ? { ...node, taskFolder } : node];
  });
}
