import { parseYaml, stringifyYaml } from '@shared/obsidian-api/utils';

export interface ExtractedFrontmatter {
  hasFrontmatter: boolean;
  metadata: Record<string, any>;
  cleanContent: string;
}

/**
 * Separa el bloque de frontmatter YAML inicial (--- ... ---) del cuerpo de Markdown
 * y parsea los metadatos en un diccionario de clave-valor.
 */
export function extractFrontmatterAndBody(markdown: string): ExtractedFrontmatter {
  if (!markdown || typeof markdown !== 'string') {
    return { hasFrontmatter: false, metadata: {}, cleanContent: '' };
  }

  // Coincide con bloque frontmatter al inicio del archivo (permitiendo espacios al final de `---`)
  const match = markdown.match(/^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!match) {
    return { hasFrontmatter: false, metadata: {}, cleanContent: markdown };
  }

  const rawYaml = match[1];
  const cleanContent = markdown.slice(match[0].length);

  let metadata: Record<string, any> = {};
  if (rawYaml.trim().length > 0) {
    try {
      const parsed = parseYaml(rawYaml);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length > 0) {
        metadata = parsed;
      } else {
        // No es un bloque YAML de propiedades válido (ej. dos reglas horizontales `---` con contenido en medio):
        // jamás recortar el documento.
        return { hasFrontmatter: false, metadata: {}, cleanContent: markdown };
      }
    } catch (err) {
      console.warn('Error al parsear frontmatter en extractFrontmatterAndBody:', err);
      // Si el YAML es inválido, preservar el documento intacto para no borrar contenido.
      return { hasFrontmatter: false, metadata: {}, cleanContent: markdown };
    }
  }

  return {
    hasFrontmatter: true,
    metadata,
    cleanContent,
  };
}

/**
 * Reemplaza (o inserta) el bloque de frontmatter YAML al inicio del documento Markdown.
 * Garantiza que el cuerpo del documento nunca se pierda si el frontmatter original no es válido.
 */
export function replaceFrontmatter(markdown: string, metadata: Record<string, any>): string {
  const extracted = extractFrontmatterAndBody(markdown);
  // Si el archivo empieza con `---` pero no se pudo parsear un frontmatter válido,
  // abortar para evitar sobrescribir o duplicar/perder contenido.
  if (!extracted.hasFrontmatter && /^---[ \t]*\r?\n/.test(markdown)) {
    return markdown;
  }
  const { cleanContent } = extracted;
  const keys = Object.keys(metadata);
  if (keys.length === 0) {
    return cleanContent;
  }
  const yaml = stringifyYaml(metadata).trim();
  const body = cleanContent.startsWith('\n') ? cleanContent : `\n${cleanContent}`;
  return `---\n${yaml}\n---${body}`;
}
