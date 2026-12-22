import type { VaultFile, VaultRepository } from '@shared/repositories';
import { SynapseVault } from './vault';
import { SynapseMetadataCache } from './metadata-cache';
import { SynapseWorkspace } from './workspace';
import { SynapseFileManager } from './file-manager';
import { SynapseCommandManager } from './command';
import { SynapseSettingManager } from './setting';
import { SynapseRibbonManager, SynapseStatusBarManager } from './ribbon';
import { PluginLoader, type PluginAuthorizer } from './loader';
import { SynapseInternalPluginsManager } from './internal-plugins';
import { ExcalidrawAutomate } from './integrations/excalidraw/excalidraw-automate';
import { setupObsidianGlobalEnvironment } from './bridge';

export class SynapseApp {
  readonly vault: SynapseVault;
  readonly metadataCache: SynapseMetadataCache;
  readonly workspace: SynapseWorkspace;
  readonly fileManager: SynapseFileManager;
  readonly commands: SynapseCommandManager;
  readonly setting: SynapseSettingManager;
  readonly ribbon: SynapseRibbonManager;
  readonly statusBar: SynapseStatusBarManager;
  readonly plugins: PluginLoader;
  readonly internalPlugins: SynapseInternalPluginsManager;
  readonly foldManager: {
    load(file?: any): any;
    save(file?: any, info?: any): void;
  };
  readonly isMobile: boolean = false;
  readonly ea: ExcalidrawAutomate;

  constructor(repository: VaultRepository, options: SynapseAppOptions = {}) {
    this.vault = new SynapseVault(repository, options.indexSource);
    this.workspace = new SynapseWorkspace(repository, this.vault);
    this.metadataCache = new SynapseMetadataCache(repository, this.vault);
    this.fileManager = new SynapseFileManager(this.vault);
    this.commands = new SynapseCommandManager();
    this.setting = new SynapseSettingManager();
    this.ribbon = new SynapseRibbonManager();
    this.statusBar = new SynapseStatusBarManager();
    this.plugins = new PluginLoader(this, options.authorizePlugin);
    this.internalPlugins = new SynapseInternalPluginsManager(this);
    this.foldManager = {
      load: () => null,
      save: () => {},
    };
    this.ea = new ExcalidrawAutomate(this);

    // Conectar caché reactiva a la bóveda para sincronización bidireccional automática de eventos
    this.vault.setMetadataCache(this.metadataCache);
    this.workspace.setApp(this);
    this.commands.onChange = () => this.workspace.trigger('contributions-change');

    // Inicializar variables globales de Obsidian (window.app, window.moment, window.require('obsidian'))
    setupObsidianGlobalEnvironment(this);
  }

  /**
   * Atajo canónico para añadir icono a la barra Ribbon.
   */
  addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => any): HTMLElement {
    return this.ribbon.addRibbonIcon(icon, title, callback);
  }

  /**
   * Atajo canónico para añadir un widget en la barra de estado.
   */
  addStatusBarItem(): HTMLElement {
    return this.statusBar.addStatusBarItem();
  }

  private readonly memoryStorage = new Map<string, string>();

  /**
   * Carga datos guardados en el almacenamiento local seguro de Obsidian.
   */
  loadLocalStorage(key: string): any {
    try {
      const storageKey = `synapse-storage-${key}`;
      let val: string | null = null;
      if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
        val = localStorage.getItem(storageKey);
      }
      if (!val && this.memoryStorage.has(storageKey)) {
        val = this.memoryStorage.get(storageKey) || null;
      }
      return val ? JSON.parse(val) : null;
    } catch {
      return null;
    }
  }

  /**
   * Guarda datos en el almacenamiento local de Obsidian.
   */
  saveLocalStorage(key: string, data: any): void {
    try {
      const storageKey = `synapse-storage-${key}`;
      const serialized = JSON.stringify(data);
      this.memoryStorage.set(storageKey, serialized);
      if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
        localStorage.setItem(storageKey, serialized);
      }
    } catch {}
  }
}

export interface SynapseAppOptions {
  /** Lista de archivos de la bóveda ya cargada por la app (ver `SynapseVault`). */
  indexSource?: () => Promise<VaultFile[]>;
  /** Permiso para ejecutar cada plugin (ver `PluginAuthorizer`). */
  authorizePlugin?: PluginAuthorizer;
}

export function createSynapseApp(repository: VaultRepository, options: SynapseAppOptions = {}): SynapseApp {
  return new SynapseApp(repository, options);
}
