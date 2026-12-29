import { resolveRelativePath, vaultApi } from '@entities/vault-item';
import { t } from '@shared/lib/i18n';

/**
 * Crea una nueva instancia de RegExp para buscar directivas {{#include <path>}}.
 * Usar una función constructora evita los problemas de estado (`lastIndex`) de las RegExp con bandera global.
 */
export function createIncludeRegex(): RegExp {
  return /\{\{#include\s+(?:["']?)([^"'}\n\r]+?)(?:["']?)\s*\}\}/g;
}

/**
 * Comprueba si un bloque de texto contiene al menos una directiva {{#include ...}}.
 */
export function hasIncludeDirective(code: string): boolean {
  return /\{\{#include\s+(?:["']?)([^"'}\n\r]+?)(?:["']?)\s*\}\}/.test(code);
}

/**
 * Si el archivo incluido contiene delimitadores Markdown ```mermaid ... ```,
 * los extrae para evitar anidamientos de bloques rotos.
 */
function cleanIncludedCode(content: string): string {
  let trimmed = content.trim();
  const blockMatch = trimmed.match(/^```(?:mermaid|mermair|mermai|merman)?\s*\n([\s\S]*?)\n```$/i);
  if (blockMatch) {
    return blockMatch[1].trim();
  }
  return trimmed;
}

/**
 * Preprocesa el texto sustituyendo recursivamente directivas {{#include ...}}
 * con el contenido del archivo obtenido a través de vaultRepository.
 */
export async function resolveIncludes(
  code: string,
  basePath?: string | null,
  visited = new Set<string>()
): Promise<string> {
  if (!code || typeof code !== 'string') return '';

  const regex = createIncludeRegex();
  const matches = [...code.matchAll(regex)];
  if (matches.length === 0) return code;

  let resolved = code;

  for (const match of matches) {
    const fullTag = match[0];
    const rawTarget = match[1].trim();

    const resolvedPath = resolveRelativePath(rawTarget, basePath);
    const rootPath = rawTarget.replace(/^\.\//, '').replace(/^\/+/, '');

    if (visited.has(resolvedPath) || visited.has(rootPath)) {
      throw new Error(t('readingView.includeCycle', { target: rawTarget }));
    }

    let note = await vaultApi.readNote(resolvedPath);
    let foundPath = resolvedPath;

    // Si no se encuentra con la ruta relativa, intentar desde la raíz de la bóveda
    if ((!note || !note.content) && rootPath !== resolvedPath) {
      const rootNote = await vaultApi.readNote(rootPath);
      if (rootNote && rootNote.content) {
        note = rootNote;
        foundPath = rootPath;
      }
    }

    // Si aún no se encuentra y no tiene extensión .mmd, probar añadiéndola
    if ((!note || !note.content) && !resolvedPath.endsWith('.mmd')) {
      const mmdNote = await vaultApi.readNote(`${resolvedPath}.mmd`);
      if (mmdNote && mmdNote.content) {
        note = mmdNote;
        foundPath = `${resolvedPath}.mmd`;
      }
    }

    if (note && typeof note.content === 'string') {
      const nextVisited = new Set(visited);
      nextVisited.add(foundPath);

      const cleanedContent = cleanIncludedCode(note.content);
      const expandedContent = await resolveIncludes(cleanedContent, foundPath, nextVisited);
      resolved = resolved.replace(fullTag, expandedContent);
    } else {
      throw new Error(
        t('readingView.includeNotFound', {
          target: rawTarget,
          resolved: resolvedPath,
          alt: rootPath !== resolvedPath ? t('readingView.includeOrPath', { path: rootPath }) : '',
        }),
      );
    }
  }

  return resolved;
}
