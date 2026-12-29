export interface ImageToken {
  from: number;
  to: number;
  raw: string;
  src: string;
  alt: string;
  title?: string;
  width?: string;
  height?: string;
}

/**
 * Parsea especificaciones de tamaño comunes en Markdown / Obsidian, ej:
 * "Mi foto|300" -> width: "300px"
 * "Mi foto|300x200" -> width: "300px", height: "200px"
 */
export function parseImageDimensions(altText: string): { cleanAlt: string; width?: string; height?: string } {
  const pipeIdx = altText.lastIndexOf('|');
  if (pipeIdx === -1) {
    return { cleanAlt: altText };
  }

  const dimPart = altText.slice(pipeIdx + 1).trim();
  const cleanAlt = altText.slice(0, pipeIdx).trim();

  const dimMatch = dimPart.match(/^(\d+)(?:x(\d+))?$/);
  if (dimMatch) {
    return {
      cleanAlt,
      width: `${dimMatch[1]}px`,
      height: dimMatch[2] ? `${dimMatch[2]}px` : undefined,
    };
  }

  return { cleanAlt: altText };
}

/**
 * Escanea un texto o línea buscando imágenes en formato Markdown estándar `![alt](url)`
 * y formato transclusión WikiLink `![[file]]`.
 */
export function extractImageTokens(lineText: string, lineOffset = 0): ImageToken[] {
  const tokens: ImageToken[] = [];

  // 1. Formato Markdown estándar: ![alt](src "title")
  const mdRegex = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+["']([^"']*)["'])?\)/g;
  for (const match of lineText.matchAll(mdRegex)) {
    if (match.index === undefined) continue;
    const raw = match[0];
    const rawAlt = match[1] || '';
    const src = match[2] || '';
    const title = match[3];

    const { cleanAlt, width, height } = parseImageDimensions(rawAlt);

    tokens.push({
      from: lineOffset + match.index,
      to: lineOffset + match.index + raw.length,
      raw,
      src,
      alt: cleanAlt,
      title,
      width,
      height,
    });
  }

  // 2. Formato WikiLink: ![[path|alt]] o [[path|alt]] (para archivos de imagen)
  const wikiRegex = /!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
  for (const match of lineText.matchAll(wikiRegex)) {
    if (match.index === undefined) continue;
    const raw = match[0];
    const src = match[1]?.trim() || '';
    const rawAlt = match[2]?.trim() || '';

    const filePart = src.split('#')[0].trim();

    // Solo considerar imágenes comunes o archivos Excalidraw si es sintaxis wiki
    const isImageExt = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif|tiff?|excalidraw(?:\.md|\.json)?)$/i.test(filePart);
    if (!isImageExt) continue;

    const { cleanAlt, width, height } = parseImageDimensions(rawAlt || filePart);

    tokens.push({
      from: lineOffset + match.index,
      to: lineOffset + match.index + raw.length,
      raw,
      src,
      alt: cleanAlt || filePart,
      width,
      height,
    });
  }

  return tokens;
}
