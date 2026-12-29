import { vaultApi } from '@entities/vault-item';
import { isTauriEnvironment } from '@shared/api';
import { resolveRelativePath } from './include-resolver';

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

const imageUrlCache = new Map<string, string>();

const VAULT_IMAGE = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|avif|tiff?|excalidraw(?:\.md|\.json)?)$/i;

// El webview guarda en caché cada URL de asset: una imagen que cambia en disco necesita otra URL
let baseVersion = Date.now();
/** Versión de las imágenes cambiadas desde entonces, por ruta relativa a la bóveda. */
const changedVersions = new Map<string, number>();
const imageListeners = new Set<() => void>();
let lastVersion = baseVersion;

/** Las imágenes de esas rutas (todas, si no se indican) se vuelven a leer del disco. */
export function refreshVaultImages(paths?: string[]) {
  const images = paths?.map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '')).filter((p) => VAULT_IMAGE.test(p));
  if (images?.length === 0) return;
  lastVersion = Math.max(Date.now(), lastVersion + 1);
  if (images) {
    for (const path of images) changedVersions.set(path, lastVersion);
  } else {
    baseVersion = lastVersion;
    changedVersions.clear();
  }
  imageUrlCache.clear();
  for (const listener of [...imageListeners]) listener();
}

/** Avisa cuando hay que volver a pedir las imágenes; devuelve cómo dejar de escuchar. */
export function onVaultImagesChanged(listener: () => void): () => void {
  watchVaultImages();
  imageListeners.add(listener);
  return () => imageListeners.delete(listener);
}

let watching = false;
function watchVaultImages() {
  if (watching || !isTauriEnvironment()) return;
  watching = true;
  vaultApi
    .onFilesChanged(({ paths, deleted }) => refreshVaultImages([...paths, ...deleted]))
    .catch((err) => {
      watching = false;
      console.warn('No se pudieron vigilar los cambios de las imágenes:', err);
    });
}

function versionedUrl(url: string, absPath: string): string {
  const path = absPath.replace(/\\/g, '/');
  let version = baseVersion;
  for (const [changed, v] of changedVersions) if (path.endsWith(`/${changed}`)) version = Math.max(version, v);
  return `${url}${url.includes('?') ? '&' : '?'}v=${version}`;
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

/**
 * Resuelve una ruta de imagen (local relativa a la bóveda o remota) a una URL válida
 * para ser consumida de forma segura por el WebView.
 */
export async function resolveVaultImageUrl(rawSrc: string, basePath?: string | null): Promise<string> {
  let cleanSrc = rawSrc.trim().replace(/^['"]|['"]$/g, '');
  if (!cleanSrc) return '';

  // Quitar posible ancla (#seccion) para la carga física de la imagen
  cleanSrc = cleanSrc.split('#')[0].trim();

  // Decodificar posibles caracteres escapados (por ejemplo %20 para espacios)
  try {
    cleanSrc = decodeURIComponent(cleanSrc);
  } catch {
    // Mantener original si la decodificación falla
  }

  // Protocolos remotos o URLs ya preparadas
  if (/^(?:https?:\/\/|data:|blob:|asset:\/\/)/i.test(cleanSrc)) {
    return cleanSrc;
  }

  const cacheKey = `${basePath ?? ''}::${cleanSrc}`;
  if (imageUrlCache.has(cacheKey)) {
    return imageUrlCache.get(cacheKey)!;
  }

  // 1. Resolver la ruta en el backend y servir el archivo por el protocolo de assets de Tauri:
  // el webview lo lee directamente, sin pasar la imagen en base64 por el IPC. La data URL queda
  // como último recurso si la ruta no se puede resolver.
  if (isTauriEnvironment()) {
    watchVaultImages();
    const startedAt = lastVersion;
    // Si algo cambió mientras se resolvía, esa URL ya es vieja: no se guarda
    const remember = (url: string) => {
      if (startedAt === lastVersion) imageUrlCache.set(cacheKey, url);
      return url;
    };
    try {
      const absPath = await vaultApi.resolveAssetFilePath(cleanSrc, basePath);
      if (absPath) {
        return remember(versionedUrl(vaultApi.resolveAssetUrl(absPath), absPath));
      }
      const dataUrl = await vaultApi.readAssetDataUrl(cleanSrc, basePath);
      if (dataUrl) {
        return remember(dataUrl);
      }
    } catch (err) {
      console.warn(`Error resolviendo ruta para imagen "${cleanSrc}":`, err);
    }
    // No está, o hay varias con ese nombre (ambigua): sin URL inventada, para poder avisar
    return '';
  }

  // 2. Fallback para entorno desconectado o pruebas
  const resolvedPath = resolveRelativePath(cleanSrc, basePath);
  const fallbackUrl = vaultApi.resolveAssetUrl(resolvedPath);
  return fallbackUrl;
}
