<script lang="ts">
  import { ResizeHandle } from '@shared/ui/resize-handle';
  import { carriesFiles, DRAG_MIME, dragVaultItems, endInternalDrag, internalDragPaths, NATIVE_DROP, type NativeDrop } from '@shared/lib/native-drop';
  import { flushPendingWrites } from '@shared/lib/pending-writes';
  import { tick, untrack } from 'svelte';
  import type { VaultItem } from '@entities/vault-item';
  import { vaultApi, vaultItemStore } from '@entities/vault-item';
  import { settingsApi, appSettings } from '@entities/settings';
  import { systemApi, vaultIgnoreApi } from '@shared/api';
  import type { GitFileStatusKind } from '@shared/repositories';
  import { ContextMenu } from 'bits-ui';
  import { gitDialogState, gitApi, repoOf, repoLabel, parseGitStatusInfo, GitStatusBadge, type GitRepoInfo, type NormalizedGitStatus, type GitCommitFileItem } from '@entities/git';
  import { FolderIcon } from '@shared/ui/icons';
  import { openPrompt } from '@shared/ui/prompt-dialog';
  import { stemLength } from '@shared/lib/file-name-stem';
  import { FileIcon, isImageFile, isPdfFile, isDrawingFile, isDrawioPngFile, isDiagramFile, isOfficeFile, isSupportedFile } from '@entities/file-type';
  import { medianRowPitch } from '../lib/row-pitch';
  import { buildGitTree, buildDeletedTree, childrenAt, mergeDeleted, collectFolderPaths, foldersWithUnstaged, folderGitStatuses, sortSiblings, type GitTreeNode } from '../lib/git-tree';
  import { createCanonicalExcalidrawContent } from '@shared/obsidian-api';
  import { boardFolder } from '@shared/lib/board-protection';
  import { nestBoardFolders } from '../lib/board-folders';
  import { t } from '@shared/lib/i18n';
  import { GitBranch, GitCommitHorizontal, GitGraph, GitCompare, GitCompareArrows, Link, Copy, ClipboardPaste, Trash2, Check, ChevronRight, ChevronDown, PanelLeftClose, Pin, PinOff, Files, FilePlus, FileCode, PenTool, RotateCcw, Undo2, Plus, RefreshCw, Crosshair, Pencil, Filter, ExternalLink, Eye, EyeOff, Columns, History, Lock, Unlock, FolderSearch, Cloud, FolderPlus, Scissors, FolderInput, ImageDown, ChevronsDownUp, ChevronsUpDown, Kanban,
    Workflow, LogOut, FileQuestionMark } from 'lucide-svelte';
  import VaultDeleteDialog, { type ItemToDelete } from './VaultDeleteDialog.svelte';
  import VaultMoveDialog from './VaultMoveDialog.svelte';
  import { edgeScrollSpeed } from '../lib/edge-scroll';
  import { movablePaths } from '../lib/move-targets';
  import VaultRestoreDialog from './VaultRestoreDialog.svelte';
  import { measured } from '@shared/lib/perf-probe';
  import { exportDiagram, isExportableDiagram, type DiagramExportFormat } from '../lib/export-diagram';

  interface Props {
    activeRibbonTab: string;
    sidebarWidth: number;
    isResizingSidebar: boolean;
    isConnectedToRust: boolean;
    activeTabPath: string | null;
    vaultPath?: string;
    gitStatuses?: Record<string, GitFileStatusKind>;
    isGitRepo?: boolean;
    gitBranch?: string | null;
    isStandalone?: boolean;
    /** `git push` del repositorio dado (`''` = la raíz de la bóveda). */
    onGitPush?: (repo: string) => void;
    onSelectTab: (path: string, viewerPreference?: 'native' | 'obsidian') => void;
    onOpenVaultFolder: () => void;
    onCloseVault?: () => void;
    onDeleteItem?: (relativePath: string, isFolder: boolean) => Promise<void> | void;
    onDeleteItems?: (items: Array<{ relativePath: string; isFolder: boolean }>) => Promise<void> | void;
    onRenameItem?: (relativePath: string, newName: string) => Promise<string> | string | void;
    onMoveItems?: (paths: string[], destDir: string) => Promise<{ from: string; to: string }[]>;
    onResizeStart: (e: MouseEvent | PointerEvent) => void;
    onResizeMove?: (e: PointerEvent) => void;
    onResizeEnd?: (e: PointerEvent) => void;
    onCollapse?: () => void;
    /** Fijado: ocupa su espacio al lado del editor. Sin fijar: flota encima del editor. */
    pinned?: boolean;
    onTogglePin?: () => void;
    /** Pide ocultar el explorador flotante (clic fuera, Esc). */
    onDismiss?: () => void;
    onRefreshGit?: () => Promise<void> | void;
    onGitRestore?: (paths: string[]) => Promise<void> | void;
    onReloadItems?: (paths: string[], reloadedFiles?: string[]) => Promise<void> | void;
    onOpenDiff?: (path: string, staged: boolean) => void;
    onOpenRevision?: (path: string, revision: string) => void;
    onOpenDiffWithRevision?: (path: string, revision: string) => void;
    onCompareFiles?: (oldPath: string, newPath: string) => void;
    onOpenInNewWindow?: (path: string) => void;
    /** El archivo ya está abierto en alguna pestaña (para ofrecer una copia de solo lectura). */
    isOpenInTab?: (path: string) => boolean;
    /** Abre otra pestaña del archivo ya abierto, en modo lectura. */
    onOpenReadOnlyCopy?: (path: string) => void;
    /** Abre un `.drawio.png` en el editor de draw.io en vez de en el visor de imágenes. */
    onOpenWithDrawio?: (path: string) => void;
    lockedFiles?: Set<string>;
    onToggleLockFile?: (path: string) => void;
    /** Contenido de un tablero nuevo (lo aporta quien conoce su formato). */
    newBoardContent: () => string;
    /** Se llama antes de abrir un tablero recién creado. */
    onNewBoard?: (path: string) => void;
    /** Archivos de las carpetas de tablero: su candado no se quita. */
    boardLocks?: Set<string>;
  }

  let {
    activeRibbonTab,
    sidebarWidth,
    isResizingSidebar,
    isConnectedToRust,
    activeTabPath,
    vaultPath,
    gitStatuses = {},
    isGitRepo = false,
    gitBranch = null,
    isStandalone = false,
    onGitPush,
    lockedFiles,
    onToggleLockFile,
    newBoardContent,
    onNewBoard,
    boardLocks,
    onSelectTab,
    onOpenVaultFolder,
    onCloseVault,
    onDeleteItem,
    onDeleteItems,
    onRenameItem,
    onMoveItems,
    onResizeStart,
    onResizeMove,
    onResizeEnd,
    onCollapse,
    pinned = true,
    onTogglePin,
    onDismiss,
    onRefreshGit,
    onGitRestore,
    onReloadItems,
    onOpenDiff,
    onOpenRevision,
    onOpenDiffWithRevision,
    onCompareFiles,
    onOpenInNewWindow,
    onOpenWithDrawio,
    isOpenInTab,
    onOpenReadOnlyCopy,
  }: Props = $props();

  // Elementos de la bóveda desde el store de la entidad (fuente única)
  const vaultItems = $derived(vaultItemStore.items);

  function getGitStatusInfo(raw: unknown): NormalizedGitStatus | null {
    return parseGitStatusInfo(raw);
  }

  let vaultFolderName = $derived.by(() => {
    if (!vaultPath) return t('explorer.openVault');
    const cleanPath = vaultPath.replace(/[\\/]+$/, '');
    const segments = cleanPath.split(/[\\/]/).filter(Boolean);
    return segments.pop() || vaultPath;
  });

  export interface VaultTreeNode {
    name: string;
    relativePath: string;
    isFolder: boolean;
    item?: VaultItem;
    children: VaultTreeNode[];
    /** Borrado en disco pero aún en Git: se muestra tachado. */
    deleted?: boolean;
    /** En un tablero, su carpeta de tareas: no se lista aparte, se despliega desde él. */
    taskFolder?: VaultTreeNode;
  }

  // Estado de carpetas expandidas (por defecto TODAS colapsadas)
  let expandedFolders = $state<Record<string, boolean>>({});

  // Caché de hijos de carpetas cargados bajo demanda desde Rust DashMap
  let folderChildren = $state<Record<string, VaultTreeNode[]>>({});

  function fromGitNode(n: GitTreeNode): VaultTreeNode {
    return {
      name: n.name,
      relativePath: n.relativePath,
      isFolder: n.isFolder,
      deleted: n.deleted,
      children: n.children.map(fromGitNode),
      item: n.isFolder ? undefined : { id: n.relativePath, title: n.name, relative_path: n.relativePath } as VaultItem,
    };
  }

  // Archivos borrados que Git aún tiene (solo los tipos que el explorador muestra)
  let deletedTree = $derived.by(() =>
    isGitRepo && gitStatuses ? buildDeletedTree(gitStatuses, getGitStatusInfo, (p) => showUnsupportedFiles || isSupportedFile(p)) : [],
  );

  // Una carpeta borrada sin nada pendiente dentro ya está en stage: se pinta como tal, no en rojo
  let unstagedFolders = $derived(
    isGitRepo && gitStatuses ? foldersWithUnstaged(gitStatuses, getGitStatusInfo) : new Set<string>(),
  );

  // Propagación de marcas M / A hacia las carpetas ancestro
  let folderGitMap = $derived(
    isGitRepo && gitStatuses ? folderGitStatuses(gitStatuses, getGitStatusInfo) : new Map<string, NormalizedGitStatus>(),
  );

  export function getChildren(node: VaultTreeNode): VaultTreeNode[] {
    const real = folderChildren[node.relativePath] || node.children || [];
    return mergeDeleted(real, childrenAt(deletedTree, node.relativePath), fromGitNode);
  }

  // Si la carga perezosa de la raíz falló, el explorador muestra el árbol armado con la lista plana.
  let rootLoadFailed = $state(false);

  async function loadDirectory(parentPath: string = '') {
    if (!isConnectedToRust) return;
    const nodes = await fetchDirectory(parentPath);
    if (nodes) folderChildren[parentPath] = nodes;
    if (parentPath === '') rootLoadFailed = !nodes;
  }

  // Los archivos que la app no sabe abrir: ocultos salvo que se pidan con el botón de la barra
  let showUnsupportedFiles = $state(false);

  async function toggleUnsupportedFiles() {
    showUnsupportedFiles = !showUnsupportedFiles;
    // Las carpetas ya cargadas (abiertas o no) se vuelven a pedir
    await Promise.all(Object.keys(folderChildren).map((folder) => loadDirectory(folder)));
  }

  async function fetchDirectory(parentPath: string): Promise<VaultTreeNode[] | null> {
    try {
      const entries = await vaultApi.getDirectoryChildren(parentPath, showUnsupportedFiles);
      const nodes: VaultTreeNode[] = entries.map((entry) => ({
        name: entry.name,
        relativePath: entry.relative_path,
        isFolder: entry.is_folder,
        item: entry.is_folder
          ? undefined
          : {
              id: entry.relative_path,
              title: entry.title || entry.name.replace(/\.[^/.]+$/, ''),
              relative_path: entry.relative_path,
              sync_state: entry.sync_state,
            },
        children: [],
      }));
      return sortSiblings(nodes);
    } catch (err) {
      console.error(`Error al cargar directorio '${parentPath}':`, err);
      return null;
    }
  }

  let persistFoldersTimer: ReturnType<typeof setTimeout> | null = null;
  function persistExpandedFolders() {
    if (!isConnectedToRust) return;
    if (persistFoldersTimer) clearTimeout(persistFoldersTimer);
    persistFoldersTimer = setTimeout(async () => {
      const expandedList = Object.entries(expandedFolders)
        .filter(([_, isExpanded]) => isExpanded)
        .map(([path]) => path);
      await settingsApi.saveVaultUiState({ expandedFolders: expandedList });
    }, 250);
  }

  async function restoreExpandedFolders() {
    if (!isConnectedToRust) return;
    try {
      const uiState = await settingsApi.getVaultUiState();
      if (uiState?.expanded_folders && uiState.expanded_folders.length > 0) {
        // En paralelo y aplicadas de una vez: un solo repintado del árbol en vez de uno por carpeta.
        const folders = uiState.expanded_folders;
        const loaded = await Promise.all(folders.map((folder) => fetchDirectory(folder)));
        const nextChildren = { ...folderChildren };
        const nextExpanded = { ...expandedFolders };
        folders.forEach((folder, i) => {
          nextExpanded[folder] = true;
          const nodes = loaded[i];
          if (nodes) nextChildren[folder] = nodes;
        });
        folderChildren = nextChildren;
        expandedFolders = nextExpanded;
      }
      if (sidebarContentEl && savedScrollTop > 0) {
        await tick();
        sidebarContentEl.scrollTop = savedScrollTop;
      }
    } catch (err) {
      console.error('Error al restaurar carpetas expandidas:', err);
    }
  }

  // Carga inicial de la raíz y al cambiar de bóveda activa
  $effect(() => {
    const _path = vaultPath;
    const _connected = isConnectedToRust;
    if (_connected) {
      loadDirectory('');
      restoreExpandedFolders();
    }
  });

  async function toggleFolder(folderPath: string, deleted = false) {
    const nextState = !expandedFolders[folderPath];
    expandedFolders[folderPath] = nextState;
    if (nextState && !deleted && !(isGitRepo && filterOnlyModifiedGitFiles) && !folderChildren[folderPath]) {
      await loadDirectory(folderPath);
    }
    persistExpandedFolders();
  }

  // Expandir/contraer todo. Con el filtro de Git solo se tocan las carpetas del filtro, así que al
  // quitarlo las demás siguen como estaban.
  async function setAllFolders(expand: boolean) {
    const filtered = isGitRepo && filterOnlyModifiedGitFiles;
    if (filtered) {
      const next = { ...expandedFolders };
      for (const path of collectFolderPaths(gitTree as GitTreeNode[])) next[path] = expand;
      expandedFolders = next;
    } else if (!expand) {
      expandedFolders = {};
    } else {
      const nextChildren = { ...folderChildren };
      const next = { ...expandedFolders };
      let level = (nextChildren[''] ?? displayTreeNodes).filter((n) => n.isFolder);
      while (level.length > 0) {
        const pending = level.filter((n) => !n.deleted && !nextChildren[n.relativePath]);
        const loaded = isConnectedToRust ? await Promise.all(pending.map((n) => fetchDirectory(n.relativePath))) : [];
        pending.forEach((n, i) => {
          const nodes = loaded[i];
          if (nodes) nextChildren[n.relativePath] = nodes;
        });
        const nextLevel: VaultTreeNode[] = [];
        for (const n of level) {
          next[n.relativePath] = true;
          const real = nextChildren[n.relativePath] || n.children || [];
          const kids = mergeDeleted(real, childrenAt(deletedTree, n.relativePath), fromGitNode);
          nextLevel.push(...kids.filter((k) => k.isFolder));
        }
        level = nextLevel;
      }
      for (const path of collectFolderPaths(deletedTree)) next[path] = true;
      folderChildren = nextChildren;
      expandedFolders = next;
    }
    persistExpandedFolders();
  }

  // Construir el árbol jerárquico a partir de la lista plana de vaultItems (fallback)
  let treeNodes = $derived.by(() => measured('explorador: árbol completo', () => {
    if (isStandalone) {
      return vaultItems.map((vaultItem) => {
        const name = vaultItem.title || vaultItem.relative_path.split(/[\\/]/).pop() || vaultItem.relative_path;
        return {
          name,
          relativePath: vaultItem.relative_path,
          isFolder: false,
          item: vaultItem,
          children: [],
        };
      });
    }

    const rootNodes: VaultTreeNode[] = [];
    const nodeMap: Record<string, VaultTreeNode> = {};

    vaultItems.forEach((vaultItem) => {
      const rawPath = vaultItem.relative_path || `${vaultItem.title}.md`;
      const parts = rawPath.split('/').filter(Boolean);
      let currentPath = '';

      parts.forEach((part, index) => {
        const isLast = index === parts.length - 1;
        const isFolder = !isLast;
        currentPath = currentPath ? `${currentPath}/${part}` : part;

        if (!nodeMap[currentPath]) {
          const node: VaultTreeNode = {
            name: part,
            relativePath: currentPath,
            isFolder,
            item: isLast ? vaultItem : undefined,
            children: [],
          };
          nodeMap[currentPath] = node;

          if (index === 0) {
            rootNodes.push(node);
          } else {
            const parentPath = currentPath.substring(0, currentPath.lastIndexOf('/'));
            if (nodeMap[parentPath]) {
              nodeMap[parentPath].children.push(node);
            }
          }
        }
      });
    });

    function sortNodes(nodes: VaultTreeNode[]) {
      sortSiblings(nodes);
      nodes.forEach((node) => {
        if (node.isFolder) sortNodes(node.children);
      });
    }

    sortNodes(rootNodes);
    return rootNodes;
  }));

  // Filtro de solo archivos con modificaciones Git
  let filterOnlyModifiedGitFiles = $state(false);

  // Con el filtro de Git, el árbol sale del estado de Git: todo lo que entraría en un commit,
  // aunque no sea un tipo de archivo que el explorador muestre normalmente.
  let gitTree = $derived.by(() =>
    isGitRepo && gitStatuses ? buildGitTree(gitStatuses, getGitStatusInfo).map(fromGitNode) : [],
  );

  // Conteo de archivos modificados
  let modifiedFilesCount = $derived.by(() => {
    if (!isGitRepo || !gitStatuses) return 0;
    let count = 0;
    for (const status of Object.values(gitStatuses)) {
      const info = getGitStatusInfo(status);
      if (info && (info.worktree || info.index || info.is_stashed)) {
        count++;
      }
    }
    return count;
  });

  // Helper para obtener los hijos en el render considerando el filtro
  function getDisplayChildren(node: VaultTreeNode): VaultTreeNode[] {
    const children = !isGitRepo || !filterOnlyModifiedGitFiles ? getChildren(node) : node.children;
    return nestBoardFolders(hideFolderIndex(children));
  }

  /** Con «clic en carpeta abre su índice», el index.md no se lista dentro: la carpeta ya lo abre
   *  (sigue en disco para los agentes y en el MCP) */
  function hideFolderIndex(nodes: VaultTreeNode[]): VaultTreeNode[] {
    if (appSettings.folderClick !== 'index') return nodes;
    return nodes.filter((n) => n.isFolder || n.name.toLowerCase() !== 'index.md');
  }

  // Árbol activo: usa el cargado perezosamente desde Rust si está disponible, o el fallback, y aplica el filtro si está activo
  let rootNodesShown = $derived.by(() => {
    // Con el backend conectado, el árbol sale de la carga perezosa: armar el árbol completo de la
    // lista plana mientras llega la raíz costaba un pintado de miles de nodos que se tiraba enseguida.
    const lazyRoot = folderChildren[''];
    const baseNodes =
      !isStandalone && isConnectedToRust && !rootLoadFailed
        ? (lazyRoot ?? [])
        : lazyRoot && lazyRoot.length > 0
          ? lazyRoot
          : treeNodes;

    if (!isGitRepo || !filterOnlyModifiedGitFiles) {
      return mergeDeleted(baseNodes, deletedTree, fromGitNode);
    }
    return gitTree;
  });
  let displayTreeNodes = $derived(nestBoardFolders(rootNodesShown));

  // Expandir carpetas padres automáticamente SOLO cuando cambia la pestaña activa
  let prevAutoExpandedTab = $state<string | null>(null);
  $effect(() => {
    const path = activeTabPath;
    if (path !== prevAutoExpandedTab) {
      prevAutoExpandedTab = path;
      if (path && path.includes('/')) {
        untrack(() => {
          const parts = path.split('/').filter(Boolean);
          let currentPath = '';
          let changed = false;
          // El index.md de una carpeta se abre desde la propia carpeta: solo se despliegan las de encima
          const upTo = parts[parts.length - 1]?.toLowerCase() === 'index.md' ? parts.length - 2 : parts.length - 1;
          for (let i = 0; i < upTo; i++) {
            currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
            if (!expandedFolders[currentPath]) {
              expandedFolders[currentPath] = true;
              changed = true;
            }
            if (!folderChildren[currentPath]) {
              loadDirectory(currentPath);
            }
          }
          if (changed) {
            persistExpandedFolders();
          }
        });
      }
    }
  });

  // Estado de selección múltiple y navegación
  let selectedPaths = $state<string[]>([]);
  let lastFocusedPath = $state<string | null>(null);
  let anchorPath = $state<string | null>(null);
  let sidebarPanelEl = $state<HTMLElement | null>(null);
  let sidebarContentEl = $state<HTMLElement | null>(null);

  // Retención de posición de scroll del explorador
  function getScrollStorageKey(): string {
    return `synapse_vault_scroll_${vaultPath || 'default'}`;
  }

  function getInitialScrollTop(): number {
    try {
      const val = localStorage.getItem(getScrollStorageKey());
      return val ? Math.max(0, parseFloat(val)) : 0;
    } catch {
      return 0;
    }
  }

  let savedScrollTop = getInitialScrollTop();
  let isRestoringScroll = $state(false);

  $effect(() => {
    const _p = vaultPath;
    savedScrollTop = getInitialScrollTop();
  });

  // Guardar y restaurar la posición exacta del scroll al alternar el explorador
  let prevRibbonTab: string | null = null;
  $effect(() => {
    const current = activeRibbonTab;
    if (prevRibbonTab === null) {
      prevRibbonTab = current;
      return;
    }
    if (prevRibbonTab === 'files' && current !== 'files') {
      // Al cerrar el explorador: capturar la posición actual antes de que se oculte
      if (sidebarContentEl && sidebarContentEl.scrollTop > 0) {
        savedScrollTop = sidebarContentEl.scrollTop;
        try {
          localStorage.setItem(getScrollStorageKey(), String(savedScrollTop));
        } catch {}
      }
    } else if (prevRibbonTab !== 'files' && current === 'files') {
      // Al reabrir el explorador: restaurar exactamente al mismo punto
      const target = savedScrollTop;
      if (target > 0) {
        isRestoringScroll = true;
        const applyScroll = () => {
          if (sidebarContentEl) {
            sidebarContentEl.scrollTop = target;
          }
        };
        applyScroll();
        tick().then(applyScroll);
        requestAnimationFrame(() => {
          applyScroll();
          requestAnimationFrame(() => {
            applyScroll();
            setTimeout(() => {
              applyScroll();
              isRestoringScroll = false;
            }, 60);
          });
        });
      }
    }
    prevRibbonTab = current;
  });

  function isSelected(path: string): boolean {
    return selectedPaths.includes(path);
  }

  // Sincronizar selección inicial con la pestaña activa únicamente cuando cambie la pestaña
  let prevActiveTab = $state<string | null>(null);
  $effect(() => {
    const current = activeTabPath;
    if (current && current !== prevActiveTab) {
      prevActiveTab = current;
      selectedPaths = [current];
      lastFocusedPath = current;
      anchorPath = current;
    }
  });

  // Virtualización: el árbol visible se aplana en filas y solo se pintan las que caen en la vista
  // (más un margen). Pintar todas costaba >1 ms por fila al abrir con carpetas expandidas.
  interface TreeRow {
    node: VaultTreeNode;
    depth: number;
  }
  const OVERSCAN_ROWS = 12;
  /** Distancia entre filas consecutivas (alto + margen), medida en el DOM. */
  let rowPitch = $state(28);
  let treeScrollTop = $state(0);
  let treeViewportHeight = $state(600);
  let treeListEl = $state<HTMLElement | null>(null);

  let treeRows = $derived.by(() => {
    const rows: TreeRow[] = [];
    const visit = (nodes: VaultTreeNode[], depth: number) => {
      for (const node of nodes) {
        rows.push({ node, depth });
        const folder = node.isFolder ? node : node.taskFolder;
        if (folder && expandedFolders[folder.relativePath]) visit(getDisplayChildren(folder), depth + 1);
      }
    };
    visit(displayTreeNodes, 0);
    return rows;
  });

  let rowWindow = $derived.by(() => {
    const first = Math.max(0, Math.floor(treeScrollTop / rowPitch) - OVERSCAN_ROWS);
    const last = Math.min(treeRows.length, Math.ceil((treeScrollTop + treeViewportHeight) / rowPitch) + OVERSCAN_ROWS);
    return { first, last };
  });

  // La distancia se mide al cambiar las filas, el alto o el scroll, nunca por cambiar ella misma: si
  // dependiera de `rowWindow`, cada medición movería la ventana y volvería a medir. Con zoom las filas
  // miden fracciones de píxel (26,449) y `offsetTop` redondea a 26, 27 o 28 según la pareja: eso
  // oscilaba y remontaba la lista cientos de veces por movimiento (segundos de bloqueo).
  $effect(() => {
    void treeRows;
    void treeViewportHeight;
    void treeScrollTop;
    const items = treeListEl?.children;
    if (!items || items.length < 2) return;
    untrack(() => {
      const pitch = medianRowPitch([...items].map((el) => el.getBoundingClientRect().top));
      if (pitch > 0 && Math.abs(pitch - rowPitch) > 0.05) rowPitch = pitch;
    });
  });

  /** Lleva una fila a la vista por su índice: con la virtualización puede no estar en el DOM. */
  function scrollRowIntoView(path: string, block: 'nearest' | 'center' = 'nearest') {
    if (!sidebarContentEl) return;
    const index = treeRows.findIndex((row) => row.node.relativePath === path);
    if (index === -1) return;
    const listTop = treeListEl
      ? treeListEl.getBoundingClientRect().top - sidebarContentEl.getBoundingClientRect().top + sidebarContentEl.scrollTop
      : 0;
    const rowTop = listTop + index * rowPitch;
    const viewHeight = sidebarContentEl.clientHeight;
    if (block === 'center') {
      sidebarContentEl.scrollTop = rowTop - (viewHeight - rowPitch) / 2;
    } else if (rowTop < sidebarContentEl.scrollTop) {
      sidebarContentEl.scrollTop = rowTop;
    } else if (rowTop + rowPitch > sidebarContentEl.scrollTop + viewHeight) {
      sidebarContentEl.scrollTop = rowTop + rowPitch - viewHeight;
    }
    treeScrollTop = sidebarContentEl.scrollTop;
  }

  // Obtener la lista aplanada de nodos visibles actualmente en el árbol
  function getVisibleNodes(nodes: VaultTreeNode[]): VaultTreeNode[] {
    const visible: VaultTreeNode[] = [];
    for (const node of nodes) {
      visible.push(node);
      const folder = node.isFolder ? node : node.taskFolder;
      if (folder && expandedFolders[folder.relativePath]) {
        visible.push(...getVisibleNodes(getDisplayChildren(folder)));
      }
    }
    return visible;
  }

  function scrollPathIntoView(path: string) {
    tick().then(() => scrollRowIntoView(path));
  }

  function scrollPathPreservingRelativePosition(targetPath: string, currentPath?: string | null) {
    tick().then(() => {
      if (!sidebarContentEl) return;
      const targetIndex = treeRows.findIndex((row) => row.node.relativePath === targetPath);
      const currentIndex = currentPath ? treeRows.findIndex((row) => row.node.relativePath === currentPath) : -1;
      if (targetIndex === -1) return;
      if (currentIndex !== -1 && currentIndex !== targetIndex) {
        sidebarContentEl.scrollTop += (targetIndex - currentIndex) * rowPitch;
        treeScrollTop = sidebarContentEl.scrollTop;
      } else {
        scrollRowIntoView(targetPath);
      }
    });
  }

  /**
   * Deja el foco del teclado en el árbol, sobre el archivo abierto si se ve (o el primero), para
   * moverse con las flechas y abrir con Enter.
   */
  export async function focusTree() {
    await tick();
    const visible = getVisibleNodes(displayTreeNodes);
    const current = lastFocusedPath && visible.some((n) => n.relativePath === lastFocusedPath) ? lastFocusedPath : null;
    const active = activeTabPath && visible.some((n) => n.relativePath === activeTabPath) ? activeTabPath : null;
    const target = current ?? active ?? visible[0]?.relativePath ?? null;
    if (target) {
      selectedPaths = [target];
      lastFocusedPath = target;
      anchorPath = target;
      scrollPathIntoView(target);
    }
    sidebarPanelEl?.focus();
    // Al aparecer el panel, el editor se reacomoda y puede recuperar el foco: se vuelve a dar después
    setTimeout(() => sidebarPanelEl?.focus(), 80);
  }

  export async function locateActiveFile(targetPath?: string) {
    let pathToLocate = targetPath || activeTabPath;
    // Un index.md (índice de carpeta) se ubica en su carpeta: se selecciona sin desplegarla
    const folderIndex = !!pathToLocate && /(^|\/)index\.md$/i.test(pathToLocate) && pathToLocate.includes('/');
    if (folderIndex) pathToLocate = pathToLocate!.slice(0, pathToLocate!.lastIndexOf('/'));
    if (!pathToLocate || pathToLocate.startsWith('empty:')) {
      showToast(t('explorer.toast.noActiveFile'));
      return;
    }

    if (!folderChildren[''] || folderChildren[''].length === 0) {
      await loadDirectory('');
    }

    const parts = pathToLocate.split('/').filter(Boolean);
    let currentPath = '';
    let changed = false;

    for (let i = 0; i < parts.length - 1; i++) {
      currentPath = currentPath ? `${currentPath}/${parts[i]}` : parts[i];
      if (!folderChildren[currentPath]) {
        await loadDirectory(currentPath);
      }
      if (!expandedFolders[currentPath]) {
        expandedFolders[currentPath] = true;
        changed = true;
      }
    }

    // Si el objetivo es una carpeta que existe, aseguramos que también quede expandida y sus hijos cargados
    // (salvo la carpeta de un index.md: se selecciona sin desplegarla)
    if (!folderIndex && (folderChildren[pathToLocate] !== undefined || (targetPath && !targetPath.includes('.')))) {
      if (!folderChildren[pathToLocate]) {
        await loadDirectory(pathToLocate);
      }
      if (!expandedFolders[pathToLocate]) {
        expandedFolders[pathToLocate] = true;
        changed = true;
      }
    }

    if (changed) {
      persistExpandedFolders();
    }

    selectedPaths = [pathToLocate];
    lastFocusedPath = pathToLocate;
    anchorPath = pathToLocate;

    await tick();

    setTimeout(async () => {
      if (!sidebarContentEl) return;
      scrollRowIntoView(pathToLocate, 'center');
      await tick();
      const selector = `[data-path="${CSS.escape(pathToLocate)}"]`;
      const el = sidebarContentEl.querySelector<HTMLElement>(selector);
      if (el) {
        el.classList.remove('locate-highlight');
        void el.offsetWidth;
        el.classList.add('locate-highlight');
        setTimeout(() => {
          el?.classList.remove('locate-highlight');
        }, 1800);
      }
      sidebarPanelEl?.focus();
    }, 60);
  }

  async function handleOpenFileWithDefaultApp(path: string) {
    try {
      await systemApi.openFileWithDefaultApp(path);
    } catch (err) {
      console.warn('Error al abrir archivo con la aplicación por defecto del sistema:', err);
    }
  }

  async function handleShowItemInFolder(path: string) {
    try {
      await systemApi.showItemInFolder(path);
    } catch (err) {
      console.warn('Error al mostrar elemento en carpeta del sistema:', err);
    }
  }

  /** `index.md` de una carpeta, si existe en la bóveda */
  function folderIndexOf(folderPath: string): string | null {
    const path = folderPath ? `${folderPath}/index.md` : 'index.md';
    return vaultItemStore.get(path) ? path : null;
  }

  /** Clic (o Enter) en una carpeta: abre su index.md según el ajuste; si no tiene, la despliega */
  function openFolderOrIndex(node: VaultTreeNode) {
    const index = appSettings.folderClick === 'index' && !node.deleted ? folderIndexOf(node.relativePath) : null;
    if (index) onSelectTab(index);
    else toggleFolder(node.relativePath, node.deleted);
  }

  function handleActivateNode(node: VaultTreeNode) {
    if (node.isFolder) {
      openFolderOrIndex(node);
    } else if (showUnsupportedFiles && !isSupportedFile(node.relativePath)) {
      handleShowItemInFolder(node.relativePath);
    } else if (/\.(doc|dot)$/i.test(node.relativePath)) {
      handleOpenFileWithDefaultApp(node.relativePath);
    } else {
      onSelectTab(node.relativePath);
    }
  }

  // Alternar selección individual con Ctrl/Cmd
  function toggleItemSelection(path: string) {
    if (selectedPaths.includes(path)) {
      selectedPaths = selectedPaths.filter((p) => p !== path);
    } else {
      selectedPaths = [...selectedPaths, path];
    }
    lastFocusedPath = path;
    anchorPath = path;
  }

  // Selección de rango con Shift
  function selectRange(startPath: string, endPath: string) {
    const visible = getVisibleNodes(displayTreeNodes);
    const startIdx = visible.findIndex((n) => n.relativePath === startPath);
    const endIdx = visible.findIndex((n) => n.relativePath === endPath);

    if (startIdx === -1 || endIdx === -1) {
      selectedPaths = [endPath];
      lastFocusedPath = endPath;
      anchorPath = endPath;
      return;
    }

    const min = Math.min(startIdx, endIdx);
    const max = Math.max(startIdx, endIdx);
    const range = visible.slice(min, max + 1).map((n) => n.relativePath);
    selectedPaths = range;
    lastFocusedPath = endPath;
  }

  function navigateTree(direction: 'up' | 'down', e: KeyboardEvent) {
    const visible = getVisibleNodes(displayTreeNodes);
    if (visible.length === 0) return;

    let currentIndex = -1;
    if (lastFocusedPath) {
      currentIndex = visible.findIndex((n) => n.relativePath === lastFocusedPath);
    }
    if (currentIndex === -1 && selectedPaths.length > 0) {
      currentIndex = visible.findIndex((n) => selectedPaths.includes(n.relativePath));
    }
    if (currentIndex === -1 && activeTabPath) {
      currentIndex = visible.findIndex((n) => n.relativePath === activeTabPath);
    }

    let newIndex: number;
    if (direction === 'down') {
      if (currentIndex === -1) {
        newIndex = 0;
      } else {
        newIndex = Math.min(currentIndex + 1, visible.length - 1);
      }
    } else {
      if (currentIndex === -1) {
        newIndex = visible.length - 1;
      } else {
        newIndex = Math.max(currentIndex - 1, 0);
      }
    }

    const targetNode = visible[newIndex];
    if (!targetNode) return;

    e.preventDefault();

    if (e.shiftKey) {
      const anchor = anchorPath || lastFocusedPath || targetNode.relativePath;
      anchorPath = anchor;
      selectRange(anchor, targetNode.relativePath);
    } else {
      selectedPaths = [targetNode.relativePath];
      lastFocusedPath = targetNode.relativePath;
      anchorPath = targetNode.relativePath;
    }

    scrollPathIntoView(targetNode.relativePath);
  }

  function navigateTreePage(direction: 'pagedown' | 'pageup', e: KeyboardEvent) {
    const visible = getVisibleNodes(displayTreeNodes);
    if (visible.length === 0) return;

    let currentIndex = -1;
    if (lastFocusedPath) {
      currentIndex = visible.findIndex((n) => n.relativePath === lastFocusedPath);
    }
    if (currentIndex === -1 && selectedPaths.length > 0) {
      currentIndex = visible.findIndex((n) => selectedPaths.includes(n.relativePath));
    }
    if (currentIndex === -1 && activeTabPath) {
      currentIndex = visible.findIndex((n) => n.relativePath === activeTabPath);
    }

    const visibleHeight = sidebarContentEl?.clientHeight || 400;
    const pageJump = Math.max(1, Math.floor(visibleHeight / rowPitch));

    const baseIndex = currentIndex === -1 ? 0 : currentIndex;
    let newIndex: number;
    if (direction === 'pagedown') {
      newIndex = Math.min(baseIndex + pageJump, visible.length - 1);
    } else {
      newIndex = Math.max(baseIndex - pageJump, 0);
    }

    const targetNode = visible[newIndex];
    if (!targetNode) return;

    e.preventDefault();

    const currentNode = visible[baseIndex];

    if (e.shiftKey) {
      const anchor = anchorPath || lastFocusedPath || targetNode.relativePath;
      anchorPath = anchor;
      selectRange(anchor, targetNode.relativePath);
    } else {
      selectedPaths = [targetNode.relativePath];
      lastFocusedPath = targetNode.relativePath;
      anchorPath = targetNode.relativePath;
    }

    scrollPathPreservingRelativePosition(targetNode.relativePath, currentNode?.relativePath);
  }

  // Nodos correspondientes a la selección activa
  let selectedNodes = $derived.by(() => {
    if (selectedPaths.length === 0) {
      return contextMenuNode ? [contextMenuNode] : [];
    }
    const map: Record<string, VaultTreeNode> = {};
    function collect(nodes: VaultTreeNode[]) {
      for (const n of nodes) {
        map[n.relativePath] = n;
        if (n.isFolder) collect(getChildren(n));
      }
    }
    collect(displayTreeNodes);
    return selectedPaths.map((p) => map[p]).filter(Boolean);
  });

  function handleFolderClick(e: MouseEvent, node: VaultTreeNode, onToggle?: () => void) {
    sidebarPanelEl?.focus();
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      toggleItemSelection(node.relativePath);
      return;
    }
    if (e.shiftKey && lastFocusedPath) {
      e.preventDefault();
      e.stopPropagation();
      selectRange(anchorPath || lastFocusedPath, node.relativePath);
      return;
    }
    selectedPaths = [node.relativePath];
    lastFocusedPath = node.relativePath;
    anchorPath = node.relativePath;
    onToggle?.();
  }

  function handleFileClick(e: MouseEvent, node: VaultTreeNode) {
    sidebarPanelEl?.focus();
    if (e.metaKey || e.ctrlKey) {
      e.stopPropagation();
      toggleItemSelection(node.relativePath);
      return;
    }
    if (e.shiftKey && lastFocusedPath) {
      e.stopPropagation();
      selectRange(anchorPath || lastFocusedPath, node.relativePath);
      return;
    }
    selectedPaths = [node.relativePath];
    lastFocusedPath = node.relativePath;
    anchorPath = node.relativePath;
    if (node.deleted) {
      // Ya no está en disco: se ve lo que se borró
      const info = getFileGitStatus(node.relativePath);
      handleOpenDiff(node.relativePath, info?.index === 'D' && info?.worktree !== 'D');
    } else if (showUnsupportedFiles && !isSupportedFile(node.relativePath)) {
      handleShowItemInFolder(node.relativePath);
    } else if (/\.(doc|dot)$/i.test(node.relativePath)) {
      handleOpenFileWithDefaultApp(node.relativePath);
    } else {
      onSelectTab(node.relativePath);
    }
  }

  function handleItemContextMenu(e: MouseEvent, node: VaultTreeNode) {
    sidebarPanelEl?.focus();
    void refreshExternalClipboard();
    if (!selectedPaths.includes(node.relativePath)) {
      selectedPaths = [node.relativePath];
      lastFocusedPath = node.relativePath;
      anchorPath = node.relativePath;
    }
    contextMenuNode = node;
  }

  // Explorador sin fijar: flota encima del editor, pegado a la barra lateral, y se oculta solo
  const floating = $derived(!pinned && activeRibbonTab === 'files');
  let floatingLeft = $state(0);
  $effect(() => {
    if (!floating) return;
    const measure = () => {
      const ribbon = document.querySelector('.synapse-ribbon') as HTMLElement | null;
      const layout = sidebarPanelEl?.offsetParent as HTMLElement | null;
      floatingLeft = ribbon ? ribbon.getBoundingClientRect().right - (layout?.getBoundingClientRect().left ?? 0) : 48;
    };
    measure();
    // Clic fuera del explorador (y fuera de la barra lateral, menús y diálogos) lo oculta
    const outside = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || sidebarPanelEl?.contains(t)) return;
      // El archivo del breadcrumb se puede arrastrar hasta aquí
      if (t.closest('.synapse-ribbon, .breadcrumb-file-trigger, [role="menu"], [role="dialog"], [role="alertdialog"], [data-context-menu-content]')) return;
      onDismiss?.();
    };
    window.addEventListener('resize', measure);
    window.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('pointerdown', outside, true);
    };
  });

  function handleKeyDown(e: KeyboardEvent) {
    if (itemsToDelete.length > 0 || isContextMenuOpen) return;
    if (floating && e.key === 'Escape') {
      e.preventDefault();
      onDismiss?.();
      return;
    }

    const target = e.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    if (e.shiftKey && e.key === 'F6') {
      e.preventDefault();
      handleRename();
      return;
    }

    if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) {
      if ((selectedNodes.length > 0 || contextMenuNode) && itemsToDelete.length === 0) {
        e.preventDefault();
        handlePromptDelete();
      }
    } else if (e.key === 'Escape') {
      selectedPaths = [];
      anchorPath = null;
    } else if (e.key === 'ArrowDown') {
      navigateTree('down', e);
    } else if (e.key === 'ArrowUp') {
      navigateTree('up', e);
    } else if (e.key === 'PageDown') {
      navigateTreePage('pagedown', e);
    } else if (e.key === 'PageUp') {
      navigateTreePage('pageup', e);
    } else if (e.key === 'ArrowRight') {
      if (lastFocusedPath) {
        const visible = getVisibleNodes(displayTreeNodes);
        const node = visible.find((n) => n.relativePath === lastFocusedPath);
        const folder = node?.isFolder ? node : node?.taskFolder;
        if (folder) {
          e.preventDefault();
          if (!expandedFolders[folder.relativePath]) {
            toggleFolder(folder.relativePath);
          } else {
            const children = getChildren(folder);
            if (children.length > 0) {
              const firstChild = children[0];
              selectedPaths = [firstChild.relativePath];
              lastFocusedPath = firstChild.relativePath;
              anchorPath = firstChild.relativePath;
              scrollPathIntoView(firstChild.relativePath);
            }
          }
        }
      }
    } else if (e.key === 'ArrowLeft') {
      if (lastFocusedPath) {
        const visible = getVisibleNodes(displayTreeNodes);
        const node = visible.find((n) => n.relativePath === lastFocusedPath);
        const folder = node?.isFolder ? node : node?.taskFolder;
        if (folder && expandedFolders[folder.relativePath]) {
          e.preventDefault();
          expandedFolders[folder.relativePath] = false;
          persistExpandedFolders();
        } else if (node) {
          const slashIdx = node.relativePath.lastIndexOf('/');
          if (slashIdx !== -1) {
            const parentRelPath = node.relativePath.slice(0, slashIdx);
            const parentNode = visible.find((n) => n.relativePath === parentRelPath || n.taskFolder?.relativePath === parentRelPath);
            if (parentNode) {
              e.preventDefault();
              selectedPaths = [parentNode.relativePath];
              lastFocusedPath = parentNode.relativePath;
              anchorPath = parentNode.relativePath;
              scrollPathIntoView(parentNode.relativePath);
            }
          }
        }
      }
    } else if (e.key === 'Enter') {
      if (lastFocusedPath) {
        const visible = getVisibleNodes(displayTreeNodes);
        const node = visible.find((n) => n.relativePath === lastFocusedPath);
        if (node) {
          e.preventDefault();
          handleActivateNode(node);
        }
      }
    } else if (e.key === ' ') {
      if (lastFocusedPath) {
        const visible = getVisibleNodes(displayTreeNodes);
        const node = visible.find((n) => n.relativePath === lastFocusedPath);
        if (node) {
          e.preventDefault();
          handleActivateNode(node);
        }
      }
    } else if (e.key === 'Home') {
      const visible = getVisibleNodes(displayTreeNodes);
      if (visible.length > 0) {
        e.preventDefault();
        const first = visible[0];
        selectedPaths = [first.relativePath];
        lastFocusedPath = first.relativePath;
        anchorPath = first.relativePath;
        scrollPathIntoView(first.relativePath);
      }
    } else if (e.key === 'End') {
      const visible = getVisibleNodes(displayTreeNodes);
      if (visible.length > 0) {
        e.preventDefault();
        const last = visible[visible.length - 1];
        selectedPaths = [last.relativePath];
        lastFocusedPath = last.relativePath;
        anchorPath = last.relativePath;
        scrollPathIntoView(last.relativePath);
      }
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      const visible = getVisibleNodes(displayTreeNodes);
      selectedPaths = visible.map((n) => n.relativePath);
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      handleCopy();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'x' || e.key === 'X')) {
      e.preventDefault();
      handleCut();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
      e.preventDefault();
      handlePaste(true);
    } else if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R'))) {
      e.preventDefault();
      handleReload();
    } else if (
      (e.altKey && (e.key === 'l' || e.key === 'L')) ||
      ((e.ctrlKey || e.metaKey) && e.altKey && (e.key === '1' || e.code === 'Digit1' || e.code === 'Numpad1'))
    ) {
      e.preventDefault();
      locateActiveFile();
    }
  }

  // Estado del menú contextual con bits-ui
  let isContextMenuOpen = $state(false);
  $effect(() => {
    const onIgnoreChanged = () => {
      void onReloadItems?.([]);
    };
    window.addEventListener('synapse:vault-ignore-changed', onIgnoreChanged);
    return () => window.removeEventListener('synapse:vault-ignore-changed', onIgnoreChanged);
  });

  async function handleIgnoreSelected() {
    const targets: Array<{ relativePath: string; isFolder: boolean }> =
      selectedNodes.length > 0 && (!contextMenuNode || selectedPaths.includes(contextMenuNode.relativePath))
        ? selectedNodes.map((n) => ({ relativePath: n.relativePath, isFolder: n.isFolder }))
        : contextMenuNode
          ? [{ relativePath: contextMenuNode.relativePath, isFolder: contextMenuNode.isFolder }]
          : [];
    if (targets.length === 0) return;
    try {
      for (const target of targets) {
        const pattern = target.isFolder
          ? `${target.relativePath.replace(/\/+$/, '')}/`
          : target.relativePath;
        await vaultIgnoreApi.addPattern(pattern);
      }
      selectedPaths = [];
      contextMenuNode = null;
      await onReloadItems?.([]);
    } catch (err) {
      console.error('Error al ignorar elementos:', err);
    }
  }

  let contextMenuNode = $state<VaultTreeNode | null>(null);

  let hasConcreteSelection = $derived(
    contextMenuNode != null || (selectedPaths.length > 0 && selectedPaths[0] != '')
  );

  // Exactamente dos archivos seleccionados, en el orden en que se eligieron.
  let filesToCompare = $derived(
    selectedPaths.length === 2 && selectedNodes.length === 2 && selectedNodes.every((n) => !n.isFolder)
      ? selectedPaths
      : null
  );

  let toastMessage = $state<string | null>(null);
  let toastTimeout: ReturnType<typeof setTimeout> | null = null;

  function showToast(msg: string) {
    if (toastTimeout) clearTimeout(toastTimeout);
    toastMessage = msg;
    toastTimeout = setTimeout(() => {
      toastMessage = null;
      toastTimeout = null;
    }, 2000);
  }

  async function handleExportDiagram(path: string, format: DiagramExportFormat) {
    try {
      const target = await exportDiagram(path, format);
      showToast(t('explorer.toast.exported', { name: target.split('/').pop() ?? '' }));
    } catch (err) {
      console.error('Error exportando el diagrama:', err);
      showToast(t('explorer.toast.exportFailed', { detail: err instanceof Error ? err.message : String(err) }));
    }
  }

  function getFullAbsolutePath(relativePath: string, itemAbsPath?: string): string {
    if (itemAbsPath) return itemAbsPath;
    if (!vaultPath) return relativePath;
    const cleanVault = vaultPath.replace(/[\\/]+$/, '');
    if (!relativePath || relativePath === '.' || relativePath === './') {
      return cleanVault;
    }
    const isWindows = cleanVault.includes('\\') || /^[a-zA-Z]:/.test(cleanVault);
    const sep = isWindows ? '\\' : '/';
    const cleanRel = isWindows ? relativePath.replace(/\//g, '\\') : relativePath.replace(/\\/g, '/');
    return `${cleanVault}${sep}${cleanRel}`;
  }

  async function copyTextToClipboard(text: string): Promise<boolean> {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      return true;
    } catch (err) {
      console.error('Error al copiar al portapapeles:', err);
      return false;
    }
  }

  function getSelectedRelativePaths(): string[] {
    if (contextMenuNode && (!selectedPaths.includes(contextMenuNode.relativePath) || selectedPaths.length <= 1)) {
      return [contextMenuNode.relativePath];
    }
    if (selectedPaths.length > 0) {
      return selectedPaths;
    }
    if (contextMenuNode) {
      return [contextMenuNode.relativePath];
    }
    return [];
  }

  // Portapapeles interno de archivos/carpetas preparados para pegar
  let copiedPaths = $state<string[]>([]);
  // 'cut' mueve al pegar; 'copy' duplica
  let clipboardMode = $state<'copy' | 'cut'>('copy');
  let isPasting = $state(false);
  // Lo que esta instancia puso en el portapapeles del sistema al copiar: si al pegar el
  // portapapeles trae otros archivos, vienen de fuera (otra instancia, el explorador del sistema…)
  let systemClipboardFiles: string[] = [];
  // Archivos de fuera en el portapapeles del sistema (se consulta al abrir el menú, para «Pegar»)
  let externalClipboardFiles = $state<string[]>([]);
  async function refreshExternalClipboard() {
    const files = await vaultApi.readSystemClipboardFiles();
    externalClipboardFiles =
      files.length !== systemClipboardFiles.length || files.some((f, i) => f !== systemClipboardFiles[i]) ? files : [];
  }


  function isFolderPath(path: string): boolean {
    if (contextMenuNode?.relativePath === path) return contextMenuNode.isFolder;
    const node = selectedNodes.find((n) => n.relativePath === path);
    if (node) return node.isFolder;
    return getVisibleNodes(displayTreeNodes).some((n) => n.relativePath === path && n.isFolder);
  }

  function parentDir(path: string): string {
    const slash = path.lastIndexOf('/');
    return slash !== -1 ? path.slice(0, slash) : '';
  }

  // Carpeta destino: carpeta seleccionada, carpeta contenedora del archivo seleccionado, o raíz
  function getTargetDirectory(fromKeyboard: boolean = false): string {
    const target = fromKeyboard
      ? (lastFocusedPath ?? selectedPaths[0] ?? null)
      : (contextMenuNode?.relativePath ?? lastFocusedPath ?? selectedPaths[0] ?? null);
    if (!target || /^(empty|diff|diff-staged|git|compare):/.test(target)) return '';
    return isFolderPath(target) ? target : parentDir(target);
  }

  function getPasteDestination(fromKeyboard: boolean): string {
    return getTargetDirectory(fromKeyboard);
  }

  let isCreatingNote = $state(false);

  async function handleNewNote(
    fromKeyboard: boolean | unknown = false,
    fileType: 'markdown' | 'mermaid' | 'd2' | 'plantuml' | 'dbml' | 'canvas' | 'excalidraw' | 'obsidian-excalidraw' | 'board' = 'markdown'
  ) {
    if (isCreatingNote) return;
    isCreatingNote = true;

    try {
      const isKbd = typeof fromKeyboard === 'boolean' ? fromKeyboard : false;
      const destDir = getTargetDirectory(isKbd);

      let extension = 'md';
      let baseTitle = t('explorer.newDefaults.untitled');
      let initialContent = '';

      if (fileType === 'mermaid') {
        extension = 'mmd';
        baseTitle = t('explorer.newDefaults.diagram');
        initialContent = t('explorer.newDefaults.mermaidSample');
      } else if (fileType === 'd2') {
        extension = 'd2';
        baseTitle = t('explorer.newDefaults.diagram');
        initialContent = t('explorer.newDefaults.d2Sample');
      } else if (fileType === 'plantuml') {
        extension = 'puml';
        baseTitle = t('explorer.newDefaults.diagram');
        initialContent = t('explorer.newDefaults.pumlSample');
      } else if (fileType === 'dbml') {
        extension = 'dbml';
        baseTitle = t('explorer.newDefaults.diagram');
        initialContent = t('explorer.newDefaults.dbmlSample');
      } else if (fileType === 'canvas') {
        extension = 'canvas';
        baseTitle = t('explorer.newDefaults.canvas');
        initialContent = '{}';
      } else if (fileType === 'excalidraw') {
        extension = 'excalidraw';
        baseTitle = t('explorer.newDefaults.drawing');
        initialContent = JSON.stringify(
          {
            type: 'excalidraw',
            version: 2,
            source: 'synapse',
            elements: [],
            appState: {},
            files: {},
          },
          null,
          2
        );
      } else if (fileType === 'obsidian-excalidraw') {
        extension = 'excalidraw.md';
        baseTitle = t('explorer.newDefaults.drawing');
        initialContent = createCanonicalExcalidrawContent();
      } else if (fileType === 'board') {
        extension = 'board.md';
        baseTitle = t('board.defaultName');
        initialContent = newBoardContent();
      }

      let title = baseTitle;
      let candidateRelPath = destDir ? `${destDir}/${title}.${extension}` : `${title}.${extension}`;
      let counter = 1;

      const existingPaths = new Set(vaultItems.map((item) => item.relative_path));
      if (folderChildren[destDir]) {
        for (const child of folderChildren[destDir]) {
          existingPaths.add(child.relativePath);
        }
      }

      while (existingPaths.has(candidateRelPath)) {
        title = `${baseTitle} ${counter}`;
        candidateRelPath = destDir ? `${destDir}/${title}.${extension}` : `${title}.${extension}`;
        counter++;
      }

      // Guardar el nuevo archivo en el backend
      await vaultApi.saveNote({
        relativePath: candidateRelPath,
        title,
        content: initialContent,
        encoding: 'UTF-8',
      });

      // Expandir recursivamente todas las carpetas ancestro
      const parts = candidateRelPath.split('/').filter(Boolean);
      let curr = '';
      let changed = false;
      for (let i = 0; i < parts.length - 1; i++) {
        curr = curr ? `${curr}/${parts[i]}` : parts[i];
        if (!folderChildren[curr]) {
          await loadDirectory(curr);
        }
        if (!expandedFolders[curr]) {
          expandedFolders[curr] = true;
          changed = true;
        }
      }
      if (changed) {
        persistExpandedFolders();
      }

      // Recargar la carpeta en el explorador
      await reloadDirectoryAndSubdirectories(destDir);

      // Notificar recarga a la bóveda / WorkspacePage para actualizar vaultItems
      const reloaded = await vaultApi.reloadVaultItems([candidateRelPath]);
      if (onReloadItems) {
        await onReloadItems([destDir || ''], reloaded);
      }

      // Seleccionar y enfocar la nueva nota en el árbol del explorador
      selectedPaths = [candidateRelPath];
      lastFocusedPath = candidateRelPath;
      anchorPath = candidateRelPath;
      scrollPathIntoView(candidateRelPath);

      // Abrir la nueva nota en una pestaña activa
      if (fileType === 'board') onNewBoard?.(candidateRelPath);
      onSelectTab(candidateRelPath);

      showToast(t('explorer.toast.noteCreated', { name: `${title}.${extension}` }));

      if (onRefreshGit) {
        await onRefreshGit();
      }
    } catch (err: unknown) {
      console.error('Error al crear nueva nota:', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.createNote', { detail: msg }));
    } finally {
      isCreatingNote = false;
    }
  }

  let isCreatingFolder = $state(false);

  async function handleCreateFolder(fromKeyboard: boolean | unknown = false) {
    if (isCreatingFolder) return;

    const isKbd = typeof fromKeyboard === 'boolean' ? fromKeyboard : false;
    const destDir = getTargetDirectory(isKbd);

    const folderName = (
      await openPrompt(
        destDir ? t('explorer.prompts.createSubfolder', { dir: destDir }) : t('explorer.prompts.createFolder'),
      )
    )?.trim();
    if (!folderName) return;

    if (folderName.includes('/') || folderName.includes('\\') || folderName === '.' || folderName === '..') {
      showToast(t('explorer.toast.invalidFolderName'));
      return;
    }

    const candidateRelPath = destDir ? `${destDir}/${folderName}` : folderName;

    isCreatingFolder = true;
    try {
      await vaultApi.createFolder(candidateRelPath);

      // Expandir recursivamente todas las carpetas ancestro incluyendo la nueva
      const parts = candidateRelPath.split('/').filter(Boolean);
      let curr = '';
      let changed = false;
      for (let i = 0; i < parts.length; i++) {
        curr = curr ? `${curr}/${parts[i]}` : parts[i];
        if (!folderChildren[curr]) {
          await loadDirectory(curr);
        }
        if (!expandedFolders[curr]) {
          expandedFolders[curr] = true;
          changed = true;
        }
      }
      if (changed) {
        persistExpandedFolders();
      }

      // Recargar la carpeta padre y subdirectorios en el explorador
      await reloadDirectoryAndSubdirectories(destDir);
      await loadDirectory(candidateRelPath);

      // Notificar recarga a la vista
      if (onReloadItems) {
        await onReloadItems([destDir || '', candidateRelPath]);
      }

      // Seleccionar y enfocar la nueva carpeta
      selectedPaths = [candidateRelPath];
      lastFocusedPath = candidateRelPath;
      anchorPath = candidateRelPath;
      scrollPathIntoView(candidateRelPath);

      showToast(t('explorer.toast.folderCreated', { name: folderName }));

      if (onRefreshGit) {
        await onRefreshGit();
      }
    } catch (err: unknown) {
      console.error('Error al crear carpeta:', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.createFolder', { detail: msg }));
    } finally {
      isCreatingFolder = false;
    }
  }

  function handleCut() {
    const paths = getSelectedRelativePaths();
    if (paths.length === 0) return;
    copiedPaths = [...paths];
    clipboardMode = 'cut';
    showToast(paths.length > 1 ? t('explorer.toast.cutMultiple', { count: paths.length }) : t('explorer.toast.cutOne'));
  }

  // Mueve elementos a `destDir` y refresca el árbol (origen y destino)
  async function moveToDirectory(paths: string[], destDir: string) {
    // Descarta movimientos inútiles o imposibles: mismo lugar, o una carpeta dentro de sí misma
    const valid = movablePaths(paths, destDir);
    if (valid.length === 0) return;
    try {
      const moved = onMoveItems ? await onMoveItems(valid, destDir) : await vaultApi.moveItems(valid, destDir);
      if (moved.length === 0) return;
      if (destDir && !expandedFolders[destDir]) {
        expandedFolders[destDir] = true;
        persistExpandedFolders();
      }
      // Carpetas expandidas que se movieron: conservar su estado bajo la nueva ruta
      for (const { from, to } of moved) {
        for (const key of Object.keys(expandedFolders)) {
          if (key === from || key.startsWith(`${from}/`)) {
            expandedFolders[to + key.slice(from.length)] = expandedFolders[key];
            delete expandedFolders[key];
          }
        }
      }
      persistExpandedFolders();
      for (const dir of new Set([destDir, ...moved.map((m) => parentDir(m.from))])) {
        await reloadDirectoryAndSubdirectories(dir);
      }
      selectedPaths = moved.map((m) => m.to);
      lastFocusedPath = moved[moved.length - 1].to;
      anchorPath = moved[0].to;
      showToast(
        moved.length > 1
          ? t('explorer.toast.movedMultiple', { count: moved.length })
          : t('explorer.toast.movedOne', { dest: destDir || t('explorer.root') })
      );
      if (onRefreshGit) onRefreshGit();
    } catch (err: unknown) {
      console.error('Error al mover elemento(s):', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.move', { detail: msg }));
    }
  }

  // Comando "Mover a…": lo que se va a mover mientras se elige la carpeta destino
  let pathsToMove = $state<string[]>([]);

  function handleMoveTo() {
    pathsToMove = [...getSelectedRelativePaths()];
  }

  async function confirmMoveTo(destDir: string) {
    const paths = pathsToMove;
    pathsToMove = [];
    await moveToDirectory(paths, destDir);
  }

  // Arrastrar y soltar
  let dragOverPath = $state<string | null>(null);

  function handleNodeDragStart(e: DragEvent, node: VaultTreeNode) {
    if (!e.dataTransfer) return;
    if (!isSelected(node.relativePath)) {
      selectedPaths = [node.relativePath];
      lastFocusedPath = node.relativePath;
      anchorPath = node.relativePath;
    }
    dragVaultItems(e, selectedPaths.map((p) => ({ path: p, absPath: getFullAbsolutePath(p) })));
  }

  function dropDirFor(node: VaultTreeNode | null): string {
    if (!node) return '';
    return node.isFolder ? node.relativePath : parentDir(node.relativePath);
  }

  function handleDragOverTarget(e: DragEvent, node: VaultTreeNode | null) {
    if (!e.dataTransfer) return;
    const internal = internalDragPaths() !== null || e.dataTransfer.types.includes(DRAG_MIME);
    if (!internal && !carriesFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    // Lo propio se mueve; lo que viene de otra aplicación se copia
    e.dataTransfer.dropEffect = internal ? 'move' : 'copy';
    dragOverPath = node ? dropDirFor(node) : '';
    dragPoint = { x: e.clientX, y: e.clientY };
    if (!edgeScrollFrame) edgeScrollFrame = requestAnimationFrame((now) => edgeScroll(now, now));
  }

  /** Carpeta donde caería lo soltado sobre `el`. */
  function dropDirAt(el: Element | null): string {
    const item = el?.closest('.file-tree-item[data-path]');
    const path = item?.getAttribute('data-path') ?? '';
    return item?.classList.contains('folder') ? path : parentDir(path);
  }

  // Al arrastrar junto al borde superior o inferior, la lista se desplaza hacia ese lado. Va por
  // fotogramas porque con el cursor quieto pueden no llegar más `dragover`.
  let dragPoint: { x: number; y: number } | null = null;
  let edgeScrollFrame = 0;

  function edgeScroll(now: number, last: number, carry = 0) {
    edgeScrollFrame = 0;
    const el = sidebarContentEl;
    if (!el || !dragPoint) return;
    const { top, bottom } = el.getBoundingClientRect();
    // El navegador puede redondear `scrollTop`: lo que no llega a un píxel se guarda para el siguiente
    const delta = carry + (edgeScrollSpeed(dragPoint.y, top, bottom) * Math.min(now - last, 50)) / 1000;
    const step = Math.trunc(delta);
    const before = el.scrollTop;
    if (step) el.scrollTop += step;
    if (el.scrollTop !== before) dragOverPath = dropDirAt(document.elementFromPoint(dragPoint.x, dragPoint.y));
    edgeScrollFrame = requestAnimationFrame((next) => edgeScroll(next, now, delta - step));
  }

  function stopEdgeScroll() {
    cancelAnimationFrame(edgeScrollFrame);
    edgeScrollFrame = 0;
    dragPoint = null;
  }

  /** Elemento del árbol en el que se entró por último: salir de otro es solo pasar de una fila a la siguiente. */
  let dragEntered: EventTarget | null = null;

  function handleDragLeaveTree(e: DragEvent) {
    if (e.target !== dragEntered) return;
    stopEdgeScroll();
    dragOverPath = null;
  }

  // El arrastre puede empezar fuera del árbol (breadcrumb) o acabar con su fila ya desmontada
  $effect(() => {
    const end = () => {
      stopEdgeScroll();
      dragOverPath = null;
    };
    // Se atiende en la ventana: al desplazarse la lista puede desmontarse la fila que avisaría de la salida
    const enter = (e: DragEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      dragEntered = el;
      if (!dragPoint) return;
      if (!el || !sidebarContentEl?.contains(el)) return end();
      // WebKitGTK no envía `dragover` hasta el siguiente movimiento
      dragPoint = { x: e.clientX, y: e.clientY };
      dragOverPath = dropDirAt(el);
    };
    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragend', end, true);
    window.addEventListener('drop', end, true);
    return () => {
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragend', end, true);
      window.removeEventListener('drop', end, true);
      stopEdgeScroll();
    };
  });

  /** Soltado nativo (en Linux, todos los que llevan archivos): `el` es donde cayó. */
  async function handleNativeDrop(e: Event) {
    const { paths, internal } = (e as CustomEvent<NativeDrop>).detail;
    stopEdgeScroll();
    dragOverPath = null;
    const destDir = dropDirAt(e.target as Element | null);
    if (internal) await moveToDirectory(paths, destDir);
    else if (!isPasting) await pasteCreated(() => vaultApi.importExternalItems(paths, destDir), destDir);
  }

  $effect(() => {
    const el = sidebarContentEl;
    el?.addEventListener(NATIVE_DROP, handleNativeDrop);
    return () => el?.removeEventListener(NATIVE_DROP, handleNativeDrop);
  });

  function handleDragEnd() {
    stopEdgeScroll();
    dragOverPath = null;
    endInternalDrag();
  }

  async function handleDropOnTarget(e: DragEvent, node: VaultTreeNode | null) {
    const raw = e.dataTransfer?.getData(DRAG_MIME);
    dragOverPath = null;
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    let paths: string[] = [];
    try {
      paths = JSON.parse(raw);
    } catch {
      return;
    }
    await moveToDirectory(paths, dropDirFor(node));
  }

  function handleCopy() {
    const paths = getSelectedRelativePaths();
    if (paths.length === 0) return;
    copiedPaths = [...paths];
    clipboardMode = 'copy';
    systemClipboardFiles = paths.map((p) => getFullAbsolutePath(p));
    vaultApi.copyFilesToSystemClipboard(systemClipboardFiles).catch((err) =>
      console.warn('No se pudo copiar al portapapeles del sistema:', err),
    );
    showToast(
      paths.length > 1
        ? t('explorer.toast.copiedMultiple', { count: paths.length })
        : t('explorer.toast.copiedOne')
    );
  }

  async function handlePaste(fromKeyboard = false) {
    if (isPasting) return;
    const destDir = getPasteDestination(fromKeyboard);
    const external = await vaultApi.readSystemClipboardFiles();
    const fromOutside =
      external.length > 0 &&
      (external.length !== systemClipboardFiles.length || external.some((f, i) => f !== systemClipboardFiles[i]));
    if (fromOutside) {
      await pasteCreated(() => vaultApi.importExternalItems(external, destDir), destDir);
      return;
    }
    if (copiedPaths.length === 0) return;
    isPasting = true;
    if (clipboardMode === 'cut') {
      try {
        await moveToDirectory(copiedPaths, destDir);
        copiedPaths = [];
        clipboardMode = 'copy';
      } finally {
        isPasting = false;
      }
      return;
    }
    isPasting = false;
    await pasteCreated(() => vaultApi.copyItems(copiedPaths, destDir), destDir);
  }

  /** Pega con `paste` y selecciona lo creado. */
  async function pasteCreated(paste: () => Promise<string[]>, destDir: string) {
    isPasting = true;
    try {
      const created = await paste();
      if (destDir && !expandedFolders[destDir]) {
        expandedFolders[destDir] = true;
        persistExpandedFolders();
      }
      await reloadDirectoryAndSubdirectories(destDir);
      if (created.length > 0) {
        selectedPaths = created;
        lastFocusedPath = created[created.length - 1];
        anchorPath = created[0];
        scrollPathIntoView(lastFocusedPath);
      }
      showToast(
        created.length > 1
          ? t('explorer.toast.pastedMultiple', { count: created.length })
          : t('explorer.toast.pastedOne', { name: created[0]?.split('/').pop() ?? '' })
      );
      if (onRefreshGit) onRefreshGit();
    } catch (err: unknown) {
      console.error('Error al pegar elemento(s):', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.paste', { detail: msg }));
    } finally {
      isPasting = false;
    }
  }

  async function handleCopyRelativePath() {
    const paths = getSelectedRelativePaths();
    if (paths.length === 0) return;
    const ok = await copyTextToClipboard(paths.join('\n'));
    if (ok) {
      showToast(
        paths.length > 1
          ? t('explorer.toast.copiedRelPaths', { count: paths.length })
          : t('explorer.toast.copiedRelPath')
      );
    }
  }

  async function handleCopySynapsePath() {
    if (!vaultPath) return;
    const token = `@${vaultFolderName.replace(/\s+/g, '_')}`;
    const paths = getSelectedRelativePaths();
    const formatRef = (p: string) => {
      const ref = `${token}:/${p}`;
      return /\s/.test(ref) ? `\`${ref}\`` : ref;
    };
    const refs = paths.length > 0 ? paths.map(formatRef) : [`${token}:/`];
    const ok = await copyTextToClipboard(refs.join('\n'));
    if (ok) {
      showToast(
        refs.length > 1
          ? t('explorer.toast.copiedSynapsePaths', { count: refs.length })
          : t('explorer.toast.copiedSynapsePath')
      );
    }
  }

  async function handleCopyFullPath() {
    const paths = getSelectedRelativePaths();
    if (paths.length === 0) return;
    const fullPaths = paths.map((relPath) => {
      const node =
        selectedNodes.find((n) => n.relativePath === relPath) ||
        (contextMenuNode?.relativePath === relPath ? contextMenuNode : undefined);
      return getFullAbsolutePath(relPath, node?.item?.abs_path);
    });
    const text = fullPaths.join('\n');
    const ok = await copyTextToClipboard(text);
    if (ok) {
      showToast(
        fullPaths.length > 1
          ? t('explorer.toast.copiedFullPaths', { count: fullPaths.length })
          : t('explorer.toast.copiedFullPath')
      );
    }
  }

  let isReloading = $state(false);

  let reloadMenuLabel = $derived.by(() => {
    const paths = getSelectedRelativePaths();
    if (paths.length > 1) {
      return t('explorer.menu.reloadMultiple', { count: paths.length });
    }
    const isFolder =
      (contextMenuNode && contextMenuNode.isFolder) ||
      (paths.length === 1 && selectedNodes.some((n) => n.relativePath === paths[0] && n.isFolder));
    if (isFolder) {
      return t('explorer.menu.reloadFolder');
    }
    if (contextMenuNode || paths.length === 1) {
      return t('explorer.menu.reloadFile');
    }
    return t('explorer.menu.reloadVault');
  });

  export async function reloadDirectoryAndSubdirectories(dirPath: string) {
    await loadDirectory(dirPath);
    const prefix = dirPath ? `${dirPath}/` : '';
    for (const folder of Object.keys(expandedFolders)) {
      if (expandedFolders[folder]) {
        if (!dirPath || folder === dirPath || folder.startsWith(prefix)) {
          await loadDirectory(folder);
        }
      }
    }
  }

  /**
   * Cambios en disco hechos por otro programa: archivos, carpetas (pueden acabar en `/`) y archivos no
   * soportados. Solo recarga las carpetas ya cargadas cuyo contenido cambia; devuelve si hubo alguna.
   */
  export async function refreshChanged(changed: string[], deleted: string[]): Promise<boolean> {
    const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));
    const isListed = (path: string) => !!folderChildren[parentOf(path)]?.some((n) => n.relativePath === path);
    const folders = new Set<string>();
    for (const entry of changed) {
      // Una carpeta nueva puede estar dentro de otra que tampoco se ha cargado: se sube hasta la que se ve
      for (let path = entry.replace(/\/$/, ''); path; path = parentOf(path)) {
        if (!folderChildren[parentOf(path)]) continue;
        if (!isListed(path)) folders.add(parentOf(path));
        break;
      }
    }
    for (const path of deleted) {
      if (isListed(path)) folders.add(parentOf(path));
      // La carpeta borrada y las que cuelgan de ella ya no están
      for (const folder of Object.keys(folderChildren)) {
        if (folder === path || folder.startsWith(`${path}/`)) delete folderChildren[folder];
      }
    }
    const loaded = [...folders].filter((folder) => folderChildren[folder]);
    await Promise.all(loaded.map((folder) => loadDirectory(folder)));
    return loaded.length > 0;
  }

  export async function refreshTree() {
    await reloadDirectoryAndSubdirectories('');
  }

  async function handleReload() {
    if (isReloading) return;
    const paths = getSelectedRelativePaths();
    const targets = paths.length > 0 ? paths : [''];
    isReloading = true;
    try {
      const reloadedFiles = await vaultApi.reloadVaultItems(targets);

      const refreshedParents = new Set<string>();
      for (const t of targets) {
        if (!t || t === '.') {
          await reloadDirectoryAndSubdirectories('');
          refreshedParents.add('');
          break;
        }

        const isFolder =
          selectedNodes.some((n) => n.relativePath === t && n.isFolder) ||
          (contextMenuNode?.relativePath === t && contextMenuNode.isFolder);

        if (isFolder) {
          await reloadDirectoryAndSubdirectories(t);
        } else {
          const slash = t.lastIndexOf('/');
          const parentDir = slash !== -1 ? t.slice(0, slash) : '';
          if (!refreshedParents.has(parentDir)) {
            refreshedParents.add(parentDir);
            await loadDirectory(parentDir);
          }
        }
      }

      const isSingleFolder =
        targets.length === 1 &&
        (contextMenuNode?.isFolder || selectedNodes.some((n) => n.relativePath === targets[0] && n.isFolder));

      showToast(
        targets.length > 1
          ? t('explorer.toast.reloadedMultiple', { count: targets.length })
          : targets[0] === ''
            ? t('explorer.toast.reloadedVault')
            : isSingleFolder
              ? t('explorer.toast.reloadedFolder')
              : t('explorer.toast.reloadedFile')
      );

      if (onReloadItems) {
        await onReloadItems(targets, reloadedFiles);
      }
    } catch (err: unknown) {
      console.error('Error al recargar elemento(s):', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.reload', { detail: msg }));
    } finally {
      isReloading = false;
    }
  }

  // Estado del diálogo de confirmación de borrado múltiple
  let itemsToDelete = $state<ItemToDelete[]>([]);
  let isDeleting = $state(false);
  let isDeleteDialogOpen = $state(false);
  let deleteBoardFolders = $state(true);
  /** Las carpetas de tareas de los tableros que se van a eliminar y no van ya en la selección. */
  let deletedBoardFolders = $derived(
    itemsToDelete.flatMap((item) => {
      const folder = item.isFolder ? null : boardFolder(item.relativePath);
      const present = folder && vaultItems.some((i) => i.relative_path.startsWith(`${folder}/`));
      return present && !itemsToDelete.some((other) => other.relativePath === folder) ? [folder] : [];
    }),
  );

  function handlePromptDelete() {
    if (selectedNodes.length > 0) {
      itemsToDelete = selectedNodes.map((n) => ({
        name: n.name,
        relativePath: n.relativePath,
        isFolder: n.isFolder,
      }));
      isDeleteDialogOpen = true;
    } else if (contextMenuNode) {
      itemsToDelete = [
        {
          name: contextMenuNode.name,
          relativePath: contextMenuNode.relativePath,
          isFolder: contextMenuNode.isFolder,
        },
      ];
      isDeleteDialogOpen = true;
    }
  }

  async function handleRename() {
    const node = selectedNodes[0] || contextMenuNode;
    // Renombrar sólo un elemento evita resultados ambiguos al haber selección múltiple.
    if (!node || selectedPaths.length > 1) return;

    const isFolder = node.isFolder;
    const oldName = node.name;
    const promptLabel = isFolder ? t('explorer.prompts.renameFolder') : t('explorer.prompts.renameFile');
    const newName = (await openPrompt(promptLabel, oldName, isFolder ? undefined : stemLength(oldName)))?.trim();
    if (!newName || newName === oldName) return;

    try {
      await flushPendingWrites([node.relativePath]);
      const renamedPath = onRenameItem
        ? await onRenameItem(node.relativePath, newName)
        : await vaultApi.renameItem(node.relativePath, newName);
      const finalPath = typeof renamedPath === 'string' ? renamedPath : node.relativePath;
      selectedPaths = [finalPath];
      lastFocusedPath = finalPath;
      anchorPath = finalPath;

      const pDir = parentDir(finalPath);
      await loadDirectory(pDir);
      if (isFolder) {
        await reloadDirectoryAndSubdirectories(pDir);
      }
      showToast(t('explorer.toast.renamed', { name: newName }));
      if (onRefreshGit) await onRefreshGit();
    } catch (err: unknown) {
      console.error('Error al renombrar:', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.rename', { detail: msg }));
    }
  }

  function cancelDelete() {
    if (isDeleting) return;
    isDeleteDialogOpen = false;
    itemsToDelete = [];
  }

  async function confirmDelete() {
    if (itemsToDelete.length === 0 || isDeleting) return;
    // Después de su tablero: sin él, la carpeta deja de estar protegida y se puede eliminar
    const folders = deleteBoardFolders ? deletedBoardFolders : [];
    const targets = [
      ...itemsToDelete,
      ...folders.map((path) => ({ name: path.slice(path.lastIndexOf('/') + 1), relativePath: path, isFolder: true })),
    ];
    isDeleting = true;
    try {
      if (onDeleteItems) {
        await onDeleteItems(
          targets.map((t) => ({ relativePath: t.relativePath, isFolder: t.isFolder }))
        );
      } else {
        for (const target of targets) {
          if (onDeleteItem) {
            await onDeleteItem(target.relativePath, target.isFolder);
          } else {
            await vaultApi.deleteItem(target.relativePath);
          }
        }
      }
      showToast(
        targets.length > 1
          ? t('explorer.toast.deletedMultiple', { count: targets.length })
          : t('explorer.toast.deletedOne', { name: targets[0].name })
      );
      const deletedSet = new Set(targets.map((t) => t.relativePath));
      selectedPaths = selectedPaths.filter((p) => !deletedSet.has(p));
      itemsToDelete = [];
      isDeleteDialogOpen = false;
    } catch (err: unknown) {
      console.error('Error al borrar elemento(s):', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.errors.delete', { detail: msg }));
    } finally {
      isDeleting = false;
    }
  }

  function getFileGitStatus(relPath: string) {
    const clean = relPath.replace(/^\.\//, '');
    const forward = clean.replace(/\\/g, '/');
    const backslash = clean.replace(/\//g, '\\');
    const raw = gitStatuses
      ? (gitStatuses[relPath] ?? gitStatuses[clean] ?? gitStatuses[forward] ?? gitStatuses[backslash])
      : undefined;
    return getGitStatusInfo(raw);
  }

  function getEligiblePathsForGit(
    predicate: (status: NonNullable<ReturnType<typeof getGitStatusInfo>>) => boolean
  ): string[] {
    const rawPaths = getSelectedRelativePaths();
    if (!isGitRepo || !gitStatuses || rawPaths.length === 0) return [];

    const eligible: string[] = [];
    for (const p of rawPaths) {
      const cleanPath = p.replace(/^\.\//, '');
      const s = getFileGitStatus(cleanPath);
      if (s && predicate(s)) {
        eligible.push(p);
        continue;
      }

      // Si es una carpeta, verificar si algún archivo dentro de ella cumple la condición
      const isFolder =
        selectedNodes.some((n) => n.relativePath === p && n.isFolder) ||
        (contextMenuNode?.relativePath === p && contextMenuNode.isFolder);

      if (isFolder) {
        const forward = cleanPath.replace(/\\/g, '/');
        const prefix = forward.endsWith('/') ? forward : `${forward}/`;
        const hasMatch = Object.entries(gitStatuses).some(([key, raw]) => {
          const cleanKey = key.replace(/^\.\//, '').replace(/\\/g, '/');
          if (cleanKey.startsWith(prefix)) {
            const fs = getGitStatusInfo(raw);
            return fs ? predicate(fs) : false;
          }
          return false;
        });

        if (hasMatch) {
          eligible.push(p);
        }
      }
    }

    return eligible;
  }

  // Lista de todos los archivos con cambios Git (modificados, borrados, nuevos o en stage)
  let allGitChangedFiles = $derived.by<GitCommitFileItem[]>(() => {
    if (!isGitRepo || !gitStatuses) return [];
    const list: GitCommitFileItem[] = [];

    for (const [rawPath, rawStatus] of Object.entries(gitStatuses)) {
      const info = getGitStatusInfo(rawStatus);
      if (!info) continue;
      // Archivos únicamente en stash sin cambios de árbol de trabajo o índice se ignoran
      if (info.is_stashed && !info.worktree && !info.index) continue;

      const cleanPath = rawPath.replace(/^\.\//, '').replace(/\\/g, '/');
      if (!cleanPath) continue;

      let statusKind: GitCommitFileItem['statusKind'] = 'modified';
      let statusLabel = t('explorer.gitStatus.modified');
      let isDeleted = false;

      if (info.worktree === 'D' || info.index === 'D') {
        statusKind = 'deleted';
        statusLabel = t('explorer.gitStatus.deleted');
        isDeleted = true;
      } else if (info.worktree === '?') {
        statusKind = 'untracked';
        statusLabel = t('explorer.gitStatus.untracked');
      } else if (info.index === 'A') {
        statusKind = 'added';
        statusLabel = t('explorer.gitStatus.added');
      } else if (info.index && !info.worktree) {
        statusKind = 'staged';
        statusLabel = t('explorer.gitStatus.staged');
      } else {
        statusKind = 'modified';
        statusLabel = t('explorer.gitStatus.modified');
      }

      list.push({
        path: cleanPath,
        statusKind,
        statusLabel,
        isDeleted,
      });
    }

    list.sort((a, b) => a.path.localeCompare(b.path));
    return list;
  });

  // Rutas elegibles para Git Add: modificados, borrados (que no estén en stash) o no versionados (untracked)
  let gitAddPaths = $derived(
    getEligiblePathsForGit((status) => {
      const isModifiedOrDeletedNotStashed =
        (status.worktree === 'M' || status.worktree === 'D') && !status.is_stashed;
      const isUntracked = status.worktree === '?' && !status.is_stashed;
      return isModifiedOrDeletedNotStashed || isUntracked;
    })
  );

  // Rutas elegibles para Git Restore: modificados o eliminados en el árbol de trabajo (worktree === 'M' || worktree === 'D')
  let gitRestorePaths = $derived(
    getEligiblePathsForGit((status) => status.worktree === 'M' || status.worktree === 'D')
  );

  // Rutas elegibles para Git Restore --staged: archivos en stage (index !== null)
  let gitRestoreStagedPaths = $derived(
    getEligiblePathsForGit((status) => Boolean(status.index))
  );

  // Rutas elegibles para Git Commit: archivos en stage, modificados, eliminados o no versionados
  let gitCommitPaths = $derived(
    getEligiblePathsForGit((status) => {
      const hasStage = Boolean(status.index);
      const isModifiedOrDeletedNotStashed =
        (status.worktree === 'M' || status.worktree === 'D') && !status.is_stashed;
      const isUntracked = status.worktree === '?' && !status.is_stashed;
      return hasStage || isModifiedOrDeletedNotStashed || isUntracked;
    })
  );

  let canGitAdd = $derived(gitAddPaths.length > 0);
  let canGitRestore = $derived(gitRestorePaths.length > 0);
  let canGitRestoreStaged = $derived(gitRestoreStagedPaths.length > 0);
  let canGitCommit = $derived(gitCommitPaths.length > 0 || allGitChangedFiles.length > 0);

  // Archivo individual objetivo para visor de diferencias (diff)
  let targetFileForDiff = $derived.by(() => {
    if (contextMenuNode && !contextMenuNode.isFolder) {
      return contextMenuNode.relativePath;
    }
    const paths = getSelectedRelativePaths();
    if (paths.length === 1) {
      const isFolder = selectedNodes.some((n) => n.relativePath === paths[0] && n.isFolder);
      if (!isFolder) {
        return paths[0];
      }
    }
    return null;
  });

  let targetGitStatusForDiff = $derived(
    targetFileForDiff ? getFileGitStatus(targetFileForDiff) : null
  );

  // Diff normal: cambios en árbol de trabajo o archivo rastreado
  let canGitDiff = $derived(
    Boolean(
      targetFileForDiff &&
      (targetGitStatusForDiff?.worktree || (!targetGitStatusForDiff?.index && isGitRepo))
    )
  );

  // Diff --staged: cambios en el stage (index != null)
  let canGitDiffStaged = $derived(
    Boolean(
      targetFileForDiff &&
      Boolean(targetGitStatusForDiff?.index)
    )
  );

  let isVisualCandidateForDiff = $derived(
    targetFileForDiff
      ? isImageFile(targetFileForDiff) ||
        isPdfFile(targetFileForDiff) ||
        isDrawingFile(targetFileForDiff) ||
        isDiagramFile(targetFileForDiff)
      : false
  );

  function handleOpenDiff(path: string, staged: boolean) {
    if (onOpenDiff) {
      onOpenDiff(path, staged);
    }
  }

  // Acciones de Git sobre archivos seleccionados
  async function handleGitAdd() {
    const paths = gitAddPaths.length > 0 ? gitAddPaths : getSelectedRelativePaths();
    if (paths.length === 0) return;
    try {
      await flushPendingWrites(paths);
      await gitApi.add(paths);
      showToast(
        paths.length > 1
          ? t('explorer.toast.gitAddedMultiple', { count: paths.length })
          : t('explorer.toast.gitAddedOne')
      );
      if (onRefreshGit) onRefreshGit();
    } catch (err: unknown) {
      console.error('Error al ejecutar git add:', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.toast.gitAddError', { detail: msg }));
    }
  }

  async function handleGitRestoreStaged() {
    const paths = gitRestoreStagedPaths.length > 0 ? gitRestoreStagedPaths : getSelectedRelativePaths();
    if (paths.length === 0) return;
    try {
      await gitApi.restoreStaged(paths);
      showToast(
        paths.length > 1
          ? t('explorer.toast.gitUnstagedMultiple', { count: paths.length })
          : t('explorer.toast.gitUnstagedOne')
      );
      if (onRefreshGit) onRefreshGit();
    } catch (err: unknown) {
      console.error('Error al ejecutar git restore --staged:', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.toast.gitUnstageError', { detail: msg }));
    }
  }

  let isRestoreDialogOpen = $state(false);
  let isRestoring = $state(false);
  let itemsToRestore = $state<string[]>([]);

  function handlePromptGitRestore() {
    const paths = gitRestorePaths.length > 0 ? gitRestorePaths : getSelectedRelativePaths();
    if (paths.length === 0) return;
    itemsToRestore = paths;
    isRestoreDialogOpen = true;
  }

  function cancelGitRestore() {
    if (isRestoring) return;
    isRestoreDialogOpen = false;
    itemsToRestore = [];
  }

  async function confirmGitRestore() {
    if (itemsToRestore.length === 0 || isRestoring) return;
    const targets = [...itemsToRestore];
    isRestoring = true;
    try {
      await gitApi.restore(targets);
      showToast(
        targets.length > 1
          ? t('explorer.toast.gitRestoredMultiple', { count: targets.length })
          : t('explorer.toast.gitRestoredOne')
      );
      if (onGitRestore) {
        await onGitRestore(targets);
      }
      if (onRefreshGit) {
        onRefreshGit();
      }
      itemsToRestore = [];
      isRestoreDialogOpen = false;
    } catch (err: unknown) {
      console.error('Error al restaurar con git restore:', err);
      const msg = err instanceof Error ? err.message : String(err);
      showToast(t('explorer.toast.gitRestoreError', { detail: msg }));
    } finally {
      isRestoring = false;
    }
  }

  function handleOpenFileLog(path: string | null) {
    if (!path) return;
    gitDialogState.openFileLog(path);
  }

  function handlePromptGitCommit() {
    const paths = gitCommitPaths.length > 0 ? gitCommitPaths : getSelectedRelativePaths();
    if (paths.length === 0 && allGitChangedFiles.length === 0) return;
    gitDialogState.openCommitDialog(paths);
  }

  function handleOpenBranchDialog() {
    gitDialogState.openBranchDialog(activeGitRepo);
  }

  // Repositorios en subcarpetas: carpeta → repositorio (la raíz no se marca en el árbol)
  let nestedRepos = $derived(new Map(gitDialogState.repos.filter((r) => r.path).map((r) => [r.path, r])));
  let activeGitRepo = $derived(repoOf(activeTabPath, gitDialogState.repos));

  // Commits por detrás / por delante de la rama remota, para el badge (↓N ↑N). Se recalcula al
  // cambiar de rama o de estado de git y al volver a la ventana (p. ej. tras un `git fetch` fuera).
  let branchTrack = $state<{ ahead: number; behind: number; upstream: string } | null>(null);
  let trackBump = $state(0);
  $effect(() => {
    if (!isGitRepo || !gitBranch) {
      branchTrack = null;
      return;
    }
    const repo = activeGitRepo;
    void gitStatuses;
    void trackBump;
    let stale = false;
    gitApi
      .getGitBranches(repo)
      .then((r) => {
        if (stale) return;
        const cur = r.local_branches.find((b) => b.is_current);
        branchTrack = cur?.upstream ? { ahead: cur.ahead ?? 0, behind: cur.behind ?? 0, upstream: cur.upstream } : null;
      })
      .catch(() => {
        if (!stale) branchTrack = null;
      });
    return () => {
      stale = true;
    };
  });
  $effect(() => {
    const onFocus = () => trackBump++;
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  let branchBadgeTitle = $derived.by(() => {
    const repo = activeGitRepo ? t('explorer.gitBranch.ofRepo', { repo: activeGitRepo }) : '';
    const behind = branchTrack?.behind
      ? t('explorer.gitBranch.behind', { count: branchTrack.behind, upstream: branchTrack.upstream })
      : '';
    const ahead = branchTrack?.ahead ? t('explorer.gitBranch.ahead', { count: branchTrack.ahead }) : '';
    return t('explorer.gitBranch.title', { repo, branch: gitBranch ?? '', behind, ahead });
  });

  const nestedRepoTitle = (repo: Pick<GitRepoInfo, 'branch' | 'changes'>) =>
    t('explorer.gitBranch.nestedTitle', {
      branch: repo.branch ?? t('explorer.gitBranch.noBranch'),
      changes: repo.changes ? t('explorer.gitBranch.nestedChanges', { count: repo.changes }) : '',
    });
</script>

<ContextMenu.Root bind:open={isContextMenuOpen}>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <aside
        bind:this={sidebarPanelEl}
        {...props}
        class="sidebar-panel synapse-sidebar synapse-explorer"
        class:is-resizing={isResizingSidebar}
        class:is-hidden={activeRibbonTab !== 'files'}
        class:is-floating={floating}
        style="{props.style ? props.style + ';' : ''} width: {sidebarWidth}px; min-width: {sidebarWidth}px; max-width: {sidebarWidth}px;{floating ? ` left: ${floatingLeft}px;` : ''}"
        tabindex="0"
        onkeydown={handleKeyDown}
      >
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="sidebar-header"
            data-tauri-drag-region
            oncontextmenu={(e) => {
              if ((e.target as HTMLElement).closest('.rust-badge-btn')) return;
              contextMenuNode = null;
              selectedPaths = [];
              lastFocusedPath = null;
              anchorPath = null;
            }}
          >
            <div class="sidebar-header-left" data-tauri-drag-region>
              <button
                // class="sidebar-title"
                class="rust-badge-btn"
                data-tauri-drag-region="false"
                onclick={onOpenVaultFolder}
                oncontextmenu={(e) => {
                  void refreshExternalClipboard();
                  contextMenuNode = null;
                  selectedPaths = [""]; //RAIZ DEL VAULT
                }}
                title={vaultPath || t('explorer.vaultFilesTitle')}
              >
                {vaultFolderName}
              </button>
              {#if isGitRepo && gitBranch}
                <button
                  type="button"
                  class="git-branch-badge"
                  data-tauri-drag-region="false"
                  onclick={handleOpenBranchDialog}
                  title={branchBadgeTitle}
                >
                  <GitBranch size={13} class="git-branch-icon" />
                  <span class="git-branch-name">{gitBranch}</span>
                  {#if branchTrack?.behind || branchTrack?.ahead}
                    <span class="git-branch-track" class:diverged={!!branchTrack.behind && !!branchTrack.ahead}>
                      {#if branchTrack.behind}↓{branchTrack.behind}{/if}{#if branchTrack.ahead}↑{branchTrack.ahead}{/if}
                    </span>
                  {/if}
                </button>
              {/if}
            </div>
            <div class="sidebar-header-actions" data-tauri-drag-region="false">
              {#if isGitRepo}
                <button
                  type="button"
                  class="sidebar-action-btn git-filter-btn"
                  class:active={filterOnlyModifiedGitFiles}
                  onclick={() => {
                    filterOnlyModifiedGitFiles = !filterOnlyModifiedGitFiles;
                  }}
                  title={filterOnlyModifiedGitFiles
                    ? t('explorer.filterGitModified')
                    : t('explorer.filterGitModifiedCount', { count: modifiedFilesCount })}
                  aria-label={t('explorer.filterGitAria')}
                >
                  <Filter size={13} />
                  {#if modifiedFilesCount > 0}
                    <span class="git-filter-count">{modifiedFilesCount}</span>
                  {/if}
                </button>
              {/if}
              <button
                type="button"
                class="sidebar-action-btn"
                onclick={() => handleNewNote(false, 'markdown')}
                title={t('explorer.newNoteTitle')}
                aria-label={t('explorer.newNoteAria')}
              >
                <FilePlus size={14} />
              </button>
              <button
                type="button"
                class="sidebar-action-btn"
                onclick={() => handleCreateFolder(false)}
                title={t('explorer.newFolderTitle')}
                aria-label={t('explorer.newFolderAria')}
              >
                <FolderPlus size={14} />
              </button>
              <button
                type="button"
                class="sidebar-action-btn expand-all-btn"
                onclick={() => setAllFolders(true)}
                title={isGitRepo && filterOnlyModifiedGitFiles ? t('explorer.expandFilteredFolders') : t('explorer.expandAllFolders')}
                aria-label={t('explorer.expandAllFolders')}
              >
                <ChevronsUpDown size={14} />
              </button>
              <button
                type="button"
                class="sidebar-action-btn collapse-all-btn"
                onclick={() => setAllFolders(false)}
                title={isGitRepo && filterOnlyModifiedGitFiles ? t('explorer.collapseFilteredFolders') : t('explorer.collapseAllFolders')}
                aria-label={t('explorer.collapseAllFolders')}
              >
                <ChevronsDownUp size={14} />
              </button>
              <button
                type="button"
                class="sidebar-action-btn"
                onclick={() => locateActiveFile()}
                title={t('explorer.locateActiveTitle')}
                aria-label={t('explorer.locateActiveAria')}
                disabled={!activeTabPath || activeTabPath.startsWith('empty:')}
              >
                <Crosshair size={14} />
              </button>
              {#if isConnectedToRust && !isStandalone}
                <button
                  type="button"
                  class="sidebar-action-btn unsupported-files-btn"
                  class:active={showUnsupportedFiles}
                  onclick={toggleUnsupportedFiles}
                  title={showUnsupportedFiles ? t('explorer.unsupported.hide') : t('explorer.unsupported.show')}
                  aria-label={t('explorer.unsupported.show')}
                  aria-pressed={showUnsupportedFiles}
                >
                  <FileQuestionMark size={14} />
                </button>
              {/if}
              {#if onTogglePin}
                <button
                  type="button"
                  class="sidebar-action-btn sidebar-pin-btn"
                  class:active={pinned}
                  aria-pressed={pinned}
                  onclick={onTogglePin}
                  title={pinned
                    ? t('explorer.unpinTitle')
                    : t('explorer.pinTitle')}
                  aria-label={pinned ? t('explorer.unpinAria') : t('explorer.pinAria')}
                >
                  {#if pinned}<Pin size={13} />{:else}<PinOff size={13} />{/if}
                </button>
              {/if}
              {#if onCollapse}
                <button
                  type="button"
                  class="sidebar-collapse-btn"
                  onclick={onCollapse}
                  title={t('explorer.collapseSidebar')}
                  aria-label={t('explorer.collapseSidebar')}
                >
                  <PanelLeftClose size={14} />
                </button>
              {/if}
            </div>
          </div>

          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div
            bind:this={sidebarContentEl}
            class:drop-target-root={dragOverPath === ''}
            ondragover={(e) => handleDragOverTarget(e, null)}
            ondragleave={handleDragLeaveTree}
            ondrop={(e) => handleDropOnTarget(e, null)}
            class="sidebar-content"
            bind:clientHeight={treeViewportHeight}
            onscroll={(e) => {
              treeScrollTop = e.currentTarget.scrollTop;
              if (activeRibbonTab !== 'files' || isRestoringScroll) return;
              const top = e.currentTarget.scrollTop;
              savedScrollTop = top;
              try {
                localStorage.setItem(getScrollStorageKey(), String(top));
              } catch {}
            }}
            onclick={(e) => {
              sidebarPanelEl?.focus();
              if (!(e.target as HTMLElement).closest('.file-tree-item')) {
                selectedPaths = [];
                lastFocusedPath = null;
                anchorPath = null;
              }
            }}
            oncontextmenu={(e) => {
              sidebarPanelEl?.focus();
              void refreshExternalClipboard();
              if (!(e.target as HTMLElement).closest('.file-tree-item')) {
                contextMenuNode = null;
                selectedPaths = [];
                lastFocusedPath = null;
                anchorPath = null;
              }
            }}
          >
            {#if isGitRepo && filterOnlyModifiedGitFiles && displayTreeNodes.length === 0}
              <div class="git-empty-filter-state">
                <Check size={18} class="git-empty-filter-icon" />
                <span class="git-empty-filter-title">{t('explorer.emptyFilterTitle')}</span>
                <span class="git-empty-filter-desc">{t('explorer.emptyFilterDesc')}</span>
                <button
                  type="button"
                  class="git-empty-filter-btn"
                  onclick={() => (filterOnlyModifiedGitFiles = false)}
                >
                  {t('explorer.showAllFiles')}
                </button>
              </div>
            {:else}
              <div
                bind:this={treeListEl}
                class="tree-rows"
                style="padding-top: {rowWindow.first * rowPitch}px; padding-bottom: {(treeRows.length - rowWindow.last) * rowPitch}px;"
              >
                {#each treeRows.slice(rowWindow.first, rowWindow.last) as row (row.node.relativePath)}
                  {@render renderRow(row.node, row.depth)}
                {/each}
              </div>
            {/if}
          </div>

          <!-- Tirador para redimensionar el panel lateral -->
          <ResizeHandle
            style="right: -8px"
            active={isResizingSidebar}
            onpointerdown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onResizeStart(e);
            }}
            onmousedown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onResizeStart(e);
            }}
            ondblclick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (onCollapse) onCollapse();
            }}
            title={t('explorer.resizeHint')}
          />
        </aside>
      {/snippet}
    </ContextMenu.Trigger>

    <ContextMenu.Portal>
      <ContextMenu.Content class="vault-context-menu">
        <div
          class="context-menu-header"
          title={selectedNodes.length > 1
            ? t('explorer.selectedCount', { count: selectedNodes.length })
            : (contextMenuNode ? contextMenuNode.relativePath : (vaultPath || t('explorer.vault')))}
        >
          {#if selectedNodes.length > 1}
            <Files size={15} class="context-menu-header-icon" />
            <span class="context-menu-header-title">
              {t('explorer.selectedCount', { count: selectedNodes.length })}
            </span>
          {:else if contextMenuNode?.isFolder}
            <FolderIcon isOpen={false} name={contextMenuNode.name} size={15} class="context-menu-header-icon" />
            <span class="context-menu-header-title">
              {contextMenuNode.name}
            </span>
          {:else if contextMenuNode}
            <FileIcon path={contextMenuNode.relativePath} name={contextMenuNode.name} size={15} class="context-menu-header-icon" />
            <span class="context-menu-header-title">
              {contextMenuNode.name}
            </span>
          {:else}
            <FolderIcon isOpen={true} name={vaultFolderName} size={15} class="context-menu-header-icon" />
            <span class="context-menu-header-title">
              {vaultFolderName || t('explorer.vault')}
            </span>
          {/if}
        </div>

        <ContextMenu.Separator class="context-menu-divider" />

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={handleReload}
        >
          <RefreshCw class="context-menu-item-icon" />
          <span>{reloadMenuLabel}</span>
          <span class="context-menu-shortcut">Ctrl+R</span>
        </ContextMenu.Item>

        {#if filesToCompare && onCompareFiles}
          <ContextMenu.Separator class="context-menu-divider" />

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => filesToCompare && onCompareFiles?.(filesToCompare[0], filesToCompare[1])}
          >
            <GitCompare class="context-menu-item-icon" />
            <span>{t('explorer.menu.compareFiles')}</span>
          </ContextMenu.Item>
        {/if}

        {#if contextMenuNode && !contextMenuNode.isFolder}
          <ContextMenu.Separator class="context-menu-divider" />

          {#if onOpenReadOnlyCopy && isOpenInTab?.(contextMenuNode.relativePath)}
            <ContextMenu.Item
              class="context-menu-item open-readonly-copy"
              onSelect={() => contextMenuNode && onOpenReadOnlyCopy?.(contextMenuNode.relativePath)}
            >
              <Eye class="context-menu-item-icon" />
              <span>{t('explorer.menu.openReadOnlyTab')}</span>
            </ContextMenu.Item>
          {/if}

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (onOpenInNewWindow && contextMenuNode) {
                onOpenInNewWindow(contextMenuNode.relativePath);
              }
            }}
          >
            <ExternalLink class="context-menu-item-icon" />
            <span>{t('explorer.menu.openNewWindow')}</span>
          </ContextMenu.Item>

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) {
                handleOpenFileWithDefaultApp(contextMenuNode.relativePath);
              }
            }}
          >
            <ExternalLink class="context-menu-item-icon" />
            <span>{t('explorer.menu.openDefaultApp')}</span>
          </ContextMenu.Item>

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) {
                handleShowItemInFolder(contextMenuNode.relativePath);
              }
            }}
          >
            <FolderSearch class="context-menu-item-icon" />
            <span>{t('explorer.menu.showInFolder')}</span>
          </ContextMenu.Item>

          <ContextMenu.Item
            class="context-menu-item"
            disabled={boardLocks?.has(contextMenuNode.relativePath)}
            onSelect={() => {
              if (contextMenuNode) {
                onToggleLockFile?.(contextMenuNode.relativePath);
              }
            }}
          >
            {#if boardLocks?.has(contextMenuNode.relativePath)}
              <Lock class="context-menu-item-icon" />
              <span>{t('board.lockedByBoard')}</span>
            {:else if lockedFiles?.has(contextMenuNode.relativePath)}
              <Unlock class="context-menu-item-icon" />
              <span>{t('explorer.menu.unlockFile')}</span>
            {:else}
              <Lock class="context-menu-item-icon" />
              <span>{t('explorer.menu.lockFile')}</span>
            {/if}
          </ContextMenu.Item>
        {:else}
          <ContextMenu.Separator class="context-menu-divider" />

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => handleShowItemInFolder(contextMenuNode?.relativePath ?? '')}
          >
            <FolderSearch class="context-menu-item-icon" />
            <span>{t('explorer.menu.showInFolder')}</span>
          </ContextMenu.Item>
        {/if}

        {#if contextMenuNode && !contextMenuNode.isFolder && onOpenWithDrawio && isDrawioPngFile(contextMenuNode.relativePath)}
          <ContextMenu.Separator class="context-menu-divider" />

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) onOpenWithDrawio?.(contextMenuNode.relativePath);
            }}
          >
            <PenTool class="context-menu-item-icon" />
            <span>{t('explorer.menu.openDrawio')}</span>
          </ContextMenu.Item>
        {/if}

        {#if contextMenuNode && !contextMenuNode.isFolder && isDrawingFile(contextMenuNode.relativePath)}
          <ContextMenu.Separator class="context-menu-divider" />

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) {
                onSelectTab(contextMenuNode.relativePath, 'native');
              }
            }}
          >
            <PenTool class="context-menu-item-icon" />
            <span>{t('explorer.menu.openExcalidraw')}</span>
          </ContextMenu.Item>

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) {
                onSelectTab(contextMenuNode.relativePath, 'obsidian');
              }
            }}
          >
            <PenTool class="context-menu-item-icon" />
            <span>{t('explorer.menu.openExcalidrawObsidian')}</span>
          </ContextMenu.Item>
        {/if}

        {#if contextMenuNode && !contextMenuNode.isFolder && isExportableDiagram(contextMenuNode.relativePath)}
          <ContextMenu.Separator class="context-menu-divider" />

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) handleExportDiagram(contextMenuNode.relativePath, 'png');
            }}
          >
            <ImageDown class="context-menu-item-icon" />
            <span>{t('explorer.menu.exportPng')}</span>
          </ContextMenu.Item>

          <ContextMenu.Item
            class="context-menu-item"
            onSelect={() => {
              if (contextMenuNode) handleExportDiagram(contextMenuNode.relativePath, 'svg');
            }}
          >
            <ImageDown class="context-menu-item-icon" />
            <span>{t('explorer.menu.exportSvg')}</span>
          </ContextMenu.Item>
        {/if}

        <ContextMenu.Separator class="context-menu-divider" />

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleCreateFolder(false)}
        >
          <FolderPlus class="context-menu-item-icon" />
          <span>{t('explorer.menu.newFolder')}</span>
        </ContextMenu.Item>

        <ContextMenu.Separator class="context-menu-divider" />

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'markdown')}
        >
          <FilePlus class="context-menu-item-icon" />
          <span>{t('explorer.menu.newMarkdown')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'mermaid')}
        >
          <FileCode class="context-menu-item-icon" />
          <span>{t('explorer.menu.newMermaid')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'd2')}
        >
          <FileCode class="context-menu-item-icon" />
          <span>{t('explorer.menu.newD2')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'plantuml')}
        >
          <FileCode class="context-menu-item-icon" />
          <span>{t('explorer.menu.newPlantuml')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'dbml')}
        >
          <FileCode class="context-menu-item-icon" />
          <span>{t('explorer.menu.newDbml')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'canvas')}
        >
          <Workflow class="context-menu-item-icon" />
          <span>{t('explorer.menu.newCanvas')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'excalidraw')}
        >
          <PenTool class="context-menu-item-icon" />
          <span>{t('explorer.menu.newExcalidraw')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'obsidian-excalidraw')}
        >
          <PenTool class="context-menu-item-icon" />
          <span>{t('explorer.menu.newObsidianExcalidraw')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={() => handleNewNote(false, 'board')}
        >
          <Kanban class="context-menu-item-icon" />
          <span>{t('board.newMenu')}</span>
        </ContextMenu.Item>

        <ContextMenu.Separator class="context-menu-divider" />

        <ContextMenu.Item
          class="context-menu-item"
          disabled={!hasConcreteSelection}
          onSelect={handleCopy}
        >
          <Copy class="context-menu-item-icon" />
          <span>{selectedPaths.length > 1 ? t('explorer.menu.copyMultiple', { count: selectedPaths.length }) : t('explorer.menu.copy')}</span>
          <span class="context-menu-shortcut">Ctrl+C</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={handleCut}
        >
          <Scissors class="context-menu-item-icon" />
          <span>{selectedPaths.length > 1 ? t('explorer.menu.cutMultiple', { count: selectedPaths.length }) : t('explorer.menu.cut')}</span>
          <span class="context-menu-shortcut">Ctrl+X</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          disabled={!hasConcreteSelection}
          onSelect={handleMoveTo}
        >
          <FolderInput class="context-menu-item-icon" />
          <span>{t('explorer.menu.moveTo')}</span>
        </ContextMenu.Item>

        {#if contextMenuNode && selectedPaths.length <= 1}
          <ContextMenu.Item
            class="context-menu-item"
            onSelect={handleRename}
          >
            <Pencil class="context-menu-item-icon" />
            <span>{t('explorer.menu.rename')}</span>
          </ContextMenu.Item>
        {/if}

        <ContextMenu.Item
          class="context-menu-item"
          disabled={(copiedPaths.length === 0 && externalClipboardFiles.length === 0) || isPasting}
          onSelect={() => handlePaste(false)}
        >
          <ClipboardPaste class="context-menu-item-icon" />
          <span
            >{externalClipboardFiles.length > 0
              ? externalClipboardFiles.length > 1
                ? t('explorer.menu.pasteExternalMultiple', { count: externalClipboardFiles.length })
                : t('explorer.menu.pasteExternalOne')
              : copiedPaths.length > 1
                ? t('explorer.menu.pasteMultiple', { count: copiedPaths.length })
                : t('explorer.menu.paste')}</span
          >
          <span class="context-menu-shortcut">Ctrl+V</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          disabled={!hasConcreteSelection}
          onSelect={handleCopyRelativePath}
        >
          <Link class="context-menu-item-icon" />
          <span>{selectedPaths.length > 1 ? t('explorer.menu.copyRelPaths') : t('explorer.menu.copyRelPath')}</span>
        </ContextMenu.Item>

        <ContextMenu.Item
          class="context-menu-item"
          onSelect={handleCopyFullPath}
        >
          <Copy class="context-menu-item-icon" />
          <span>{selectedPaths.length > 1 ?
            t('explorer.menu.copyFullPaths') :
            hasConcreteSelection ? t('explorer.menu.copyFullPath') : t('explorer.menu.copyVaultPath')
          }</span>
        </ContextMenu.Item>

        {#if vaultPath}
          <ContextMenu.Item
            class="context-menu-item"
            onSelect={handleCopySynapsePath}
          >
            <Link class="context-menu-item-icon" />
            <span>{selectedPaths.length > 1 ? t('explorer.menu.copySynapsePaths') : t('explorer.menu.copySynapsePath')}</span>
          </ContextMenu.Item>
        {/if}

        {#if isGitRepo}
          {@const isVaultRootGit = !contextMenuNode && selectedNodes.length <= 1}
          {@const nestedRepoPath = contextMenuNode?.isFolder && nestedRepos.has(contextMenuNode.relativePath) ? contextMenuNode.relativePath : null}
          {@const hasGitSection = isVaultRootGit || !!nestedRepoPath || canGitCommit || canGitAdd || canGitRestoreStaged || canGitRestore || !!targetFileForDiff}
          {#if hasGitSection}
            <ContextMenu.Separator class="context-menu-divider" />

            {#if isVaultRootGit}
              <!-- Raíz del vault (espacio vacío, nombre del vault o badge de la rama): log y ramas del repositorio -->
              <ContextMenu.Item class="context-menu-item vault-git-log" onSelect={() => gitDialogState.openRepoLog(activeGitRepo)}>
                <GitGraph class="context-menu-item-icon" />
                <span>{t('explorer.menu.gitLog')}</span>
              </ContextMenu.Item>
              <ContextMenu.Item class="context-menu-item" onSelect={handleOpenBranchDialog}>
                <GitBranch class="context-menu-item-icon" />
                <span>{t('explorer.menu.branches')}</span>
              </ContextMenu.Item>
            {/if}

            {#if nestedRepoPath}
              <ContextMenu.Item class="context-menu-item" onSelect={() => gitDialogState.openBranchDialog(nestedRepoPath)}>
                <GitBranch class="context-menu-item-icon" />
                <span>{t('explorer.menu.nestedBranches', { repo: repoLabel(nestedRepoPath) })}</span>
              </ContextMenu.Item>
              <ContextMenu.Item class="context-menu-item" onSelect={() => gitDialogState.openRepoLog(nestedRepoPath)}>
                <GitGraph class="context-menu-item-icon" />
                <span>{t('explorer.menu.nestedGitLog', { repo: repoLabel(nestedRepoPath) })}</span>
              </ContextMenu.Item>
              <ContextMenu.Item class="context-menu-item" onSelect={() => gitDialogState.openCommitDialog([], nestedRepoPath)}>
                <GitCommitHorizontal class="context-menu-item-icon" />
                <span>{t('explorer.menu.nestedCommit', { repo: repoLabel(nestedRepoPath) })}</span>
              </ContextMenu.Item>
              {#if onGitPush}
                <ContextMenu.Item class="context-menu-item" onSelect={() => onGitPush?.(nestedRepoPath)}>
                  <Cloud class="context-menu-item-icon" />
                  <span>{t('explorer.menu.nestedPush', { repo: repoLabel(nestedRepoPath) })}</span>
                </ContextMenu.Item>
              {/if}
            {/if}

            {#if canGitCommit}
              <ContextMenu.Item
                class="context-menu-item"
                onSelect={handlePromptGitCommit}
              >
                <GitCommitHorizontal class="context-menu-item-icon" />
                <span>
                  {gitCommitPaths.length > 1
                    ? t('explorer.menu.commitMultiple', { count: gitCommitPaths.length })
                    : gitCommitPaths.length === 1
                      ? t('explorer.menu.commitOne')
                      : t('explorer.menu.commitAll', { count: allGitChangedFiles.length })}
                </span>
              </ContextMenu.Item>
            {/if}

            {#if filesToCompare && onCompareFiles}
              <!-- Con dos archivos seleccionados, «Diff» los compara entre sí (no contra Git) -->
              <ContextMenu.Item
                class="context-menu-item diff-two-files"
                onSelect={() => filesToCompare && onCompareFiles?.(filesToCompare[0], filesToCompare[1])}
              >
                <GitCompare class="context-menu-item-icon" />
                <span>{t('explorer.menu.diffTwoFiles')}</span>
              </ContextMenu.Item>
            {:else if targetFileForDiff}
              <ContextMenu.Item
                class="context-menu-item"
                disabled={!canGitDiff}
                onSelect={() => handleOpenDiff(targetFileForDiff!, false)}
              >
                {#if isVisualCandidateForDiff}
                  <Columns class="context-menu-item-icon" />
                  <span>{t('explorer.menu.visualDiff')}</span>
                {:else}
                  <GitCompare class="context-menu-item-icon" />
                  <span>{t('explorer.menu.diff')}</span>
                {/if}
              </ContextMenu.Item>

              <ContextMenu.Item
                class="context-menu-item"
                disabled={!canGitDiffStaged}
                onSelect={() => handleOpenDiff(targetFileForDiff!, true)}
              >
                {#if isVisualCandidateForDiff}
                  <Columns class="context-menu-item-icon" />
                  <span>{t('explorer.menu.visualDiffStaged')}</span>
                {:else}
                  <GitCompareArrows class="context-menu-item-icon" />
                  <span>{t('explorer.menu.diffStaged')}</span>
                {/if}
              </ContextMenu.Item>
            {/if}

            {#if targetFileForDiff}
              <ContextMenu.Item
                class="context-menu-item"
                onSelect={() => handleOpenFileLog(targetFileForDiff)}
              >
                <History class="context-menu-item-icon" />
                <span>{t('explorer.menu.gitHistory')}</span>
              </ContextMenu.Item>
            {/if}

            {#if canGitAdd}
              <ContextMenu.Item
                class="context-menu-item"
                onSelect={handleGitAdd}
              >
                <Plus class="context-menu-item-icon" />
                <span>{gitAddPaths.length > 1 ? t('explorer.menu.gitAddMultiple', { count: gitAddPaths.length }) : t('explorer.menu.gitAdd')}</span>
              </ContextMenu.Item>
            {/if}

            {#if canGitRestoreStaged}
              <ContextMenu.Item
                class="context-menu-item"
                onSelect={handleGitRestoreStaged}
              >
                <Undo2 class="context-menu-item-icon" />
                <span>{gitRestoreStagedPaths.length > 1 ? t('explorer.menu.gitRestoreStagedMultiple', { count: gitRestoreStagedPaths.length }) : t('explorer.menu.gitRestoreStaged')}</span>
              </ContextMenu.Item>
            {/if}

            {#if canGitRestore}
              <ContextMenu.Item
                class="context-menu-item"
                onSelect={handlePromptGitRestore}
              >
                <RotateCcw class="context-menu-item-icon" />
                <span>{gitRestorePaths.length > 1 ? t('explorer.menu.gitRestoreMultiple', { count: gitRestorePaths.length }) : t('explorer.menu.gitRestore')}</span>
              </ContextMenu.Item>
            {/if}
          {/if}
        {/if}

        {#if (selectedPaths.length > 0 && selectedPaths[0] !== "") || contextMenuNode}
          <ContextMenu.Separator class="context-menu-divider" />

          {#if !isStandalone}
            <ContextMenu.Item
              class="context-menu-item"
              onSelect={handleIgnoreSelected}
            >
              <EyeOff class="context-menu-item-icon" />
              <span>{selectedPaths.length > 1 ? t('explorer.menu.ignoreMultiple', { count: selectedPaths.length }) : t('explorer.menu.ignore')}</span>
            </ContextMenu.Item>
          {/if}

          <ContextMenu.Item
            class="context-menu-item delete"
            onSelect={handlePromptDelete}
          >
            <Trash2 class="context-menu-item-icon" />
            <span>{selectedPaths.length > 1 ? t('explorer.menu.deleteMultiple', { count: selectedPaths.length }) : t('explorer.menu.delete')}</span>
            <span class="context-menu-shortcut">{t('explorer.menu.deleteShortcut')}</span>
          </ContextMenu.Item>
        {/if}

        {#if !contextMenuNode && selectedNodes.length <= 1 && onCloseVault && !isStandalone}
          <ContextMenu.Separator class="context-menu-divider" />
          <ContextMenu.Item
            class="context-menu-item vault-close"
            onSelect={() => onCloseVault?.()}
          >
            <LogOut class="context-menu-item-icon" />
            <span>{t('explorer.menu.closeVault')}</span>
          </ContextMenu.Item>
        {/if}
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root>

<VaultDeleteDialog
  bind:open={isDeleteDialogOpen}
  items={itemsToDelete}
  boardFolders={deletedBoardFolders}
  bind:deleteBoardFolders
  loading={isDeleting}
  onConfirm={confirmDelete}
  onCancel={cancelDelete}
/>

{#if pathsToMove.length > 0}
  <VaultMoveDialog paths={pathsToMove} onSelect={confirmMoveTo} onClose={() => (pathsToMove = [])} />
{/if}

<VaultRestoreDialog
  bind:open={isRestoreDialogOpen}
  items={itemsToRestore}
  loading={isRestoring}
  onConfirm={confirmGitRestore}
  onCancel={cancelGitRestore}
/>

{#if toastMessage}
  <div class="vault-toast">
    <Check class="vault-toast-icon" />
    <span>{toastMessage}</span>
  </div>
{/if}

{#snippet renderRow(node: VaultTreeNode, depth: number)}
  {#if node.isFolder}
    {@const repo = isGitRepo ? nestedRepos.get(node.relativePath) : undefined}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      data-path={node.relativePath}
      aria-expanded={!!expandedFolders[node.relativePath]}
      class="file-tree-item folder synapse-explorer-item synapse-explorer-folder"
      class:git-deleted={node.deleted}
      class:git-deleted-staged={node.deleted && !unstagedFolders.has(node.relativePath)}
      class:drop-target={dragOverPath === node.relativePath}
      draggable="true"
      ondragstart={(e) => handleNodeDragStart(e, node)}
      ondragover={(e) => handleDragOverTarget(e, node)}
      ondrop={(e) => handleDropOnTarget(e, node)}
      ondragend={handleDragEnd}
      class:selected={isSelected(node.relativePath)}
      class:context-target={isContextMenuOpen && (contextMenuNode?.relativePath === node.relativePath || isSelected(node.relativePath))}
      onclick={(e) => handleFolderClick(e, node, () => openFolderOrIndex(node))}
      oncontextmenu={(e) => handleItemContextMenu(e, node)}
    >
      <!-- Todo desde el borde izquierdo hasta el icono de carpeta despliega/pliega (el clic en el nombre puede abrir su índice) -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <span
        class="chevron-toggle"
        style="padding-left: {12 + depth * 14}px;"
        onclick={(e) => {
          e.stopPropagation();
          handleFolderClick(e, node, () => toggleFolder(node.relativePath, node.deleted));
        }}
      >
        {#if expandedFolders[node.relativePath]}
          <ChevronDown
            class="chevron-icon"
            size={12}
          />
        {:else}
          <ChevronRight
            class="chevron-icon"
            size={12}
          />
        {/if}
        <FolderIcon
          isOpen={!!expandedFolders[node.relativePath]}
          name={node.name}
          size={15}
        />
      </span>
      <span class="file-name">{node.name}</span>
      {#if repo}
        <button
          type="button"
          class="folder-git-branch"
          class:dirty={repo.changes > 0}
          title={nestedRepoTitle(repo)}
          onclick={(e) => { e.stopPropagation(); gitDialogState.openBranchDialog(node.relativePath); }}
        >
          <GitBranch size={11} />
          <span class="folder-git-branch-name">{repo.branch ?? 'HEAD'}</span>
          {#if repo.changes > 0}<span class="folder-git-dot" aria-label={t('explorer.gitBranch.dirtyAria')}></span>{/if}
        </button>
      {/if}
      {#if !node.deleted && folderGitMap.has(node.relativePath)}
        <GitStatusBadge status={folderGitMap.get(node.relativePath)} class="vault-explorer-git-badges" />
      {/if}
    </div>
  {:else}
    {@const rawGitStatus = isGitRepo && gitStatuses ? (gitStatuses[node.relativePath] ?? gitStatuses[node.relativePath.replace(/^\.\//, '')]) : undefined}
    {@const fileGitStatus = getGitStatusInfo(rawGitStatus)}
    {@const unsupported = showUnsupportedFiles && !isSupportedFile(node.relativePath)}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      data-path={node.relativePath}
      class="file-tree-item file synapse-explorer-item synapse-explorer-file"
      draggable="true"
      ondragstart={(e) => handleNodeDragStart(e, node)}
      ondragover={(e) => handleDragOverTarget(e, node)}
      ondrop={(e) => handleDropOnTarget(e, node)}
      ondragend={handleDragEnd}
      class:active={node.relativePath === activeTabPath}
      class:selected={isSelected(node.relativePath)}
      class:context-target={isContextMenuOpen && (contextMenuNode?.relativePath === node.relativePath || isSelected(node.relativePath))}
      class:is-ghost={node.item?.sync_state === 'ghost'}
      class:is-unsupported={unsupported}
      title={unsupported ? t('explorer.unsupported.fileHint') : undefined}
      class:git-staged={fileGitStatus?.index && !fileGitStatus?.worktree}
      class:git-modified={fileGitStatus?.worktree === 'M'}
      class:git-untracked={fileGitStatus?.worktree === '?'}
      class:git-deleted={node.deleted}
      class:git-stashed={fileGitStatus?.is_stashed && !fileGitStatus?.index && !fileGitStatus?.worktree}
      aria-expanded={node.taskFolder ? !!expandedFolders[node.taskFolder.relativePath] : undefined}
      style="padding-left: {(node.taskFolder ? 12 : 26) + depth * 14}px;"
      onclick={(e) => handleFileClick(e, node)}
      oncontextmenu={(e) => handleItemContextMenu(e, node)}
    >
      {#if node.taskFolder}
        {@const folder = node.taskFolder}
        <!-- Como en una carpeta: la flecha despliega sus tareas; el nombre abre el tablero -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <span
          class="chevron-toggle board-toggle"
          onclick={(e) => {
            e.stopPropagation();
            void toggleFolder(folder.relativePath, folder.deleted);
          }}
        >
          {#if expandedFolders[folder.relativePath]}
            <ChevronDown class="chevron-icon" size={12} />
          {:else}
            <ChevronRight class="chevron-icon" size={12} />
          {/if}
        </span>
      {/if}
      {#if unsupported}
        <FileQuestionMark size={14} class="file-icon" />
      {:else}
        <FileIcon
          path={node.relativePath}
          name={node.name}
          size={14}
          class="file-icon {fileGitStatus?.worktree === 'M' ? 'file-icon-modified' : fileGitStatus?.index ? 'file-icon-staged' : fileGitStatus?.worktree === '?' ? 'file-icon-untracked' : fileGitStatus?.is_stashed ? 'file-icon-stashed' : ''}"
        />
      {/if}
      <span class="file-name" title={node.name}>{node.name}</span>

      {#if node.item?.sync_state === 'ghost'}
        <span class="ghost-file-badge" title={t('explorer.ghostFileTitle')}>
          <Cloud size={12} class="ghost-file-icon" />
        </span>
      {/if}

      {#if lockedFiles?.has(node.relativePath)}
        <span class="lock-file-badge" title={t('explorer.lockedFileTitle')}>
          <Lock size={12} class="lock-file-icon" />
        </span>
      {/if}

      {#if fileGitStatus}
        <GitStatusBadge status={fileGitStatus} class="vault-explorer-git-badges" />
      {/if}
    </div>
  {/if}
{/snippet}

<style>
  .sidebar-panel {
    position: relative;
    height: 100%;
    background-color: var(--bg-secondary, #f6f8fa);
    border-right: 1px solid var(--border-primary, #d0d7de);
    display: flex;
    flex-direction: column;
    user-select: none;
    flex-shrink: 0;
    z-index: 5;
  }

  .sidebar-panel.is-hidden {
    display: none !important;
  }

  /* Sin fijar: encima del editor, sin desplazarlo */
  .sidebar-panel.is-floating {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 900;
    box-shadow: 6px 0 24px rgba(0, 0, 0, 0.18);
  }

  .sidebar-panel:focus {
    outline: none;
  }

  .sidebar-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    /* Misma altura que la barra de pestañas, para que sus líneas inferiores coincidan */
    box-sizing: border-box;
    height: var(--header-height, 42px);
    flex-shrink: 0;
    padding: 0 14px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary, #656d76);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    gap: 8px;
  }

  .sidebar-header-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
  }

  .git-branch-track {
    font-size: 10.5px;
    font-weight: 600;
    color: var(--accent);
  }
  .git-branch-track.diverged {
    color: var(--warning);
  }
  .git-branch-badge {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    font-weight: 500;
    text-transform: none;
    letter-spacing: normal;
    color: var(--text-secondary, #656d76);
    background: var(--badge-bg, rgba(0, 0, 0, 0.06));
    padding: 1px 5px;
    border-radius: 4px;
    max-width: 110px;
  }

  .git-branch-icon {
    width: 11px;
    height: 11px;
    flex-shrink: 0;
  }

  .git-branch-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rust-badge-btn {
    font-weight: 700;
    background: var(--accent-bg, rgba(9, 105, 218, 0.1));
    color: var(--accent, #0969da);
    padding: 3px 6px;
    border-radius: 5px;
    border: 1px solid var(--accent-border, rgba(9, 105, 218, 0.3));
    cursor: pointer;
    transition: all 0.15s ease;
    flex-shrink: 0;
  }

  .rust-badge-btn:hover {
    background: var(--accent, #0969da);
    color: var(--on-accent);
  }

  .file-tree-item.is-unsupported {
    opacity: 0.6;
    font-style: italic;
  }

  .sidebar-header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .sidebar-collapse-btn,
  .sidebar-action-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .sidebar-collapse-btn:hover,
  .sidebar-action-btn:hover:not(:disabled) {
    background: var(--hover-bg, rgba(0, 0, 0, 0.06));
    color: var(--text-primary, #1f2328);
  }

  .file-tree-item.git-deleted .file-name {
    color: var(--color-danger, #cf222e);
    text-decoration: line-through;
  }

  .file-tree-item.git-deleted.git-deleted-staged .file-name {
    color: var(--git-staged, #16a34a);
  }

  .git-filter-btn {
    position: relative;
  }

  .git-filter-btn.active {
    background: color-mix(in srgb, var(--accent) 15%, transparent);
    color: var(--accent, #0969da);
  }

  .git-filter-count {
    position: absolute;
    top: -3px;
    right: -5px;
    background: var(--accent, #0969da);
    color: var(--on-accent);
    font-size: 9px;
    font-weight: 700;
    min-width: 13px;
    height: 13px;
    line-height: 13px;
    border-radius: 7px;
    text-align: center;
    padding: 0 2px;
    box-sizing: border-box;
    box-shadow: 0 0 0 1.5px var(--bg-secondary, #f6f8fa);
  }

  .git-empty-filter-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 36px 16px;
    text-align: center;
    gap: 6px;
    color: var(--text-secondary, #656d76);
  }

  :global(.git-empty-filter-icon) {
    color: var(--success);
    margin-bottom: 2px;
  }

  .git-empty-filter-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
  }

  .git-empty-filter-desc {
    font-size: 11.5px;
    color: var(--text-secondary, #656d76);
  }

  .git-empty-filter-btn {
    margin-top: 8px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    color: var(--text-primary, #1f2328);
    font-size: 11.5px;
    font-weight: 500;
    padding: 4px 10px;
    border-radius: 5px;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .git-empty-filter-btn:hover {
    background: var(--bg-secondary, #f6f8fa);
    border-color: var(--accent, #0969da);
    color: var(--accent, #0969da);
  }

  .sidebar-action-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  @keyframes locate-pulse {
    0% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 60%, transparent);
      background-color: var(--accent-bg, rgba(9, 105, 218, 0.28));
    }
    50% {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 35%, transparent);
      background-color: var(--accent-bg, rgba(9, 105, 218, 0.38));
    }
    100% {
      box-shadow: 0 0 0 0 color-mix(in srgb, var(--accent) 0%, transparent);
      background-color: var(--accent-bg, rgba(9, 105, 218, 0.14));
    }
  }

  :global(.file-tree-item.locate-highlight) {
    animation: locate-pulse 1.4s ease-out !important;
    outline: 1px solid var(--accent, #0969da);
  }

  .sidebar-content {
    flex: 1;
    overflow-y: auto;
    padding: 6px 0;
  }

  .folder-git-branch {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    max-width: 45%;
    padding: 0 6px;
    border: 1px solid var(--border-primary);
    border-radius: 9px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 10.5px;
    line-height: 16px;
    cursor: pointer;
    flex-shrink: 1;
    min-width: 0;
  }
  .folder-git-branch:hover {
    color: var(--accent);
    border-color: var(--accent-border);
  }
  .folder-git-branch-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .folder-git-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--warning, #d29922);
    flex-shrink: 0;
  }

  .file-tree-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 12px;
    font-size: 13px;
    /* Fija: un emoji en el nombre (otra fuente) no hace más alta su fila, la lista virtual las supone iguales */
    line-height: 1.2;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
    transition: all 0.12s ease;
    border-radius: 4px;
    margin: 1px 4px;
  }

  .file-tree-item:hover {
    background-color: var(--hover-bg, rgba(0, 0, 0, 0.04));
    color: var(--text-primary, #1f2328);
  }

  .file-tree-item.folder {
    font-weight: 600;
    color: var(--text-primary, #1f2328);
    padding-left: 0;
  }

  .file-tree-item.is-ghost {
    opacity: 0.65;
    font-style: italic;
  }

  .file-tree-item.is-ghost:hover {
    opacity: 0.9;
  }

  .ghost-file-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted, #8c959f);
    margin-left: 4px;
    flex-shrink: 0;
  }

  .file-tree-item.active {
    background-color: var(--accent-bg, rgba(9, 105, 218, 0.1));
    color: var(--accent, #0969da);
    font-weight: 500;
  }

  .file-tree-item.drop-target {
    outline: 1px dashed var(--accent, #0969da);
    background-color: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .sidebar-content.drop-target-root {
    outline: 1px dashed var(--accent, #0969da);
    outline-offset: -2px;
  }

  .file-tree-item.selected {
    background-color: var(--accent-bg, rgba(9, 105, 218, 0.14));
    color: var(--accent, #0969da);
  }

  .file-tree-item.selected:hover {
    background-color: var(--accent-bg, rgba(9, 105, 218, 0.2));
  }

  .sidebar-panel:focus .file-tree-item.selected,
  .sidebar-panel:focus-visible .file-tree-item.selected {
    outline: 1px solid var(--accent, #0969da);
    outline-offset: -1px;
  }

  .chevron-icon {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
    color: var(--text-secondary, #656d76);
  }

  .folder-icon {
    width: 15px;
    height: 15px;
    flex-shrink: 0;
    color: var(--accent, #0969da);
  }

  .file-icon {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    color: var(--text-secondary, #656d76);
  }

  .file-icon-modified {
    color: var(--git-modified, #d97706);
  }

  .file-icon-staged {
    color: var(--git-staged, #16a34a);
  }

  .file-icon-untracked {
    color: var(--git-untracked, #ca8a04);
  }

  .file-icon-stashed {
    color: var(--git-stashed, #7c3aed);
  }

  .file-tree-item.active .file-icon {
    color: var(--accent, #0969da);
  }

  .file-tree-item.git-modified:not(.active) .file-name {
    color: var(--git-modified, #d97706);
  }

  .file-tree-item.git-staged:not(.active) .file-name {
    color: var(--git-staged, #16a34a);
  }

  .file-tree-item.git-untracked:not(.active) .file-name {
    color: var(--git-untracked, #ca8a04);
  }

  .lock-file-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted, #8c959f);
    margin-left: auto;
    padding-right: 4px;
    flex-shrink: 0;
  }

  .lock-file-icon {
    width: 12px;
    height: 12px;
    color: var(--text-muted, #8c959f);
  }

  .file-tree-item.active .lock-file-badge,
  .file-tree-item.active .lock-file-icon {
    color: var(--accent, #0969da);
  }

  .file-tree-item.git-stashed:not(.active) .file-name {
    color: var(--purple);
  }

  .file-name {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  :global(.vault-explorer-git-badges) {
    margin-left: auto;
    flex-shrink: 0;
  }

  .file-tree-item.context-target {
    background-color: var(--accent-bg, rgba(9, 105, 218, 0.12));
    color: var(--accent, #0969da);
  }

  /* Menú Contextual (Click Derecho con bits-ui) */
  :global(.vault-context-menu) {
    min-width: 220px;
    max-width: 320px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    box-shadow: var(--popover-shadow, 0 8px 24px rgba(0, 0, 0, 0.16));
    padding: 4px;
    z-index: 9999;
    display: flex;
    flex-direction: column;
    user-select: none;
    outline: none;
    animation: context-menu-fade 0.1s ease-out;
  }

  @keyframes context-menu-fade {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  :global(.vault-context-menu .context-menu-header) {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary, #656d76);
    min-width: 0;
  }

  :global(.vault-context-menu .context-menu-header-icon) {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
    color: var(--text-secondary, #656d76);
  }

  :global(.vault-context-menu .context-menu-header-title) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-transform: none;
    letter-spacing: normal;
  }

  :global(.vault-context-menu .context-menu-divider) {
    height: 1px;
    background: var(--border-primary, #d0d7de);
    margin: 3px 0;
  }

  :global(.vault-context-menu .context-menu-item) {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border: none;
    background: transparent;
    border-radius: 6px;
    font-size: 12px;
    color: var(--text-primary, #1f2328);
    cursor: pointer;
    text-align: left;
    width: 100%;
    transition: background 0.1s ease, color 0.1s ease;
    font-family: inherit;
    outline: none;
    box-sizing: border-box;
  }

  :global(.vault-context-menu .context-menu-item:hover),
  :global(.vault-context-menu .context-menu-item[data-highlighted]) {
    background: var(--accent-bg, rgba(9, 105, 218, 0.08));
    color: var(--accent, #0969da);
  }

  :global(.vault-context-menu .context-menu-item[data-disabled]) {
    opacity: 0.45;
    pointer-events: none;
  }

  :global(.vault-context-menu .context-menu-item-icon) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }

  :global(.vault-context-menu .context-menu-item.delete) {
    color: var(--danger);
  }

  :global(.vault-context-menu .context-menu-item.delete:hover),
  :global(.vault-context-menu .context-menu-item.delete[data-highlighted]) {
    background: color-mix(in srgb, var(--danger) 10%, transparent);
    color: var(--danger);
  }

  :global(.vault-context-menu .context-menu-shortcut) {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-secondary, #656d76);
    opacity: 0.75;
  }



  /* Notificación Toast rápida */
  .vault-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--bg-tertiary, #1f2328);
    color: var(--text-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    padding: 6px 14px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 500;
    display: flex;
    align-items: center;
    gap: 6px;
    box-shadow: var(--popover-shadow, 0 4px 14px rgba(0, 0, 0, 0.25));
    z-index: 10000;
    pointer-events: none;
    animation: toast-fade-in 0.15s ease-out;
  }

  .vault-toast-icon {
    width: 14px;
    height: 14px;
    color: var(--success);
    flex-shrink: 0;
  }

  @keyframes toast-fade-in {
    from {
      opacity: 0;
      transform: translate(-50%, 6px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }
  .chevron-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    align-self: stretch;
    margin: -5px 0;
    padding: 5px 0;
    cursor: pointer;
  }
</style>
