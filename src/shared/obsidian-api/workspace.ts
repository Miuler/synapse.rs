import type { VaultRepository } from '@shared/repositories';
import { Events } from './events';
import {
  TFile,
  type SynapseVaultLike,
  type SynapseWorkspaceLike,
} from './types';
import { WorkspaceLeaf } from './leaf';
import { DefaultMarkdownView, TextFileView, View } from './view';
import { ExcalidrawView, VIEW_TYPE_EXCALIDRAW } from './integrations/excalidraw/excalidraw-view';
import type { SynapseApp } from './app';

export class SynapseWorkspace extends Events implements SynapseWorkspaceLike {
  private appInstance?: SynapseApp;
  private readonly viewCreators: Map<string, (leaf: WorkspaceLeaf) => View> = new Map();
  private readonly extensionViewTypes: Map<string, string> = new Map();
  private readonly leaves: Set<WorkspaceLeaf> = new Set();
  private readonly rightLeaves: Set<WorkspaceLeaf> = new Set();
  private readonly leftLeaves: Set<WorkspaceLeaf> = new Set();
  private readonly editorExtensions: any[] = [];
  activeLeaf: WorkspaceLeaf | null = null;
  private lastActivePath: string | null = null;
  layoutReady = true;
  private readonly hoverLinkSources: Map<string, any> = new Map();

  /**
   * Elemento raíz del área de trabajo (utilizado por plugins para inyectar estilos o escuchar eventos globales).
   */
  get containerEl(): HTMLElement {
    if (typeof document !== 'undefined') {
      return (document.querySelector('.workspace') as HTMLElement) || document.body;
    }
    return {} as HTMLElement;
  }

  /**
   * Notifica a los editores abiertos que deben refrescar sus opciones y extensiones activas.
   */
  updateOptions(): void {
    this.trigger('update-options');
  }

  /**
   * Retorna la hoja de trabajo más recientemente enfocada.
   */
  getMostRecentLeaf(): WorkspaceLeaf | null {
    return this.activeLeaf || this.leaves.values().next().value || null;
  }

  /**
   * Registra una fuente personalizada de vista previa al pasar el cursor (Hover Link).
   */
  registerHoverLinkSource(source: string, info: any): void {
    this.hoverLinkSources.set(source, info);
  }

  /**
   * Desregistra una fuente de vista previa al pasar el cursor.
   */
  unregisterHoverLinkSource(source: string): void {
    this.hoverLinkSources.delete(source);
  }

  /**
   * Ejecuta el callback una vez que el layout de la interfaz está completamente listo.
   */
  onLayoutReady(callback: () => any): void {
    if (this.layoutReady) {
      setTimeout(callback, 0);
    } else {
      this.on('layout-change', () => {
        if (this.layoutReady) callback();
      });
    }
  }

  constructor(
    private readonly repository: VaultRepository,
    private readonly vault: SynapseVaultLike
  ) {
    super();
    void this.loadActivePath();

    // Registrar vista por defecto de Markdown
    this.registerView('markdown', (leaf) => new DefaultMarkdownView(leaf));

    // Registrar vista y extensiones canónicas de Excalidraw
    this.registerView(VIEW_TYPE_EXCALIDRAW, (leaf) => new ExcalidrawView(leaf));
    this.registerExtensions(['excalidraw', 'excalidraw.json', 'excalidraw.md'], VIEW_TYPE_EXCALIDRAW);
  }

  /**
   * Conecta la instancia de SynapseApp al espacio de trabajo.
   */
  setApp(app: SynapseApp): void {
    this.appInstance = app;
  }

  get app(): SynapseApp {
    if (!this.appInstance) {
      throw new Error('[SynapseWorkspace] appInstance has not been connected yet');
    }
    return this.appInstance;
  }

