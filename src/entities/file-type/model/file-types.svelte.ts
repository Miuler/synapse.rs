import configRaw from '../../../../config.jsonc?raw';

export interface SupportedFileTypes {
  images: string[];
  markdown: string[];
  diagrams: string[];
  drawings: string[];
  drawio?: string[];
  pdf: string[];
  code: string[];
  word?: string[];
  excel?: string[];
  models?: string[];
  video?: string[];
  audio?: string[];
  notebooks?: string[];
  canvas?: string[];
}

export interface IgnoredConfig {
  directories: string[];
  suffixes: string[];
  prefixes: string[];
  files: string[];
}

export interface EditorConfig {
  auto_save: boolean;
  auto_save_delay_ms: number;
  drawing_auto_save_delay_ms?: number;
  drawing_change_debounce_ms?: number;
  drawing_max_wait_ms?: number;
  fs_watcher_recent_save_grace_ms?: number;
  git_status_refresh_debounce_ms?: number;
}

export interface DiffConfig {
  max_expand_lines: number;
}

export interface AppConfig {
  supported_files: SupportedFileTypes;
  ignored: IgnoredConfig;
  editor?: EditorConfig;
  diff?: DiffConfig;
}

function parseJsonc<T>(raw: string): T {
  const cleaned = raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n\r]*/g, '')
    .replace(/,\s*([\]}])/g, '$1');
  return JSON.parse(cleaned);
}

const parsedConfig = parseJsonc<AppConfig>(configRaw);
export const DEFAULT_APP_CONFIG: AppConfig = parsedConfig;
export const DEFAULT_SUPPORTED_FILE_TYPES: SupportedFileTypes = parsedConfig.supported_files;
export const DEFAULT_IGNORED_CONFIG: IgnoredConfig = parsedConfig.ignored;

/**
 * Entidad pura que gestiona el estado y las reglas de dominio
 * sobre los tipos y extensiones de archivo soportados.
 * No tiene dependencias de servicios externos ni de infraestructura (I/O).
 */
class FileTypesManager {
  fileTypes = $state<SupportedFileTypes>(DEFAULT_SUPPORTED_FILE_TYPES);
  isLoaded = $state<boolean>(false);

  /**
   * Actualiza el estado de la entidad con nuevos tipos soportados provistos externamente.
   */
  setSupportedFileTypes(types: SupportedFileTypes): void {
    if (types && Array.isArray(types.images)) {
      this.fileTypes = types;
      this.isLoaded = true;
    }
  }

  getAllExtensions(): string[] {
    const list: string[] = [];
    const groups = [
      this.fileTypes.images,
      this.fileTypes.markdown,
      this.fileTypes.diagrams,
      this.fileTypes.drawings,
      this.fileTypes.drawio,
      this.fileTypes.pdf,
      this.fileTypes.code,
      this.fileTypes.word,
      this.fileTypes.excel,
      this.fileTypes.models,
      this.fileTypes.video,
      this.fileTypes.audio,
      this.fileTypes.notebooks,
      this.fileTypes.canvas,
    ];
    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      for (const ext of group) {
        if (!list.includes(ext)) {
          list.push(ext);
        }
      }
    }
    return list;
  }

  private matchesExtension(path: string | null | undefined, extensions: string[] | undefined): boolean {
    if (!path || !Array.isArray(extensions)) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    return extensions.some((ext) => {
      const cleanExt = ext.toLowerCase().replace(/^\./, '');
      return lower.endsWith(`.${cleanExt}`);
    });
  }

  isImageFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.images);
  }

  isSvgFile(path: string | null | undefined): boolean {
    if (!path) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    return lower.endsWith('.svg');
  }

  isMarkdownFile(path: string | null | undefined): boolean {
    if (!path) return false;
    if (path.startsWith('synapse://')) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    if (lower.endsWith('.excalidraw.md') || lower.endsWith('.excalidraw.excalidraw')) {
      return false;
    }
    return this.matchesExtension(path, this.fileTypes.markdown);
  }

  isDiagramFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.diagrams);
  }

  isD2File(path: string | null | undefined): boolean {
    if (!path) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    return lower.endsWith('.d2');
  }

  isMermaidFile(path: string | null | undefined): boolean {
    if (!path) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    return lower.endsWith('.mmd') || lower.endsWith('.mermaid');
  }

  isPlantUmlFile(path: string | null | undefined): boolean {
    if (!path) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    return lower.endsWith('.puml') || lower.endsWith('.plantuml');
  }

  isDbmlFile(path: string | null | undefined): boolean {
    if (!path) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    return lower.endsWith('.dbml');
  }

  /** Modelo de Archi: se ven sus vistas dibujadas. */
  isArchimateFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, ['archimate']);
  }

  isDrawingFile(path: string | null | undefined): boolean {
    if (!path) return false;
    const lower = path.toLowerCase().split('?')[0].split('#')[0];
    if (
      lower.endsWith('.excalidraw') ||
      lower.endsWith('.excalidraw.json') ||
      lower.endsWith('.excalidraw.md') ||
      lower.endsWith('.excalidraw.excalidraw')
    ) {
      return true;
    }
    return this.matchesExtension(path, this.fileTypes.drawings);
  }

  /** Diagrama draw.io en XML (`.drawio`): se abre en el editor de draw.io embebido. */
  isDrawioFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.drawio || ['drawio']);
  }

  /** PNG con un diagrama draw.io incrustado (`.drawio.png`): se ve como imagen y puede editarse en draw.io. */
  isDrawioPngFile(path: string | null | undefined): boolean {
    if (!path) return false;
    return path.toLowerCase().split('?')[0].split('#')[0].endsWith('.drawio.png');
  }

  isPdfFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.pdf);
  }

  isCodeFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.code);
  }

  isWordFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.word || ['docx', 'doc', 'docm', 'dot', 'dotx']);
  }

  /** Word que se ve en Synapse (el .doc/.dot antiguo, binario, se abre con la aplicación del sistema) */
  isDocxFile(path: string | null | undefined): boolean {
    return !!path && this.isWordFile(path) && /\.(docx|docm|dotx|dotm)$/i.test(path);
  }

  isExcelFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.excel || ['xlsx', 'xls', 'xlsm', 'xlt', 'xltx']);
  }

  isBoardFile(path: string | null | undefined): boolean {
    if (!path) return false;
    return path.toLowerCase().endsWith('.board.md');
  }

  isOfficeFile(path: string | null | undefined): boolean {
    return this.isWordFile(path) || this.isExcelFile(path);
  }

  /** Modelo 3D (`.glb`, `.stl`…): se ve en Synapse, en solo lectura. */
  isModelFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.models || ['glb', 'gltf', 'stl', 'obj', '3mf']);
  }

  isVideoFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.video || ['mp4', 'webm']);
  }

  isAudioFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.audio || ['mp3', 'wav', 'ogg']);
  }

  /** Vídeo o audio: se reproduce en Synapse. */
  isMediaFile(path: string | null | undefined): boolean {
    return this.isVideoFile(path) || this.isAudioFile(path);
  }

  /** Cuaderno de Jupyter (`.ipynb`): se ve en Synapse, en solo lectura. */
  isNotebookFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.notebooks || ['ipynb']);
  }

  /** Lienzo JSON Canvas (`.canvas`): se ve y se edita en Synapse. */
  isCanvasFile(path: string | null | undefined): boolean {
    return this.matchesExtension(path, this.fileTypes.canvas || ['canvas']);
  }

  isSupportedFile(path: string | null | undefined): boolean {
    return (
      this.isImageFile(path) ||
      this.isMarkdownFile(path) ||
      this.isDiagramFile(path) ||
      this.isDrawingFile(path) ||
      this.isBoardFile(path) ||
      this.isDrawioFile(path) ||
      this.isPdfFile(path) ||
      this.isCodeFile(path) ||
      this.isOfficeFile(path) ||
      this.isModelFile(path) ||
      this.isMediaFile(path) ||
      this.isNotebookFile(path) ||
      this.isCanvasFile(path)
    );
  }
}

