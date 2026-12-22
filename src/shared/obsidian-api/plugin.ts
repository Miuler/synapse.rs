import { Component } from './component';
import type { SynapseApp } from './app';
import type { Command } from './command';
import type { PluginSettingTab } from './setting';
import type { WorkspaceLeaf } from './leaf';
import type { View } from './view';

/**
 * Manifiesto canónico de un plugin de Obsidian (manifest.json).
 */
export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  minAppVersion?: string;
  description?: string;
  author?: string;
  authorUrl?: string;
  isDesktopOnly?: boolean;
  /** Carpeta del plugin en la bóveda (la pone el cargador, como en Obsidian). */
  dir?: string;
  /** Datos propios de Synapse; Obsidian los ignora. */
  synapse?: {
    /** Extensiones de archivo que abre: el plugin no se carga hasta abrir uno. */
    extensions?: string[];
    /** Archivos `.wasm` que se instalan junto a `main.js`. */
    files?: string[];
  };
  [key: string]: any;
}

/**
 * Clase base canónica Plugin de Obsidian.
 * Todo plugin de la comunidad (incluyendo `obsidian-excalidraw-plugin`) hereda de esta clase.
 */
export abstract class Plugin extends Component {
  readonly app: SynapseApp;
  readonly manifest: PluginManifest;

  constructor(app: SynapseApp, manifest: PluginManifest) {
    super();
    this.app = app;
    this.manifest = manifest;
  }

  private readonly warned = new Set<string>();

  /** Función de Obsidian que Synapse acepta sin aplicarla: se avisa una vez al autor del plugin. */
  private warnUnsupported(method: string): void {
    if (this.warned.has(method)) return;
    this.warned.add(method);
    console.warn(`[Plugin ${this.manifest.id}] ${method}() is not supported by Synapse yet: it has no effect`);
  }

  /**
   * Carga los datos persistidos de configuración del plugin (`data.json`).
   * Busca en `.synapse/plugins/<id>/data.json`.
   */
  async loadData(): Promise<any> {
    const primaryPath = `.synapse/plugins/${this.manifest.id}/data.json`;

    if (await this.app.vault.adapter.exists(primaryPath)) {
      try {
        const text = await this.app.vault.adapter.read(primaryPath);
        return JSON.parse(text);
      } catch (e) {
        console.warn(`[Plugin ${this.manifest.id}] Error al leer data.json:`, e);
      }
    }

    return null;
  }

  /**
   * Guarda los datos de configuración del plugin en `.synapse/plugins/<id>/data.json`.
   */
  async saveData(data: any): Promise<void> {
    const dir = `.synapse/plugins/${this.manifest.id}`;
    if (!(await this.app.vault.adapter.exists(dir))) {
      await this.app.vault.adapter.mkdir(dir);
    }
    const path = `${dir}/data.json`;
    const json = JSON.stringify(data, null, 2);
    await this.app.vault.adapter.write(path, json);
  }

  /**
   * Registra un comando en la paleta de comandos de Synapse.
   * Se desregistra automáticamente cuando el plugin se descarga.
   */
  addCommand(command: Command): Command {
    const commandId = command.id.includes(':') ? command.id : `${this.manifest.id}:${command.id}`;
    const fullCommand: Command = {
      ...command,
      id: commandId,
    };

    this.app.commands.addCommand(fullCommand);
    this.register(() => {
      this.app.commands.removeCommand(commandId);
    });

    return fullCommand;
  }

  /**
   * Registra una pestaña de configuración en el diálogo de ajustes de Synapse.
   * Se remueve automáticamente al descargar el plugin.
   */
  addSettingTab(settingTab: PluginSettingTab): void {
    this.app.setting.addSettingTab(settingTab);
    this.register(() => {
      this.app.setting.removeSettingTab(settingTab);
    });
  }

  /**
   * Añade un icono de acceso directo en la barra lateral Ribbon de Synapse.
   * Se remueve automáticamente al descargar el plugin.
   */
  addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => any): HTMLElement {
    const el = this.app.ribbon.addRibbonIcon(icon, title, callback);
    this.register(() => {
      this.app.ribbon.removeRibbonIcon(el);
    });
    return el;
  }

  /**
   * Añade un indicador o widget en la barra de estado inferior (StatusBar) de Synapse.
   * Se remueve automáticamente al descargar el plugin.
   */
  addStatusBarItem(): HTMLElement {
    const el = this.app.statusBar.addStatusBarItem();
    this.register(() => {
      this.app.statusBar.removeStatusBarItem(el);
    });
    return el;
  }

  /**
   * Registra una extensión de CodeMirror 6 para los editores de Markdown.
   * Se desregistra automáticamente cuando el plugin se descarga.
   */
  registerEditorExtension(extension: any): void {
    this.app.workspace.registerEditorExtension(extension);
    this.register(() => {
      this.app.workspace.unregisterEditorExtension(extension);
    });
  }

  /**
   * Registra un tipo de vista personalizado en el espacio de trabajo.
   */
  registerView(type: string, viewCreator: (leaf: WorkspaceLeaf) => View): void {
    this.register(this.app.workspace.registerView(type, viewCreator));
  }

  /**
   * Mapea extensiones de archivo hacia un tipo de vista registrado.
   */
  registerExtensions(extensions: string[], viewType: string): void {
    this.register(this.app.workspace.registerExtensions(extensions, viewType));
  }

  /**
   * Registra un post-procesador de Markdown que se ejecuta al renderizar bloques de lectura o embeds.
   */
  registerMarkdownPostProcessor(postProcessor: (el: HTMLElement, ctx: any) => any): any {
    this.warnUnsupported('registerMarkdownPostProcessor');
    return postProcessor;
  }

  /**
   * Registra un procesador de bloque de código Markdown (ej. ```excalidraw).
   */
  registerMarkdownCodeBlockProcessor(
    _language: string,
    handler: (source: string, el: HTMLElement, ctx: any) => any
  ): any {
    this.warnUnsupported('registerMarkdownCodeBlockProcessor');
    return handler;
  }

  /**
   * Registra un manejador para esquemas de protocolo obsidian://<action>?params
   */
  registerObsidianProtocolHandler(_action: string, _handler: (params: any) => any): void {
    this.warnUnsupported('registerObsidianProtocolHandler');
  }

  /**
   * Registra un sugestionador para el autocompletado en el editor.
   */
  registerEditorSuggest(_suggester: any): void {
    this.warnUnsupported('registerEditorSuggest');
  }

  /**
   * Registra una fuente para hover preview links.
   */
  registerHoverLinkSource(id: string, info: any): void {
    this.app.workspace.registerHoverLinkSource(id, info);
    this.register(() => {
      this.app.workspace.unregisterHoverLinkSource(id);
    });
  }
}