  /**
   * Registra una vista personalizada para un tipo específico (ej. VIEW_TYPE_EXCALIDRAW).
   * Los plugins como Excalidraw invocan este método durante `plugin.onload()`.
   */
  registerView(type: string, viewCreator: (leaf: WorkspaceLeaf) => View): () => void {
    const previous = this.viewCreators.get(type);
    this.viewCreators.set(type, viewCreator);
    // Al deshacer vuelve el visor que había (el plugin de Excalidraw reemplaza el de Synapse)
    return () => {
      if (this.viewCreators.get(type) !== viewCreator) return;
      if (previous) this.viewCreators.set(type, previous);
      else this.viewCreators.delete(type);
    };
  }

  /**
   * Registra qué tipo de vista debe manejar una lista de extensiones de archivo.
   * (ej: `registerExtensions(['excalidraw', 'excalidraw.md'], 'excalidraw')`).
   */
  registerExtensions(extensions: string[], viewType: string): () => void {
    const previous = extensions.map((ext) => {
      const clean = ext.toLowerCase().replace(/^\./, '');
      const before = this.extensionViewTypes.get(clean);
      this.extensionViewTypes.set(clean, viewType);
      return [clean, before] as const;
    });
    this.trigger('contributions-change');
    return () => {
      for (const [ext, before] of previous) {
        if (this.extensionViewTypes.get(ext) !== viewType) continue;
        if (before) this.extensionViewTypes.set(ext, before);
        else this.extensionViewTypes.delete(ext);
      }
      this.trigger('contributions-change');
    };
  }

  /** ¿Un plugin activo aporta el visor de este archivo? Markdown y Excalidraw los abre siempre Synapse. */
  hasPluginView(path: string): boolean {
    const type = this.getViewTypeForExtension(path.split('.').pop() ?? '');
    return type !== 'markdown' && type !== VIEW_TYPE_EXCALIDRAW && this.viewCreators.has(type);
  }

  /** Abre el archivo con el visor de su plugin dentro de `host` (una pestaña de Synapse). */
  async openInHost(host: HTMLElement, path: string): Promise<WorkspaceLeaf> {
    const leaf = new WorkspaceLeaf(this.app);
    this.leaves.add(leaf);
    host.appendChild(leaf.containerEl);
    const found = await this.vault.getAbstractFileByPath(path);
    try {
      await leaf.openFile(found instanceof TFile ? found : new TFile(this.vault, path), { active: false });
    } catch (e) {
      leaf.detach();
      throw e;
    }
    return leaf;
  }

  /**
   * Retorna la función constructora registrada para un tipo de vista dado.
   */
  getViewCreator(type: string): ((leaf: WorkspaceLeaf) => View) | undefined {
    return this.viewCreators.get(type);
  }

  /**
   * Resuelve el viewType correspondiente a una extensión de archivo.
   * Si no hay vista registrada, devuelve 'markdown' por defecto.
   */
  getViewTypeForExtension(extension: string): string {
    const clean = extension.toLowerCase().replace(/^\./, '');
    return this.extensionViewTypes.get(clean) || 'markdown';
  }

  /**
   * Resuelve el viewType correspondiente a un archivo específico (TFile).
   * Considera extensiones compuestas (.excalidraw.md), frontmatter de Obsidian
   * (ej: `excalidraw-plugin: parsed`), o la extensión simple del archivo.
   */
  getViewTypeForFile(file: TFile): string {
    const lowerName = file.name.toLowerCase();

    // 1. Extensiones compuestas registradas (ej. 'excalidraw.md')
    for (const [ext, viewType] of this.extensionViewTypes.entries()) {
      if (ext.includes('.') && lowerName.endsWith('.' + ext)) {
        return viewType;
      }
    }

    // 2. Extensión directa
    const simpleExt = file.extension.toLowerCase();
    if (this.extensionViewTypes.has(simpleExt)) {
      return this.extensionViewTypes.get(simpleExt)!;
    }

    // 3. Inspeccionar frontmatter para plugins registrados (ej: excalidraw-plugin)
    if (this.appInstance) {
      const cache = this.appInstance.metadataCache.getFileCacheSync(file);
      if (
        cache?.frontmatter &&
        cache.frontmatter['excalidraw-plugin'] &&
        this.viewCreators.has(VIEW_TYPE_EXCALIDRAW)
      ) {
        return VIEW_TYPE_EXCALIDRAW;
      }
    }

    return 'markdown';
  }

