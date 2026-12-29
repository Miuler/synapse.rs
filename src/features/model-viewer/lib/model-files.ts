export type ModelFormat = 'glb' | 'gltf' | 'stl' | 'obj' | '3mf';

export function modelFormat(path: string): ModelFormat {
  const ext = path.toLowerCase().split('.').pop();
  return ext === 'gltf' || ext === 'stl' || ext === 'obj' || ext === '3mf' ? ext : 'glb';
}

/** Con esquema (`https:`, `file:`) o `//servidor`: fuera de la bóveda. Una letra sola es una unidad de Windows. */
export function isExternalUri(uri: string): boolean {
  return /^(?:[a-z][a-z\d+.-]+:|[\\/]{2})/i.test(uri.trim());
}

/** Ruta de un archivo que el modelo nombra respecto a su carpeta, o `null` si sale de la bóveda. */
export function siblingPath(model: string, uri: string): string | null {
  let name = uri.trim().replace(/\\/g, '/');
  try {
    name = decodeURIComponent(name);
  } catch {
    // Un `%` suelto en el nombre
  }
  if (!name) return null;
  const absolute = /^(?:[a-z]:)?\//i;
  // Una ruta absoluta es del equipo que exportó el modelo: se busca el archivo junto a él
  if (absolute.test(name)) name = name.slice(name.lastIndexOf('/') + 1);
  const base = model.replace(/\\/g, '/');
  const root = absolute.exec(base)?.[0] ?? '';
  const parts = base.slice(root.length).split('/').slice(0, -1);
  for (const part of name.split('/')) {
    if (!part || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (!parts.length) return null;
    else parts.pop();
  }
  return parts.length ? root + parts.join('/') : null;
}

/** Archivos de materiales (`mtllib`) de un `.obj`; el nombre puede llevar espacios. */
export function objLibraries(text: string): string[] {
  return [...new Set([...text.matchAll(/^[ \t]*mtllib[ \t]+(.+?)[ \t]*\r?$/gm)].map((m) => m[1]))];
}
