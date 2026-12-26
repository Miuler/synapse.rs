/** Las rutas que de verdad se pueden mover a `destDir`: ni ya están ahí, ni son esa carpeta o la contienen. */
export function movablePaths(paths: string[], destDir: string): string[] {
  return paths.filter((p) => {
    const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    return parent !== destDir && destDir !== p && !destDir.startsWith(`${p}/`);
  });
}