  /**
   * Obtiene o crea una hoja de trabajo (WorkspaceLeaf).
   */
  getLeaf(newLeaf?: boolean | 'split' | 'tab' | 'window'): WorkspaceLeaf {
    if (!newLeaf && this.activeLeaf) {
      return this.activeLeaf;
    }

    const leaf = new WorkspaceLeaf(this.app);
    this.leaves.add(leaf);
    this.setActiveLeaf(leaf);
    return leaf;
  }

  /**
   * Obtiene o crea una hoja de trabajo (WorkspaceLeaf) ubicada en el panel lateral derecho.
   * Si `split` es falso y ya existe una hoja en el panel derecho, la reutiliza.
   */
  getRightLeaf(split?: boolean): WorkspaceLeaf {
    if (!split && this.rightLeaves.size > 0) {
      const existing = this.rightLeaves.values().next().value;
      if (existing) return existing;
    }
    const leaf = this.getLeaf(true);
    this.rightLeaves.add(leaf);
    return leaf;
  }

  /**
   * Obtiene o crea una hoja de trabajo (WorkspaceLeaf) ubicada en el panel lateral izquierdo.
   * Si `split` es falso y ya existe una hoja en el panel izquierdo, la reutiliza.
   */
  getLeftLeaf(split?: boolean): WorkspaceLeaf {
    if (!split && this.leftLeaves.size > 0) {
      const existing = this.leftLeaves.values().next().value;
      if (existing) return existing;
    }
    const leaf = this.getLeaf(true);
    this.leftLeaves.add(leaf);
    return leaf;
  }

  /**
   * Crea una nueva hoja dividiendo un panel existente.
   */
  createLeafBySplit(_leaf: WorkspaceLeaf, _direction?: 'horizontal' | 'vertical', _before?: boolean): WorkspaceLeaf {
    return this.getLeaf(true);
  }

  /**
   * Registra una extensión de CodeMirror 6 aplicable a los editores de Markdown.
   * Dispara el evento 'editor-extensions-change'.
   */
  registerEditorExtension(extension: any): void {
    this.editorExtensions.push(extension);
    this.trigger('editor-extensions-change', this.editorExtensions);
  }

  /**
   * Desregistra una extensión de CodeMirror 6 previamente registrada.
   * Dispara el evento 'editor-extensions-change'.
   */
  unregisterEditorExtension(extension: any): void {
    const index = this.editorExtensions.indexOf(extension);
    if (index !== -1) {
      this.editorExtensions.splice(index, 1);
      this.trigger('editor-extensions-change', this.editorExtensions);
    }
  }

  /**
   * Retorna todas las extensiones de CodeMirror 6 registradas actualmente.
   */
  getEditorExtensions(): any[] {
    return [...this.editorExtensions];
  }

  /**
   * Establece la hoja de trabajo activa y emite 'active-leaf-change'.
   */
  setActiveLeaf(leaf: WorkspaceLeaf, _params?: { focus?: boolean }): void {
    this.activeLeaf = leaf;
    this.trigger('active-leaf-change', leaf);
    if (leaf.view && (leaf.view as any).file instanceof TFile) {
      this.trigger('file-open', (leaf.view as any).file);
    }
  }

  /**
   * Itera sobre todas las hojas de trabajo abiertas en el espacio de trabajo.
   */
  /** Guarda lo pendiente en los visores de plugins abiertos. */
  async savePluginViews(inScope: (path: string) => boolean = () => true): Promise<void> {
    for (const { view } of [...this.leaves]) {
      if (!(view instanceof TextFileView) || !view.file) continue;
      const { path } = view.file;
      if (!inScope(path) || !this.hasPluginView(path) || view.getViewData() === view.data) continue;
      await view.save().catch((e) => console.error(`[Workspace] No se pudo guardar ${path}:`, e));
    }
  }

  iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => any): void {
    for (const leaf of this.leaves) {
      callback(leaf);
    }
  }

  /**
   * Retorna todas las hojas de trabajo que tengan una vista del tipo especificado.
   */
  getLeavesOfType(type: string): WorkspaceLeaf[] {
    return Array.from(this.leaves).filter((leaf) => leaf.view?.getViewType() === type);
  }

  /**
   * Retorna la vista activa si coincide con la clase solicitada, o null en caso contrario.
   */
  getActiveViewOfType<T extends View>(type: new (...args: any[]) => T): T | null {
    if (this.activeLeaf?.view instanceof type) {
      return this.activeLeaf.view as T;
    }
    return null;
  }

  /**
   * Remueve una hoja de trabajo del registro activo del workspace.
   */
  removeLeaf(leaf: WorkspaceLeaf): void {
    this.leaves.delete(leaf);
    this.rightLeaves.delete(leaf);
    this.leftLeaves.delete(leaf);
    if (this.activeLeaf === leaf) {
      this.activeLeaf = this.leaves.values().next().value || null;
      this.trigger('active-leaf-change', this.activeLeaf);
    }
  }

  /**
   * Cierra y destruye todas las hojas montadas de un tipo dado.
   */
  detachLeavesOfType(type: string): void {
    for (const leaf of this.leaves) {
      if (leaf.view && leaf.view.getViewType() === type) {
        leaf.detach();
      }
    }
  }

  /**
   * Obtiene el archivo actualmente activo en las pestañas del espacio de trabajo.
   */
  /**
   * Archivo activo, de forma síncrona como en Obsidian: el de la hoja activa o, si no, la pestaña
   * activa de Synapse (ruta cacheada; la página la actualiza con `setActivePath`).
   */
  getActiveFile(): TFile | null {
    if (this.activeLeaf?.view && (this.activeLeaf.view as any).file instanceof TFile) {
      return (this.activeLeaf.view as any).file;
    }

    const activePath = this.lastActivePath;
    if (!activePath || activePath.startsWith('empty://')) return null;

    const file = this.vault.getAbstractFileByPath(activePath);
    if (file instanceof TFile) return file;

    return new TFile(this.vault, activePath);
  }

  /** Ruta de la pestaña activa de Synapse (la informa la página al cambiar de pestaña). */
  setActivePath(path: string | null): void {
    this.lastActivePath = path;
  }

  /** Toma la pestaña activa guardada mientras la página aún no informó ninguna. */
  private async loadActivePath(): Promise<void> {
    try {
      const state = await this.repository.getOpenTabsState();
      if (this.lastActivePath === null) this.lastActivePath = state?.active_tab ?? null;
    } catch {
      // Sin estado de pestañas: no hay archivo activo
    }
  }

  /**
   * Resuelve y abre un archivo a partir de un texto de enlace (wikilink o ruta relativa).
   */
  async openLinkText(linktext: string, sourcePath: string, newLeaf?: boolean): Promise<TFile | null> {
    const resolvedPath = await this.repository.resolveVaultLink(linktext, sourcePath);
    const target = resolvedPath || linktext.replace(/^\[\[(.*)\]\]$/, '$1').trim();
    const file = await this.vault.getAbstractFileByPath(target);
    const result = file instanceof TFile ? file : null;

    if (result) {
      const leaf = this.getLeaf(newLeaf);
      await leaf.openFile(result);
    }

    return result;
  }

  /**
   * Dispara el evento canónico 'file-open' a los plugins y observadores registrados.
   */
  triggerFileOpen(file: TFile | null): void {
    this.trigger('file-open', file);
  }

  /**
   * Dispara el evento canónico 'active-leaf-change' a los plugins y observadores registrados.
   */
  triggerActiveLeafChange(leaf: WorkspaceLeaf | null): void {
    this.trigger('active-leaf-change', leaf);
  }

  /**
   * Dispara el evento canónico 'layout-change' a los plugins y observadores registrados.
   */
  triggerLayoutChange(): void {
    this.trigger('layout-change');
  }

  /**
   * Retorna una representación del diseño del workspace.
   */
  getLayout(): any {
    return {
      type: 'root',
      children: Array.from(this.leaves).map((l) => l.getViewState()),
    };
  }
}