export const fileTypesManager = new FileTypesManager();

export const isImageFile = (path: string | null | undefined) => fileTypesManager.isImageFile(path);
export const isSvgFile = (path: string | null | undefined) => fileTypesManager.isSvgFile(path);
export const isMarkdownFile = (path: string | null | undefined) => fileTypesManager.isMarkdownFile(path);
export const isDiagramFile = (path: string | null | undefined) => fileTypesManager.isDiagramFile(path);
export const isD2File = (path: string | null | undefined) => fileTypesManager.isD2File(path);
export const isMermaidFile = (path: string | null | undefined) => fileTypesManager.isMermaidFile(path);
export const isPlantUmlFile = (path: string | null | undefined) => fileTypesManager.isPlantUmlFile(path);
export const isDbmlFile = (path: string | null | undefined) => fileTypesManager.isDbmlFile(path);
export const isDrawingFile = (path: string | null | undefined) => fileTypesManager.isDrawingFile(path);
export const isBoardFile = (path: string | null | undefined) => fileTypesManager.isBoardFile(path);
export const isArchimateFile = (path: string | null | undefined) => fileTypesManager.isArchimateFile(path);
export const isDrawioFile = (path: string | null | undefined) => fileTypesManager.isDrawioFile(path);
export const isDrawioPngFile = (path: string | null | undefined) => fileTypesManager.isDrawioPngFile(path);
export const isPdfFile = (path: string | null | undefined) => fileTypesManager.isPdfFile(path);
export const isCodeFile = (path: string | null | undefined) => fileTypesManager.isCodeFile(path);
export const isWordFile = (path: string | null | undefined) => fileTypesManager.isWordFile(path);
export const isDocxFile = (path: string | null | undefined) => fileTypesManager.isDocxFile(path);
export const isExcelFile = (path: string | null | undefined) => fileTypesManager.isExcelFile(path);
export const isOfficeFile = (path: string | null | undefined) => fileTypesManager.isOfficeFile(path);
export const isModelFile = (path: string | null | undefined) => fileTypesManager.isModelFile(path);
export const isVideoFile = (path: string | null | undefined) => fileTypesManager.isVideoFile(path);
export const isMediaFile = (path: string | null | undefined) => fileTypesManager.isMediaFile(path);
export const isNotebookFile = (path: string | null | undefined) => fileTypesManager.isNotebookFile(path);
export const isCanvasFile = (path: string | null | undefined) => fileTypesManager.isCanvasFile(path);
export const isSupportedFile = (path: string | null | undefined) => fileTypesManager.isSupportedFile(path);
