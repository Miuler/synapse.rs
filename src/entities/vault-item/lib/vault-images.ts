// URL de las imágenes de la bóveda para el webview, y aviso cuando cambian en disco.
import { isTauriEnvironment } from '@shared/api';
import { vaultApi } from '../api/vault.api';
import { resolveRelativePath } from './relative-path';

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
