import { getObsidianBundle } from './bridge';
import type { SynapseApp } from './app';
import type { Plugin, PluginManifest } from './plugin';
import { createEl } from './dom';
import { recordSpan } from '../lib/perf-probe';

export interface PluginEntry {
  manifest: PluginManifest;
  instance: Plugin;
  dir: string;
  styleEl?: HTMLElement;
  enabled: boolean;
}

/**
 * ¿Puede ejecutarse este plugin en la bóveda? `digest` identifica exactamente sus archivos;
 * `approve` indica que el usuario acaba de pedirlo (instalar, actualizar o activar).
 */
export type PluginAuthorizer = (manifest: PluginManifest, digest: string, approve: boolean) => Promise<boolean>;

/** SHA-256 de las partes, cada una precedida de su tamaño para que no se confundan entre sí. */
async function digestOf(parts: Uint8Array[]): Promise<string> {
  const chunks = parts.flatMap((p) => [new Uint8Array(new BigUint64Array([BigInt(p.length)]).buffer), p]);
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', all));
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Cargador dinámico de plugins de Obsidian (PluginLoader).
 * Descubre, inyecta estilos CSS, evalúa código CommonJS/ESM empaquetado,
 * e inicia el ciclo de vida de los plugins de la comunidad.
 */
export class PluginLoader {
  readonly app: SynapseApp;
  readonly loadedPlugins = new Map<string, PluginEntry>();
  readonly plugins: Record<string, any> = {};

  /** Plugins activos sin cargar todavía: id → extensiones de archivo que los despiertan. */
  private readonly pending = new Map<string, string[]>();
  private readonly loading = new Map<string, Promise<PluginEntry>>();
  /** Plugins que el usuario no ha autorizado a ejecutarse en esta bóveda. */
  readonly blocked = new Set<string>();
  /** Huella de los archivos de cada plugin cargado (para la recarga automática). */
  private readonly digests = new Map<string, string>();

  constructor(
    app: SynapseApp,
    /** Decide si se ejecuta un plugin con esos archivos; sin ella se ejecutan todos. */
    private readonly authorize?: PluginAuthorizer,
  ) {
    this.app = app;
  }

  /**
   * Pone en marcha un plugin activo. Si su manifiesto declara `synapse.extensions`, espera a que se
   * abra un archivo de esos tipos; los demás se cargan ya (lo que aportan solo se sabe ejecutándolos).
   */
  async startPlugin(pluginId: string): Promise<void> {
    const raw = await this.app.vault.adapter.read(`.synapse/plugins/${pluginId}/manifest.json`);
    const extensions = (JSON.parse(raw) as PluginManifest).synapse?.extensions;
    if (Array.isArray(extensions) && extensions.length > 0) {
      this.pending.set(pluginId, extensions.map((e) => String(e).toLowerCase().replace(/^\./, '')));
      this.app.workspace.trigger('contributions-change');
    } else {
      await this.loadPlugin(pluginId);
    }
  }

  isPluginPending(pluginId: string): boolean {
    return this.pending.has(pluginId);
  }

  private pendingFor(path: string): string | undefined {
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    return [...this.pending].find(([, exts]) => exts.includes(ext))?.[0];
  }

  /** ¿Este archivo lo abre un plugin, cargado o en espera? */
  handlesFile(path: string): boolean {
    return this.app.workspace.hasPluginView(path) || this.pendingFor(path) !== undefined;
  }

  /** Carga el plugin en espera que abre este archivo, si lo hay. */
  async loadForFile(path: string): Promise<void> {
    const id = this.pendingFor(path);
    if (id) await this.loadPlugin(id);
  }

  /** Vuelve a cargar los plugins cuyos archivos cambiaron en disco (al desarrollarlos). */
  async reloadChanged(): Promise<string[]> {
    const reloaded: string[] = [];
    for (const entry of [...this.loadedPlugins.values()]) {
      const id = entry.manifest.id;
      try {
        const { digest } = await this.readFiles(entry.dir);
        if (digest === this.digests.get(id)) continue;
        await this.loadPluginFromDir(entry.dir, true);
        reloaded.push(id);
      } catch (e) {
        // A medio compilar: se reintenta en la siguiente vuelta
        console.warn(`[PluginLoader] No se pudo recargar ${id}:`, e);
      }
    }
    return reloaded;
  }

  /** Lee los archivos del plugin y calcula la huella de todo lo que se ejecuta o se aplica. */
  private async readFiles(dir: string) {
    const { adapter } = this.app.vault;
    if (!(await adapter.exists(`${dir}/manifest.json`))) {
      throw new Error(`[PluginLoader] manifest.json not found in ${dir}`);
    }
    if (!(await adapter.exists(`${dir}/main.js`))) {
      throw new Error(`[PluginLoader] main.js not found in ${dir}`);
    }
    const rawManifest = await adapter.read(`${dir}/manifest.json`);
    const manifest: PluginManifest = JSON.parse(rawManifest);
    const code = await adapter.read(`${dir}/main.js`);
    const css = (await adapter.exists(`${dir}/styles.css`)) ? await adapter.read(`${dir}/styles.css`) : '';
    const encode = (text: string) => new TextEncoder().encode(text);
    const parts: Uint8Array[] = [encode(rawManifest), encode(code), encode(css)];
    for (const file of manifest.synapse?.files ?? []) {
      parts.push(new Uint8Array(await adapter.readBinary(`${dir}/${file}`)));
    }
    return { manifest, code, css, digest: await digestOf(parts) };
  }

  /**
   * Escanea la carpeta de plugins `.synapse/plugins`
   * en la bóveda actual buscando archivos `manifest.json`.
   */
  async scanPlugins(): Promise<Array<{ dir: string; manifest: PluginManifest }>> {
    const results: Array<{ dir: string; manifest: PluginManifest }> = [];
    const searchDirs = ['.synapse/plugins'];

    for (const baseDir of searchDirs) {
      const exists = await this.app.vault.adapter.exists(baseDir);
      if (!exists) continue;

      const listed = await this.app.vault.adapter.list(baseDir);
      for (const folder of listed.folders) {
        const manifestPath = `${folder}/manifest.json`;
        if (await this.app.vault.adapter.exists(manifestPath)) {
          try {
            const raw = await this.app.vault.adapter.read(manifestPath);
            const manifest: PluginManifest = JSON.parse(raw);
            if (manifest.id) {
              results.push({ dir: folder, manifest });
            }
          } catch (e) {
            console.warn(`[PluginLoader] Error al parsear ${manifestPath}:`, e);
          }
        }
      }
    }

    return results;
  }

  /**
   * Carga, inyecta y activa un plugin desde su carpeta en la bóveda.
   */
  async loadPluginFromDir(pluginDir: string, approve = false): Promise<PluginEntry> {
    const cleanDir = pluginDir.replace(/^\/+|\/+$/g, '');
    let spanStart = performance.now();
    const { manifest, code, css, digest } = await this.readFiles(cleanDir);
    recordSpan(`plugin ${manifest.id}: leer archivos`, spanStart);
    manifest.dir = cleanDir;

    if (this.authorize && !(await this.authorize(manifest, digest, approve))) {
      this.blocked.add(manifest.id);
      if (this.pending.delete(manifest.id)) this.app.workspace.trigger('contributions-change');
      throw new Error(`Plugin '${manifest.id}' is not allowed to run in this vault`);
    }
    this.blocked.delete(manifest.id);

    // Si ya estaba cargado, descargarlo primero
    if (this.loadedPlugins.has(manifest.id)) {
      await this.unloadPlugin(manifest.id);
    }

    // 1. Inyectar estilos CSS si existen
    let styleEl: HTMLElement | undefined;
    if (css) {
      styleEl = createEl('style', {
        text: css,
        attr: { id: `synapse-plugin-${manifest.id}` },
      });
      if (typeof document !== 'undefined' && document.head) {
        document.head.appendChild(styleEl);
      }
    }

    // 2. Evaluar main.js con el shim del módulo 'obsidian'
    const obsidianBundle = getObsidianBundle(this.app);

    const targetGlobal: any = typeof window !== 'undefined' ? window : (globalThis as any);
    const customRequire = (moduleId: string) => {
      if (moduleId === 'obsidian') return obsidianBundle;
      if (moduleId === 'moment') return obsidianBundle.moment;
      if (targetGlobal && typeof targetGlobal.require === 'function') {
        return targetGlobal.require(moduleId);
      }
      throw new Error(`[Plugin ${manifest.id}] Cannot find module '${moduleId}'`);
    };

    const moduleObj = { exports: {} as any };
    const exportsObj = moduleObj.exports;

    try {
      // Wrapper de evaluación de módulo CommonJS estándar
      spanStart = performance.now();
      const factory = new Function('require', 'module', 'exports', code);
      factory(customRequire, moduleObj, exportsObj);
      recordSpan(`plugin ${manifest.id}: evaluar main.js`, spanStart);
    } catch (err) {
      styleEl?.remove();
      throw new Error(`[PluginLoader] Failed to evaluate main.js for ${manifest.id}: ${err}`);
    }

    const PluginClass = moduleObj.exports.default || moduleObj.exports;
    if (typeof PluginClass !== 'function') {
      styleEl?.remove();
      throw new Error(`[PluginLoader] Plugin ${manifest.id} did not export a valid plugin class`);
    }

    // 3. Instanciar e iniciar ciclo de vida
    spanStart = performance.now();
    const instance: Plugin = new PluginClass(this.app, manifest);
    recordSpan(`plugin ${manifest.id}: constructor`, spanStart);
    this.plugins[manifest.id] = instance;

    const entry: PluginEntry = {
      manifest,
      instance,
      dir: cleanDir,
      styleEl,
      enabled: true,
    };

    this.loadedPlugins.set(manifest.id, entry);
    this.digests.set(manifest.id, digest);

    spanStart = performance.now();
    await instance.load();
    recordSpan(`plugin ${manifest.id}: load()`, spanStart);
    // Ya registró sus propias extensiones: deja de estar en espera
    this.pending.delete(manifest.id);
    this.app.workspace.trigger('contributions-change');

    return entry;
  }

  /**
   * Descarga y desactiva un plugin en ejecución, limpiando estilos y liberando recursos.
   */
  async unloadPlugin(pluginId: string): Promise<void> {
    if (this.pending.delete(pluginId)) this.app.workspace.trigger('contributions-change');
    const entry = this.loadedPlugins.get(pluginId);
    if (!entry) return;

    try {
      await entry.instance.unload();
    } catch (e) {
      console.error(`[PluginLoader] Error al descargar ${pluginId}:`, e);
    }

    delete this.plugins[pluginId];

    if (entry.styleEl) {
      entry.styleEl.remove();
    }

    this.loadedPlugins.delete(pluginId);
  }

  /**
   * Carga un plugin específico por su ID buscando en la carpeta de plugins de Synapse.
   */
  async loadPlugin(pluginId: string, approve = false): Promise<PluginEntry> {
    // Dos pestañas pueden despertar a la vez el mismo plugin
    const running = this.loading.get(pluginId);
    if (running) return running;
    const load = (async () => {
      const dir = `.synapse/plugins/${pluginId}`;
      if (!(await this.app.vault.adapter.exists(`${dir}/manifest.json`))) {
        throw new Error(`[PluginLoader] Plugin '${pluginId}' not found in .synapse/plugins`);
      }
      return this.loadPluginFromDir(dir, approve);
    })();
    this.loading.set(pluginId, load);
    try {
      return await load;
    } finally {
      this.loading.delete(pluginId);
    }
  }

  /**
   * Escanea y carga todos los plugins disponibles o habilitados en la bóveda actual.
   */
  async loadAllPlugins(): Promise<PluginEntry[]> {
    const discovered = await this.scanPlugins();
    const loaded: PluginEntry[] = [];
    for (const item of discovered) {
      try {
        const entry = await this.loadPluginFromDir(item.dir);
        loaded.push(entry);
        console.log(`[PluginLoader] Plugin cargado exitosamente: ${item.manifest.name} (${item.manifest.id})`);
      } catch (err) {
        console.warn(`[PluginLoader] Error al cargar plugin desde ${item.dir}:`, err);
      }
    }
    return loaded;
  }

  /**
   * Determina si un plugin está actualmente cargado y activo en memoria.
   */
  isPluginLoaded(pluginId: string): boolean {
    return this.loadedPlugins.has(pluginId);
  }

  /**
   * Obtiene la instancia activa de un plugin por su ID.
   */
  getPlugin(pluginId: string): Plugin | undefined {
    return this.loadedPlugins.get(pluginId)?.instance;
  }

  /**
   * Lista todos los plugins cargados actualmente.
   */
  getLoadedPlugins(): PluginEntry[] {
    return Array.from(this.loadedPlugins.values());
  }
}
