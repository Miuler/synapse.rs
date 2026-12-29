/**
 * Normaliza y resuelve una ruta relativa de include con respecto a la carpeta del archivo base.
 *
 * Ejemplos:
 * - resolveRelativePath("sequences/diag.mmd", "src/diagrams_report.md") -> "src/sequences/diag.mmd"
 * - resolveRelativePath("./sequences/diag.mmd", "src/diagrams_report.md") -> "src/sequences/diag.mmd"
 * - resolveRelativePath("../diag.mmd", "src/sequences/diag.mmd") -> "src/diag.mmd"
 * - resolveRelativePath("/sequences/diag.mmd", "src/diagrams_report.md") -> "sequences/diag.mmd"
 */
export function resolveRelativePath(targetPath: string, basePath?: string | null): string {
  let cleanTarget = targetPath.trim().replace(/^['"]|['"]$/g, '').replace(/\\/g, '/');

  // Si empieza con '/', se considera relativa a la raíz de la bóveda
  if (cleanTarget.startsWith('/')) {
    return cleanTarget.replace(/^\/+/, '');
  }

  // Si no hay archivo base conocido, quitar prefijo './' y retornar
  if (!basePath) {
    return cleanTarget.replace(/^\.\//, '');
  }

  const normalizedBase = basePath.replace(/\\/g, '/');
  const lastSlash = normalizedBase.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? normalizedBase.slice(0, lastSlash) : '';

  if (cleanTarget.startsWith('./')) {
    cleanTarget = cleanTarget.slice(2);
  }

  const baseSegments = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const targetSegments = cleanTarget.split('/').filter(Boolean);

  for (const seg of targetSegments) {
    if (seg === '..') {
      if (baseSegments.length > 0) {
        baseSegments.pop();
      }
    } else if (seg !== '.') {
      baseSegments.push(seg);
    }
  }

  return baseSegments.join('/');
}
