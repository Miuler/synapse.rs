<script lang="ts">
  import { EditorView } from '@codemirror/view';
  import { ArchimateViewer } from '@features/archimate-viewer';
  import { listenNativeDrop } from '@shared/lib/native-drop';
  import { openPrompt } from '@shared/ui/prompt-dialog';
  import {debug, info, warn, error} from '@tauri-apps/plugin-log';
  import {onMount, tick, untrack} from "svelte";
  import { Vim } from "@replit/codemirror-vim";
  import {Ribbon} from "@widgets/ribbon";
  import WorkspacePane from "./WorkspacePane.svelte";
  import {StatusBar} from "@widgets/status-bar";
  import {CommandPalette} from "@widgets/command-palette";
  import { ThemePicker } from "@widgets/theme-picker";
  import {ShortcutsPanel} from "@widgets/shortcuts-panel";
  import {QuickOpen} from "@widgets/quick-open";
  import {FullTextSearch} from "@widgets/full-text-search";
  import {EmptyWorkspace} from "@widgets/empty-workspace";
  import {SettingsPanel} from "@widgets/settings-panel";
  import {LogViewerDialog} from "@widgets/log-viewer";
  import {AcpPanel} from "@widgets/acp-panel";
  import {McpConfirm} from "@widgets/mcp-confirm";
  import {captureSelection, AcpChat} from "@features/acp-chat";
  import { NoteAiSelectionToolbar, NoteAiMenu, NoteAiWindow, NoteAiStar, noteAi, type NoteAiAction } from "@features/note-ai";
  import {agentStore} from "@entities/acp-agent";
  import {WelcomeScreen} from "@widgets/welcome-screen";
  import {VaultExplorer, listenDiagramRenderRequests} from "@features/vault-explorer";
  import {MarkdownViewer, TableInsertButton, HeadingOutline, splitNavigationTarget, extractHeadingTree, headingPathAt, type HeadingTarget} from "@features/markdown-editor";
  import {MermanViewer} from "@features/merman-editor";
  import {MermaidViewer} from "@features/mermaid-editor";
  import {D2Viewer} from "@features/d2-editor";
  import {PlantUmlViewer} from "@features/plantuml-editor";
  import {DbmlViewer} from "@features/dbml-editor";
  import {DrawioViewer} from "@features/drawio-editor";
  import {ExcalidrawViewer, ObsidianExcalidrawViewer} from "@features/excalidraw-editor";
  import {BoardEditor, createDefaultBoardMarkdown, markNewBoard, refreshBoard, resetConfigDraft} from "@features/board-editor";
  import { setBoardRefresher } from "@entities/board";
  import {boardLockedPaths} from "@shared/lib/board-protection";
  import {ImageViewer} from "@features/image-viewer";
  import {PdfViewer} from "@features/pdf-viewer";
  import {SpreadsheetViewer} from "@features/spreadsheet-viewer";
  import {DocxViewer} from "@features/docx-viewer";
  import {ModelViewer} from "@features/model-viewer";
  import {MediaViewer} from "@features/media-viewer";
  import {NotebookViewer} from "@features/notebook-viewer";
  import {CanvasEditor} from "@features/canvas-editor";
  import {LinkChooser} from "@shared/ui/link-chooser";
  import {rewriteLinkTarget} from "@features/markdown-editor/lib/link-rewrite";
  import {FOLDER_INDEX_EVENT, type FolderIndexAction} from "@features/markdown-editor/lib/folder-index-actions";
  import {agentImages, AGENT_IMAGE_TAB_PREFIX} from "@entities/acp-agent";
  import {ImageDown} from "lucide-svelte";
  import {OpenApiViewer, isOpenApiContent} from "@features/openapi-viewer";
  import {DiffViewer} from "@features/diff-viewer";
  import {RevisionViewer} from "@features/revision-viewer";
  import {
    NewsTab, UpdateNotice, appUpdates, newsMarkdown, newsToOpenOnStartup, CHANGELOG_RAW,
    NEWS_TAB, UPDATE_NOTES_TAB, LAST_SEEN_VERSION_KEY,
  } from "@features/app-updates";
  import {getVersion} from "@tauri-apps/api/app";
  import {CommunityPluginsModal, PluginApprovalDialog} from "@features/community-plugins";
  import {ResizableDialog} from "@shared/ui/dialog-resize";
  import {CodeEditor, openReplacePanel, extractKeyTree, keyLineAt} from "@shared/ui/code-editor";
  import {GraphViewer} from "@features/graph-viewer";
  import {TagsExplorer} from "@features/tags-explorer";
  import {RelationsInspector} from "@features/relations-inspector";
  import {GitManagementDialogs, GitMissingDialog} from "@features/git-management";
  import {ZoomDialog} from "@features/ui-zoom";
  import {appSettings, shortcutsConfig, matchesShortcut, hadStoredSettingsAtStartup, type ExcalidrawViewerType} from "@entities/settings";
  import {isTyping} from "@shared/lib/navigation";
  import {appearance} from "@entities/appearance";
  import { i18n, t } from "@shared/lib/i18n";
  import { registerPendingWritesFlusher } from "@shared/lib/pending-writes";
  import { stepViewerZoom } from "@shared/lib/viewer-zoom";
  import { loadVaultFlag, saveVaultFlag } from "@shared/lib/vault-prefs";
  import {
    isImageFile,
    isMarkdownFile,
    isCodeFile,
    isDiagramFile,
    isD2File,
    isPlantUmlFile,
    isDbmlFile,
    isArchimateFile,
    isDrawingFile,
    isDrawioFile,
    isDrawioPngFile,
    isPdfFile,
    isOfficeFile,
    isWordFile,
    isDocxFile,
    isExcelFile,
    isModelFile,
    isMediaFile,
    isNotebookFile,
    isCanvasFile,
    loadSupportedFileTypes,
    DEFAULT_APP_CONFIG,
  } from "@entities/file-type";
  import {vaultApi, vaultItemStore, toVaultItem, toVaultFile, type VaultItem, type OpenedNote, type MarkdownViewMode, refreshVaultImages } from "@entities/vault-item";
  import { measured } from '@shared/lib/perf-probe';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { invokeTauri } from '@shared/repositories/tauri';
  import {gitApi, gitBinary, gitDialogState, repoOf, type GitRepoInfo} from "@entities/git";
  import {commandRegistry} from "@entities/command";
  import {pluginApprovals} from "@entities/community-plugin";
  import {PluginView} from "@features/plugin-view";
  import {vaultRepository, searchRepository, toggleDevtools, isTauriEnvironment, type GitFileStatusKind} from "@shared/repositories";
  import {systemApi, type McpRuntimeStatus} from "@shared/api";
  import {createSynapseApp, type SynapseApp, isExcalidrawMarkdown, resolvePluginViewType, createCanonicalExcalidrawContent} from "@shared/obsidian-api";
  import {listen, emit} from "@tauri-apps/api/event";
  import {getCurrentWebviewWindow, getAllWebviewWindows} from "@tauri-apps/api/webviewWindow";
  import {BreadCrumb} from "@widgets/breadcrumb";
  import {UnsavedChangesDialog} from "@shared/ui/unsaved-changes-dialog";
  import { copyMarkdownRich, buildStandaloneHtmlDocument, buildDocxBytes } from "@shared/lib/markdown-export";
  import { Check, ChevronDown, ChevronsDownUp, ChevronsUpDown, Copy, ListTree, ListOrdered } from "lucide-svelte";
  import {
    isSyntheticTab,
    relocatedPath,
    relocationPairs,
    isTabCopy,
    baseTabPath,
    newTabCopyId,
    isDrawingTab,
    cleanTabTitle,
    getTabDisplayTitle,
    parseTabDragData,
    getInitialSidebarWidth,
    getInitialSplitRatio,
    TabHistoryState,
    WorkspaceLayoutState,
    UnsavedChangesState,
  } from "../model";

  // Texto de un archivo de la bóveda (para seguir los `$ref` de un OpenAPI repartido en archivos)
  async function readVaultText(path: string): Promise<string | null> {
    return (await vaultRepository.readNote(path).catch(() => null))?.content ?? null;
  }

  interface VaultFsChangeEvent {
    paths: string[];
    deleted: string[];
    untracked: string[];
    untracked_deleted: string[];
  }

  // Estados reactivos con Runas de Svelte 5
  let activeRibbonTab = $state("files");
  // Explorador fijado (ocupa espacio) o suelto (flota sobre el editor); se recuerda por bóveda
  let explorerPinned = $state(loadVaultFlag('synapse.explorer.pinned', appSettings.lastOpenedFolder, true));
  $effect(() => {
    explorerPinned = loadVaultFlag('synapse.explorer.pinned', appSettings.lastOpenedFolder, true);
  });
  // Panel lateral izquierdo abierto o cerrado, también por bóveda: al volver a una bóveda con el
  // explorador oculto, se muestra oculto aunque en otra esté visible
  $effect(() => {
    const vault = appSettings.lastOpenedFolder;
    untrack(() => {
      activeRibbonTab = loadVaultFlag('synapse.explorer.open', vault, true) ? 'files' : '';
    });
  });
  $effect(() => {
    const open = !!activeRibbonTab;
    untrack(() => saveVaultFlag('synapse.explorer.open', appSettings.lastOpenedFolder, open));
  });
  function toggleExplorerPinned() {
    explorerPinned = !explorerPinned;
    saveVaultFlag('synapse.explorer.pinned', appSettings.lastOpenedFolder, explorerPinned);
  }
  // Orden en que se abrieron los paneles laterales, para que Shift+Escape cierre el último
  // («left»: explorador u otro panel de la barra izquierda; «agent»: el panel del agente)
  let panelOrder: ('left' | 'agent')[] = [];
  function notePanel(panel: 'left' | 'agent', open: boolean) {
    panelOrder = panelOrder.filter((p) => p !== panel);
    if (open) panelOrder.push(panel);
  }
  $effect(() => notePanel('left', !!activeRibbonTab));
  $effect(() => notePanel('agent', agentStore.panelOpen));
  /** Cierra el último panel lateral abierto que siga abierto; devuelve si cerró alguno. */
  function closeLastPanel(): boolean {
    const last = panelOrder.at(-1);
    if (last === 'agent') agentStore.setPanelOpen(false);
    else if (last === 'left') activeRibbonTab = '';
    else return false;
    return true;
  }

  function dismissFloatingExplorer() {
    if (!explorerPinned && activeRibbonTab === 'files') activeRibbonTab = '';
  }
  /** Pestañas de imágenes de draw.io abiertas en su editor en vez de en el visor de imágenes.
   *  Dura mientras la pestaña está abierta: volver a abrir el archivo desde el explorador solo
   *  activa la pestaña; Lectura o «Salir» lo devuelven al visor. */
  const drawioPngTabs = new SvelteSet<string>();

  // PNG o SVG con un diagrama de draw.io dentro aunque no se llame `.drawio.png` / `.drawio.svg`
  // (se mira su contenido)
  const drawioImages = new SvelteMap<string, boolean>();
  const isDrawioByName = (path: string) => isDrawioPngFile(path) || path.toLowerCase().endsWith('.drawio.svg');
  function isDrawioImage(path: string | null | undefined): boolean {
    if (!path) return false;
    // La marca del índice (dashmap) y, si aún no llegó, la consulta directa al archivo
    return isDrawioByName(path) || vaultItemStore.get(path)?.is_drawio === true || drawioImages.get(path) === true;
  }
  $effect(() => {
    for (const p of [activeTabPath, activeSplitTabPath]) {
      const file = p ? baseTabPath(p) : null;
      if (!file || isSyntheticTab(file) || drawioImages.has(file) || !/\.(png|svg)$/i.test(file) || isDrawioImage(file)) continue;
      drawioImages.set(file, false);
      invokeTauri<boolean>('is_drawio_image', { relativePath: file })
        .then((yes) => drawioImages.set(file, yes))
        .catch(() => {});
    }
  });
  // En una imagen de draw.io, el botón Lectura/Edición de la cabecera abre o cierra el editor
  $effect(() => {
    const p = activeTabPath;
    if (p && isDrawioImage(baseTabPath(p))) isEditing = drawioPngTabs.has(p);
  });
  $effect(() => {
    const p = activeSplitTabPath;
    if (p && isDrawioImage(baseTabPath(p))) isSplitEditing = drawioPngTabs.has(p);
  });

  // Pestañas de diff del árbol de trabajo que el usuario puso en modo edición (botón Lectura/Edición)
  const diffEditTabs = new SvelteSet<string>();
  function isEditableDiffTab(tabPath: string | null | undefined): boolean {
    if (!tabPath) return false;
    const file = baseTabPath(tabPath);
    if (!file.startsWith('diff:')) return false;
    const target = file.slice('diff:'.length);
    return !isStaticBinary(target) && !isPdfFile(target);
  }
  $effect(() => {
    const p = activeTabPath;
    if (p && isEditableDiffTab(p)) isEditing = diffEditTabs.has(p);
  });
  $effect(() => {
    const p = activeSplitTabPath;
    if (p && isEditableDiffTab(p)) isSplitEditing = diffEditTabs.has(p);
  });

  /** Recargas del visor de imagen por archivo (tras cada guardado desde draw.io en otra pestaña). */
  const imageReloads = new SvelteMap<string, number>();
  /** Modo Lectura/Edición de cada copia de pestaña (`copy:n:…`): independiente del original. */
  const copyModes = new SvelteMap<string, MarkdownViewMode>();
  // Un tablero se usa editándolo: se abre en edición salvo que se haya elegido lectura. El índice da
  // «reading» a todo archivo sin elección, así que la de los tableros se recuerda aparte
  const isBoardFile = (path: string) => baseTabPath(path).toLowerCase().endsWith('.board.md');
  const boardReadingKey = (path: string) => `synapse.board.reading:${baseTabPath(path)}`;
  /** El modo con el que se recuerda un archivo, partiendo del guardado en el índice o en las pestañas. */
  function rememberedMode(path: string, stored: string | null | undefined): string | undefined {
    if (!isBoardFile(path)) return stored ?? undefined;
    return loadVaultFlag(boardReadingKey(path), appSettings.lastOpenedFolder, false) ? 'reading' : 'live';
  }
  /** Modo guardado de una pestaña: el de la copia, o el del archivo. */
  function modeOfTab(tabPath: string): MarkdownViewMode {
    if (isTabCopy(tabPath)) return copyModes.get(tabPath) ?? (isBoardFile(tabPath) ? 'live' : 'reading');
    return (openedNotes[tabPath]?.viewMode ?? 'reading') as MarkdownViewMode;
  }
  /** Guarda el modo de una pestaña: en la copia solo en memoria; en el archivo, persistido. */
  function storeModeOfTab(tabPath: string, mode: MarkdownViewMode) {
    if (isTabCopy(tabPath)) {
      copyModes.set(tabPath, mode);
      return;
    }
    if (openedNotes[tabPath]) openedNotes[tabPath].viewMode = mode;
    if (isBoardFile(tabPath)) saveVaultFlag(boardReadingKey(tabPath), appSettings.lastOpenedFolder, mode === 'reading');
    vaultItemStore.patch(tabPath, { view_mode: mode });
    vaultRepository.setNoteViewMode(tabPath, mode);
    persistTabsState();
  }

  /** Dibujos (Excalidraw, draw.io): una sola pestaña los edita a la vez para no pisarse al guardar. */
  function isSingleEditorFile(file: string): boolean {
    return isDrawioImage(file) || isDrawioFile(file) || isDrawingTab(file, openedNotes[file]?.content);
  }
  /** ¿La pestaña está en edición? (la visible de cada panel, por el estado del panel) */
  function tabIsEditing(tabPath: string): boolean {
    if (isDrawioImage(baseTabPath(tabPath))) return drawioPngTabs.has(tabPath);
    if (isEditableDiffTab(tabPath)) return diffEditTabs.has(tabPath);
    if (tabPath === activeTabPath) return isEditing;
    if (tabPath === activeSplitTabPath) return isSplitEditing;
    return modeOfTab(tabPath) !== 'reading';
  }
  /** Otra pestaña del mismo dibujo que ya lo está editando, si hay. */
  function otherEditorTab(tabPath: string): string | null {
    const file = baseTabPath(tabPath);
    if (!isSingleEditorFile(file)) return null;
    return [...openTabPaths, ...splitTabPaths].find((t) => t !== tabPath && baseTabPath(t) === file && tabIsEditing(t)) ?? null;
  }
  /** Activa la pestaña en el panel donde está. */
  function focusTab(tabPath: string) {
    if (openTabPaths.includes(tabPath)) {
      activeFocusedPane = 'left';
      selectTab(tabPath);
    } else {
      activeFocusedPane = 'right';
      selectSplitTab(tabPath);
    }
  }

  /** Cierra el editor de draw.io de la pestaña; el visor vuelve a leer la imagen con lo guardado. */
  function closeDrawioEditor(tabPath: string) {
    drawioPngTabs.delete(tabPath);
    // Los visores de esta imagen (en otras pestañas o copias) releen lo guardado sin perder el zoom
    imageReloads.set(baseTabPath(tabPath), Date.now());
  }

  function openWithDrawio(path: string) {
    handleSelectTabFromExplorer(path);
    drawioPngTabs.add(path);
  }
  let vaultExplorerRef = $state<any>(null);
  let isPaletteOpen = $state(false);
  let isThemePickerOpen = $state(false);
  const focusedMarkdownViewer = () => {
    const path = activeFocusedPane === 'right' && isSplit ? activeSplitTabPath : activeTabPath;
    return path ? markdownViewers[path] : undefined;
  };
  /** Lista de temas; el tema se guarda en la bóveda, así que sin bóveda no se abre. */
  function toggleThemePicker() {
    if (showWelcomeScreen || isStandaloneMode) return;
    isQuickOpenOpen = false;
    isFullTextSearchOpen = false;
    isPaletteOpen = false;
    isThemePickerOpen = !isThemePickerOpen;
  }
  let isShortcutsPanelOpen = $state(false);
  let isQuickOpenOpen = $state(false);

  // Pestañas que ya se mostraron alguna vez (ver renderPaneContent).
  const mountedTabs = new SvelteSet<string>();
  $effect(() => {
    if (activeTabPath) mountedTabs.add(activeTabPath);
    if (activeSplitTabPath) mountedTabs.add(activeSplitTabPath);
    for (const path of mountedTabs) {
      if (!openTabPaths.includes(path) && !splitTabPaths.includes(path)) mountedTabs.delete(path);
    }
  });
  let isFullTextSearchOpen = $state(false);
  let quickOpenSearchQuery = $state("");
  let ftsSearchQuery = $state("");
  let isPluginsModalOpen = $state(false);
  let isSettingsOpen = $state(false);
  let isLogViewerOpen = $state(false);
  let settingsSection = $state<'appearance' | 'editor' | 'diagrams' | 'agents' | 'shortcuts'>('appearance');
  // Panel del agente de IA, acoplado a la derecha o flotante; empieza cerrado en cada arranque
  // Abierto o cerrado se recuerda por bóveda (ver agentStore)
  const isAgentPanelOpen = $derived(agentStore.panelOpen);
  // Se monta al abrirlo por primera vez; después, cerrarlo solo lo oculta: volver a dibujar una
  // conversación larga tarda
  let agentPanelMounted = $state(false);
  $effect(() => {
    if (isAgentPanelOpen) agentPanelMounted = true;
  });
  // Al cambiar de bóveda, el agente no sigue trabajando sobre la anterior
  $effect(() => {
    const vault = isStandaloneMode ? null : (appSettings.lastOpenedFolder ?? null);
    untrack(() => agentStore.changeVault(vault));
  });
  function setAgentPanelOpen(value: boolean) {
    agentStore.setPanelOpen(value);
  }
  const vaultAbs = (rel: string) => {
    const root = appSettings.lastOpenedFolder;
    return rel.startsWith('/') || !root ? rel : `${root.replace(/\/$/, '')}/${rel}`;
  };

  // La nota activa viaja como etiqueta en el próximo mensaje al agente (se puede quitar)
  $effect(() => {
    const rel = currentActiveNonGraphPath;
    agentStore.setActiveNote(rel && !isStandaloneMode ? { path: vaultAbs(rel), name: rel.split('/').pop() || rel } : null);
  });

  /** Adjunta la selección del editor (o del texto renderizado) al próximo mensaje del agente. */
  function sendSelectionToAgent() {
    const sel = captureSelection();
    const rel = currentActiveNonGraphPath;
    if (!sel || !rel) {
      setAgentPanelOpen(true);
      return;
    }
    agentStore.attach({
      kind: 'selection',
      path: vaultAbs(rel),
      name: rel.split('/').pop() || rel,
      text: sel.text,
      startLine: sel.startLine,
      endLine: sel.endLine,
    });
    setAgentPanelOpen(true);
  }

  /** Pestaña con el menú ✨ abierto. */
  let noteAiMenuTab = $state<string | null>(null);

  /** Acción de IA sobre toda la nota de `rel`; necesita el editor (no el modo lectura). */
  function runNoteAiAction(rel: string | null, action: NoteAiAction) {
    const view = rel ? markdownViewers[rel]?.getView() : null;
    const cwd = appSettings.lastOpenedFolder;
    if (!view || view.state.readOnly || !cwd || isStandaloneMode) {
      showWorkspaceToast(t('noteAi.noEditor'));
      return;
    }
    void noteAi.run(view, action, cwd, true, rel?.split('/').pop() ?? '');
  }

  function openAgentSettings() {
    settingsSection = 'agents';
    isSettingsOpen = true;
  }

  // Notificación toast rápida en Workspace
  let workspaceToastMessage = $state<string | null>(null);
  let workspaceToastTimeout: ReturnType<typeof setTimeout> | null = null;
  function showWorkspaceToast(msg: string) {
    if (workspaceToastTimeout) clearTimeout(workspaceToastTimeout);
    workspaceToastMessage = msg;
    workspaceToastTimeout = setTimeout(() => {
      workspaceToastMessage = null;
      workspaceToastTimeout = null;
    }, 2800);
  }

  let isPushingGit = $state(false);
  async function handleGitPush(repo: string = activeGitRepo) {
    if (isPushingGit) return;
    if (!isGitRepo && !appSettings.lastOpenedFolder) {
      showWorkspaceToast(t('workspace.noActiveGitRepo'));
      return;
    }
    isPushingGit = true;
    showWorkspaceToast(t('workspace.gitPushing'));
    try {
      const res = await gitApi.gitPush(repo);
      showWorkspaceToast(res || t('workspace.gitPushDone'));
      await refreshGitStatus();
    } catch (e: unknown) {
      console.error('Error en git push:', e);
      const msg = e instanceof Error ? e.message : String(e);
      showWorkspaceToast(t('workspace.gitPushError', { detail: msg }));
    } finally {
      isPushingGit = false;
    }
  }

  function openQuickOpenModal() {
    if (isFullTextSearchOpen) {
      isFullTextSearchOpen = false;
      quickOpenSearchQuery = ftsSearchQuery;
    }
    if (isPaletteOpen) {
      isPaletteOpen = false;
    }
    isQuickOpenOpen = true;
  }

  function openFullTextSearchModal() {
    if (isQuickOpenOpen) {
      const carriedQuery = quickOpenSearchQuery.startsWith("?")
        ? quickOpenSearchQuery.slice(1).trim()
        : quickOpenSearchQuery;
      isQuickOpenOpen = false;
      ftsSearchQuery = carriedQuery;
    } else if (!isFullTextSearchOpen) {
      const selected = captureSelection()?.text.replace(/\s+/g, " ").trim();
      if (selected) ftsSearchQuery = selected;
    }
    if (isPaletteOpen) {
      isPaletteOpen = false;
    }
    isFullTextSearchOpen = true;
  }
  let pendingScrollTerms = $state<Record<string, string[]>>({});
  // Encabezado al que ir al abrir un enlace `[[nota#Título]]`
  let pendingScrollHeadings = $state<Record<string, HeadingTarget>>({});
  let headingRequestId = 0;
  // Pestaña con el índice de títulos abierto (clic en el título de la nota)
  let outlineOpenFor = $state<string | null>(null);
  // Línea del título visible en cada pestaña de Markdown (para la ruta de títulos junto al título)
  let headingLines = $state<Record<string, number>>({});
  let headingStyleMode = $state<'hierarchy' | 'numbered'>(
    typeof localStorage !== 'undefined' && localStorage.getItem('synapse.headingStyleMode') === 'hierarchy'
      ? 'hierarchy'
      : 'numbered'
  );
  let copiedNote = $state<string | null>(null);
  let copiedNoteTimer: ReturnType<typeof setTimeout> | null = null;

  /** Copia la nota como se ve: sin propiedades y con la numeración de títulos si está activa. */
  async function copyNote(content: string, tabPath?: string) {
    const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/^\s*\n/, '');
    if (!(await copyMarkdownRich(body, { numberedHeadings: headingStyleMode === 'numbered' }))) return;
    if (!tabPath) return;
    copiedNote = tabPath;
    if (copiedNoteTimer) clearTimeout(copiedNoteTimer);
    copiedNoteTimer = setTimeout(() => (copiedNote = null), 2000);
  }

  async function handleHeaderAction(actionId: string, pane: 'left' | 'right') {
    const file = pane === 'right' ? activeSplitFile : activeFile;
    if (!file) return;
    const content = openedNotes[file]?.content ?? '';
    const stem = file.replace(/\.(md|markdown)$/i, '');
    const title = (stem.split(/[\\/]/).pop() || stem);

    if (actionId === 'copy-document') {
      await copyNote(content);
      return;
    }
    if (actionId === 'export-html') {
      const target = `${stem}.html`;
      const html = buildStandaloneHtmlDocument(title, content);
      await vaultRepository.writeBinary(target, new TextEncoder().encode(html));
      return;
    }
    if (actionId === 'export-docx') {
      const target = `${stem}.docx`;
      const bytes = buildDocxBytes(title, content);
      await vaultRepository.writeBinary(target, bytes);
    }
  }

  function toggleHeadingStyleMode() {
    headingStyleMode = headingStyleMode === 'hierarchy' ? 'numbered' : 'hierarchy';
    try {
      localStorage.setItem('synapse.headingStyleMode', headingStyleMode);
    } catch {}
  }
  let isEditing = $state(false);
  let isVimMode = $derived(appSettings.vimMode);
  let isSoftWrap = $derived(appSettings.softWrap);

  Vim.defineOption('wrap', true, 'boolean', null, (value) => {
    if (value === undefined) return appSettings.softWrap;
    appSettings.setSoftWrap(value);
  });
  let markdownViewMode = $state<MarkdownViewMode>("reading");
  let isConnectedToRust = $state(false);
  let syncState = $state<"synced" | "saving" | "error">("synced");
  let isDetachedWindow = $state(false);
  let currentWindowLabel = $state('main');
  let showWelcomeScreen = $state(true);
  let hasActiveWorkspaceLoaded = $state(false);
  let isStandaloneMode = $state(false);

  // Estado de control de versiones Git
  let isGitRepo = $state(false);
  let gitRepos = $state<GitRepoInfo[]>([]);
  let gitStatuses = $state<Record<string, GitFileStatusKind>>({});
  let gitBaseContents = $state<Record<string, string | null>>({});
  let gitBaseVersion = $state(0);
  const gitBaseInFlight = new Set<string>();

  async function ensureGitBaseContent(filePath: string, version: number) {
    if (!filePath || filePath.startsWith('synapse://') || filePath.startsWith('agent-image://')) return;
    const key = `${version}:${filePath}`;
    if (gitBaseInFlight.has(key)) return;
    gitBaseInFlight.add(key);
    try {
      const status = gitStatuses[filePath];
      if (status?.worktree === '?' && !status?.index) {
        if (gitBaseVersion === version) gitBaseContents[filePath] = '';
        return;
      }
      const rev = await vaultRepository.getGitFileRevision(filePath, false, 'HEAD');
      if (gitBaseVersion !== version) return;
      if (rev.exists && !rev.is_binary && rev.content !== null) {
        gitBaseContents[filePath] = rev.content;
      } else if (!rev.exists) {
        gitBaseContents[filePath] = '';
      } else {
        gitBaseContents[filePath] = null;
      }
    } catch {
      if (gitBaseVersion === version) gitBaseContents[filePath] = null;
    } finally {
      gitBaseInFlight.delete(key);
    }
  }

  $effect(() => {
    const repo = isGitRepo;
    const version = gitBaseVersion;
    const active = activeTabPath ? baseTabPath(activeTabPath) : null;
    const secondary = activeSplitTabPath ? baseTabPath(activeSplitTabPath) : null;
    if (!repo) {
      gitBaseContents = {};
      return;
    }
    for (const file of [active, secondary]) {
      if (file && !isSyntheticTab(file) && !(file in untrack(() => gitBaseContents))) {
        void ensureGitBaseContent(file, version);
      }
    }
  });

  // La bóveda es un repositorio: si no hay Git que funcione, se ofrece elegir el ejecutable (una vez
  // por sesión; «No volver a preguntar» lo silencia). Ajustes → Git permite cambiarlo siempre.
  let gitMissingOpen = $state(false);
  let zoomDialogOpen = $state(false);
  let gitBinaryChecked = false;
  async function checkGitBinary() {
    if (gitBinaryChecked || isDetachedWindow) return;
    gitBinaryChecked = true;
    try {
      await gitBinary.load();
      if (gitBinary.missing && !gitBinary.dismissed) gitMissingOpen = true;
    } catch (e) {
      warn(`[git] no se pudo comprobar el ejecutable de Git: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function refreshGitStatus() {
    if (!vaultRepository.isConnected() || isStandaloneMode) return;
    try {
      const status = await vaultRepository.getGitStatus();
      if (status && status.is_repo) {
        if (!isGitRepo) void checkGitBinary();
        isGitRepo = true;
        gitStatuses = status.statuses ?? {};
        gitRepos = status.repos?.length ? status.repos : [{ path: '', branch: status.branch ?? null, changes: 0 }];
        gitBaseContents = {};
        gitBaseVersion += 1;
      } else {
        isGitRepo = false;
        gitStatuses = {};
        gitRepos = [];
        gitBaseContents = {};
      }
      gitDialogState.repos = gitRepos;
    } catch (e) {
      console.warn("Error al refrescar estado de Git:", e);
      // Al log de la app (archivo): si no, en Windows un fallo de Git no deja rastro
      warn(`[git] error al refrescar el estado: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  let gitRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => {
    document.documentElement.style.setProperty("--content-zoom", String(appSettings.contentZoom));
  });
  // Imagen del chat del agente: se abre en una pestaña con el visor de imágenes
  $effect(() => {
    const tab = agentImages.request;
    if (!tab) return;
    agentImages.request = null;
    selectTab(tab);
  });

  /** Guarda en la bóveda una imagen del chat del agente («Imágenes del agente/…») y la abre */
  async function saveAgentImage(tab: string) {
    const img = agentImages.get(tab);
    if (!img) return;
    const ext = img.mimeType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
    const base = img.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-') || t('workspace.agentImageDefault');
    const folder = t('workspace.agentImagesFolder');
    let rel = `${folder}/${base}.${ext}`;
    for (let i = 2; vaultItemStore.get(rel); i++) rel = `${folder}/${base} (${i}).${ext}`;
    try {
      await vaultApi.saveBinaryAsset(rel, img.data);
      showWorkspaceToast(t('workspace.agentImageSaved', { path: rel }));
      selectTab(rel);
    } catch (e) {
      showWorkspaceToast(t('workspace.agentImageSaveError', { detail: String(e) }));
    }
  }

  // Botones del índice de una carpeta (index.md): crear un archivo o una subcarpeta en ella
  $effect(() => {
    const onAction = async (e: Event) => {
      const d = (e as CustomEvent<FolderIndexAction>).detail;
      if (!d) return;
      if (d.action === 'new-file') {
        void createNewVaultItem(folderIndexTab(focusedTabPath()) ?? undefined, d.kind, d.folder);
        return;
      }
      const name = (
        await openPrompt(d.folder ? t('workspace.newSubfolderPrompt', { folder: d.folder }) : t('workspace.newFolderPrompt'))
      )?.trim();
      if (!name) return;
      if (/[\\/]/.test(name) || name === '.' || name === '..') {
        showWorkspaceToast(t('workspace.invalidFolderName'));
        return;
      }
      const path = d.folder ? `${d.folder}/${name}` : name;
      vaultApi
        .createFolder(path)
        .then(() => showWorkspaceToast(t('workspace.folderCreated', { path })))
        .catch((err) => showWorkspaceToast(t('workspace.folderCreateError', { detail: String(err) })));
    };
    window.addEventListener(FOLDER_INDEX_EVENT, onAction);
    return () => window.removeEventListener(FOLDER_INDEX_EVENT, onAction);
  });

  // Zoom de toda la interfaz (selector de Ctrl+P → «Zoom»)
  $effect(() => {
    const z = appSettings.uiZoom;
    if (!isTauriEnvironment()) return;
    void import("@tauri-apps/api/webview")
      .then(({getCurrentWebview}) => getCurrentWebview().setZoom(z))
      .catch((e) => warn(`[zoom] no se pudo aplicar: ${e}`));
  });

  // Ctrl+rueda sobre el editor o la previsualización cambia el tamaño del texto.
  $effect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey || !e.deltaY) return;
      if (!(e.target as Element | null)?.closest?.(".cm-editor, .markdown-body")) return;
      e.preventDefault();
      appSettings.setContentZoom(appSettings.contentZoom + (e.deltaY < 0 ? 0.1 : -0.1));
    };
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    return () => window.removeEventListener("wheel", onWheel, { capture: true });
  });

  const gitStatusRefreshDebounceMs = DEFAULT_APP_CONFIG.editor?.git_status_refresh_debounce_ms ?? 5000;

  // Evita lanzar un proceso `git status` por cada guardado: agrupa las solicitudes
  function scheduleGitStatusRefresh() {
    if (gitRefreshTimer) clearTimeout(gitRefreshTimer);
    gitRefreshTimer = setTimeout(() => {
      gitRefreshTimer = null;
      refreshGitStatus();
    }, gitStatusRefreshDebounceMs);
  }

  async function handleGitRestoreFiles(paths: string[]) {
    for (const p of paths) {
      if (openedNotes[p]) {
        try {
          if (isPdfFile(p)) {
            openedNotes[p] = {
              ...openedNotes[p],
              lastReloaded: Date.now(),
            };
            if (pdfViewers[p]?.reload) {
              pdfViewers[p].reload();
            }
          } else if (isStaticBinary(p) || isPluginFile(p)) {
            openedNotes[p] = {
              ...openedNotes[p],
              lastReloaded: Date.now(),
            };
          } else {
            const noteData = await vaultRepository.readNote(p);
            if (noteData) {
              openedNotes[p] = {
                ...openedNotes[p],
                content: noteData.content ?? "",
                savedContent: noteData.content ?? "",
                isLoading: false,
                isLoaded: true,
                lastReloaded: Date.now(),
              };
            }
          }
        } catch (e) {
          console.error("Error al recargar archivo restaurado:", e);
        }
      } else {
        // Si no estaba en openedNotes pero está abierto como pestaña PDF
        if (isPdfFile(p) && pdfViewers[p]?.reload) {
          pdfViewers[p].reload();
        }
      }
    }
    await refreshGitStatus();
  }

  async function handleReloadItems(targets: string[], reloadedFiles?: string[]) {
    // Las imágenes incrustadas en las notas también se vuelven a leer
    refreshVaultImages();

    // 1. Recargar metadatos generales de notas de la bóveda
    try {
      const notes = await vaultRepository.getNotes();
      if (notes && Array.isArray(notes)) {
        vaultItemStore.set(notes.map(toVaultItem));

        // Sincronizar abs_path en pestañas que se abrieron antes de cargar vaultItems
        for (const item of vaultItemStore.items) {
          if (openedNotes[item.relative_path] && !openedNotes[item.relative_path].abs_path && item.abs_path) {
            openedNotes[item.relative_path].abs_path = item.abs_path;
          }
        }
      }
    } catch (e) {
      console.error("Error al refrescar lista de notas:", e);
    }

    // 2. Refrescar archivos abiertos en memoria si coinciden con los objetivos
    const isTargetMatch = (openPath: string): boolean => {
      if (targets.includes('') || targets.includes('.')) return true;
      if (reloadedFiles && reloadedFiles.includes(openPath)) return true;
      for (const t of targets) {
        if (!t) return true;
        const cleanT = t.replace(/^\.\//, '').replace(/\\/g, '/');
        const cleanOpen = openPath.replace(/^\.\//, '').replace(/\\/g, '/');
        if (cleanOpen === cleanT) return true;
        if (cleanOpen.startsWith(`${cleanT}/`)) return true;
      }
      return false;
    };

    for (const openPath of openTabPaths) {
      if (isSyntheticTab(openPath)) continue;
      if (isTargetMatch(openPath)) {
        try {
          if (isPdfFile(openPath)) {
            openedNotes[openPath] = {
              ...openedNotes[openPath],
              lastReloaded: Date.now(),
            };
            if (pdfViewers[openPath]?.reload) {
              pdfViewers[openPath].reload();
            }
          } else if (isStaticBinary(openPath) || isPluginFile(openPath)) {
            openedNotes[openPath] = {
              ...openedNotes[openPath],
              lastReloaded: Date.now(),
            };
          } else {
            const noteData = await vaultRepository.readNote(openPath);
            if (noteData) {
              const currentMode = openedNotes[openPath]?.viewMode || "reading";
              openedNotes[openPath] = {
                ...openedNotes[openPath],
                title: noteData.title || openPath,
                content: noteData.content ?? "",
                savedContent: noteData.content ?? "",
                encoding: noteData.encoding && noteData.encoding.trim() !== "" ? noteData.encoding : "---",
                abs_path: noteData.abs_path || openedNotes[openPath]?.abs_path,
                isLoading: false,
                isLoaded: true,
                viewMode: currentMode,
                lastReloaded: Date.now(),
              };
            }
          }
        } catch (e) {
          console.error(`Error al recargar archivo en memoria ${openPath}:`, e);
        }
      }
    }

    // 3. Refrescar estado de Git
    await refreshGitStatus();
  }

  async function restoreSidebarWidth() {
    try {
      const uiState = await vaultRepository.getVaultUiState();
      if (uiState?.sidebar_width && uiState.sidebar_width >= 140 && uiState.sidebar_width <= 900) {
        layoutState.setSidebarWidth(uiState.sidebar_width);
      }
      if (uiState?.locked_files) {
        unsavedChanges.setLockedFiles(uiState.locked_files);
      }
    } catch (e) {
      console.error("Error al restaurar estado de la UI de la bóveda:", e);
    }
  }

  // Controladores de estado composables con Runes de Svelte 5
  const layoutState = new WorkspaceLayoutState();
  const unsavedChanges = new UnsavedChangesState();

  // Conjunto reactivo de rutas relativas de archivos bloqueados (los del usuario y los de los tableros)
  let lockedFiles = $derived(unsavedChanges.allLocks);
  $effect(() => {
    unsavedChanges.boardLocks = boardLockedPaths(vaultItemStore.items.map((item) => item.relative_path));
  });

  // Diálogo para advertir sobre cambios sin persistir en archivos bloqueados
  let unsavedDialogOpen = $state(false);
  let unsavedDialogFiles = $state<string[]>([]);
  let unsavedDialogIsWindowClose = $state(false);

  // Estado reactivo del Servidor MCP en proceso
  let mcpStatus = $state<McpRuntimeStatus | null>(null);

  async function refreshMcpStatus() {
    try {
      const status = await systemApi.getMcpServerStatus();
      if (status) {
        mcpStatus = status;
      }
    } catch (e) {
      console.warn('Error al consultar estado MCP:', e);
    }
  }

  async function handleToggleMcp() {
    try {
      const updated = await systemApi.toggleMcpServer();
      if (updated) {
        mcpStatus = updated;
      }
    } catch (e) {
      console.error('Error al alternar servidor MCP:', e);
    }
  }

  async function copyMcpUrlToClipboard() {
    if (mcpStatus?.endpoint) {
      try {
        await navigator.clipboard.writeText(mcpStatus.endpoint);
      } catch (e) {
        console.warn('Error al copiar endpoint MCP al portapapeles:', e);
      }
    }
  }
  let isForceSavingUnsaved = $state(false);
  let pendingCloseAction = $state<{
    type: 'single-tab' | 'single-split-tab' | 'multiple-tabs' | 'window-close' | 'manual-save' | 'rename';
    paths: string[];
    /** Solo 'rename': resuelve la espera de handleRenameItem (true = continuar con el renombrado) */
    resolve?: (proceed: boolean) => void;
  } | null>(null);

  async function handleToggleLockFile(path: string) {
    await unsavedChanges.toggleLock(path, isStandaloneMode);
  }

  // Lista de metadatos de elementos de la bóveda (VaultItem[])
  let openTabPaths = $state<string[]>([]);
  let activeTabPath = $state<string | null>(null);
  let lastActiveDocumentPath = $state<string | null>(null);

  // Estado para panel dividido (Split View vertical)
  let splitTabPaths = $state<string[]>([]);
  let activeSplitTabPath = $state<string | null>(null);
  let splitRatio = $derived(layoutState.splitRatio);
  let isResizingSplit = $derived(layoutState.isResizingSplit);
  let isDragOverSplitRight = $state(false);
  let activeFocusedPane = $state<'left' | 'right'>('left');
  let splitMarkdownViewMode = $state<MarkdownViewMode>('live');
  let isSplitEditing = $state(true);
  let isSplit = $derived(splitTabPaths.length > 0 && activeSplitTabPath !== null);
  let splitContainerRef = $state<HTMLDivElement | null>(null);
  let sidebarWidth = $derived(layoutState.sidebarWidth);
  let isResizingSidebar = $derived(layoutState.isResizingSidebar);

  $effect(() => {
    layoutState.splitContainerRef = splitContainerRef;
  });

  // Lista de rutas de archivos abiertos recientemente para Ctrl+O (Quick Open)
  let recentFiles = $state<string[]>([]);

  // Mapa reactivo unificado de notas abiertas bajo demanda con todos sus datos consolidados
  let openedNotes = $state<Record<string, OpenedNote>>({});

  // Contador para generar IDs únicos de pestañas vacías
  let emptyTabCounter = 0;

  // Seguimiento de selección y cursor por cada pestaña
  interface SelectionInfo {
    hasSelection: boolean;
    selectedWords: number;
    selectedChars: number;
    selectedLines: number;
    selectedCols: number;
    cursorLine: number;
    cursorCol: number;
  }

  const defaultSelection: SelectionInfo = {
    hasSelection: false,
    selectedWords: 0,
    selectedChars: 0,
    selectedLines: 1,
    selectedCols: 0,
    cursorLine: 1,
    cursorCol: 1,
  };

  let tabSelections = $state<Record<string, SelectionInfo>>({});

  // Historial de navegación de pestañas (Back / Forward)
  const tabHistory = new TabHistoryState();

  // Instancia de la fachada Obsidian API para soporte de plugins
  let synapseApp = $state<SynapseApp | null>(null);

  // La fachada de Obsidian responde getActiveFile() de forma síncrona con la pestaña activa
  $effect(() => {
    synapseApp?.workspace.setActivePath(activeTabPath);
  });
  let pluginEditorExtensions = $state<any[]>([]);
  let editorExtensionsTimeout: ReturnType<typeof setTimeout> | null = null;
  let pluginStatusBarContainer = $state<HTMLElement | null>(null);
  let pluginIconsContainer: HTMLElement | null = null;
  /** Cambia cuando un plugin añade o quita comandos o visores. */
  let pluginContributions = $state(0);
  /** Cambia al recargar un plugin: sus visores abiertos se vuelven a montar. */
  let pluginReloads = $state(0);

  function handlePluginIconsRef(el: HTMLElement | null) {
    pluginIconsContainer = el;
    synapseApp?.ribbon.setContainer(el);
  }

  /** ¿La pestaña de este archivo la dibuja un plugin? */
  function isPluginFile(path: string | null | undefined): boolean {
    void pluginContributions;
    return !!path && !isSyntheticTab(path) && (synapseApp?.plugins.handlesFile(path) ?? false);
  }

  function handlePluginContributions(app: SynapseApp) {
    commandRegistry.pluginCommands = app.commands.listCommands().map((cmd) => ({
      id: cmd.id,
      name: `${app.plugins.getPlugin(cmd.id.split(':')[0])?.manifest.name ?? 'Plugin'}: ${cmd.name}`,
      isAvailable: () => app.commands.isAvailable(cmd),
      action: () => app.commands.executeCommandById(cmd.id),
    }));
    // Si el visor de un plugin desaparece, su archivo se lee antes de mostrarlo en el de Synapse:
    // se abrió sin contenido y el editor lo daría por vacío
    for (const [path, note] of Object.entries(openedNotes)) {
      if (note.encoding !== 'binary' || isStaticBinary(path) || isPdfFile(path) || app.plugins.handlesFile(path)) continue;
      note.isLoaded = false;
      void ensureContentLoaded(path);
    }
    pluginContributions++;
  }

  // Al desarrollar un plugin: recargarlo cuando se recompila
  $effect(() => {
    if (!pluginApprovals.devReload || !synapseApp) return;
    const app = synapseApp;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        if ((await app.plugins.reloadChanged()).length > 0) pluginReloads++;
      } finally {
        busy = false;
      }
    }, 1500);
    return () => clearInterval(timer);
  });

  function handlePluginStatusBarRef(el: HTMLElement | null) {
    pluginStatusBarContainer = el;
    synapseApp?.statusBar.setContainer(el);
  }

  let synapseAppVault: string | undefined;

  /** Al abrir otra bóveda: los plugins de la anterior se cierran y se ponen en marcha los de la nueva. */
  async function restartPlugins() {
    const previous = synapseApp;
    if (previous && synapseAppVault === appSettings.lastOpenedFolder) return;
    if (previous) {
      synapseApp = null;
      previous.vault.destroy();
      for (const id of [...previous.plugins.loadedPlugins.keys()]) await previous.plugins.unloadPlugin(id);
      commandRegistry.pluginCommands = [];
      pluginContributions++;
    }
    ensureSynapseAppLoaded();
  }

  function ensureSynapseAppLoaded() {
    if (!synapseApp && vaultRepository.isConnected()) {
      try {
        const vault = appSettings.lastOpenedFolder;
        synapseAppVault = vault;
        synapseApp = createSynapseApp(vaultRepository, {
          authorizePlugin: pluginApprovals.authorizerFor(vault ?? ''),
          // El índice de la fachada sale de la lista que ya cargó el explorador (una sola por IPC).
          // Si la bóveda no llega a cargar una lista (p. ej. vacía), se pide al backend.
          indexSource: async () => {
            const loaded = await Promise.race([
              vaultItemStore.whenLoaded().then(() => true),
              new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
            ]);
            return loaded ? measured('fachada: archivos', () => vaultItemStore.items.map(toVaultFile)) : vaultRepository.getVaultFiles();
          },
        });
        if (pluginStatusBarContainer) {
          synapseApp.statusBar.setContainer(pluginStatusBarContainer);
        }
        synapseApp.ribbon.setContainer(pluginIconsContainer);
        const app = synapseApp;
        app.workspace.on('contributions-change', () => {
          if (synapseApp === app) handlePluginContributions(app);
        });
        pluginEditorExtensions = synapseApp.workspace.getEditorExtensions();
        synapseApp.workspace.on('editor-extensions-change', (exts: any[]) => {
          // Debounce para esperar a que todos los plugins completen su registro antes de recrear extensiones de CodeMirror
          if (editorExtensionsTimeout) clearTimeout(editorExtensionsTimeout);
          editorExtensionsTimeout = setTimeout(() => {
            pluginEditorExtensions = [...exts];
          }, 150);
        });
        vaultRepository.getEnabledPlugins().then(async (enabledList) => {
          // Los plugins esperan consultas síncronas por ruta (como en Obsidian): cargar antes el índice
          await app.vault.whenIndexReady();
          for (const pluginId of enabledList) {
            if (synapseApp !== app) return;
            try {
              await app.plugins.startPlugin(pluginId);
            } catch (e: any) {
              console.log(`[Workspace] Plugin '${pluginId}' no cargado automáticamente:`, e.message);
            }
          }
        }).catch((e) => {
          console.warn('[Workspace] Error al cargar plugins habilitados:', e);
        });
      } catch (e) {
        console.warn('[Workspace] Error al instanciar SynapseApp:', e);
      }
    }
  }

  // Registro de la posición física (índice en la barra de pestañas) de los archivos cerrados
  let lastClosedTabIndex = $state<Record<string, number>>({});

  let canGoBack = $derived(tabHistory.canGoBack);
  let canGoForward = $derived(tabHistory.canGoForward);

  function recordTabVisit(path: string) {
    tabHistory.recordVisit(path);
  }

  /** Línea del cursor en la pestaña activa (para guardarla en el historial al salir). */
  function currentCursorLine(): number | undefined {
    if (!activeTabPath) return undefined;
    return markdownViewers[activeTabPath]?.getPosition?.() ?? tabSelections[activeTabPath]?.cursorLine;
  }

  // Los saltos grandes dentro de un archivo entran en el historial; mientras se cambia de pestaña o se
  // restaura una posición, los movimientos del cursor no cuentan
  let jumpSuppressedUntil = 0;
  const suppressJumps = () => (jumpSuppressedUntil = performance.now() + 600);

  /** Pone el cursor en `line` y la centra, esperando a que el editor de la pestaña esté montado. */
  function restoreLine(path: string, line: number, tries = 20) {
    suppressJumps();
    if (markdownViewers[path]?.goToPosition?.(line)) return;
    const view = codeEditors[path]?.getView?.() as EditorView | null | undefined;
    if (!view) {
      if (tries > 0) setTimeout(() => restoreLine(path, line, tries - 1), 50);
      return;
    }
    const target = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
    view.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'center' }) });
  }

  function selectFromHistory(path: string, line?: number) {
    const from = activeTabPath;
    if (from && !openTabPaths.includes(path) && (openedInPlace.has(`${from}\n${path}`) || openedInPlace.has(`${path}\n${from}`))) {
      takeTabPlace(from, path);
    }
    selectTab(path);
    if (line) restoreLine(path, line);
  }

  function safeNavigateBack() {
    tabHistory.navigateBack(selectFromHistory, currentCursorLine());
  }

  function safeNavigateForward() {
    tabHistory.navigateForward(selectFromHistory, currentCursorLine());
  }

  const navigateBack = safeNavigateBack;
  const navigateForward = safeNavigateForward;

  function removeTabFromHistory(path: string) {
    tabHistory.removeTab(path, activeTabPath);
  }

  let saveTabsTimeout: ReturnType<typeof setTimeout> | null = null;
  function persistTabsState() {
    if (!isConnectedToRust || isDetachedWindow || isStandaloneMode) return;
    if (saveTabsTimeout) clearTimeout(saveTabsTimeout);
    saveTabsTimeout = setTimeout(() => {
      const tabs = openTabPaths
        .filter((p) => p && !isSyntheticTab(p))
        .map((p) => ({
          path: p,
          view_mode: isDrawingTab(p, openedNotes[p]?.content)
            ? (openedNotes[p]?.excalidrawViewer || appSettings.defaultExcalidrawViewer)
            : (openedNotes[p]?.viewMode || "reading"),
        }));
      const active = activeTabPath && !isSyntheticTab(activeTabPath) ? activeTabPath : null;
      vaultRepository.saveOpenTabsState(tabs, active);
    }, 250);
  }

  async function restoreOpenTabsState(): Promise<boolean> {
    if (isDetachedWindow) return false;
    try {
      const state = await vaultRepository.getOpenTabsState();
      if (state && state.open_tabs && state.open_tabs.length > 0) {
        openTabPaths = [];
        for (const tab of state.open_tabs) {
          if (!tab.path) continue;
          openTabPaths.push(tab.path);
          const vItem = vaultItemStore.get(tab.path);
          const isDrawing = isDrawingTab(tab.path);
          const isTabLocked = unsavedChanges.isLocked(tab.path);
          const memoryMode = rememberedMode(tab.path, tab.view_mode || vItem?.view_mode) as MarkdownViewMode | undefined;
          const mode: MarkdownViewMode = (!isDrawing && !isTabLocked && memoryMode && ['live', 'source', 'reading'].includes(memoryMode))
            ? memoryMode
            : "reading";
          const excalViewer: ExcalidrawViewerType | undefined = (tab.view_mode === 'obsidian' || tab.view_mode === 'native')
            ? tab.view_mode
            : undefined;

          if (!openedNotes[tab.path]) {
            openedNotes[tab.path] = {
              relative_path: tab.path,
              abs_path: vItem?.abs_path,
              title: vItem?.title || tab.path,
              content: "",
              savedContent: "",
              encoding: "---",
              isLoading: false,
              isLoaded: false,
              viewMode: mode,
              excalidrawViewer: excalViewer,
            };
          } else {
            openedNotes[tab.path].viewMode = mode;
            if (excalViewer) openedNotes[tab.path].excalidrawViewer = excalViewer;
          }
        }

        if (openTabPaths.length > 0) {
          const targetActive = state.active_tab && openTabPaths.includes(state.active_tab)
            ? state.active_tab
            : openTabPaths[0];

          activeTabPath = targetActive;
          recordTabVisit(targetActive);
          const isTargetDrawing = isDrawingTab(targetActive);
          const isTargetLocked = unsavedChanges.isLocked(targetActive);
          const activeMode = (isTargetDrawing || isTargetLocked) ? "reading" : (openedNotes[targetActive]?.viewMode || "reading");
          markdownViewMode = activeMode;
          isEditing = activeMode !== "reading";
          ensureContentLoaded(targetActive).then(() => focusRestoredTab(targetActive));

          // Precargar en segundo plano las demás pestañas para evitar desfasajes o lienzos vacíos
          for (const p of openTabPaths) {
            if (p !== targetActive && !isSyntheticTab(p)) {
              ensureContentLoaded(p);
            }
          }

          return true;
        }
      }
    } catch (e) {
      console.warn("Error al restaurar pestañas abiertas desde DashMap:", e);
    }
    return false;
  }

  // Al reabrir la bóveda el editor se monta después de cargar el contenido (y a veces después de que la
  // ventana gane el foco), así que se reintenta unos fotogramas hasta que el foco quede dentro de la pestaña.
  function focusRestoredTab(path: string, tries = 30) {
    requestAnimationFrame(() => {
      if (activeTabPath !== path) return;
      const pane = document.querySelector('.tab-pane:not(.hidden)');
      if (pane?.contains(document.activeElement)) return;
      const active = document.activeElement;
      // No robar el foco si el usuario ya está en otro campo (búsqueda, paleta…)
      if (active && active !== document.body && active.matches('input, textarea, [contenteditable="true"]') && !pane?.contains(active)) return;
      const cm = pane?.querySelector<HTMLElement>('.cm-content');
      if (cm && cm.offsetParent) cm.focus();
      else markdownViewers[path]?.focus();
      if (tries > 0 && !pane?.contains(document.activeElement)) focusRestoredTab(path, tries - 1);
    });
  }

  function handleSelectionChange(path: string, info: SelectionInfo) {
    const prev = tabSelections[path]?.cursorLine;
    tabSelections[path] = info;
    if (path === activeTabPath && prev && performance.now() > jumpSuppressedUntil) {
      tabHistory.recordJump(path, prev, info.cursorLine);
    }
  }

  function handleChangeMarkdownView(newMode: MarkdownViewMode) {
    markdownViewMode = newMode;
    isEditing = newMode !== "reading";
    if (activeTabPath && (!isSyntheticTab(activeTabPath) || isTabCopy(activeTabPath))) {
      storeModeOfTab(activeTabPath, newMode);
    }
    tick().then(() => {
      requestAnimationFrame(() => {
        if (activeTabPath) markdownViewers[activeTabPath]?.focus();
      });
    });
  }

  function toggleMarkdownViewMode() {
    const current = !isEditing ? "reading" : markdownViewMode;
    if (current === "live") {
      handleChangeMarkdownView("source");
    } else if (current === "source") {
      handleChangeMarkdownView("reading");
    } else {
      handleChangeMarkdownView("live");
    }
  }

  function toggleViewMode() {
    const tab = activeTabPath;
    if (!tab || (isSyntheticTab(tab) && !isTabCopy(tab) && !isEditableDiffTab(tab))) return;
    if (isEditableDiffTab(tab)) {
      if (diffEditTabs.has(tab)) diffEditTabs.delete(tab);
      else diffEditTabs.add(tab);
      return;
    }
    // Dibujos: una sola pestaña edita a la vez; si ya hay otra, se va a ella
    if (!tabIsEditing(tab)) {
      const editor = otherEditorTab(tab);
      if (editor) {
        focusTab(editor);
        return;
      }
    }
    const file = baseTabPath(tab);
    if (isDrawioImage(file)) {
      if (drawioPngTabs.has(tab)) closeDrawioEditor(tab);
      else drawioPngTabs.add(tab);
      return;
    }

    if (isMarkdownFile(file) && !isDrawingTab(file, openedNotes[file]?.content)) {
      if (!isEditing) {
        handleChangeMarkdownView(markdownViewMode === "reading" ? "live" : markdownViewMode);
      } else {
        handleChangeMarkdownView("reading");
      }
    } else {
      const nextEditing = !isEditing;
      isEditing = nextEditing;
      const nextMode: MarkdownViewMode = nextEditing ? "live" : "reading";
      markdownViewMode = nextMode;
      storeModeOfTab(tab, nextMode);
    }
  }

  function enterCodeEditMode(tabPath: string, isRight: boolean) {
    if (isRight) {
      if (tabPath !== activeSplitTabPath) return;
      isSplitEditing = true;
      splitMarkdownViewMode = "live";
    } else {
      if (tabPath !== activeTabPath) return;
      isEditing = true;
      markdownViewMode = "live";
    }
    storeModeOfTab(tabPath, "live");
  }

  async function ensureContentLoaded(path: string) {
    if (isTabCopy(path)) return ensureContentLoaded(baseTabPath(path));
    if (!path || isSyntheticTab(path)) return;
    if (openedNotes[path] && openedNotes[path].isLoaded && !openedNotes[path].isLoading) return;

    const vaultItem = vaultItemStore.get(path);
    let initialAbsPath = vaultItem?.abs_path;

    // Para imágenes y PDFs no se requiere leer contenido como texto; resolveAssetUrl / readAssetDataUrl se encarga
    if (isStaticBinary(path) || isPdfFile(path) || isPluginFile(path)) {
      if (!initialAbsPath) {
        try {
          initialAbsPath = (await vaultRepository.resolveAssetFilePath(path)) ?? undefined;
        } catch (e) {
          console.warn(`Error resolviendo ruta absoluta para archivo binario ${path}:`, e);
        }
      }

      const currentMode = openedNotes[path]?.viewMode || "reading";
      openedNotes[path] = {
        relative_path: path,
        abs_path: initialAbsPath,
        title: vaultItem?.title || path,
        content: "",
        savedContent: "",
        encoding: "binary",
        isLoading: false,
        isLoaded: true,
        viewMode: currentMode,
      };
      return;
    }

    if (!openedNotes[path]) {
      const isDrawing = isDrawingTab(path);
      const memoryMode = rememberedMode(path, vaultItem?.view_mode) as MarkdownViewMode | undefined;
      const defaultMode: MarkdownViewMode = (lockedFiles.has(path) || isDrawing) ? "reading" : (memoryMode || "reading");
      openedNotes[path] = {
        relative_path: path,
        abs_path: initialAbsPath,
        title: vaultItem?.title || path,
        content: "",
        savedContent: "",
        encoding: "---",
        isLoading: true,
        isLoaded: false,
        viewMode: defaultMode,
      };
    } else {
      openedNotes[path].isLoading = true;
    }

    try {
      const noteData = await vaultRepository.readNote(path);
      if (noteData) {
        const fetchedContent = noteData.content ?? "";
        const fetchedEncoding = noteData.encoding && noteData.encoding.trim() !== "" ? noteData.encoding : "---";
        const fetchedAbsPath = noteData.abs_path || initialAbsPath;
        const isDrawing = isDrawingTab(path, fetchedContent);
        // Si es un dibujo o está bloqueado, por defecto SIEMPRE debe abrir en modo lectura ('reading')
        const isAlreadyLoaded = openedNotes[path]?.isLoaded === true;
        const previousMode = openedNotes[path]?.viewMode;
        const hasExplicitEditSession = isAlreadyLoaded && (previousMode === 'live' || previousMode === 'source');
        const currentMode: MarkdownViewMode = (lockedFiles.has(path) || isDrawing)
          ? (hasExplicitEditSession ? previousMode : "reading")
          : (previousMode || (rememberedMode(path, noteData.view_mode || vaultItem?.view_mode) as MarkdownViewMode) || "reading");

        if (isDrawing && !hasExplicitEditSession) {
          if (path === activeTabPath) {
            markdownViewMode = "reading";
            isEditing = false;
          }
          if (path === activeSplitTabPath) {
            splitMarkdownViewMode = "reading";
            isSplitEditing = false;
          }
        }

        const prevExcalViewer = openedNotes[path]?.excalidrawViewer;
        openedNotes[path] = {
          relative_path: path,
          abs_path: fetchedAbsPath,
          title: noteData.title || vaultItem?.title || path,
          content: fetchedContent,
          savedContent: fetchedContent,
          encoding: fetchedEncoding,
          isLoading: false,
          isLoaded: true,
          viewMode: currentMode,
          excalidrawViewer: prevExcalViewer,
        };
      } else {
        if (openedNotes[path]) {
          openedNotes[path].isLoading = false;
        }
      }
    } catch (e) {
      console.error(`Error al cargar contenido de ${path} desde la bóveda:`, e);
      if (openedNotes[path]) {
        openedNotes[path].isLoading = false;
      }
    }
  }

  function handleNewEmptyTab() {
    emptyTabCounter += 1;
    const emptyTabPath = `empty://${emptyTabCounter}-${Date.now()}`;
    openTabPaths.push(emptyTabPath);
    activeTabPath = emptyTabPath;
    openedNotes[emptyTabPath] = {
      relative_path: emptyTabPath,
      abs_path: undefined,
      title: t('tabs.newTab'),
      content: "",
      savedContent: "",
      encoding: "---",
      isLoading: false,
      isLoaded: true,
    };
    recordTabVisit(emptyTabPath);
  }

  function flushPendingSaveForPath(targetPath: string | null | undefined) {
    if (!targetPath || isSyntheticTab(targetPath)) return;
    if (lockedFiles.has(targetPath)) return;
    if (isDrawingTab(targetPath, openedNotes[targetPath]?.content) && excalidrawViewers[targetPath]?.getCurrentSerializedScene) {
      try {
        const fresh = excalidrawViewers[targetPath].getCurrentSerializedScene();
        if (fresh && openedNotes[targetPath]) {
          openedNotes[targetPath].content = fresh;
        }
      } catch (e) {
        console.warn(`Error al extraer escena antes de cambiar de pestaña en ${targetPath}:`, e);
      }
    }

    const note = openedNotes[targetPath];
    if (note && note.content !== note.savedContent) {
      const vItem = vaultItemStore.get(targetPath) || {
        id: "0",
        title: note.title || targetPath,
        relative_path: targetPath,
        abs_path: note.abs_path,
      };
      persistVaultItemToRust(vItem);
    }
  }

  function handleWindowBlur() {
    if (activeTabPath && !isSyntheticTab(activeTabPath)) {
      flushPendingSaveForPath(activeTabPath);
    }
    if (activeSplitTabPath && !isSyntheticTab(activeSplitTabPath)) {
      flushPendingSaveForPath(activeSplitTabPath);
    }
  }

  $effect(() => {
    const path = activeTabPath;
    const editing = isEditing;
    const viewMode = markdownViewMode;

    if (path && !isSyntheticTab(path)) {
      untrack(() => {
        const note = openedNotes[path];
        if (note) {
          const targetMode: MarkdownViewMode = editing
            ? (viewMode === 'reading' ? 'live' : viewMode)
            : 'reading';
          if (note.viewMode !== targetMode) {
            note.viewMode = targetMode;
            vaultItemStore.patch(path, { view_mode: targetMode });
            vaultRepository.setNoteViewMode(path, targetMode);
            persistTabsState();
          }
        }
      });
    }
  });

  $effect(() => {
    const path = activeSplitTabPath;
    const editing = isSplitEditing;
    const viewMode = splitMarkdownViewMode;

    if (path && !isSyntheticTab(path)) {
      untrack(() => {
        const note = openedNotes[path];
        if (note) {
          const targetMode: MarkdownViewMode = editing
            ? (viewMode === 'reading' ? 'live' : viewMode)
            : 'reading';
          if (note.viewMode !== targetMode) {
            note.viewMode = targetMode;
            vaultItemStore.patch(path, { view_mode: targetMode });
            vaultRepository.setNoteViewMode(path, targetMode);
            persistTabsState();
          }
        }
      });
    }
  });

  /** Índice abierto con Ctrl+F12 en un diálogo centrado (movible y redimensionable). */
  let outlineDialogFor = $state<string | null>(null);

  function toggleOutlineDialog(tab: string) {
    outlineOpenFor = null;
    outlineDialogFor = outlineDialogFor === tab ? null : tab;
  }

  const isKeyOutlineFile = (path: string) => /\.(ya?ml|json)$/i.test(path);

  /** Árbol y posición actual del índice de una pestaña: claves (YAML/JSON) o títulos (Markdown). */
  function outlineFor(tab: string) {
    const text = openedNotes[tab]?.content ?? "";
    if (isKeyOutlineFile(tab)) {
      const nodes = extractKeyTree(text);
      return { text, nodes, current: keyLineAt(nodes, tabSelections[tab]?.cursorLine ?? 1) };
    }
    return { text, nodes: undefined, current: headingLines[tab] ?? -1 };
  }

  function selectOutlineEntry(tab: string, h: { raw: string }) {
    outlineDialogFor = null;
    if (isKeyOutlineFile(tab)) refJumps[tab] = h.raw;
    else pendingScrollHeadings[tab] = { text: h.raw, id: ++headingRequestId };
  }

  /** Saltos pendientes a un puntero `#/...` de un `$ref`, por archivo (los consume el editor). */
  let refJumps = $state<Record<string, string>>({});

  /** Ctrl+clic / F12 sobre un `$ref` de YAML/JSON: abre el archivo y salta a la clave. */
  async function openJsonRef(path: string, pointer: string | null) {
    if (!(await vaultRepository.checkVaultPathExists(path))) {
      showWorkspaceToast(t('workspace.pathMissing', { path }));
      return;
    }
    if (pointer) refJumps[path] = pointer;
    selectTab(path);
  }

  /** Archivos binarios de solo lectura: no se leen como texto ni se guardan desde Synapse */
  function isStaticBinary(path: string): boolean {
    return (isImageFile(path) && !isDrawingFile(path)) || isExcelFile(path) || isDocxFile(path) || isSelfReloading(path);
  }

  /** Visores que releen el archivo ellos mismos, sin perder la cámara, la posición o el desplazamiento */
  function isSelfReloading(path: string): boolean {
    return isModelFile(path) || isMediaFile(path) || isNotebookFile(path);
  }

  /** Zona con zoom propio donde está el foco: el chat del agente, o el visor de Word / hoja de cálculo de la pestaña activa */
  function documentViewerOfFocusedPane(): 'docx' | 'sheet' | 'chat' | null {
    if (document.activeElement?.closest('.acp-chat')) return 'chat';
    const path = activeFocusedPane === 'right' ? activeSplitTabPath : activeTabPath;
    if (!path) return null;
    if (isDocxFile(path)) return 'docx';
    if (isExcelFile(path)) return 'sheet';
    return null;
  }

  function viewerZoom(viewer: 'docx' | 'sheet' | 'chat'): number {
    return viewer === 'docx' ? appSettings.docxZoom : viewer === 'sheet' ? appSettings.sheetZoom : appSettings.chatZoom;
  }

  /** `index.md` OKF generado por Synapse: solo lectura (se regenera solo al cambiar la carpeta) */
  function isGeneratedOkfIndex(path: string, content: string): boolean {
    return /(^|\/)index\.md$/i.test(path) && content.includes('<!-- okf-index: generado por Synapse');
  }

  function selectTab(path: string, viewerPreference?: ExcalidrawViewerType) {
    if (!path) return;
    if (isWordFile(path) && !isDocxFile(path)) {
      systemApi.openFileWithDefaultApp(path).catch((err) => {
        console.warn('Error al abrir archivo con la aplicación por defecto del sistema:', err);
      });
      return;
    }
    const previousActivePath = activeTabPath;
    suppressJumps();

    if (previousActivePath && previousActivePath !== path) {
      flushPendingSaveForPath(previousActivePath);
    }

    // Si la pestaña actual es una pestaña vacía y seleccionamos un archivo nuevo, lo sustituye en esa pestaña
    if (activeTabPath && activeTabPath.startsWith("empty:") && !openTabPaths.includes(path)) {
      const idx = openTabPaths.indexOf(activeTabPath);
      if (idx !== -1) {
        openTabPaths[idx] = path;
        delete openedNotes[activeTabPath];
        delete tabSelections[activeTabPath];
        if (previousActivePath) {
          tabHistory.remapPaths((p) => (p === previousActivePath ? path : p));
        }
      } else {
        openTabPaths.push(path);
      }
    } else if (!openTabPaths.includes(path)) {
      const savedIndex = lastClosedTabIndex[path];
      if (savedIndex !== undefined && savedIndex >= 0) {
        const insertAt = Math.min(savedIndex, openTabPaths.length);
        openTabPaths.splice(insertAt, 0, path);
      } else {
        openTabPaths.push(path);
      }
    }
    activeTabPath = path;
    // Una copia vuelve con su propio modo (por defecto, lectura)
    if (isTabCopy(path)) {
      markdownViewMode = modeOfTab(path);
      isEditing = markdownViewMode !== "reading";
    }
    if (!isSyntheticTab(path)) {
      lastActiveDocumentPath = path;
      const vItem = vaultItemStore.get(path);
      const isLocked = lockedFiles.has(path);
      const isDrawing = isDrawingTab(path, openedNotes[path]?.content);
      const existingMode = openedNotes[path]?.viewMode;
      const isAlreadyLoaded = openedNotes[path]?.isLoaded === true;
      const hasExplicitEditSession = isAlreadyLoaded && (existingMode === 'live' || existingMode === 'source');
      const saved = rememberedMode(path, vItem?.view_mode);
      const validMemoryMode = saved && ['live', 'source', 'reading'].includes(saved) ? (saved as MarkdownViewMode) : undefined;
      const mode: MarkdownViewMode = (isLocked || isDrawing)
        ? (hasExplicitEditSession ? (existingMode as MarkdownViewMode) : "reading")
        : (existingMode || validMemoryMode || "reading");
      markdownViewMode = mode;
      isEditing = mode !== "reading";
      ensureContentLoaded(path);
      if (viewerPreference) {
        if (!openedNotes[path]) {
          openedNotes[path] = {
            relative_path: path,
            abs_path: vItem?.abs_path,
            title: vItem?.title || path.split("/").pop() || path,
            content: "",
            savedContent: "",
            encoding: "---",
            isLoading: true,
            isLoaded: false,
            viewMode: mode,
            excalidrawViewer: viewerPreference,
          };
        } else {
          openedNotes[path].excalidrawViewer = viewerPreference;
        }
      }
      recentFiles = [path, ...recentFiles.filter((p) => p !== path)].slice(0, 15);
      vaultRepository.recordNoteOpened(path);
    }
    recordTabVisit(path);
    persistTabsState();
    tick().then(() => {
      requestAnimationFrame(() => {
        markdownViewers[path]?.focus();
      });
    });
  }

  function getExcalidrawViewerForTab(tabPath: string): ExcalidrawViewerType {
    return openedNotes[tabPath]?.excalidrawViewer || appSettings.defaultExcalidrawViewer;
  }

  function switchExcalidrawViewerForTab(tabPath: string, viewer: ExcalidrawViewerType) {
    if (openedNotes[tabPath]) {
      openedNotes[tabPath].excalidrawViewer = viewer;
    } else {
      openedNotes[tabPath] = {
        relative_path: tabPath,
        title: tabPath.split("/").pop() || tabPath,
        content: "",
        savedContent: "",
        encoding: "---",
        isLoading: false,
        excalidrawViewer: viewer,
      };
    }
    persistTabsState();
  }

  /** Pares «índice → abierto en su pestaña»: Atrás y Adelante vuelven a cambiar el uno por el otro. */
  const openedInPlace = new Set<string>();

  /** `tab`, si es la pestaña de un índice de carpeta: lo que se abre desde él ocupa su lugar. */
  function folderIndexTab(tab: string | null | undefined): string | null {
    return tab && isGeneratedOkfIndex(tab, openedNotes[tab]?.content ?? '') ? tab : null;
  }

  /** Pone `path` en la posición de la pestaña `from`, que se cierra (un índice no tiene cambios que perder). */
  function takeTabPlace(from: string, path: string) {
    const right = !openTabPaths.includes(from);
    const tabs = right ? [...splitTabPaths] : [...openTabPaths];
    if (from === path || !tabs.includes(from)) return;
    if (tabs.includes(path)) tabs.splice(tabs.indexOf(path), 1);
    tabs[tabs.indexOf(from)] = path;
    if (right) splitTabPaths = tabs;
    else openTabPaths = tabs;
    openedInPlace.add(`${from}\n${path}`);
    if (!openTabPaths.includes(from) && !splitTabPaths.includes(from)) {
      // Al volver se lee de nuevo: el índice se regenera cuando cambia la carpeta
      delete openedNotes[from];
      delete tabSelections[from];
    }
  }

  function handleNavigateLink(targetPath: string, fromTab?: string, options?: { newTab?: boolean }) {
    if (!targetPath) return;
    const replace = options?.newTab ? undefined : folderIndexTab(fromTab);
    let { path: cleanPath, anchor } = splitNavigationTarget(targetPath);
    // Enlace a una carpeta (`carpeta/`, como en los index.md OKF): se abre el index.md de esa carpeta
    if (cleanPath && cleanPath.endsWith('/')) cleanPath = `${cleanPath}index.md`;
    if (cleanPath) {
      // Si no es una ruta exacta de la bóveda: tal cual relativo a la nota, único por nombre o ambiguo
      if (!vaultItemStore.get(cleanPath) && !isSyntheticTab(cleanPath)) {
        void resolveAndOpenLink(cleanPath, anchor, replace ?? focusedTabPath(), true, replace);
        return;
      }
      openLinkTarget(cleanPath, anchor, replace);
    } else if (anchor && (fromTab ?? activeTabPath)) {
      // `[texto](#título)`: un título de la misma nota
      pendingScrollHeadings[fromTab ?? activeTabPath!] = { text: anchor, id: ++headingRequestId };
    }
  }

  /**
   * Enlace `file://` del agente que no cae dentro de esta bóveda (otra raíz, otra copia del repo):
   * se busca en el índice de la bóveda por el final de la ruta, del tramo más largo al nombre
   * (`a/b/c.yaml`, `b/c.yaml`, `c.yaml`). Uno → se abre; varios → lista para elegir; ninguno → aviso.
   */
  async function openOutsideFileFromAgent(absWithAnchor: string) {
    const [abs, anchor] = absWithAnchor.split('#');
    const parts = abs.split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      const suffix = parts.slice(i).join('/');
      let r: Awaited<ReturnType<typeof vaultApi.resolveVaultLinkDetailed>>;
      try {
        r = await vaultApi.resolveVaultLinkDetailed(suffix, null);
      } catch {
        continue;
      }
      if (r.status === 'resolved') {
        openFromAgentChat(anchor ? `${r.path.split('#')[0]}#${anchor}` : r.path.split('#')[0]);
        return;
      }
      if (r.status === 'ambiguous') {
        linkChoice = { target: suffix, anchor: anchor ?? null, source: null, candidates: r.candidates, canFix: false };
        return;
      }
    }
    showWorkspaceToast(t('workspace.notInVault', { path: abs }));
  }

  /** Enlace de una respuesta del agente: abre el archivo; `#L56-L65` salta a esas líneas */
  function openFromAgentChat(link: string) {
    const [path, anchor] = [link.split('#')[0], link.includes('#') ? link.slice(link.indexOf('#') + 1) : ''];
    if (!vaultItemStore.get(path)) {
      void resolveAndOpenLink(path, anchor || null, null, false);
      return;
    }
    if (/^L\d+/i.test(anchor) && !isMarkdownFile(path)) {
      refJumps[path] = anchor;
      selectTab(path);
      // Las líneas solo se ven en el editor: si se abre en lectura (p. ej. OpenAPI en Scalar), a edición
      tick().then(() => {
        if (activeTabPath === path && !isEditing) toggleViewMode();
      });
      return;
    }
    openLinkTarget(path, anchor && !/^L\d+/i.test(anchor) ? anchor : null);
  }

  function openLinkTarget(path: string, anchor?: string | null, replace?: string | null) {
    const right = !!replace && !openTabPaths.includes(replace) && splitTabPaths.includes(replace);
    // El origen puede no estar en el historial (pestaña restaurada al abrir, o activada al cerrar
    // otra) y sin él Atrás no vuelve; si ya es la entrada actual, no se repite
    if (!right && activeTabPath) recordTabVisit(activeTabPath);
    if (replace) takeTabPlace(replace, path);
    if (right) selectSplitTab(path);
    else selectTab(path);
    if (anchor) pendingScrollHeadings[path] = { text: anchor, id: ++headingRequestId };
  }

  function focusedTabPath(): string | null {
    const p = activeFocusedPane === 'right' ? activeSplitTabPath : activeTabPath;
    return p && !isSyntheticTab(p) ? p : null;
  }

  /** Enlace ambiguo (varios archivos con ese nombre) esperando a que el usuario elija */
  let linkChoice = $state<{ target: string; anchor: string | null; source: string | null; candidates: string[]; canFix: boolean } | null>(null);

  /**
   * Resuelve un enlace con la regla única (tal cual, único por nombre o ambiguo) y lo abre; si es
   * ambiguo pregunta cuál. `fixable`: el enlace está en una nota que se puede corregir (no en el chat).
   */
  async function resolveAndOpenLink(
    target: string,
    anchor: string | null | undefined,
    source: string | null,
    fixable: boolean,
    replace?: string | null
  ) {
    let r: Awaited<ReturnType<typeof vaultApi.resolveVaultLinkDetailed>>;
    try {
      r = await vaultApi.resolveVaultLinkDetailed(target, source);
    } catch {
      r = { status: 'missing' };
    }
    if (r.status === 'resolved') {
      const [path, ownAnchor] = r.path.split('#');
      openLinkTarget(path, anchor || ownAnchor, replace);
    } else if (r.status === 'ambiguous') {
      linkChoice = {
        target,
        anchor: anchor ?? null,
        source,
        candidates: r.candidates,
        canFix: fixable && !!source && !unsavedChanges.isLocked(source),
      };
    } else {
      openLinkTarget(target, anchor, replace);
    }
  }

  async function onLinkChosen(path: string, fix: boolean) {
    const choice = linkChoice;
    linkChoice = null;
    if (!choice) return;
    openLinkTarget(path, choice.anchor);
    if (fix && choice.source) await fixLinkInNote(choice.source, choice.target, path);
  }

  /** Corrige en la nota los enlaces a `target` para que lleven a `chosen` (en el editor si está abierto, con Ctrl+Z) */
  async function fixLinkInNote(source: string, target: string, chosen: string) {
    const view = markdownViewers[source]?.getView?.();
    try {
      if (view) {
        const doc = view.state.doc.toString();
        const next = rewriteLinkTarget(doc, target, chosen, source);
        if (!next.count) return showWorkspaceToast(t('workspace.linkNotFound'));
        // Solo el tramo que cambia, para no mover el cursor ni el scroll
        let from = 0;
        while (from < doc.length && doc[from] === next.content[from]) from++;
        let endA = doc.length;
        let endB = next.content.length;
        while (endA > from && endB > from && doc[endA - 1] === next.content[endB - 1]) {
          endA--;
          endB--;
        }
        view.dispatch({ changes: { from, to: endA, insert: next.content.slice(from, endB) }, userEvent: 'input.fix-link' });
      } else if (openedNotes[source]?.isLoaded) {
        const next = rewriteLinkTarget(openedNotes[source].content ?? '', target, chosen, source);
        if (!next.count) return showWorkspaceToast(t('workspace.linkNotFound'));
        openedNotes[source].content = next.content;
        const item = vaultItemStore.get(source);
        await vaultRepository.saveNote({
          relativePath: source,
          title: openedNotes[source].title ?? item?.title ?? '',
          content: next.content,
          encoding: openedNotes[source].encoding || 'UTF-8',
        });
      } else {
        const note = await vaultRepository.readNote(source);
        if (!note) return;
        const next = rewriteLinkTarget(note.content ?? '', target, chosen, source);
        if (!next.count) return showWorkspaceToast(t('workspace.linkNotFound'));
        await vaultRepository.saveNote({ relativePath: source, title: note.title, content: next.content, encoding: note.encoding || 'UTF-8' });
      }
      showWorkspaceToast(t('workspace.linkUpdated', { target: chosen }));
    } catch (e) {
      showWorkspaceToast(t('workspace.linkUpdateError', { detail: String(e) }));
    }
  }

  function closeTab(path: string) {
    drawioPngTabs.delete(path);
    diffEditTabs.delete(path);
    const idx = openTabPaths.indexOf(path);
    if (idx !== -1) {
      openTabPaths.splice(idx, 1);
      // Guardar la posición previa en la barra de pestañas para reabrirla exactamente donde estaba
      if (!isSyntheticTab(path)) {
        lastClosedTabIndex[path] = idx;
      }

      if (activeTabPath === path) {
        if (openTabPaths.length > 0) {
          const nextIdx = Math.min(idx, openTabPaths.length - 1);
          activeTabPath = openTabPaths[nextIdx];
          if (activeTabPath && !isSyntheticTab(activeTabPath)) {
            const vItem = vaultItemStore.get(activeTabPath);
            const isLocked = lockedFiles.has(activeTabPath);
            const isDrawing = isDrawingTab(activeTabPath, openedNotes[activeTabPath]?.content);
            const existingMode = openedNotes[activeTabPath]?.viewMode;
            const hasExplicitEditSession = existingMode === 'live' || existingMode === 'source';
            const saved = rememberedMode(activeTabPath, vItem?.view_mode);
            const validMemoryMode = saved && ['live', 'source', 'reading'].includes(saved) ? (saved as MarkdownViewMode) : undefined;
            const nextMode: MarkdownViewMode = (isLocked || isDrawing)
              ? (hasExplicitEditSession ? (existingMode as MarkdownViewMode) : "reading")
              : (existingMode || validMemoryMode || "reading");
            markdownViewMode = nextMode;
            isEditing = nextMode !== "reading";
            ensureContentLoaded(activeTabPath);
          }
        } else {
          activeTabPath = null;
        }

        // Si la pestaña cerrada era la activa, mantener tabHistory intacto para permitir reabrirla al navegar atrás
      }
    }
    // Si es un archivo PDF con visor activo y no está bloqueado, forzar guardado síncrono/inmediato antes de destruir
    if (isPdfFile(path) && !unsavedChanges.isLocked(path) && pdfViewers[path]?.saveDocument) {
      pdfViewers[path].saveDocument().catch((err: any) => {
        console.error("Error al persistir PDF al cerrar pestaña:", err);
      });
    }

    // Liberar memoria consolidada del contenido de la nota para mantener bajo consumo de RAM
    delete openedNotes[path];
    delete excalidrawViewers[path];
    delete pdfViewers[path];
    delete markdownViewers[path];
    delete codeEditors[path];
    delete recentSaveTimestamps[path];
    // Se conserva tabSelections[path] para preservar la posición del cursor si se reabre

    // Solo las pestañas temporales sintéticas se retiran del historial
    if (isSyntheticTab(path)) {
      removeTabFromHistory(path);
      delete lastClosedTabIndex[path];
      delete tabSelections[path];
    }

    // Si no queda ningún tab abierto, crear automáticamente una pestaña vacía o volver a bienvenida si es modo puntual
    if (openTabPaths.length === 0) {
      if (isStandaloneMode) {
        isStandaloneMode = false;
        showWelcomeScreen = true;
        hasActiveWorkspaceLoaded = false;
        vaultItemStore.clear();
      } else {
        handleNewEmptyTab();
      }
    }
    persistTabsState();
  }

  function closeAllTabs() {
    openTabPaths = [];
    activeTabPath = null;
    openedNotes = {};
    excalidrawViewers = {};
    pdfViewers = {};
    markdownViewers = {};
    recentSaveTimestamps = {};
    tabSelections = {};
    tabHistory.clear();
    if (isStandaloneMode) {
      isStandaloneMode = false;
      showWelcomeScreen = true;
      hasActiveWorkspaceLoaded = false;
      vaultItemStore.clear();
    } else {
      handleNewEmptyTab();
    }
    persistTabsState();
  }

  function closeOtherTabs(targetPath: string) {
    const tabsToClose = openTabPaths.filter((p) => p !== targetPath);
    for (const p of tabsToClose) {
      closeTab(p);
    }
  }

  function closeTabsToRight(targetPath: string) {
    const idx = openTabPaths.indexOf(targetPath);
    if (idx !== -1) {
      const tabsToClose = openTabPaths.slice(idx + 1);
      for (const p of tabsToClose) {
        closeTab(p);
      }
    }
  }

  function isTabDirty(path: string): boolean {
    if (!path || isSyntheticTab(path)) return false;
    const note = openedNotes[path];
    if (!note) return false;
    return note.isLoaded ? note.content !== note.savedContent : false;
  }

  function requestCloseTab(path: string) {
    if (lockedFiles.has(path) && isTabDirty(path)) {
      pendingCloseAction = { type: 'single-tab', paths: [path] };
      unsavedDialogFiles = [path];
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
      return;
    }
    closeTab(path);
  }

  function requestCloseSplitTab(path: string) {
    if (lockedFiles.has(path) && isTabDirty(path)) {
      pendingCloseAction = { type: 'single-split-tab', paths: [path] };
      unsavedDialogFiles = [path];
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
      return;
    }
    closeSplitTab(path);
  }

  function requestCloseOtherTabs(targetPath: string) {
    const tabsToClose = openTabPaths.filter((p) => p !== targetPath);
    const dirtyLocked = tabsToClose.filter((p) => lockedFiles.has(p) && isTabDirty(p));
    if (dirtyLocked.length > 0) {
      pendingCloseAction = { type: 'multiple-tabs', paths: tabsToClose };
      unsavedDialogFiles = dirtyLocked;
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
      return;
    }
    closeOtherTabs(targetPath);
  }

  function requestCloseTabsToRight(targetPath: string) {
    const idx = openTabPaths.indexOf(targetPath);
    if (idx === -1) return;
    const tabsToClose = openTabPaths.slice(idx + 1);
    const dirtyLocked = tabsToClose.filter((p) => lockedFiles.has(p) && isTabDirty(p));
    if (dirtyLocked.length > 0) {
      pendingCloseAction = { type: 'multiple-tabs', paths: tabsToClose };
      unsavedDialogFiles = dirtyLocked;
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
      return;
    }
    closeTabsToRight(targetPath);
  }

  function requestCloseAllTabs() {
    const tabsToClose = [...openTabPaths];
    const dirtyLocked = tabsToClose.filter((p) => lockedFiles.has(p) && isTabDirty(p));
    if (dirtyLocked.length > 0) {
      pendingCloseAction = { type: 'multiple-tabs', paths: tabsToClose };
      unsavedDialogFiles = dirtyLocked;
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
      return;
    }
    closeAllTabs();
  }

  function handleUnsavedDialogAbort() {
    unsavedDialogOpen = false;
    pendingCloseAction?.resolve?.(false);
    pendingCloseAction = null;
  }

  async function handleUnsavedDialogDiscard() {
    unsavedDialogOpen = false;
    if (!pendingCloseAction) return;
    const action = pendingCloseAction;
    pendingCloseAction = null;

    // Revertir cambios en memoria al estado guardado en disco
    for (const p of unsavedDialogFiles) {
      if (openedNotes[p]) {
        openedNotes[p] = {
          ...openedNotes[p],
          content: openedNotes[p].savedContent,
          lastReloaded: Date.now(),
        };
      }
    }

    if (action.type === 'rename') {
      action.resolve?.(true);
      return;
    } else if (action.type === 'manual-save') {
      return;
    } else if (action.type === 'single-tab') {
      closeTab(action.paths[0]);
    } else if (action.type === 'single-split-tab') {
      closeSplitTab(action.paths[0]);
    } else if (action.type === 'multiple-tabs') {
      for (const p of action.paths) {
        closeTab(p);
      }
    } else if (action.type === 'window-close') {
      if (isTauriEnvironment()) {
        try {
          const appWindow = getCurrentWebviewWindow();
          if (appWindow.label === 'main') {
            const allWindows = await getAllWebviewWindows();
            for (const win of allWindows) {
              if (win.label !== 'main') {
                try {
                  await win.destroy();
                } catch {}
              }
            }
          }
          await appWindow.destroy();
        } catch {}
      }
    }
  }

  async function handleUnsavedDialogForceSave() {
    if (!pendingCloseAction || isForceSavingUnsaved) return;
    isForceSavingUnsaved = true;
    const action = pendingCloseAction;

    try {
      for (const p of unsavedDialogFiles) {
        if (isDrawingTab(p, openedNotes[p]?.content) && excalidrawViewers[p]?.getCurrentSerializedScene) {
          try {
            const fresh = excalidrawViewers[p].getCurrentSerializedScene();
            if (fresh && openedNotes[p]) {
              openedNotes[p].content = fresh;
            }
          } catch {}
        }
        const note = openedNotes[p];
        const vItem = vaultItemStore.get(p) || {
          id: "0",
          title: note?.title || p,
          relative_path: p,
          abs_path: note?.abs_path,
        };
        await persistVaultItemToRust(vItem, undefined, true);
      }

      unsavedDialogOpen = false;
      pendingCloseAction = null;

      if (action.type === 'rename') {
        action.resolve?.(true);
        return;
      } else if (action.type === 'manual-save') {
        return;
      } else if (action.type === 'single-tab') {
        closeTab(action.paths[0]);
      } else if (action.type === 'single-split-tab') {
        closeSplitTab(action.paths[0]);
      } else if (action.type === 'multiple-tabs') {
        for (const p of action.paths) {
          closeTab(p);
        }
      } else if (action.type === 'window-close') {
        await flushAllModifiedTabs();
        if (isTauriEnvironment()) {
          try {
            const appWindow = getCurrentWebviewWindow();
            if (appWindow.label === 'main') {
              const allWindows = await getAllWebviewWindows();
              for (const win of allWindows) {
                if (win.label !== 'main') {
                  try {
                    await win.destroy();
                  } catch {}
                }
              }
            }
            await appWindow.destroy();
          } catch {}
        }
      }
    } finally {
      isForceSavingUnsaved = false;
    }
  }

  async function handleOpenInNewWindow(path: string, moveTab = false) {
    if (!path || path.startsWith('empty:')) return;
    // Una copia de pestaña se abre como su original; las de versión o diff, con su propio id
    const target = baseTabPath(path);
    const title = isSyntheticTab(target)
      ? getTabDisplayTitle(target, t('tabs.defaultTitle'))
      : vaultItemStore.get(target)?.title || target.split('/').pop() || target;
    await systemApi.openTabInNewWindow(target, title);
    if (moveTab) {
      closeTab(path);
    }
  }

  function reorderTab(path: string, targetIndex: number) {
    const currentIndex = openTabPaths.indexOf(path);
    if (currentIndex === -1) return;
    const newPaths = [...openTabPaths];
    newPaths.splice(currentIndex, 1);
    const adjustedIndex = targetIndex > currentIndex ? targetIndex - 1 : targetIndex;
    const finalIndex = Math.max(0, Math.min(adjustedIndex, newPaths.length));
    newPaths.splice(finalIndex, 0, path);
    openTabPaths = newPaths;
    persistTabsState();
  }

  function switchToNextTab() {
    if (activeFocusedPane === 'right' && isSplit && splitTabPaths.length > 0) {
      if (splitTabPaths.length < 2) return;
      const currentIndex = activeSplitTabPath ? splitTabPaths.indexOf(activeSplitTabPath) : -1;
      const nextIndex = (currentIndex + 1) % splitTabPaths.length;
      selectSplitTab(splitTabPaths[nextIndex]);
    } else if (openTabPaths.length > 0) {
      if (openTabPaths.length < 2) return;
      const currentIndex = activeTabPath ? openTabPaths.indexOf(activeTabPath) : -1;
      const nextIndex = (currentIndex + 1) % openTabPaths.length;
      selectTab(openTabPaths[nextIndex]);
    }
  }

  function switchToPrevTab() {
    if (activeFocusedPane === 'right' && isSplit && splitTabPaths.length > 0) {
      if (splitTabPaths.length < 2) return;
      const currentIndex = activeSplitTabPath ? splitTabPaths.indexOf(activeSplitTabPath) : 0;
      const prevIndex = (currentIndex - 1 + splitTabPaths.length) % splitTabPaths.length;
      selectSplitTab(splitTabPaths[prevIndex]);
    } else if (openTabPaths.length > 0) {
      if (openTabPaths.length < 2) return;
      const currentIndex = activeTabPath ? openTabPaths.indexOf(activeTabPath) : 0;
      const prevIndex = (currentIndex - 1 + openTabPaths.length) % openTabPaths.length;
      selectTab(openTabPaths[prevIndex]);
    }
  }

  function receiveTabFromOtherWindow(path: string, targetIndex?: number, sourceWindow?: string) {
    if (!openTabPaths.includes(path)) {
      const newPaths = [...openTabPaths];
      const insertAt = targetIndex !== undefined ? Math.min(targetIndex, newPaths.length) : newPaths.length;
      newPaths.splice(insertAt, 0, path);
      openTabPaths = newPaths;
    }
    selectTab(path);
    if (isTauriEnvironment() && sourceWindow) {
      emit("synapse:tab-moved-away", {
        path,
        sourceWindow,
        targetWindow: currentWindowLabel,
      });
    }
  }

  function handleNewSplitEmptyTab() {
    emptyTabCounter += 1;
    const emptyTabPath = `empty://${emptyTabCounter}-${Date.now()}`;
    splitTabPaths = [...splitTabPaths, emptyTabPath];
    activeSplitTabPath = emptyTabPath;
    openedNotes[emptyTabPath] = {
      relative_path: emptyTabPath,
      abs_path: undefined,
      title: t('tabs.newTab'),
      content: "",
      savedContent: "",
      encoding: "UTF-8",
      isLoading: false,
      isLoaded: true,
      viewMode: "reading",
      lastReloaded: Date.now(),
    };
    activeFocusedPane = 'right';
  }

  function selectSplitTab(path: string, viewerPreference?: ExcalidrawViewerType) {
    if (!path) return;
    if (isWordFile(path) && !isDocxFile(path)) {
      systemApi.openFileWithDefaultApp(path).catch((err) => {
        console.warn('Error al abrir archivo con la aplicación por defecto del sistema:', err);
      });
      return;
    }
    const previousSplitPath = activeSplitTabPath;
    if (previousSplitPath && previousSplitPath !== path) {
      flushPendingSaveForPath(previousSplitPath);
    }
    if (!splitTabPaths.includes(path)) {
      splitTabPaths = [...splitTabPaths, path];
    }
    activeSplitTabPath = path;
    if (isTabCopy(path)) {
      splitMarkdownViewMode = modeOfTab(path);
      isSplitEditing = splitMarkdownViewMode !== "reading";
    }
    if (!isSyntheticTab(path)) {
      ensureContentLoaded(path);
      const vItem = vaultItemStore.get(path);
      const isLocked = lockedFiles.has(path);
      const isDrawing = isDrawingTab(path, openedNotes[path]?.content);
      const existingMode = openedNotes[path]?.viewMode;
      const isAlreadyLoaded = openedNotes[path]?.isLoaded === true;
      const hasExplicitEditSession = isAlreadyLoaded && (existingMode === 'live' || existingMode === 'source');
      const saved = rememberedMode(path, vItem?.view_mode);
      const validMemoryMode = saved && ['live', 'source', 'reading'].includes(saved) ? (saved as MarkdownViewMode) : undefined;
      const mode: MarkdownViewMode = (isLocked || isDrawing)
        ? (hasExplicitEditSession ? (existingMode as MarkdownViewMode) : "reading")
        : (existingMode || validMemoryMode || "reading");
      splitMarkdownViewMode = mode;
      isSplitEditing = mode !== "reading";
      if (viewerPreference) {
        if (!openedNotes[path]) {
          openedNotes[path] = {
            relative_path: path,
            abs_path: vItem?.abs_path,
            title: vItem?.title || path.split("/").pop() || path,
            content: "",
            savedContent: "",
            encoding: "---",
            isLoading: true,
            isLoaded: false,
            viewMode: mode,
            excalidrawViewer: viewerPreference,
          };
        } else {
          openedNotes[path].excalidrawViewer = viewerPreference;
        }
      }
      recentFiles = [path, ...recentFiles.filter((p) => p !== path)].slice(0, 15);
      vaultRepository.recordNoteOpened(path);
    }
    activeFocusedPane = 'right';
    tick().then(() => {
      requestAnimationFrame(() => {
        markdownViewers[path]?.focus();
      });
    });
  }

  function closeSplitTab(path: string) {
    drawioPngTabs.delete(path);
    diffEditTabs.delete(path);
    const idx = splitTabPaths.indexOf(path);
    if (idx !== -1) {
      splitTabPaths = splitTabPaths.filter((p) => p !== path);
      if (activeSplitTabPath === path) {
        if (splitTabPaths.length > 0) {
          const nextIdx = Math.min(idx, splitTabPaths.length - 1);
          activeSplitTabPath = splitTabPaths[nextIdx];
          if (activeSplitTabPath && !isSyntheticTab(activeSplitTabPath)) {
            ensureContentLoaded(activeSplitTabPath);
            const vItem = vaultItemStore.get(activeSplitTabPath);
            const isLocked = lockedFiles.has(activeSplitTabPath);
            const isDrawing = isDrawingTab(activeSplitTabPath, openedNotes[activeSplitTabPath]?.content);
            const nextMode = ((isLocked || isDrawing) ? "reading" : (openedNotes[activeSplitTabPath]?.viewMode || rememberedMode(activeSplitTabPath, vItem?.view_mode) || "reading")) as MarkdownViewMode;
            splitMarkdownViewMode = nextMode;
            isSplitEditing = nextMode !== "reading";
          }
        } else {
          activeSplitTabPath = null;
          activeFocusedPane = 'left';
        }
      }
    }
    if (splitTabPaths.length === 0) {
      activeSplitTabPath = null;
      activeFocusedPane = 'left';
    }
  }

  function closeAllSplitTabs() {
    splitTabPaths = [];
    activeSplitTabPath = null;
    activeFocusedPane = 'left';
  }

  function closeOtherSplitTabs(targetPath: string) {
    const toClose = splitTabPaths.filter((p) => p !== targetPath);
    for (const p of toClose) {
      closeSplitTab(p);
    }
  }

  function closeSplitTabsToRight(targetPath: string) {
    const idx = splitTabPaths.indexOf(targetPath);
    if (idx !== -1) {
      const toClose = splitTabPaths.slice(idx + 1);
      for (const p of toClose) {
        closeSplitTab(p);
      }
    }
  }

  function reorderSplitTab(path: string, targetIndex: number) {
    const currentIndex = splitTabPaths.indexOf(path);
    if (currentIndex === -1) return;
    const newPaths = [...splitTabPaths];
    newPaths.splice(currentIndex, 1);
    const adjustedIndex = targetIndex > currentIndex ? targetIndex - 1 : targetIndex;
    const finalIndex = Math.max(0, Math.min(adjustedIndex, newPaths.length));
    newPaths.splice(finalIndex, 0, path);
    splitTabPaths = newPaths;
  }

  function splitTabToRight(path: string, sourceWindow?: string) {
    if (!path) return;
    if (sourceWindow && sourceWindow !== currentWindowLabel) {
      if (isTauriEnvironment()) {
        emit("synapse:tab-moved-away", {
          path,
          sourceWindow,
          targetWindow: currentWindowLabel,
        });
      }
    }

    if (openTabPaths.includes(path)) {
      openTabPaths = openTabPaths.filter((p) => p !== path);
      if (openTabPaths.length === 0) {
        handleNewEmptyTab();
      } else if (activeTabPath === path) {
        activeTabPath = openTabPaths[0];
      }
    }

    if (!splitTabPaths.includes(path)) {
      splitTabPaths = [...splitTabPaths, path];
    }
    activeSplitTabPath = path;

    if (!isSyntheticTab(path)) {
      ensureContentLoaded(path);
      const vItem = vaultItemStore.get(path);
      const isLocked = lockedFiles.has(path);
      const isDrawing = isDrawingTab(path, openedNotes[path]?.content);
      const existingMode = openedNotes[path]?.viewMode;
      const isAlreadyLoaded = openedNotes[path]?.isLoaded === true;
      const hasExplicitEditSession = isAlreadyLoaded && (existingMode === 'live' || existingMode === 'source');
      const saved = rememberedMode(path, vItem?.view_mode);
      const validMemoryMode = saved && ['live', 'source', 'reading'].includes(saved) ? (saved as MarkdownViewMode) : undefined;
      const mode: MarkdownViewMode = (isLocked || isDrawing)
        ? (hasExplicitEditSession ? (existingMode as MarkdownViewMode) : "reading")
        : (existingMode || validMemoryMode || "reading");
      splitMarkdownViewMode = mode;
      isSplitEditing = mode !== "reading";
    }

    activeFocusedPane = 'right';
  }

  function handleSplitView(targetPath?: string) {
    if (isSplit) {
      // Si ya está dividido, fusionar pestañas del panel derecho al izquierdo y cerrar división
      for (const p of splitTabPaths) {
        if (!openTabPaths.includes(p)) {
          openTabPaths = [...openTabPaths, p];
        }
      }
      splitTabPaths = [];
      activeSplitTabPath = null;
      activeFocusedPane = 'left';
      return;
    }

    const pathToSplit = targetPath || activeTabPath;
    if (!pathToSplit) return;

    if (openTabPaths.length > 1) {
      splitTabToRight(pathToSplit);
    } else {
      splitTabPaths = [pathToSplit];
      activeSplitTabPath = pathToSplit;
      activeFocusedPane = 'right';
      if (!isSyntheticTab(pathToSplit)) {
        ensureContentLoaded(pathToSplit);
      }
    }
  }

  /**
   * Duplica la pestaña en el otro panel (lo crea si no hay vista dividida): el mismo archivo queda
   * abierto a la vez en los dos lados, sin quitarlo de donde estaba.
   */
  /** Abre otra pestaña con lo mismo, junto a la original y en el mismo panel; cada una tiene su
   *  propia vista (modo del diff, zoom, desplazamiento…). */
  /** Desde el explorador: otra pestaña del archivo ya abierto, en lectura, en el panel enfocado. */
  function openReadOnlyCopy(path: string) {
    const pane = activeFocusedPane === 'right' && isSplit && splitTabPaths.includes(path) ? 'right' : openTabPaths.includes(path) ? 'left' : 'right';
    duplicateTab(path, pane);
  }

  function duplicateTab(path: string, pane: 'left' | 'right') {
    if (!path) return;
    const tabs = pane === 'left' ? openTabPaths : splitTabPaths;
    const copy = newTabCopyId(path, tabs);
    const at = tabs.indexOf(path);
    const next = [...tabs];
    next.splice(at === -1 ? next.length : at + 1, 0, copy);
    // La copia empieza en lectura con su propio modo (los dibujos solo se editan en una pestaña)
    copyModes.set(copy, 'reading');
    if (pane === 'left') {
      openTabPaths = next;
      activeTabPath = copy;
      activeFocusedPane = 'left';
      markdownViewMode = 'reading';
      isEditing = false;
    } else {
      splitTabPaths = next;
      activeSplitTabPath = copy;
      activeFocusedPane = 'right';
      splitMarkdownViewMode = 'reading';
      isSplitEditing = false;
    }
    const base = baseTabPath(path);
    if (!isSyntheticTab(base)) ensureContentLoaded(base);
  }

  function receiveTabFromSplitOrWindow(path: string, isTargetRight: boolean, targetIndex?: number, sourceWindow?: string) {
    if (isTargetRight) {
      if (openTabPaths.includes(path)) {
        openTabPaths = openTabPaths.filter((p) => p !== path);
        if (openTabPaths.length === 0) {
          handleNewEmptyTab();
        } else if (activeTabPath === path) {
          activeTabPath = openTabPaths[0];
        }
      }
      if (!splitTabPaths.includes(path)) {
        const newPaths = [...splitTabPaths];
        const insertAt = targetIndex !== undefined ? Math.min(targetIndex, newPaths.length) : newPaths.length;
        newPaths.splice(insertAt, 0, path);
        splitTabPaths = newPaths;
      }
      selectSplitTab(path);
    } else {
      if (splitTabPaths.includes(path)) {
        splitTabPaths = splitTabPaths.filter((p) => p !== path);
        if (splitTabPaths.length === 0) {
          activeSplitTabPath = null;
        } else if (activeSplitTabPath === path) {
          activeSplitTabPath = splitTabPaths[0];
        }
      }
      if (!openTabPaths.includes(path)) {
        const newPaths = [...openTabPaths];
        const insertAt = targetIndex !== undefined ? Math.min(targetIndex, newPaths.length) : newPaths.length;
        newPaths.splice(insertAt, 0, path);
        openTabPaths = newPaths;
      }
      selectTab(path);
    }

    if (isTauriEnvironment() && sourceWindow && sourceWindow !== currentWindowLabel) {
      emit("synapse:tab-moved-away", {
        path,
        sourceWindow,
        targetWindow: currentWindowLabel,
      });
    }
  }

  function handleSelectTabFromExplorer(path: string, viewerPreference?: ExcalidrawViewerType) {
    // Si la imagen está abierta en draw.io, solo se va a esa pestaña (sin cerrar ni redibujar el editor)
    // El explorador suelto se oculta al abrir un archivo, para dejar ver el editor
    dismissFloatingExplorer();
    if (activeFocusedPane === 'right' && isSplit) {
      selectSplitTab(path, viewerPreference);
    } else {
      selectTab(path, viewerPreference);
    }
  }

  function handleChangeSplitMarkdownView(newMode: MarkdownViewMode) {
    splitMarkdownViewMode = newMode;
    isSplitEditing = newMode !== "reading";
    if (activeSplitTabPath && (!isSyntheticTab(activeSplitTabPath) || isTabCopy(activeSplitTabPath))) {
      storeModeOfTab(activeSplitTabPath, newMode);
    }
    tick().then(() => {
      requestAnimationFrame(() => {
        if (activeSplitTabPath) markdownViewers[activeSplitTabPath]?.focus();
      });
    });
  }

  function toggleSplitViewMode() {
    const tab = activeSplitTabPath;
    if (!tab || (isSyntheticTab(tab) && !isTabCopy(tab) && !isEditableDiffTab(tab))) return;
    if (isEditableDiffTab(tab)) {
      if (diffEditTabs.has(tab)) diffEditTabs.delete(tab);
      else diffEditTabs.add(tab);
      return;
    }
    // Dibujos: una sola pestaña edita a la vez; si ya hay otra, se va a ella
    if (!tabIsEditing(tab)) {
      const editor = otherEditorTab(tab);
      if (editor) {
        focusTab(editor);
        return;
      }
    }
    const file = baseTabPath(tab);
    if (isDrawioImage(file)) {
      if (drawioPngTabs.has(tab)) closeDrawioEditor(tab);
      else drawioPngTabs.add(tab);
      return;
    }

    if (isMarkdownFile(file) && !isDrawingTab(file, openedNotes[file]?.content)) {
      if (!isSplitEditing) {
        handleChangeSplitMarkdownView(splitMarkdownViewMode === "reading" ? "live" : splitMarkdownViewMode);
      } else {
        handleChangeSplitMarkdownView("reading");
      }
    } else {
      const nextEditing = !isSplitEditing;
      isSplitEditing = nextEditing;
      const nextMode: MarkdownViewMode = nextEditing ? "live" : "reading";
      splitMarkdownViewMode = nextMode;
      storeModeOfTab(tab, nextMode);
    }
  }

  function handleSplitResizeStart(e: PointerEvent) {
    layoutState.handleSplitResizeStart(e);
  }

  function handleEditorDragOver(e: DragEvent) {
    const isSynapseTab =
      e.dataTransfer?.types.includes('application/x-synapse-tab') ||
      e.dataTransfer?.types.includes('text/plain');
    if (!isSynapseTab) return;

    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }

    if (!editorContainerRef) return;
    const rect = editorContainerRef.getBoundingClientRect();
    const isRightZone = e.clientX > (rect.left + rect.width * 0.5);
    isDragOverSplitRight = isRightZone;
  }

  function handleEditorDragLeave(e: DragEvent) {
    if (e.currentTarget === e.target || !editorContainerRef?.contains(e.relatedTarget as Node)) {
      isDragOverSplitRight = false;
    }
  }

  function handleEditorDrop(e: DragEvent) {
    const wasOverSplit = isDragOverSplitRight;
    isDragOverSplitRight = false;

    const data = parseTabDragData(e);
    if (!data?.path) return;

    e.preventDefault();
    e.stopPropagation();

    if (wasOverSplit && !isSplit) {
      splitTabToRight(data.path, data.windowLabel);
    } else if (data.windowLabel !== currentWindowLabel) {
      receiveTabFromOtherWindow(data.path, openTabPaths.length, data.windowLabel);
    }
  }

  function handlePaneDragOver(e: DragEvent, _pane: 'left' | 'right') {
    const isSynapseTab =
      e.dataTransfer?.types.includes('application/x-synapse-tab') ||
      e.dataTransfer?.types.includes('text/plain');
    if (!isSynapseTab) return;

    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'move';
    }
  }

  function handlePaneDrop(e: DragEvent, targetPane: 'left' | 'right') {
    const data = parseTabDragData(e);
    if (!data?.path) return;

    e.preventDefault();
    e.stopPropagation();

    receiveTabFromSplitOrWindow(data.path, targetPane === 'right', undefined, data.windowLabel);
  }

  let currentFocusedTabPath = $derived(
    activeFocusedPane === 'right' && isSplit && activeSplitTabPath
      ? activeSplitTabPath
      : activeTabPath
  );

  let activeNote = $derived(
    activeTabPath ? openedNotes[activeTabPath] : undefined
  );

  let focusedNote = $derived(
    currentFocusedTabPath ? openedNotes[currentFocusedTabPath] : undefined
  );

  let excalidrawViewers = $state<Record<string, any>>({});
  let pdfViewers = $state<Record<string, any>>({});
  let markdownViewers = $state<Record<string, any>>({});
  let codeEditors = $state<Record<string, any>>({});
  /** Visores de Word y de hojas de cálculo abiertos, para Ctrl+F. */
  let diagramViewers = $state<Record<string, { triggerSearch: () => boolean } | null>>({});
  let officeViewers = $state<Record<string, { triggerSearch: () => void } | null>>({});
  let recentSaveTimestamps: Record<string, number> = {};

  let currentVaultItem = $derived(
    activeTabPath && !isSyntheticTab(activeTabPath)
      ? vaultItemStore.get(activeTabPath) || {
          id: "0",
          title: activeNote?.title || activeTabPath.split("/").pop() || activeTabPath,
          relative_path: activeTabPath,
          abs_path: activeNote?.abs_path,
        }
      : { id: "0", title: "", relative_path: "", abs_path: undefined }
  );

  let currentActiveNonGraphPath = $derived(
    activeTabPath && !isSyntheticTab(activeTabPath)
      ? activeTabPath
      : (activeSplitTabPath && !isSyntheticTab(activeSplitTabPath)
          ? activeSplitTabPath
          : lastActiveDocumentPath)
  );

  let currentSplitVaultItem = $derived(
    activeSplitTabPath && !isSyntheticTab(activeSplitTabPath)
      ? vaultItemStore.get(activeSplitTabPath) || {
          id: "0",
          title: openedNotes[activeSplitTabPath]?.title || activeSplitTabPath.split("/").pop() || activeSplitTabPath,
          relative_path: activeSplitTabPath,
          abs_path: openedNotes[activeSplitTabPath]?.abs_path,
        }
      : { id: "0", title: "", relative_path: "", abs_path: undefined }
  );

  let currentFocusedVaultItem = $derived(
    activeFocusedPane === 'right' && isSplit ? currentSplitVaultItem : currentVaultItem
  );

  let activeContent = $derived(
    activeNote ? activeNote.content : ""
  );

  let focusedContent = $derived(
    focusedNote ? focusedNote.content : ""
  );

  let currentEncoding = $derived(
    focusedNote ? focusedNote.encoding : "---"
  );

  let isMarkdownTab = $derived(
    Boolean(
      currentFocusedTabPath &&
      !isSyntheticTab(currentFocusedTabPath) &&
      !isDrawingTab(currentFocusedTabPath, focusedContent) &&
      (
        isMarkdownFile(currentFocusedTabPath) ||
        (currentFocusedVaultItem.relative_path && isMarkdownFile(currentFocusedVaultItem.relative_path))
      )
    )
  );

  let isEditingCodeMirror = $derived.by(() => {
    if (!currentFocusedTabPath || isSyntheticTab(currentFocusedTabPath)) return false;
    const isRightFocused = activeFocusedPane === 'right' && isSplit && Boolean(activeSplitTabPath);
    const focusedEditing = isRightFocused ? isSplitEditing : isEditing;
    if (!focusedEditing) return false;
    if (isMarkdownTab) {
      const focusedViewMode = isRightFocused ? splitMarkdownViewMode : markdownViewMode;
      return focusedViewMode !== 'reading';
    }
    const tabFile = baseTabPath(currentFocusedTabPath);
    return isCodeFile(tabFile) || isDiagramFile(tabFile);
  });

  let isMarkdownSplitTab = $derived(
    Boolean(
      activeSplitTabPath &&
      !isSyntheticTab(activeSplitTabPath) &&
      !isDrawingTab(activeSplitTabPath, openedNotes[activeSplitTabPath]?.content) &&
      (
        isMarkdownFile(activeSplitTabPath) ||
        (currentSplitVaultItem.relative_path && isMarkdownFile(currentSplitVaultItem.relative_path))
      )
    )
  );

  // Una copia de pestaña (`copy:n:…`) cuenta como su archivo
  let activeFile = $derived(activeTabPath ? baseTabPath(activeTabPath) : null);
  // Repositorio del archivo activo (el más cercano que lo contiene) y su rama
  let activeGitRepo = $derived(repoOf(activeFile, gitRepos));
  let gitBranch = $derived(gitRepos.find((r) => r.path === activeGitRepo)?.branch ?? null);
  let activeSplitFile = $derived(activeSplitTabPath ? baseTabPath(activeSplitTabPath) : null);

  let hasActiveContent = $derived(
    Boolean(
      activeTabPath &&
      activeFile &&
      !isSyntheticTab(activeFile) &&
      openTabPaths.includes(activeTabPath) &&
      !isImageFile(activeFile) &&
      !isPdfFile(activeFile) &&
      !isExcelFile(activeFile) &&
      !isDocxFile(activeFile) &&
      !isSelfReloading(activeFile) &&
      !isPluginFile(activeFile) &&
      openedNotes[activeFile] &&
      !openedNotes[activeFile].isLoading
    )
  );

  let hasActiveSplitContent = $derived(
    Boolean(
      activeSplitTabPath &&
      activeSplitFile &&
      !isSyntheticTab(activeSplitFile) &&
      splitTabPaths.includes(activeSplitTabPath) &&
      !isImageFile(activeSplitFile) &&
      !isPdfFile(activeSplitFile) &&
      !isExcelFile(activeSplitFile) &&
      !isDocxFile(activeSplitFile) &&
      !isSelfReloading(activeSplitFile) &&
      !isPluginFile(activeSplitFile) &&
      openedNotes[activeSplitFile] &&
      !openedNotes[activeSplitFile]?.isLoading
    )
  );

  function tabInfo(path: string): TabInfoItem {
    // Copia de otra pestaña: lo mismo que la original, con su propio id
    if (isTabCopy(path)) return { ...tabInfo(baseTabPath(path)), path };
    if (path.startsWith(AGENT_IMAGE_TAB_PREFIX)) {
      return { path, title: t('tabs.agentImageTab', { name: agentImages.get(path)?.name ?? t('tabs.imageFallback') }), abs_path: undefined, isDirty: false, kind: 'agent' as const };
    }
    if (isSyntheticTab(path)) {
      return {
        path,
        title: getTabDisplayTitle(path, t('tabs.defaultTitle')),
        abs_path: undefined,
        isDirty: false,
      };
    }
    const vaultItem = vaultItemStore.get(path);
    const isDirty = isTabDirty(path);
    const isLocked = lockedFiles.has(path);
    const note = openedNotes[path];
    const isDrawing = isDrawingTab(path, note?.content);
    const fileName = path.split('/').pop() || path;
    const displayTitle = cleanTabTitle(fileName, path);
    // Un index.md (índice OKF de una carpeta) se nombra como su carpeta, con icono de carpeta
    const isFolderIndex = /(^|\/)index\.md$/i.test(path);
    const folderName = isFolderIndex
      ? (path.includes('/') ? path.slice(0, path.lastIndexOf('/')).split('/').pop() : appSettings.lastOpenedFolder?.split(/[\\/]/).filter(Boolean).pop()) || 'index.md'
      : '';
    return {
      path,
      abs_path: note?.abs_path || vaultItem?.abs_path,
      title: isFolderIndex ? folderName : displayTitle,
      isDirty,
      isLocked,
      kind: isFolderIndex ? ('folder' as const) : isDrawing ? ('excalidraw' as const) : undefined,
    };
  }
  type TabInfoItem = {
    path: string;
    title: string;
    abs_path: string | undefined;
    isDirty: boolean;
    isLocked?: boolean;
    kind?: 'excalidraw' | 'agent' | 'folder';
  };

  let tabsInfo = $derived(openTabPaths.map(tabInfo));
  let rightTabsInfo = $derived(splitTabPaths.map(tabInfo));

  // Selección activa actual
  let currentSelection = $derived<SelectionInfo>(
    (currentFocusedTabPath && tabSelections[currentFocusedTabPath])
      ? tabSelections[currentFocusedTabPath]
      : defaultSelection
  );

  // Contadores calculados reactivamente sobre todo el documento (omite dibujos/diagramas para no penalizar CPU)
  let isCurrentFocusedDrawing = $derived(isDrawingTab(currentFocusedTabPath, focusedContent));
  let docWordCount = $derived(
    isCurrentFocusedDrawing
      ? 0
      : (focusedContent && focusedContent.trim()
          ? focusedContent.trim().split(/\s+/).length
          : 0)
  );
  let docCharCount = $derived(
    isCurrentFocusedDrawing
      ? 0
      : (focusedContent ? focusedContent.length : 0)
  );

  // Dos comportamientos:
  // 1) Si no hay selección: cuenta sobre todo el documento y posición del cursor (Lín, Col)
  // 2) Si hay texto seleccionado: cuenta palabras, caracteres, líneas y columnas sobre la selección
  let displayWordCount = $derived(
    currentSelection.hasSelection ? currentSelection.selectedWords : docWordCount
  );
  let displayCharCount = $derived(
    currentSelection.hasSelection ? currentSelection.selectedChars : docCharCount
  );
  let displayLine = $derived(
    currentSelection.hasSelection ? currentSelection.selectedLines : currentSelection.cursorLine
  );
  let displayCol = $derived(
    currentSelection.hasSelection ? currentSelection.selectedCols : currentSelection.cursorCol
  );

  let editorContainerRef = $state<HTMLDivElement | null>(null);

  // Asegurar que activeTabPath sea siempre una pestaña válida si hay pestañas abiertas
  $effect(() => {
    const paths = openTabPaths;
    const currentActive = activeTabPath;
    if (paths.length > 0 && (!currentActive || !paths.includes(currentActive))) {
      untrack(() => {
        selectTab(paths[0]);
      });
    }
  });

  $effect(() => {
    const paths = splitTabPaths;
    const currentSplitActive = activeSplitTabPath;
    if (paths.length > 0 && (!currentSplitActive || !paths.includes(currentSplitActive))) {
      untrack(() => {
        selectSplitTab(paths[0]);
      });
    }
  });

  // Volver al inicio del documento y asegurar carga al cambiar de pestaña
  $effect(() => {
    const path = activeTabPath;
    if (path && !isSyntheticTab(path)) {
      untrack(() => {
        ensureContentLoaded(path);
      });
    }
    tick().then(() => {
      if (editorContainerRef) editorContainerRef.scrollTop = 0;
    });
  });

  /** Por encima de estos cambios a la vez sale más a cuenta recargar la lista entera. */
  const MAX_FS_DELTA = 200;

  /** Aplica a la lista y al explorador solo lo que cambió otro programa. */
  async function applyFsChanges(changed: string[], gone: string[]) {
    if (vaultItemStore.count > 0 && changed.length + gone.length <= MAX_FS_DELTA) {
      try {
        const entries = changed.length ? await vaultApi.getVaultEntries(changed) : [];
        const found = new Set(entries.map((e) => e.relative_path));
        vaultItemStore.apply(
          // El id por posición de `toVaultItem` se repetiría con el de otro elemento
          entries.map((e) => ({ ...toVaultItem(e, 0), id: e.relative_path })),
          [...gone, ...changed.filter((p) => !found.has(p))],
        );
        await refreshGitStatus();
        await vaultExplorerRef?.refreshChanged?.(changed, gone);
        return;
      } catch (e) {
        console.warn('Error al aplicar los cambios externos; se recarga la lista:', e);
      }
    }
    await fetchNotesFromBackend(); // ya refresca Git
    await vaultExplorerRef?.refreshTree?.();
  }

  let appearanceVault: string | null = null;
  async function fetchNotesFromBackend() {
    try {
      const activePath = await vaultApi.getActiveVaultPath();
      if (!activePath) {
        vaultItemStore.clear();
        isConnectedToRust = vaultRepository.isConnected();
        if (openTabPaths.length === 0) {
          handleNewEmptyTab();
        }
        return;
      }

      appSettings.setLastOpenedFolder(activePath);
      // Fragmentos CSS y tema de la bóveda: solo al cambiar de bóveda, no en cada refresco
      if (appearanceVault !== activePath) {
        appearanceVault = activePath;
        appearance.load().catch((err) => console.warn('No se pudo cargar la apariencia de la bóveda:', err));
      }
      const notes = await vaultRepository.getNotes();
      isConnectedToRust = vaultRepository.isConnected();
      ensureSynapseAppLoaded();
      await refreshGitStatus();
      refreshMcpStatus();

      if (notes && Array.isArray(notes) && notes.length > 0) {
        vaultItemStore.set(notes.map(toVaultItem));

        if (recentFiles.length === 0) {
          const loadedRecent = await vaultRepository.getRecentNotes(15);
          if (loadedRecent && loadedRecent.length > 0) {
            recentFiles = loadedRecent;
          }
        }

        if (openTabPaths.length === 0) {
          await restoreSidebarWidth();
          const restored = await restoreOpenTabsState();
          // Mientras se restauraban, el usuario pudo abrir ya un archivo: no taparlo
          if (!restored && openTabPaths.length === 0) {
            handleNewEmptyTab();
          }
          await refreshGitStatus();
        }
      } else {
        vaultItemStore.clear();
        if (openTabPaths.length === 0) {
          handleNewEmptyTab();
        }
      }
    } catch (e) {
      console.warn("Error al cargar lista de archivos de la bóveda:", e);
      isConnectedToRust = false;
      vaultItemStore.clear();
      if (openTabPaths.length === 0) {
        handleNewEmptyTab();
      }
    }
  }

  async function handleDeleteItem(relativePath: string, isFolder: boolean) {
    try {
      await vaultRepository.deleteItem(relativePath);

      // Cerrar las pestañas abiertas que correspondan al archivo o estén dentro de la carpeta eliminada
      const tabsToClose = openTabPaths.filter((path) => {
        if (isFolder) {
          return path === relativePath || path.startsWith(`${relativePath}/`);
        }
        return path === relativePath;
      });

      for (const path of tabsToClose) {
        closeTab(path);
      }
      removeTabFromHistory(relativePath);
      delete lastClosedTabIndex[relativePath];
      delete tabSelections[relativePath];

      if (unsavedChanges.lockedFiles.has(relativePath)) {
        const next = new Set(unsavedChanges.lockedFiles);
        next.delete(relativePath);
        unsavedChanges.setLockedFiles(Array.from(next));
        if (!isStandaloneMode) {
          vaultRepository.saveVaultUiState(undefined, undefined, undefined, undefined, Array.from(next));
        }
      }

      // Actualizar la lista de archivos de la bóveda y el estado de Git
      await fetchNotesFromBackend();
    } catch (e) {
      console.error("Error al eliminar elemento de la bóveda:", e);
      throw e;
    }
  }

  async function handleDeleteItems(items: Array<{ relativePath: string; isFolder: boolean }>) {
    try {
      for (const item of items) {
        await vaultRepository.deleteItem(item.relativePath);

        const tabsToClose = openTabPaths.filter((path) => {
          if (item.isFolder) {
            return path === item.relativePath || path.startsWith(`${item.relativePath}/`);
          }
          return path === item.relativePath;
        });

        for (const path of tabsToClose) {
          closeTab(path);
        }
        removeTabFromHistory(item.relativePath);
        delete lastClosedTabIndex[item.relativePath];
        delete tabSelections[item.relativePath];
      }

      let changedLocks = false;
      const nextLocks = new Set(unsavedChanges.lockedFiles);
      for (const item of items) {
        if (nextLocks.has(item.relativePath)) {
          nextLocks.delete(item.relativePath);
          changedLocks = true;
        }
      }
      if (changedLocks) {
        unsavedChanges.setLockedFiles(Array.from(nextLocks));
        if (!isStandaloneMode) {
          vaultRepository.saveVaultUiState(undefined, undefined, undefined, undefined, Array.from(nextLocks));
        }
      }

      await fetchNotesFromBackend();
    } catch (e) {
      console.error("Error al eliminar elementos de la bóveda:", e);
      throw e;
    }
  }

  interface RelocationEvent {
    phase: 'start' | 'done';
    source: string;
    vault: string | null | undefined;
    paths: string[];
    moves: { from: string; to: string }[];
  }

  // Rutas que ya no existen tras un renombrado: evita que un guardado tardío las recree en disco
  const renamedAwayPaths = new Set<string>();
  // Rutas que se están renombrando o moviendo: el vigilante las da por eliminadas antes de que la
  // pestaña pase a la ruta nueva, y no hay que cerrarla
  const relocatingPaths = new Set<string>();
  const isRelocating = (path: string) =>
    [...relocatingPaths].some((from) => {
      const pairs = relocationPairs(from, from);
      return pairs.some(([p]) => path === p || path.startsWith(`${p}/`));
    });

  /** Pide confirmación para tocar archivos protegidos (bloqueados): con cambios pendientes solo permite guardar y continuar, o cancelar. */
  async function confirmProtectedRelocation(paths: string[], action: 'rename' | 'move'): Promise<boolean> {
    const lockedInScope = Array.from(unsavedChanges.lockedFiles).filter((l) =>
      paths.some((p) => l === p || l.startsWith(`${p}/`))
    );
    if (lockedInScope.length === 0) return true;
    const dirtyLocked = lockedInScope.filter(isTabDirty);
    if (dirtyLocked.length === 0) {
      const name = paths.length === 1 ? `"${paths[0].split('/').pop()}"` : t('workspace.itemsCount', { count: paths.length });
      return window.confirm(
        t(action === 'rename' ? 'workspace.confirmProtectedRename' : 'workspace.confirmProtectedMove', { name })
      );
    }
    return new Promise<boolean>((resolve) => {
      pendingCloseAction = { type: 'rename', paths: dirtyLocked, resolve };
      unsavedDialogFiles = dirtyLocked;
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
    });
  }

  /**
   * Regla única al renombrar o mover desde la interfaz: las pestañas siguen abiertas y todas las
   * referencias (contenido abierto, historial, recientes, bloqueos) pasan a la ruta nueva.
   */
  async function relocateOpenPaths(relativePath: string, renamedPath: string): Promise<void> {
    const pairs = relocationPairs(relativePath, renamedPath);
    const remap = (path: string): string => relocatedPath(path, pairs);
    const oldName = relativePath.split('/').pop() || relativePath;
    const newBase = renamedPath.split('/').pop() || renamedPath;
    const stem = (n: string) => n.replace(/\.[^./]+$/, '');

    // Un guardado diferido hacia la ruta antigua ya no tiene sentido
    for (const path of Object.keys(pendingSaves)) if (remap(path) !== path) cancelPendingSave(path);
    // El modo Lectura/Edición de tableros y copias va con la pestaña
    for (const tab of new Set([...openTabPaths, ...splitTabPaths])) {
      const next = remap(tab);
      if (next === tab) continue;
      const copyMode = copyModes.get(tab);
      if (copyMode) {
        copyModes.set(next, copyMode);
        copyModes.delete(tab);
      }
      if (isBoardFile(tab)) {
        const vault = appSettings.lastOpenedFolder;
        saveVaultFlag(boardReadingKey(next), vault, loadVaultFlag(boardReadingKey(tab), vault, false));
      }
    }

    // Conservar abierta la pestaña y su contenido bajo la nueva ruta (todas las referencias)
    for (const oldPath of Object.keys(openedNotes)) {
      const newPath = remap(oldPath);
      if (newPath === oldPath) continue;
      const note = openedNotes[oldPath];
      note.relative_path = newPath;
      if (note.abs_path && note.abs_path.endsWith(oldPath)) {
        note.abs_path = note.abs_path.slice(0, note.abs_path.length - oldPath.length) + newPath;
      }
      if (newPath === renamedPath && (note.title === oldName || note.title === stem(oldName))) {
        note.title = note.title === oldName ? newBase : stem(newBase);
      }
      openedNotes[newPath] = note;
      delete openedNotes[oldPath];
      renamedAwayPaths.add(oldPath);
    }
    renamedAwayPaths.add(relativePath);
    // Si el nombre nuevo se había usado antes, vuelve a ser un archivo que se puede guardar
    for (const path of [renamedPath, ...Object.keys(openedNotes)]) renamedAwayPaths.delete(path);

    openTabPaths = openTabPaths.map(remap);
    splitTabPaths = splitTabPaths.map(remap);
    if (activeTabPath) activeTabPath = remap(activeTabPath);
    if (activeSplitTabPath) activeSplitTabPath = remap(activeSplitTabPath);

    for (const rec of [tabSelections, lastClosedTabIndex] as Record<string, any>[]) {
      for (const oldPath of Object.keys(rec)) {
        const newPath = remap(oldPath);
        if (newPath === oldPath) continue;
        rec[newPath] = rec[oldPath];
        delete rec[oldPath];
      }
    }
    tabHistory.remapPaths(remap);
    recentFiles = recentFiles.map(remap);

    if (Array.from(lockedFiles).some((l) => remap(l) !== l)) {
      const next = new Set(Array.from(lockedFiles).map(remap));
      unsavedChanges.setLockedFiles(Array.from(next));
      if (!isStandaloneMode) {
        vaultRepository.saveVaultUiState(undefined, undefined, undefined, undefined, Array.from(next));
      }
    }

    await fetchNotesFromBackend();
    persistTabsState();
    scheduleGitStatusRefresh();
  }

  /** Actualiza los enlaces de las notas que apuntaban a lo renombrado y recarga las abiertas. */
  async function updateLinks(moves: { from: string; to: string }[]): Promise<void> {
    if (isStandaloneMode || moves.length === 0) return;
    try {
      const updated = await vaultApi.updateLinks(
        moves.flatMap(({ from, to }) => relocationPairs(from, to)),
        Array.from(lockedFiles),
      );
      for (const path of updated) await reloadRewrittenNote(path);
      if (updated.length > 0) scheduleGitStatusRefresh();
    } catch (e) {
      console.error('No se pudieron actualizar los enlaces:', e);
      showWorkspaceToast(t('explorer.errors.links', { detail: e instanceof Error ? e.message : String(e) }));
    }
  }

  async function reloadRewrittenNote(path: string): Promise<void> {
    const note = openedNotes[path];
    if (!note || note.content !== note.savedContent) return;
    const data = await vaultRepository.readNote(path);
    if (!data) return;
    note.content = data.content ?? '';
    note.savedContent = note.content;
    if (isDrawingTab(path, note.content)) note.lastReloaded = Date.now();
  }

  /** Avisa a las demás ventanas de la misma bóveda para que sus pestañas sigan al archivo. */
  function announceRelocation(payload: Omit<RelocationEvent, 'source' | 'vault'>): void {
    if (!isTauriEnvironment()) return;
    void emit('synapse:paths-relocation', {
      ...payload,
      source: currentWindowLabel,
      vault: appSettings.lastOpenedFolder,
    } satisfies RelocationEvent);
  }

  async function handleRelocationEvent(event: RelocationEvent): Promise<void> {
    if (event.source === currentWindowLabel || event.vault !== appSettings.lastOpenedFolder) return;
    if (event.phase === 'start') {
      for (const path of event.paths) relocatingPaths.add(path);
      return;
    }
    for (const { from, to } of event.moves) await relocateOpenPaths(from, to);
    for (const path of event.paths) relocatingPaths.delete(path);
  }

  // Renombrar desde el menú de la pestaña: se activa la pestaña y su breadcrumb abre la edición
  let renameRequest = $state<{ path: string; n: number } | null>(null);
  function requestRenameTab(path: string, select: (p: string) => void) {
    select(path);
    renameRequest = { path, n: (renameRequest?.n ?? 0) + 1 };
  }

  function fullPathOf(path: string): string {
    const root = appSettings.lastOpenedFolder;
    return isStandaloneMode || !root ? path : `${root.replace(/[\\/]+$/, '')}/${path}`;
  }

  async function handleRenameItem(relativePath: string, newName: string): Promise<string> {
    if (!(await confirmProtectedRelocation([relativePath], 'rename'))) return relativePath;

    // Todo a disco antes: mueve el archivo y reescribe los enlaces de otras notas
    await flushAllModifiedTabs();
    const paths = [relativePath];
    let moves: { from: string; to: string }[] = [];
    relocatingPaths.add(relativePath);
    announceRelocation({ phase: 'start', paths, moves });
    try {
      const renamedPath = await vaultRepository.renameItem(relativePath, newName);
      if (renamedPath !== relativePath) {
        moves = [{ from: relativePath, to: renamedPath }];
        await relocateOpenPaths(relativePath, renamedPath);
        await updateLinks(moves);
      }
      return renamedPath;
    } finally {
      announceRelocation({ phase: 'done', paths, moves });
      relocatingPaths.delete(relativePath);
    }
  }

  /** Mueve elementos a otra carpeta conservando abiertas las pestañas afectadas. Devuelve los pares movidos. */
  async function handleMoveItems(paths: string[], destDir: string): Promise<{ from: string; to: string }[]> {
    if (paths.length === 0) return [];
    if (!(await confirmProtectedRelocation(paths, 'move'))) return [];

    await flushAllModifiedTabs();
    let moved: { from: string; to: string }[] = [];
    for (const path of paths) relocatingPaths.add(path);
    announceRelocation({ phase: 'start', paths, moves: moved });
    try {
      moved = await vaultApi.moveItems(paths, destDir);
      // Mover una carpeta y un hijo suyo a la vez: la ruta del hijo ya se trasladó con la carpeta
      for (const { from, to } of moved) {
        await relocateOpenPaths(from, to);
      }
      await updateLinks(moved);
      return moved;
    } finally {
      announceRelocation({ phase: 'done', paths, moves: moved });
      for (const path of paths) relocatingPaths.delete(path);
    }
  }

  let titleClickTimer: ReturnType<typeof setTimeout> | null = null;
  let titleRenaming = false;
  let editingTitleFor = $state<string | null>(null);

  async function handleTitleInputChange(vaultItem: VaultItem, newTitle: string, inputEl?: HTMLInputElement) {
    if (titleRenaming) return;
    const tabPath = vaultItem.relative_path;
    const fileName = tabPath.split(/[\\/]/).pop() || tabPath;
    const extMatch = fileName.match(/\.([a-zA-Z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : 'md';
    const currentStem = fileName.replace(/\.[a-zA-Z0-9]+$/, '');
    const cleanTitle = newTitle.trim();
    if (!cleanTitle || cleanTitle === currentStem) {
      if (inputEl) inputEl.value = currentStem;
      return;
    }

    // Si es un archivo Markdown en modo bóveda, renombrar el archivo en disco
    if (isMarkdownFile(tabPath) && !isStandaloneMode) {
      titleRenaming = true;
      try {
        const newFileName = `${cleanTitle}.${ext}`;
        const renamedPath = await handleRenameItem(tabPath, newFileName);
        if (renamedPath === tabPath) {
          if (inputEl) inputEl.value = currentStem;
          return;
        }
        showWorkspaceToast(t('workspace.fileRenamed', { name: cleanTitle }));
      } catch (err: unknown) {
        if (inputEl) inputEl.value = currentStem;
        const msg = err instanceof Error ? err.message : String(err);
        showWorkspaceToast(t('explorer.errors.rename', { detail: msg }));
      } finally {
        titleRenaming = false;
      }
      return;
    }

    if (openedNotes[tabPath]) {
      openedNotes[tabPath].title = cleanTitle;
    }
    vaultItem.title = cleanTitle;
    vaultItemStore.patch(tabPath, { title: cleanTitle });
    debouncedPersistVaultItemToRust(vaultItem);
  }

  // Carga únicamente de metadatos desde la bóveda (repositorio) al montar
  // El MCP pide diagramas como imagen (`render_diagram`); los dibuja la ventana principal.
  // También se atienden desde el arranque los pedidos de otras bóvedas, aunque no haya conversaciones.
  // Versión instalada: novedades la primera vez que se abre una versión nueva y búsqueda de
  // actualizaciones al iniciar (sin bloquear el arranque; se desactiva en Ajustes).
  let appVersion = $state<string>("");
  /** Notas de la versión nueva disponible (las publica la release en latest.json) */
  function updateNotesMarkdown(): string {
    const u = appUpdates.available;
    if (!u) return `# ${t('news.tab')}\n\n${t('news.nothingPending')}`;
    // La release ya trae «## versión»: se quita para no repetir el título
    const notes = ((i18n.locale === "es" ? u.notesEs : null) ?? u.notes ?? "").replace(/^##[^\n]*\n+/, "").trim();
    return `# ${t('news.titleVersion', { version: u.version })}\n\n${notes || t('news.noNotes')}\n`;
  }
  onMount(() => (isTauriEnvironment() ? listenNativeDrop() : undefined));

  onMount(() => {
    if (isDetachedWindow || !isTauriEnvironment()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void getVersion().then((version) => {
      appVersion = version;
      let lastSeen: string | null = null;
      let hadSettings = false;
      try {
        lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
        // «Ajustes sin versión vista» = actualización desde una versión que no la guardaba; solo
        // tiene sentido en builds publicadas (en desarrollo/e2e se recarga con ajustes a medias)
        hadSettings = hadStoredSettingsAtStartup && !import.meta.env.DEV && import.meta.env.VITE_SYNAPSE_E2E !== '1';
        localStorage.setItem(LAST_SEEN_VERSION_KEY, version);
      } catch {
        /* sin almacenamiento: no se abre nada */
      }
      const news = newsToOpenOnStartup(CHANGELOG_RAW[i18n.locale], version, lastSeen, hadSettings);
      if (news) selectTab(news.since ? `${NEWS_TAB}:${news.since}` : NEWS_TAB);
    });
    if (appSettings.autoCheckUpdates && !import.meta.env.DEV && import.meta.env.VITE_SYNAPSE_E2E !== '1') {
      timer = setTimeout(() => void appUpdates.check(true), 8000);
    }
    return () => clearTimeout(timer);
  });

  onMount(() => resetConfigDraft());

  onMount(() => {
    if (isDetachedWindow) return;
    void agentStore.startListening();
    const off = listenDiagramRenderRequests();
    return () => { off.then((f) => f()); };
  });

  onMount(() => {
    window.scrollTo(0, 0);

    // Cargar la configuración de tipos soportados a través de la entidad file-type
    loadSupportedFileTypes();

    systemApi.getStartupTarget().then(async (startupTarget) => {
      if (startupTarget?.type === 'standalone') {
        await openStandaloneFile(startupTarget.path);
        return;
      } else if (startupTarget?.type === 'vault') {
        try {
          await vaultApi.setActiveVaultPath(startupTarget.path);
          showWelcomeScreen = false;
          hasActiveWorkspaceLoaded = true;
          appSettings.setLastOpenedFolder(startupTarget.path);
          await fetchNotesFromBackend();
        } catch (err) {
          showWelcomeScreen = true;
          hasActiveWorkspaceLoaded = false;
          showWorkspaceToast(String(err).replace(/^VAULT_ALREADY_OPEN:\s*/, ''));
        }
        return;
      }

      systemApi.getDetachedWindowTab().then(async (detachedTab) => {
        if (detachedTab) {
          isDetachedWindow = true;
          showWelcomeScreen = false;
          hasActiveWorkspaceLoaded = true;
          openTabPaths = [detachedTab];
          activeTabPath = detachedTab;
          await restoreSidebarWidth();
          await fetchNotesFromBackend();
          ensureContentLoaded(detachedTab);
          return;
        }

        // Verificar si se abrió una ventana nueva con parámetro ?vault=...
        const urlParams = new URLSearchParams(window.location.search);
        const vaultQueryParam = urlParams.get('vault');
        if (vaultQueryParam) {
          try {
            await vaultApi.setActiveVaultPath(vaultQueryParam);
            showWelcomeScreen = false;
            hasActiveWorkspaceLoaded = true;
            appSettings.setLastOpenedFolder(vaultQueryParam);
            await fetchNotesFromBackend();
          } catch (err) {
            showWelcomeScreen = true;
            hasActiveWorkspaceLoaded = false;
            showWorkspaceToast(String(err).replace(/^VAULT_ALREADY_OPEN:\s*/, ''));
          }
          return;
        }

        const activePath = await vaultApi.getActiveVaultPath();
        if (!activePath) {
          if (openTabPaths.length === 0) {
            handleNewEmptyTab();
          }
          showWelcomeScreen = true;
          hasActiveWorkspaceLoaded = false;
        } else {
          showWelcomeScreen = false;
          hasActiveWorkspaceLoaded = true;
          await fetchNotesFromBackend();
        }
      });
    });

    let unlistenFsChange: (() => void) | undefined;
    let unlistenTabMoved: (() => void) | undefined;
    let unlistenRelocation: (() => void) | undefined;
    let unlistenCloseRequested: (() => void) | undefined;
    if (isTauriEnvironment()) {
      try {
        const appWindow = getCurrentWebviewWindow();
        currentWindowLabel = appWindow.label;

        // Interceptar el cierre de ventana para persistir cambios pendientes o advertir si hay archivos bloqueados sucios
        appWindow.onCloseRequested(async (event) => {
          const allTabs = Array.from(new Set([...openTabPaths, ...splitTabPaths]));
          const dirtyLocked = allTabs.filter((p) => lockedFiles.has(p) && isTabDirty(p));
          if (dirtyLocked.length > 0) {
            event.preventDefault();
            pendingCloseAction = { type: 'window-close', paths: allTabs };
            unsavedDialogFiles = dirtyLocked;
            unsavedDialogIsWindowClose = true;
            unsavedDialogOpen = true;
            return;
          }
          await flushAllModifiedTabs();

          // Si la ventana que se está cerrando es la ventana principal, cerrar también todas las ventanas secundarias desacopladas
          if (appWindow.label === 'main') {
            try {
              const allWindows = await getAllWebviewWindows();
              for (const win of allWindows) {
                if (win.label !== 'main') {
                  try {
                    await win.destroy();
                  } catch {}
                }
              }
            } catch (err) {
              console.warn('Error cerrando ventanas secundarias:', err);
            }
          }
        }).then((unsub) => {
          unlistenCloseRequested = unsub;
        }).catch((e) => {
          console.warn('Error al registrar onCloseRequested:', e);
        });
      } catch {}

      listen<{ path: string; sourceWindow: string; targetWindow: string }>(
        "synapse:tab-moved-away",
        (event) => {
          if (event.payload.sourceWindow === currentWindowLabel) {
            closeTab(event.payload.path);
          }
        }
      ).then((unsub) => {
        unlistenTabMoved = unsub;
      });

      listen<RelocationEvent>('synapse:paths-relocation', (event) => handleRelocationEvent(event.payload)).then(
        (unsub) => {
          unlistenRelocation = unsub;
        },
      );

      let fsChangeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
      // Rutas cambiadas por fuera que esperan al debounce
      const pendingChanged = new Set<string>();
      const pendingDeleted = new Set<string>();
      const cleanPath = (p: string) => p.replace(/^\.\//, '').replace(/\\/g, '/');
      listen<VaultFsChangeEvent>("vault:files-changed", async (event) => {
        const { paths, deleted, untracked, untracked_deleted: untrackedDeleted } = event.payload;

        // 0. Lo que no está en el índice (archivos no soportados, carpetas) solo afecta al árbol y a Git
        if (untracked.length > 0 || untrackedDeleted.length > 0) {
          void vaultExplorerRef?.refreshChanged?.(untracked, untrackedDeleted).then((changed: boolean) => {
            if (changed) void refreshGitStatus();
          });
        }
        if (paths.length === 0 && deleted.length === 0) return;

        // 1. Recargar pestañas abiertas que hayan sido modificadas externamente si están limpias
        for (const changedPath of paths) {
          const cleanChanged = changedPath.replace(/^\.\//, '').replace(/\\/g, '/');
          const allOpen = Array.from(new Set([...openTabPaths, ...splitTabPaths]));
          // Las copias (`copy:<n>:<ruta>`) cuentan como su archivo: comparten `openedNotes[<ruta>]`
          const matchedTab = allOpen.find((p) => baseTabPath(p).replace(/^\.\//, '').replace(/\\/g, '/') === cleanChanged);
          const matchedOpenPath = matchedTab ? baseTabPath(matchedTab) : undefined;

          if (matchedOpenPath) {
            // Ignorar eventos generados por nuestro propio guardado reciente (evita bucles reactivos y re-renders)
            const lastSave = recentSaveTimestamps[matchedOpenPath] || recentSaveTimestamps[changedPath] || 0;
            if (Date.now() - lastSave < 2500) {
              continue;
            }
            // Imagen abierta en el editor de draw.io: él tiene la versión al día (y su guardado
            // reescribe el archivo); recargarla volvería a montar el editor y lo redibujaría
            if ([...drawioPngTabs].some((t) => baseTabPath(t) === matchedOpenPath)) {
              continue;
            }

            // Si es un dibujo abierto y el usuario está editando activamente, no sobreescribir con datos de disco
            if (isDrawingTab(matchedOpenPath, openedNotes[matchedOpenPath]?.content)) {
              const isCurrentlyEditing = (matchedOpenPath === activeTabPath && isEditing) || (matchedOpenPath === activeSplitTabPath && isSplitEditing);
              if (isCurrentlyEditing) {
                continue;
              }
            }

            // El visor del plugin se actualiza solo (escucha los cambios de la bóveda)
            if (isPluginFile(matchedOpenPath)) continue;

            const note = openedNotes[matchedOpenPath];
            const isClean = !note || note.content === note.savedContent;
            if (isClean) {
              try {
                if (isPdfFile(matchedOpenPath)) {
                  openedNotes[matchedOpenPath] = {
                    ...openedNotes[matchedOpenPath],
                    lastReloaded: Date.now(),
                  };
                  if (pdfViewers[matchedOpenPath]?.reload) {
                    pdfViewers[matchedOpenPath].reload();
                  }
                } else if (isStaticBinary(matchedOpenPath)) {
                  openedNotes[matchedOpenPath] = {
                    ...openedNotes[matchedOpenPath],
                    lastReloaded: Date.now(),
                  };
                } else {
                  let noteData = await vaultRepository.readNote(matchedOpenPath);
                  // Si un proceso externo truncó el archivo antes de reescribirlo, reintentar tras un breve respiro
                  if (noteData && !(noteData.content ?? "") && (openedNotes[matchedOpenPath]?.savedContent ?? "")) {
                    await new Promise((r) => setTimeout(r, 120));
                    noteData = await vaultRepository.readNote(matchedOpenPath);
                  }
                  if (noteData && (noteData.content ?? "") !== (openedNotes[matchedOpenPath]?.savedContent ?? null)) {
                    const currentMode = openedNotes[matchedOpenPath]?.viewMode || "reading";
                    // Los editores de texto aplican el contenido nuevo sin recrearse (conservan el
                    // cursor); los dibujos sí se vuelven a montar para leer la escena nueva.
                    const remount = isDrawingTab(matchedOpenPath, noteData.content ?? "");
                    openedNotes[matchedOpenPath] = {
                      relative_path: matchedOpenPath,
                      abs_path: noteData.abs_path,
                      title: noteData.title || matchedOpenPath,
                      content: noteData.content ?? "",
                      savedContent: noteData.content ?? "",
                      encoding: noteData.encoding || "---",
                      isLoading: false,
                      isLoaded: true,
                      viewMode: currentMode,
                      lastReloaded: remount ? Date.now() : openedNotes[matchedOpenPath]?.lastReloaded,
                    };
                  }
                }
              } catch (e) {
                console.warn(`Error al recargar archivo modificado externamente: ${matchedOpenPath}`, e);
              }
            }
          }
        }

        // 2. Si se eliminaron archivos que están abiertos
        for (const delPath of deleted) {
          const affectedTabs = openTabPaths.filter((p) => p === delPath || p.startsWith(`${delPath}/`));
          for (const tabPath of affectedTabs) {
            const note = openedNotes[tabPath];
            if (!isRelocating(tabPath) && (!note || note.content === note.savedContent)) {
              closeTab(tabPath);
            }
          }
        }

        // 3. Refrescar notas, estado de Git y árbol del explorador con debounce para no bloquear la UI en ráfagas.
        // Si TODOS los archivos modificados provienen de un guardado propio reciente dentro de la ventana de gracia
        // y no hay archivos eliminados, no es necesario recargar todas las notas ni reconstruir el árbol del explorador.
        const watcherGraceMs = DEFAULT_APP_CONFIG.editor?.fs_watcher_recent_save_grace_ms ?? 3000;
        const allPathsSelfSaved = paths.length > 0 && paths.every((p) => {
          const clean = p.replace(/^\.\//, '').replace(/\\/g, '/');
          const lastSave = recentSaveTimestamps[clean] || recentSaveTimestamps[p] || 0;
          return Date.now() - lastSave < watcherGraceMs;
        });

        if (allPathsSelfSaved && deleted.length === 0) {
          // Con cambios externos pendientes no se toca su temporizador, que ya refresca Git
          if (pendingChanged.size > 0 || pendingDeleted.size > 0) return;
          // Solo refrescar Git con debounce para actualizar indicadores de diff sin trabar el canvas
          if (fsChangeDebounceTimer) {
            clearTimeout(fsChangeDebounceTimer);
          }
          fsChangeDebounceTimer = setTimeout(async () => {
            await refreshGitStatus();
          }, 600);
          return;
        }

        for (const p of paths.map(cleanPath)) {
          pendingChanged.add(p);
          pendingDeleted.delete(p);
        }
        for (const p of deleted.map(cleanPath)) {
          pendingDeleted.add(p);
          pendingChanged.delete(p);
        }
        if (fsChangeDebounceTimer) {
          clearTimeout(fsChangeDebounceTimer);
        }
        fsChangeDebounceTimer = setTimeout(async () => {
          const changed = [...pendingChanged];
          const gone = [...pendingDeleted];
          pendingChanged.clear();
          pendingDeleted.clear();
          await applyFsChanges(changed, gone);
        }, 350);
      }).then((unsub) => {
        unlistenFsChange = unsub;
      }).catch((e) => {
        console.warn('Error escuchando cambios de sistema de archivos:', e);
      });
    }

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if ((window as { __e2eForceUnload?: boolean }).__e2eForceUnload) return;
      const allTabs = Array.from(new Set([...openTabPaths, ...splitTabPaths]));
      const dirtyLocked = allTabs.filter((p) => lockedFiles.has(p) && isTabDirty(p));
      if (dirtyLocked.length > 0) {
        e.preventDefault();
        e.returnValue = '';
        return '';
      }
      // Intentar guardar cualquier pestaña pendiente si se descarga la página
      flushAllModifiedTabs();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (unlistenCloseRequested) {
        unlistenCloseRequested();
      }
      if (unlistenFsChange) {
        unlistenFsChange();
      }
      unlistenRelocation?.();
      if (unlistenTabMoved) {
        unlistenTabMoved();
      }
    };
  });

  // Persiste inmediatamente todas las notas y lienzos con modificaciones pendientes
  async function flushAllModifiedTabs(onlyPaths?: string[]) {
    // Con `onlyPaths` se limita a esos archivos y a lo que cuelga de ellos (carpetas)
    const inScope = (p: string) =>
      !onlyPaths || onlyPaths.some((o) => p === o || p.startsWith(`${o.replace(/\/+$/, '')}/`));

    for (const path of Object.keys(pendingSaves)) if (inScope(path)) cancelPendingSave(path);

    await synapseApp?.workspace.savePluginViews((p) => inScope(p) && !lockedFiles.has(p));

    const allTabs = Array.from(new Set([...openTabPaths, ...splitTabPaths]));
    for (const p of allTabs) {
      if (!p || isSyntheticTab(p) || lockedFiles.has(p) || !inScope(p)) continue;

      if (isDrawingTab(p, openedNotes[p]?.content) && excalidrawViewers[p]?.getCurrentSerializedScene) {
        try {
          const fresh = excalidrawViewers[p].getCurrentSerializedScene();
          if (fresh && openedNotes[p]) {
            openedNotes[p].content = fresh;
          }
        } catch (err) {
          console.warn(`Error al extraer escena Excalidraw durante flush en ${p}:`, err);
        }
      }

      const note = openedNotes[p];
      if (note && note.isLoaded && note.content !== note.savedContent) {
        const vItem = vaultItemStore.get(p) || {
          id: "0",
          title: note.title || p,
          relative_path: p,
          abs_path: note.abs_path,
        };
        await persistVaultItemToRust(vItem);
      }
    }
  }

  /** Guarda lo pendiente de un tablero que se va a convertir; `null` si no se pudo (bloqueado). */
  async function savedBoardContent(path: string): Promise<string | null> {
    if (unsavedChanges.isLocked(path)) return null;
    await flushAllModifiedTabs([path]);
    const note = openedNotes[path];
    if (!note?.isLoaded || note.content !== note.savedContent) return null;
    const disk = await vaultRepository.readNote(path).catch(() => null);
    return disk?.content ?? note.content;
  }

  /** La pestaña pasa a mostrar lo que dejó la conversión, sin volver a guardar la tabla. */
  async function reloadConvertedBoard(path: string) {
    cancelPendingSave(path);
    const data = await vaultRepository.readNote(path);
    const note = openedNotes[path];
    if (note && data) note.content = note.savedContent = data.content ?? '';
    scheduleGitStatusRefresh();
  }

  // Estado de Auto-Guardado (inicializado desde config.jsonc)
  let autoSave = $state(DEFAULT_APP_CONFIG.editor?.auto_save ?? true);
  let autoSaveDelayMs = DEFAULT_APP_CONFIG.editor?.auto_save_delay_ms ?? 600;
  let drawingAutoSaveDelayMs = DEFAULT_APP_CONFIG.editor?.drawing_auto_save_delay_ms ?? 3000;
  // Un temporizador por archivo: el guardado se dispara solo cuando cesan los eventos de escritura
  let pendingSaves: Record<string, { timer: ReturnType<typeof setTimeout>; item: VaultItem }> = {};

  function cancelPendingSave(path: string) {
    const pending = pendingSaves[path];
    if (pending) {
      clearTimeout(pending.timer);
      delete pendingSaves[path];
    }
  }

  function debouncedPersistVaultItemToRust(vaultItem: VaultItem, delay?: number) {
    if (!autoSave) return;
    const path = vaultItem.relative_path;
    if (unsavedChanges.isLocked(path)) return;
    const isDrawing = isDrawingTab(path, openedNotes[path]?.content);
    const computedDelay = delay !== undefined ? delay : (isDrawing ? drawingAutoSaveDelayMs : autoSaveDelayMs);
    cancelPendingSave(path);
    pendingSaves[path] = {
      item: vaultItem,
      timer: setTimeout(() => {
        persistVaultItemToRust(vaultItem);
      }, computedDelay),
    };
  }

  /** Persiste de inmediato los guardados pendientes (pérdida de foco, cambio de pestaña, paso a solo lectura). */
  function flushPendingSaves() {
    for (const [path, pending] of Object.entries(pendingSaves)) {
      cancelPendingSave(path);
      // persistVaultItemToRust respeta la regla de archivo bloqueado (no fuerza el guardado)
      persistVaultItemToRust(pending.item);
    }
  }

  function handleWindowBlurOrHidden() {
    if (document.visibilityState === 'hidden' || !document.hasFocus()) {
      // Guarda también los dibujos con cambios aún sin propagar (toma la escena directa del visor)
      void flushAllModifiedTabs();
    }
  }

  $effect(() => {
    // Cambio de pestaña activa (principal o dividida) o paso a modo solo lectura
    void activeTabPath;
    void activeSplitTabPath;
    void isEditing;
    void isSplitEditing;
    untrack(flushPendingSaves);
  });

  // Al quitar el candado a un archivo con cambios pendientes, el autoguardado debe retomarlos:
  // mientras estuvo bloqueado no se programó ningún guardado y no habría otro disparador hasta la siguiente edición
  let previouslyLocked = new Set<string>();
  $effect(() => {
    const current = new Set(lockedFiles);
    const released = [...previouslyLocked].filter((p) => !current.has(p));
    previouslyLocked = current;
    if (released.length === 0) return;
    untrack(() => {
      for (const path of released) {
        const note = openedNotes[path];
        if (!note || !note.isLoaded || note.content === note.savedContent) continue;
        const vItem = vaultItemStore.get(path) || {
          id: "0",
          title: note.title || path,
          relative_path: path,
          abs_path: note.abs_path,
        };
        debouncedPersistVaultItemToRust(vItem);
      }
    });
  });

  onMount(() => {
    window.addEventListener('blur', handleWindowBlurOrHidden);
    document.addEventListener('visibilitychange', handleWindowBlurOrHidden);
    // Otras features (explorador, breadcrumb) piden guardar el buffer antes de renombrar o hacer git add
    const unregisterFlusher = registerPendingWritesFlusher((paths) => flushAllModifiedTabs(paths));
    // «Actualizar» de las referencias a tableros que haya en las notas
    const unregisterRefresher = setBoardRefresher(refreshBoard);
    return () => {
      unregisterRefresher();
      unregisterFlusher();
      window.removeEventListener('blur', handleWindowBlurOrHidden);
      document.removeEventListener('visibilitychange', handleWindowBlurOrHidden);
    };
  });

  function requestManualSave(vaultItem: VaultItem) {
    const path = vaultItem.relative_path;
    if (!path || isSyntheticTab(path)) return;

    if (isDrawingTab(path, openedNotes[path]?.content) && excalidrawViewers[path]?.getCurrentSerializedScene) {
      try {
        const freshContent = excalidrawViewers[path].getCurrentSerializedScene();
        if (freshContent && openedNotes[path]) {
          openedNotes[path].content = freshContent;
        }
      } catch (err) {
        console.warn("Error al extraer escena actual de Excalidraw:", err);
      }
    }

    if (unsavedChanges.isLocked(path)) {
      pendingCloseAction = { type: 'manual-save', paths: [path] };
      unsavedDialogFiles = [path];
      unsavedDialogIsWindowClose = false;
      unsavedDialogOpen = true;
      return;
    }

    persistVaultItemToRust(vaultItem, undefined, true);
  }

  async function persistVaultItemToRust(vaultItem: VaultItem, targetEncoding?: string, force = false) {
    const path = vaultItem.relative_path;
    cancelPendingSave(path);
    // Cierre tardío de un visor que apuntaba a la ruta anterior a un renombrado: no recrear el archivo viejo
    if (renamedAwayPaths.has(path) && !openedNotes[path]) return;
    const title = vaultItem.title || path?.split('/').pop() || path;
    if ((!isConnectedToRust && !vaultRepository.isConnected()) || !path) return;

    // Si el archivo está bloqueado (locked), abortar guardado salvo que se fuerce explícitamente (ej: diálogo de confirmación)
    if (!force && unsavedChanges.isLocked(path)) {
      return;
    }

    // Proteger archivos binarios o imágenes de sobreescrituras accidentales (excepto dibujos)
    if (isStaticBinary(path) || openedNotes[path]?.encoding === "binary") return;

    // Si es un archivo PDF, delegar persistencia al visor PDF (con anotaciones incrustadas)
    if (isPdfFile(path)) {
      if (pdfViewers[path]?.saveDocument) {
        try {
          syncState = "saving";
          recentSaveTimestamps[path] = Date.now();
          await pdfViewers[path].saveDocument();
          syncState = "synced";
        } catch (err) {
          console.error("Error al persistir PDF con anotaciones:", err);
          syncState = "error";
        }
      }
      return;
    }

    // Si es un dibujo, sincronizar inmediatamente la escena más fresca del visor Excalidraw
    if (isDrawingTab(path, openedNotes[path]?.content) && excalidrawViewers[path]?.getCurrentSerializedScene) {
      try {
        const freshContent = excalidrawViewers[path].getCurrentSerializedScene();
        if (freshContent && openedNotes[path]) {
          openedNotes[path].content = freshContent;
        }
      } catch (err) {
        console.warn("Error al extraer escena actual de Excalidraw:", err);
      }
    }

    const note = openedNotes[path];

    // Protección estricta contra sobreescritura accidental: si el archivo aún no ha terminado de cargarse y su contenido está vacío, abortar guardado
    if (note && !note.isLoaded && (note.content === "" || !note.content)) {
      console.warn(`[Protección] Se abortó guardado de ${path} porque aún no ha sido cargado desde disco.`);
      return;
    }

    const contentToSave = note ? note.content : "";
    const currentTabEnc = note ? note.encoding : "---";
    const enc = targetEncoding || (currentTabEnc && currentTabEnc !== "---" ? currentTabEnc : "UTF-8");

    // Registrar timestamp antes de iniciar el guardado para evitar condiciones de carrera con notify / fs-events
    const cleanP = path.replace(/^\.\//, '').replace(/\\/g, '/');
    const now = Date.now();
    recentSaveTimestamps[path] = now;
    recentSaveTimestamps[cleanP] = now;
    syncState = "saving";
    try {
      await vaultRepository.saveNote({
        relativePath: path,
        title: title,
        content: contentToSave,
        encoding: enc,
      });
      const postNow = Date.now();
      recentSaveTimestamps[path] = postNow;
      recentSaveTimestamps[cleanP] = postNow;
      if (openedNotes[path]) {
        openedNotes[path].savedContent = contentToSave;
        if (targetEncoding) {
          openedNotes[path].encoding = targetEncoding;
        }
      }
      syncState = "synced";
      scheduleGitStatusRefresh();
    } catch (e) {
      console.error("Error al guardar el archivo en la bóveda:", e);
      syncState = "error";
    }
  }

  async function handleChangeEncoding(newEncoding: string) {
    if (!activeTabPath || isSyntheticTab(activeTabPath)) {
      return;
    }
    if (openedNotes[activeTabPath]) {
      openedNotes[activeTabPath].encoding = newEncoding;
    }
    if (currentVaultItem && currentVaultItem.relative_path) {
      await persistVaultItemToRust(currentVaultItem, newEncoding);
    }
  }

  async function createNewVaultItem(
    emptyTabPathToReplace?: string,
    fileType: 'markdown' | 'mermaid' | 'd2' | 'plantuml' | 'canvas' | 'excalidraw' | 'obsidian-excalidraw' | 'board' = 'markdown',
    /** Carpeta donde crearlo (por defecto la raíz de la bóveda) */
    folder = ''
  ) {
    let extension = 'md';
    let defaultBaseTitle = t('workspace.defaultFileTitle');
    let initialContent = '';

    if (fileType === 'mermaid') {
      extension = 'mmd';
      defaultBaseTitle = t('workspace.defaultDiagramTitle');
      initialContent = t('workspace.defaultMermaidSample');
    } else if (fileType === 'd2') {
      extension = 'd2';
      defaultBaseTitle = t('workspace.defaultD2Title');
      initialContent = t('workspace.defaultD2Sample');
    } else if (fileType === 'plantuml') {
      extension = 'puml';
      defaultBaseTitle = t('workspace.defaultPumlTitle');
      initialContent = t('workspace.defaultPumlSample');
    } else if (fileType === 'canvas') {
      extension = 'canvas';
      defaultBaseTitle = t('workspace.defaultCanvasTitle');
      initialContent = '{}';
    } else if (fileType === 'excalidraw') {
      extension = 'excalidraw';
      defaultBaseTitle = t('workspace.defaultDrawingTitle');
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
      defaultBaseTitle = t('workspace.defaultDrawingTitle');

      // Consultar si el plugin obsidian-excalidraw-plugin tiene plantilla configurada
      const plugin = synapseApp?.plugins.loadedPlugins.get('obsidian-excalidraw-plugin')?.instance as any;
      let templateContent: string | undefined;

      if (plugin?.settings?.templateFilePath) {
        try {
          const tNote = await vaultRepository.readNote(plugin.settings.templateFilePath);
          if (tNote && typeof tNote.content === 'string' && tNote.content.trim().length > 0) {
            templateContent = tNote.content;
          }
        } catch {}
      }

      initialContent = createCanonicalExcalidrawContent(templateContent);
    } else if (fileType === 'board') {
      extension = 'board.md';
      defaultBaseTitle = t('board.defaultName');
      initialContent = createDefaultBoardMarkdown();
    }

    const prefix = folder ? `${folder.replace(/\/+$/, '')}/` : '';
    let counter = vaultItemStore.count + 1;
    let newTitle = `${defaultBaseTitle} ${counter}`;
    let newRelPath = `${prefix}${newTitle}.${extension}`;

    while (vaultItemStore.has(newRelPath)) {
      counter++;
      newTitle = `${defaultBaseTitle} ${counter}`;
      newRelPath = `${prefix}${newTitle}.${extension}`;
    }

    if (fileType === 'board') markNewBoard(newRelPath);

    const newVaultItem: VaultItem = {
      id: String(counter),
      title: newTitle,
      relative_path: newRelPath,
      abs_path: undefined,
    };
    vaultItemStore.add(newVaultItem);
    openedNotes[newRelPath] = {
      relative_path: newRelPath,
      abs_path: undefined,
      title: newTitle,
      content: initialContent,
      savedContent: "",
      encoding: "---",
      isLoading: false,
      isLoaded: true,
      viewMode: "live",
    };
    // Un tablero lee sus tareas del disco: el archivo tiene que existir antes de abrirlo
    if (fileType === 'board') await persistVaultItemToRust(newVaultItem);

    const targetEmptyPath = emptyTabPathToReplace || (
      activeFocusedPane === 'right' && isSplit && activeSplitTabPath && activeSplitTabPath.startsWith("empty:")
        ? activeSplitTabPath
        : (activeTabPath && activeTabPath.startsWith("empty:") ? activeTabPath : null)
    );
    if (targetEmptyPath && splitTabPaths.includes(targetEmptyPath)) {
      const idx = splitTabPaths.indexOf(targetEmptyPath);
      splitTabPaths[idx] = newRelPath;
      delete openedNotes[targetEmptyPath];
      delete tabSelections[targetEmptyPath];
      activeSplitTabPath = newRelPath;
      activeFocusedPane = 'right';
    } else if (targetEmptyPath && openTabPaths.includes(targetEmptyPath)) {
      const idx = openTabPaths.indexOf(targetEmptyPath);
      openTabPaths[idx] = newRelPath;
      delete openedNotes[targetEmptyPath];
      delete tabSelections[targetEmptyPath];
      // Una pestaña vacía se olvida; un índice queda en el historial para poder volver
      if (targetEmptyPath.startsWith('empty:')) tabHistory.remapPaths((p) => (p === targetEmptyPath ? newRelPath : p));
      else {
        openedInPlace.add(`${targetEmptyPath}\n${newRelPath}`);
        recordTabVisit(newRelPath);
      }
      activeTabPath = newRelPath;
      activeFocusedPane = 'left';
    } else if (activeFocusedPane === 'right' && isSplit) {
      splitTabPaths.push(newRelPath);
      activeSplitTabPath = newRelPath;
    } else {
      openTabPaths.push(newRelPath);
      activeTabPath = newRelPath;
    }
    recentFiles = [newRelPath, ...recentFiles.filter((p) => p !== newRelPath)].slice(0, 15);
    recordTabVisit(newRelPath);
    if (fileType !== 'board') await persistVaultItemToRust(newVaultItem);
    refreshGitStatus();
  }

  function registerWorkspaceCommands() {
    commandRegistry.registerMany([
      {
        id: "cmd-agent-panel",
        category: "agent",
        shortcut: shortcutsConfig.workspace.toggle_agent,
        action: () => setAgentPanelOpen(!isAgentPanelOpen),
      },
      {
        id: "cmd-agent-send-selection",
        category: "agent",
        shortcut: "Ctrl+Alt+A",
        action: sendSelectionToAgent,
      },
      {
        id: "cmd-note-ai-menu",
        category: "agent",
        shortcut: shortcutsConfig.workspace.note_ai,
        action: () => {
          const rel = currentActiveNonGraphPath;
          if (rel && isMarkdownFile(rel)) noteAiMenuTab = rel;
        },
      },
      {
        id: "cmd-note-ai-summarize-note",
        category: "agent",
        action: () => runNoteAiAction(currentActiveNonGraphPath, "summarize_note"),
      },
      {
        id: "cmd-note-ai-extract-actions",
        category: "agent",
        action: () => runNoteAiAction(currentActiveNonGraphPath, "extract_actions"),
      },
      {
        id: "cmd-split-view",
        category: "view",
        shortcut: shortcutsConfig.workspace.split_view,
        action: () => handleSplitView(),
      },
      {
        id: "cmd-new-tab",
        category: "tabs",
        shortcut: shortcutsConfig.workspace.new_tab,
        action: handleNewEmptyTab,
      },
      {
        id: "cmd-next-tab",
        category: "tabs",
        shortcut: shortcutsConfig.workspace.next_tab,
        action: switchToNextTab,
      },
      {
        id: "cmd-prev-tab",
        category: "tabs",
        shortcut: shortcutsConfig.workspace.prev_tab,
        action: switchToPrevTab,
      },
      {
        id: "cmd-open-in-new-window",
        category: "tabs",
        action: () => {
          if (activeTabPath && !isSyntheticTab(activeTabPath)) {
            handleOpenInNewWindow(activeTabPath, false);
          }
        },
      },
      {
        id: "cmd-open-folder",
        category: "file",
        shortcut: shortcutsConfig.workspace.open_vault_folder,
        action: handleOpenVaultFolder,
      },
      {
        id: "cmd-welcome-screen",
        category: "vault",
        action: () => {
          showWelcomeScreen = true;
        },
      },
      {
        id: "cmd-community-plugins",
        category: "plugins",
        action: () => {
          isPluginsModalOpen = true;
        },
      },
      {
        id: "cmd-new-file",
        category: "file",
        shortcut: shortcutsConfig.workspace.new_file,
        action: () => {
          createNewVaultItem();
        },
      },
      {
        id: "cmd-new-mermaid",
        category: "file",
        action: () => {
          createNewVaultItem(undefined, 'mermaid');
        },
      },
      {
        id: "cmd-new-d2",
        category: "file",
        action: () => {
          createNewVaultItem(undefined, 'd2');
        },
      },
      {
        id: "cmd-new-plantuml",
        category: "file",
        action: () => {
          createNewVaultItem(undefined, 'plantuml');
        },
      },
      {
        id: "cmd-new-canvas",
        category: "file",
        action: () => {
          createNewVaultItem(undefined, 'canvas');
        },
      },
      {
        id: "cmd-new-board",
        category: "file",
        action: () => {
          createNewVaultItem(undefined, 'board');
        },
      },
      {
        id: "cmd-new-excalidraw",
        category: "file",
        action: () => {
          createNewVaultItem(undefined, 'excalidraw');
        },
      },
      {
        id: "cmd-new-obsidian-excalidraw",
        category: "excalidraw",
        action: () => {
          createNewVaultItem(undefined, 'obsidian-excalidraw');
        },
      },
      {
        id: "cmd-close-tab",
        category: "tabs",
        shortcut: shortcutsConfig.workspace.close_tab,
        action: () => {
          if (activeTabPath) requestCloseTab(activeTabPath);
        },
      },
      {
        id: "cmd-close-all-tabs",
        category: "tabs",
        action: requestCloseAllTabs,
      },
      {
        id: "cmd-toggle-vim",
        category: "editor",
        action: () => {
          appSettings.toggleVimMode();
        },
      },
      {
        id: "cmd-toggle-markdown-view",
        category: "view",
        action: toggleMarkdownViewMode,
      },
      {
        id: "cmd-toggle-edit-mode",
        category: "view",
        shortcut: shortcutsConfig.workspace.toggle_edit_mode,
        action: () => {
          if (activeFocusedPane === 'right' && isSplit && activeSplitTabPath) {
            toggleSplitViewMode();
          } else {
            toggleViewMode();
          }
        },
      },
      {
        id: "cmd-toggle-sidebar",
        category: "view",
        shortcut: shortcutsConfig.workspace.toggle_sidebar,
        action: toggleExplorer,
      },
      {
        id: "cmd-switch-language",
        category: "settings",
        action: () => {
          appSettings.toggleLocale();
        },
      },
      {
        id: "cmd-set-plantuml-server",
        category: "settings",
        action: async () => {
          const server = (await openPrompt(t('palette.plantumlPrompt'), appSettings.settings.plantumlServer))?.trim();
          if (!server) return;
          if (/^https?:\/\//i.test(server)) appSettings.setPlantumlServer(server);
          else window.alert(t('palette.plantumlInvalid'));
        },
      },
      {
        id: "cmd-toggle-mermaid-engine",
        category: "settings",
        action: () => {
          appSettings.toggleMermaidRenderer();
        },
      },
      {
        id: "cmd-set-mermaid-engine-mermaidjs",
        category: "settings",
        action: () => {
          appSettings.setMermaidRenderer("mermaidjs");
        },
      },
      {
        id: "cmd-set-mermaid-engine-merman",
        category: "settings",
        action: () => {
          appSettings.setMermaidRenderer("merman");
        },
      },
      {
        id: "cmd-toggle-default-excalidraw-viewer",
        category: "settings",
        action: () => {
          appSettings.toggleDefaultExcalidrawViewer();
        },
      },
      {
        id: "cmd-set-default-excalidraw-native",
        category: "settings",
        action: () => {
          appSettings.setDefaultExcalidrawViewer("native");
        },
      },
      {
        id: "cmd-set-default-excalidraw-obsidian",
        category: "settings",
        action: () => {
          appSettings.setDefaultExcalidrawViewer("obsidian");
        },
      },
      {
        id: "cmd-switch-current-excalidraw-viewer",
        category: "excalidraw",
        action: () => {
          const targetPath = activeFocusedPane === 'right' && isSplit ? activeSplitTabPath : activeTabPath;
          if (targetPath && isDrawingTab(targetPath, openedNotes[targetPath]?.content)) {
            const current = getExcalidrawViewerForTab(targetPath);
            switchExcalidrawViewerForTab(targetPath, current === 'native' ? 'obsidian' : 'native');
          }
        },
      },
      {
        id: "cmd-save-file",
        category: "file",
        shortcut: shortcutsConfig.workspace.save_file,
        action: () => {
          if (currentFocusedTabPath && currentFocusedVaultItem.relative_path) {
            requestManualSave(currentFocusedVaultItem);
          }
        },
      },
      {
        id: "cmd-show-shortcuts",
        category: "help",
        shortcut: "F1",
        action: () => (isShortcutsPanelOpen = true),
      },
      {
        id: "cmd-toggle-devtools",
        category: "development",
        shortcut: shortcutsConfig.workspace.toggle_devtools,
        action: toggleDevtools,
      },
      {
        id: "cmd-refresh-git",
        category: "git",
        action: refreshGitStatus,
      },
      {
        id: "cmd-toggle-outline",
        category: "view",
        shortcut: shortcutsConfig.workspace.toggle_outline,
        action: () => {
          const tab = activeTabPath;
          if (tab && /\.(md|markdown|ya?ml|json)$/i.test(tab)) toggleOutlineDialog(tab);
        },
      },
      {
        id: "cmd-fold-headings",
        category: "view",
        action: () => focusedMarkdownViewer()?.foldAllHeadings(true),
      },
      {
        id: "cmd-unfold-headings",
        category: "view",
        action: () => focusedMarkdownViewer()?.foldAllHeadings(false),
      },
      {
        id: "cmd-content-zoom",
        category: "synapse",
        action: () => (zoomDialogOpen = true),
      },
      {
        id: "cmd-app-news",
        category: "synapse",
        action: () => selectTab(NEWS_TAB),
      },
      {
        id: "cmd-app-check-updates",
        category: "synapse",
        action: () => void appUpdates.check(false),
      },
      {
        id: "cmd-git-repo-log",
        category: "git",
        action: () => gitDialogState.openRepoLog(repoOf(activeTabPath, gitDialogState.repos)),
      },
      {
        id: "cmd-git-push",
        category: "git",
        shortcut: shortcutsConfig.workspace.git_push,
        action: () => handleGitPush(),
      },
      {
        id: "cmd-git-add-active",
        category: "git",
        action: async () => {
          if (!activeTabPath || isSyntheticTab(activeTabPath)) return;
          try {
            await flushAllModifiedTabs([activeTabPath]);
            await gitApi.add([activeTabPath]);
            await refreshGitStatus();
          } catch (e) {
            console.error("Error en git add:", e);
          }
        },
      },
      {
        id: "cmd-git-restore-staged-active",
        category: "git",
        action: async () => {
          if (!activeTabPath || isSyntheticTab(activeTabPath)) return;
          try {
            await gitApi.restoreStaged([activeTabPath]);
            await refreshGitStatus();
          } catch (e) {
            console.error("Error en git restore --staged:", e);
          }
        },
      },
      {
        id: "cmd-git-restore-active",
        category: "git",
        action: async () => {
          if (!activeTabPath || isSyntheticTab(activeTabPath)) return;
          try {
            await gitApi.restore([activeTabPath]);
            await handleGitRestoreFiles([activeTabPath]);
            if (vaultExplorerRef?.refreshTree) {
              await vaultExplorerRef.refreshTree();
            }
          } catch (e) {
            console.error("Error en git restore:", e);
          }
        },
      },
      {
        id: "cmd-reload-active-file",
        category: "file",
        shortcut: shortcutsConfig.workspace.reload_active_file,
        action: async () => {
          if (!activeTabPath || isSyntheticTab(activeTabPath)) return;
          await handleReloadItems([activeTabPath]);
        },
      },
      {
        id: "cmd-reload-vault",
        category: "vault",
        shortcut: shortcutsConfig.workspace.reload_vault,
        action: async () => {
          await handleReloadItems(['']);
        },
      },
      {
        id: "cmd-search-fulltext",
        category: "search",
        shortcut: shortcutsConfig.workspace.search_fulltext,
        action: () => {
          openFullTextSearchModal();
        },
      },
      {
        id: "cmd-rebuild-fts-index",
        category: "search",
        action: async () => {
          await searchRepository.rebuildIndex();
        },
      },
      {
        id: "cmd-locate-active-file",
        category: "navigation",
        shortcut: shortcutsConfig.workspace.locate_active_file,
        action: async () => {
          if (activeRibbonTab !== 'files') {
            if (sidebarWidth < 140) {
              layoutState.setSidebarWidth(240);
            }
            activeRibbonTab = 'files';
          }
          await tick();
          vaultExplorerRef?.locateActiveFile();
        },
      },
      {
        id: "cmd-nav-back",
        category: "navigation",
        shortcut: shortcutsConfig.workspace.nav_back,
        action: navigateBack,
      },
      {
        id: "cmd-nav-forward",
        category: "navigation",
        shortcut: shortcutsConfig.workspace.nav_forward,
        action: navigateForward,
      },
      {
        id: "cmd-toggle-theme",
        category: "appearance",
        shortcut: shortcutsConfig.workspace.toggle_theme,
        action: () => appSettings.toggleTheme(),
      },
      {
        id: "cmd-pick-theme",
        category: "appearance",
        shortcut: shortcutsConfig.workspace.pick_theme,
        action: toggleThemePicker,
      },
      {
        id: "cmd-theme-system",
        category: "appearance",
        action: () => appSettings.setTheme('system'),
      },
      {
        id: "cmd-theme-dark",
        category: "appearance",
        action: () => appSettings.setTheme('dark'),
      },
      {
        id: "cmd-theme-light",
        category: "appearance",
        action: () => appSettings.setTheme('light'),
      },
      {
        id: "cmd-toggle-mcp-server",
        category: "mcp",
        action: handleToggleMcp,
      },
      {
        id: "cmd-copy-mcp-endpoint",
        category: "mcp",
        action: copyMcpUrlToClipboard,
      },
      {
        id: "cmd-view-logs",
        category: "settings",
        action: () => {
          isLogViewerOpen = true;
        },
      },
    ]);
  }

  // Re-registrar comandos al cambiar idioma reactivamente
  $effect(() => {
    const _loc = appSettings.locale;
    untrack(() => {
      registerWorkspaceCommands();
    });
  });

  // Registrar comandos por defecto y cargar atajos JSONC al iniciar
  onMount(() => {
    registerWorkspaceCommands();
    shortcutsConfig.loadFromBackend().then(() => {
      registerWorkspaceCommands();
    });

    // Escuchar cambios de estado en el servidor MCP para la bóveda activa
    refreshMcpStatus();

    let unlistenMcp: (() => void) | undefined;
    if (isTauriEnvironment()) {
      listen<McpRuntimeStatus>('mcp:status-changed', (event) => {
        mcpStatus = event.payload;
      }).then((u) => {
        unlistenMcp = u;
      }).catch((e) => {
        console.warn('Error escuchando eventos de estado MCP:', e);
      });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (showWelcomeScreen) {
        return;
      }

      // Fast-reject para teclas comunes sin modificadores (evita recorrer 19 matchesShortcut en O(1))
      if (e.key === 'F1' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        isShortcutsPanelOpen = !isShortcutsPanelOpen;
        return;
      }
      // Sin modificador solo cuentan las teclas de función (F2 edición/lectura, F12 devtools).
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\d+$/.test(e.key)) {
        return;
      }

      // Si un modal de búsqueda o paleta está abierto, no robar teclas de navegación con modificadores
      if (isQuickOpenOpen || isFullTextSearchOpen || isPaletteOpen || isThemePickerOpen) {
        if (e.key === 'Tab' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          return;
        }
      }
      const ws = shortcutsConfig.workspace;
      const stopEvent = () => {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      };

      // En los visores de Word y de hojas de cálculo, los atajos de tamaño hacen zoom de todo
      // (como en un PDF); en el resto cambian el tamaño del texto
      const zoomViewer = documentViewerOfFocusedPane();
      if (matchesShortcut(e, ws.zoom_in)) {
        stopEvent();
        if (zoomViewer) appSettings.setViewerZoom(zoomViewer, stepViewerZoom(viewerZoom(zoomViewer), 1));
        else appSettings.setContentZoom(appSettings.contentZoom + 0.1);
        return;
      }
      if (matchesShortcut(e, ws.zoom_out)) {
        stopEvent();
        if (zoomViewer) appSettings.setViewerZoom(zoomViewer, stepViewerZoom(viewerZoom(zoomViewer), -1));
        else appSettings.setContentZoom(appSettings.contentZoom - 0.1);
        return;
      }
      if (matchesShortcut(e, ws.zoom_reset)) {
        stopEvent();
        if (zoomViewer) appSettings.setViewerZoom(zoomViewer, 1);
        else appSettings.setContentZoom(1);
        return;
      }

      if (matchesShortcut(e, ws.toggle_outline)) {
        // Índice de títulos (Markdown) o de claves (YAML/JSON) de la pestaña activa
        const tab = activeTabPath;
        if (tab && /\.(md|markdown|ya?ml|json)$/i.test(tab)) {
          stopEvent();
          toggleOutlineDialog(tab);
        }
        return;
      }
      if (matchesShortcut(e, ws.toggle_devtools)) {
        stopEvent();
        toggleDevtools();
        return;
      }
      if (matchesShortcut(e, ws.locate_active_file)) {
        stopEvent();
        if (activeRibbonTab !== 'files') {
          if (sidebarWidth < 140) {
            layoutState.setSidebarWidth(240);
          }
          activeRibbonTab = 'files';
        }
        tick().then(() => {
          vaultExplorerRef?.locateActiveFile();
        });
        return;
      }
      if (matchesShortcut(e, ws.toggle_sidebar)) {
        stopEvent();
        toggleExplorer();
        return;
      }
      if (matchesShortcut(e, ws.toggle_agent)) {
        stopEvent();
        setAgentPanelOpen(!isAgentPanelOpen);
        return;
      }
      if (matchesShortcut(e, ws.nav_back)) {
        stopEvent();
        navigateBack();
        return;
      }
      if (matchesShortcut(e, ws.nav_forward)) {
        stopEvent();
        navigateForward();
        return;
      }
      if (matchesShortcut(e, ws.open_vault_folder)) {
        stopEvent();
        handleOpenVaultFolder();
        return;
      }
      if (matchesShortcut(e, ws.pick_theme)) {
        stopEvent();
        toggleThemePicker();
        return;
      }
      if (matchesShortcut(e, ws.toggle_theme)) {
        stopEvent();
        appSettings.toggleTheme();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'f' || e.key === 'F')) {
        // Con el foco en el panel del agente se busca en esa conversación (o en la última desplegada)
        const inPanel = document.activeElement?.closest('.synapse-agent-panel');
        if (inPanel) {
          const row = document.activeElement?.closest('section')?.querySelector<HTMLElement>('[data-conversation]');
          // En una pregunta aparte (ventana flotante), la búsqueda es la suya
          const aside = document.activeElement?.closest<HTMLElement>('[data-aside]')?.dataset.aside;
          const id = aside ?? row?.dataset.conversation ?? agentStore.focused?.id;
          if (id) {
            stopEvent();
            agentStore.searchIn(id);
            return;
          }
        }
        const targetPath = activeFocusedPane === 'right' && isSplit ? activeSplitTabPath : activeTabPath;
        if (targetPath && markdownViewers[targetPath]) {
          stopEvent();
          markdownViewers[targetPath].triggerSearch();
          return;
        }
        const office = targetPath ? officeViewers[targetPath] : null;
        if (office) {
          stopEvent();
          office.triggerSearch();
          return;
        }
        // Con el foco en el código del diagrama, Ctrl+F es del editor
        if (targetPath && diagramViewers[targetPath]?.triggerSearch()) {
          stopEvent();
          return;
        }
      }
      if (matchesShortcut(e, ws.search_fulltext)) {
        stopEvent();
        openFullTextSearchModal();
        return;
      }
      if (matchesShortcut(e, ws.reload_vault)) {
        stopEvent();
        handleReloadItems(['']);
        return;
      }
      if (matchesShortcut(e, ws.reload_active_file)) {
        // En un editor, Ctrl+R abre reemplazar; con Vim es rehacer, salvo con el foco en el panel de búsqueda.
        const target = e.target as Element | null;
        const editor = target?.closest?.('.cm-editor') as HTMLElement | null | undefined;
        if (editor) {
          if (editor.querySelector('.cm-vimMode') && !target?.closest('.cm-search')) return;
          stopEvent();
          openReplacePanel(editor);
          return;
        }
        stopEvent();
        if (activeTabPath && !isSyntheticTab(activeTabPath)) {
          handleReloadItems([activeTabPath]);
        }
        return;
      }
      if (matchesShortcut(e, ws.save_file)) {
        stopEvent();
        if (currentFocusedTabPath && currentFocusedVaultItem.relative_path) {
          requestManualSave(currentFocusedVaultItem);
        }
        return;
      }
      if (matchesShortcut(e, ws.new_file)) {
        info(`activeTabPath: ${activeTabPath}`);
        stopEvent();
        createNewVaultItem();
        return;
      }
      if (matchesShortcut(e, ws.new_tab)) {
        stopEvent();
        handleNewEmptyTab();
        return;
      }
      // Los atajos «fuera de texto» ceden la tecla a campos, editores y Excalidraw, que la usan
      // El buscador de la pestaña vacía tiene el foco de entrada: sin texto, no hay palabras que saltar
      const idleSearch = e.target instanceof HTMLInputElement && !e.target.value && !!e.target.closest('.empty-search');
      const outsideText = (spec: string) =>
        matchesShortcut(e, spec) && (idleSearch || !isTyping(e.target)) && !(e.target as Element).closest?.('.excalidraw');
      if (matchesShortcut(e, ws.next_tab) || outsideText(ws.next_tab_outside_text)) {
        stopEvent();
        switchToNextTab();
        return;
      }
      if (matchesShortcut(e, ws.prev_tab) || outsideText(ws.prev_tab_outside_text)) {
        stopEvent();
        switchToPrevTab();
        return;
      }
      if (matchesShortcut(e, ws.split_view)) {
        stopEvent();
        handleSplitView();
        return;
      }
      if (matchesShortcut(e, ws.close_tab)) {
        stopEvent();
        if (activeFocusedPane === 'right' && isSplit && activeSplitTabPath) {
          requestCloseSplitTab(activeSplitTabPath);
        } else if (activeTabPath) {
          requestCloseTab(activeTabPath);
        }
        return;
      }
      if (matchesShortcut(e, ws.quick_open)) {
        stopEvent();
        openQuickOpenModal();
        return;
      }
      if (matchesShortcut(e, ws.command_palette)) {
        stopEvent();
        isQuickOpenOpen = false;
        isFullTextSearchOpen = false;
        isPaletteOpen = true;
        return;
      }
      if (matchesShortcut(e, ws.git_push)) {
        stopEvent();
        handleGitPush();
        return;
      }
      if (matchesShortcut(e, ws.toggle_edit_mode)) {
        stopEvent();
        if (activeFocusedPane === 'right' && isSplit && activeSplitTabPath) {
          toggleSplitViewMode();
        } else {
          toggleViewMode();
        }
        return;
      }
    };

    // Control de navegación con botones laterales del ratón (Back / Forward)
    // Código Wayland / Linux: 275 (BTN_SIDE) -> Mouse button 3
    // Código Wayland / Linux: 276 (BTN_EXTRA) -> Mouse button 4
    const handleMouseNavDown = (e: MouseEvent | PointerEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
      }
    };

    const handleMouseNavUp = (e: MouseEvent | PointerEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        e.stopPropagation();
        safeNavigateBack();
      } else if (e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
        safeNavigateForward();
      }
    };

    const handleAuxClick = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const handleFocus = () => {
      if (showWelcomeScreen) return;
      refreshGitStatus();
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('mousedown', handleMouseNavDown, true);
    window.addEventListener('mouseup', handleMouseNavUp, true);
    window.addEventListener('pointerup', handleMouseNavUp, true);
    window.addEventListener('auxclick', handleAuxClick, true);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('mousedown', handleMouseNavDown, true);
      window.removeEventListener('mouseup', handleMouseNavUp, true);
      window.removeEventListener('pointerup', handleMouseNavUp, true);
      window.removeEventListener('auxclick', handleAuxClick, true);
      if (unlistenMcp) unlistenMcp();
    };
  });

  function handleRibbonAction(actionId: string) {
    if (actionId === "command-palette") {
      isPaletteOpen = true;
    } else if (actionId === "agent") {
      setAgentPanelOpen(!isAgentPanelOpen);
    } else if (actionId === "plugins") {
      isPluginsModalOpen = true;
    } else if (actionId === "new-note") {
      createNewVaultItem();
    } else if (actionId === "new-excalidraw") {
      createNewVaultItem(undefined, 'obsidian-excalidraw');
    } else if (actionId === "quick-open") {
      openQuickOpenModal();
    } else if (actionId === "search") {
      openFullTextSearchModal();
    } else if (actionId === "graph") {
      const target = (activeTabPath && !isSyntheticTab(activeTabPath))
        ? activeTabPath
        : ((activeSplitTabPath && !isSyntheticTab(activeSplitTabPath))
            ? activeSplitTabPath
            : lastActiveDocumentPath);
      if (target) {
        selectTab(`synapse://graph:${target}`);
      } else {
        selectTab("synapse://graph");
      }
    } else if (actionId === "welcome") {
      showWelcomeScreen = true;
    } else if (actionId === "settings") {
      isSettingsOpen = true;
    }
  }

  function handleSelectFullTextHit(path: string, matchedTerms: string[]) {
    if (matchedTerms && matchedTerms.length > 0) {
      pendingScrollTerms[path] = [...matchedTerms];
    }
    selectTab(path);
  }

  function handleSelectQuickOpenFile(path: string, matchedTerms?: string[]) {
    if (matchedTerms && matchedTerms.length > 0) {
      pendingScrollTerms[path] = [...matchedTerms];
    }
    selectTab(path);
  }

  async function handleWorkspaceSelectedFromWelcome(
    folderPath: string,
    initialNotes?: Array<{ relative_path: string; abs_path?: string; title: string }>
  ) {
    isStandaloneMode = false;
    showWelcomeScreen = false;
    hasActiveWorkspaceLoaded = true;
    appSettings.setLastOpenedFolder(folderPath);
    openTabPaths = [];
    activeTabPath = null;
    splitTabPaths = [];
    activeSplitTabPath = null;
    openedNotes = {};
    tabSelections = {};
    recentFiles = [];
    tabHistory.clear();

    if (initialNotes && initialNotes.length > 0) {
      measured('store: lista inicial', () => vaultItemStore.set(initialNotes.map(toVaultItem)));
      void restartPlugins();
      isConnectedToRust = vaultRepository.isConnected();
      await refreshGitStatus();
      refreshMcpStatus();
      vaultRepository.getRecentNotes(15).then((recents) => {
        if (recents && recents.length > 0) {
          recentFiles = recents;
        }
      });
      await restoreSidebarWidth();
      const restored = await restoreOpenTabsState();
      if (!restored) {
        handleNewEmptyTab();
      }
    } else {
      await fetchNotesFromBackend();
      void restartPlugins();
    }
  }

  async function openStandaloneFile(filePath: string) {
    isStandaloneMode = true;
    showWelcomeScreen = false;
    hasActiveWorkspaceLoaded = true;
    openTabPaths = [filePath];
    activeTabPath = filePath;
    const fileName = filePath.split(/[\\/]/).pop() || filePath;
    vaultItemStore.set([
      {
        id: filePath,
        title: fileName,
        relative_path: filePath,
        abs_path: filePath,
      },
    ]);
    await ensureContentLoaded(filePath);
  }

  function handleStandaloneFileSelected(filePath: string) {
    openStandaloneFile(filePath);
  }

  async function handleOpenVaultFolder() {
    try {
      // Después de elegir, el backend ya escribe en la bóveda nueva
      await flushAllModifiedTabs();
      const result = await vaultApi.selectVaultFolder(appSettings.lastOpenedFolder);
      if (result) {
        isStandaloneMode = false;
        if (result.folder_path) {
          appSettings.setLastOpenedFolder(result.folder_path);
        }
        showWelcomeScreen = false;
        hasActiveWorkspaceLoaded = true;
        const newNotes = result.notes || [];
        vaultItemStore.set(newNotes.map(toVaultItem));
        void restartPlugins();
        openTabPaths = [];
        activeTabPath = null;
        openedNotes = {};
        tabSelections = {};
        recentFiles = [];
        vaultRepository.getRecentNotes(15).then((recents) => {
          if (recents && recents.length > 0) {
            recentFiles = recents;
          }
        });
        tabHistory.clear();
        await restoreSidebarWidth();
        refreshMcpStatus();
        const restored = await restoreOpenTabsState();
        if (!restored) {
          handleNewEmptyTab();
        }
      }
    } catch (e) {
      console.error('Error al abrir la carpeta de la bóveda:', e);
    }
  }

  function handleCloseVault() {
    isStandaloneMode = false;
    hasActiveWorkspaceLoaded = false;
    showWelcomeScreen = true;
    vaultItemStore.set([]);
    openTabPaths = [];
    activeTabPath = null;
    openedNotes = {};
    tabSelections = {};
    recentFiles = [];
    tabHistory.clear();
  }

  function toggleExplorer() {
    if (activeRibbonTab === 'files') {
      activeRibbonTab = '';
    } else {
      if (sidebarWidth < 140) {
        layoutState.setSidebarWidth(240);
      }
      activeRibbonTab = 'files';
      // Con el teclado: el árbol recibe el foco para moverse con flechas y abrir con Enter
      void tick().then(() => vaultExplorerRef?.focusTree());
    }
  }

  async function ensureExplorerVisible() {
    if (activeRibbonTab !== 'files' || sidebarWidth < 140) {
      if (sidebarWidth < 140) {
        layoutState.setSidebarWidth(240);
      }
      activeRibbonTab = 'files';
      await tick();
    }
  }

  async function handleBreadcrumbNavigateFolder(folderPath: string) {
    if (isDetachedWindow) return;
    await ensureExplorerVisible();
    vaultExplorerRef?.locateActiveFile(folderPath);
  }

  function toggleSidebar() {
    toggleExplorer();
  }

  function handleSidebarResizeStart(e: MouseEvent | PointerEvent) {
    layoutState.handleSidebarResizeStart(
      e,
      () => { activeRibbonTab = ''; },
      () => { if (!activeRibbonTab) activeRibbonTab = 'files'; }
    );
  }
</script>

<svelte:window
  onblur={handleWindowBlur}
  onkeydowncapture={(e) => {
    // Shift+Escape: cierra el último panel lateral que se abrió (explorador o agente)
    if (e.key === 'Escape' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (closeLastPanel()) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    // Atajo `note_ai`: menú ✨ de la nota activa (también antes que el editor)
    if (matchesShortcut(e, shortcutsConfig.workspace.note_ai)) {
      const rel = currentActiveNonGraphPath;
      if (rel && isMarkdownFile(rel) && !isStandaloneMode) {
        e.preventDefault();
        e.stopPropagation();
        noteAiMenuTab = rel;
      }
      return;
    }
    // Ctrl+Alt+A: adjuntar la selección al agente (antes de que el editor consuma la tecla)
    if (e.ctrlKey && e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      sendSelectionToAgent();
    }
  }}
/>

<div class="workspace-layout synapse-app" class:welcome-active={showWelcomeScreen && !isDetachedWindow}>
  {#if showWelcomeScreen && !isDetachedWindow}
    <WelcomeScreen
      onWorkspaceOpened={handleWorkspaceSelectedFromWelcome}
      onStandaloneFileOpened={handleStandaloneFileSelected}
      canCloseWelcome={hasActiveWorkspaceLoaded}
      onCloseWelcome={() => {
        showWelcomeScreen = false;
      }}
    />
  {/if}
  {#if !isDetachedWindow}
    <!-- 1. BARRA RIBBON IZQUIERDA -->
    <Ribbon bind:activeTab={activeRibbonTab} onAction={handleRibbonAction} onPluginIconsRef={handlePluginIconsRef}/>

    <!-- 2. PANEL LATERAL (EXPLORADOR DE ARCHIVOS DE LA BÓVEDA) -->
    <VaultExplorer
      bind:this={vaultExplorerRef}
      newBoardContent={createDefaultBoardMarkdown}
      onNewBoard={markNewBoard}
      boardLocks={unsavedChanges.boardLocks}
      {activeRibbonTab}
      {sidebarWidth}
      {isResizingSidebar}
      {isConnectedToRust}
      {activeTabPath}
      vaultPath={isStandaloneMode ? undefined : appSettings.lastOpenedFolder}
      {gitStatuses}
      isGitRepo={isStandaloneMode ? false : isGitRepo}
      gitBranch={isStandaloneMode ? null : gitBranch}
      isStandalone={isStandaloneMode}
      onGitPush={(repo) => handleGitPush(repo)}
      {lockedFiles}
      onToggleLockFile={handleToggleLockFile}
      onSelectTab={handleSelectTabFromExplorer}
      isOpenInTab={(p) => openTabPaths.includes(p) || splitTabPaths.includes(p)}
      onOpenReadOnlyCopy={openReadOnlyCopy}
      onOpenVaultFolder={handleOpenVaultFolder}
      onCloseVault={handleCloseVault}
      onDeleteItem={handleDeleteItem}
      onDeleteItems={handleDeleteItems}
      onRenameItem={handleRenameItem}
      onMoveItems={handleMoveItems}
      onResizeStart={handleSidebarResizeStart}
      onCollapse={toggleSidebar}
      pinned={explorerPinned}
      onTogglePin={toggleExplorerPinned}
      onDismiss={dismissFloatingExplorer}
      onRefreshGit={refreshGitStatus}
      onGitRestore={handleGitRestoreFiles}
      onReloadItems={handleReloadItems}
      onOpenDiff={(path, staged) => selectTab(staged ? `diff-staged:${path}` : `diff:${path}`)}
      onOpenRevision={(path, revision) => selectTab(`rev:${revision}:${path}`)}
      onOpenDiffWithRevision={(path, revision) => selectTab(`diff-rev:${revision}:${path}`)}
      onCompareFiles={(a, b) => selectTab(`diff-files:${a}\n${b}`)}
      onOpenWithDrawio={openWithDrawio}
      onOpenInNewWindow={handleOpenInNewWindow}
    />

    {#if activeRibbonTab === 'tags'}
      <TagsExplorer
        {sidebarWidth}
        {isResizingSidebar}
        onSelectNote={(notePath) => selectTab(notePath)}
        onResizeStart={handleSidebarResizeStart}
        onCollapse={toggleSidebar}
      />
    {:else if activeRibbonTab === 'relations'}
      <aside
        class="relations-sidebar-wrapper synapse-right-sidebar"
        style="width: {sidebarWidth}px;"
      >
        <RelationsInspector
          activeNotePath={currentActiveNonGraphPath}
          onSelectNote={(notePath) => (vaultItemStore.get(notePath) ? selectTab(notePath) : handleNavigateLink(notePath))}
        />
        <div
          role="separator"
          tabindex="-1"
          aria-label={t('workspace.resizeRelationsAria')}
          class="sidebar-resizer"
          class:is-resizing={isResizingSidebar}
          onpointerdown={handleSidebarResizeStart}
        ></div>
      </aside>
    {/if}
  {/if}

  {#snippet renderPaneContent(paneTabs: string[], activePath: string | null, isRight: boolean)}
    {#if paneTabs.length === 0 || !activePath || !paneTabs.includes(activePath)}
      <EmptyWorkspace
        hasVaultItems={vaultItemStore.count > 0}
        onCreateNew={(kind) => {
          // En el panel derecho, el archivo nuevo va en una pestaña suya
          if (isRight) handleNewSplitEmptyTab();
          createNewVaultItem((isRight && activeSplitTabPath) || undefined, kind);
        }}
        active={!isQuickOpenOpen}
        {recentFiles}
        onSelectFile={handleSelectQuickOpenFile}
        onRevealFolder={handleBreadcrumbNavigateFolder}
      />
    {:else}
      {#each paneTabs as tabPath (tabPath)}
        <!-- Una copia de pestaña (`copy:<n>:…`) muestra el mismo archivo con su propia vista -->
        {@const tabFile = baseTabPath(tabPath)}
        <!-- Una pestaña se monta la primera vez que se activa y luego se conserva oculta: montar
             todas al restaurar la sesión bloqueaba el arranque (~150 ms por pestaña). -->
        {#if tabPath === activePath || mountedTabs.has(tabPath)}
        {#if tabFile.startsWith("empty:")}
          <div
            class="tab-pane"
            class:hidden={tabPath !== activePath}
          >
            <EmptyWorkspace
              hasVaultItems={vaultItemStore.count > 0}
              onCreateNew={(kind) => createNewVaultItem(tabPath, kind)}
              active={tabPath === activePath && !isQuickOpenOpen}
              {recentFiles}
              onSelectFile={handleSelectQuickOpenFile}
              onRevealFolder={handleBreadcrumbNavigateFolder}
            />
          </div>
        {:else if tabFile.startsWith("diff-files:")}
          {@const [oldFile, newFile] = tabFile.slice("diff-files:".length).split("\n")}
          <div
            class="tab-pane full-pane"
            class:hidden={tabPath !== activePath}
          >
            <DiffViewer
              filePath={newFile}
              compareWith={oldFile}
              vimMode={isVimMode}
              onClose={() => (isRight ? requestCloseSplitTab(tabPath) : requestCloseTab(tabPath))}
            />
          </div>
        {:else if tabFile.startsWith("diff-commit:")}
          {@const rest = tabFile.slice("diff-commit:".length)}
          {@const sep = rest.indexOf(":")}
          {@const revs = rest.slice(0, sep).split("..")}
          <div
            class="tab-pane full-pane"
            class:hidden={tabPath !== activePath}
          >
            <DiffViewer
              filePath={rest.slice(sep + 1)}
              commitRevision={revs.at(-1)}
              fromRevision={revs.length === 2 ? revs[0] : undefined}
              vimMode={isVimMode}
              onClose={() => (isRight ? requestCloseSplitTab(tabPath) : requestCloseTab(tabPath))}
            />
          </div>
        {:else if tabFile.startsWith("diff-rev:")}
          {@const rest = tabFile.slice("diff-rev:".length)}
          {@const firstColonIdx = rest.indexOf(":")}
          {@const rev = firstColonIdx !== -1 ? rest.slice(0, firstColonIdx) : ""}
          {@const fPath = firstColonIdx !== -1 ? rest.slice(firstColonIdx + 1) : rest}
          <div
            class="tab-pane full-pane"
            class:hidden={tabPath !== activePath}
          >
            <DiffViewer
              filePath={fPath}
              isStaged={false}
              baseRevision={rev}
              vimMode={isVimMode}
              onClose={() => (isRight ? requestCloseSplitTab(tabPath) : requestCloseTab(tabPath))}
            />
          </div>
        {:else if tabFile.startsWith("diff:") || tabFile.startsWith("diff-staged:")}
          <div
            class="tab-pane full-pane"
            class:hidden={tabPath !== activePath}
          >
            <DiffViewer
              filePath={tabFile.startsWith("diff-staged:") ? tabFile.slice("diff-staged:".length) : tabFile.slice("diff:".length)}
              isStaged={tabFile.startsWith("diff-staged:")}
              readOnly={tabFile.startsWith("diff-staged:") || !diffEditTabs.has(tabPath)}
              vimMode={isVimMode}
              onRequestEdit={tabFile.startsWith("diff-staged:") ? undefined : () => diffEditTabs.add(tabPath)}
              onClose={() => (isRight ? requestCloseSplitTab(tabPath) : requestCloseTab(tabPath))}
              onOpenStaged={() => selectTab(`diff-staged:${tabFile.slice("diff:".length)}`)}
            />
          </div>
        {:else if tabFile.startsWith(NEWS_TAB) || tabFile === UPDATE_NOTES_TAB}
          <!-- Novedades en memoria (no son archivos del vault) -->
          <div class="tab-pane full-pane" class:hidden={tabPath !== activePath}>
            {#if tabFile === UPDATE_NOTES_TAB}
              <NewsTab
                pendingUpdate
                markdown={updateNotesMarkdown()}
              />
            {:else}
              <NewsTab markdown={newsMarkdown(CHANGELOG_RAW[i18n.locale], appVersion, tabFile.slice(NEWS_TAB.length).replace(/^:/, "") || undefined)} />
            {/if}
          </div>
        {:else if tabFile.startsWith("rev:")}
          {@const rest = tabFile.slice("rev:".length)}
          {@const firstColonIdx = rest.indexOf(":")}
          {@const rev = firstColonIdx !== -1 ? rest.slice(0, firstColonIdx) : ""}
          {@const fPath = firstColonIdx !== -1 ? rest.slice(firstColonIdx + 1) : rest}
          <div
            class="tab-pane full-pane"
            class:hidden={tabPath !== activePath}
          >
            <RevisionViewer
              filePath={fPath}
              revision={rev}
              onClose={() => (isRight ? requestCloseSplitTab(tabPath) : requestCloseTab(tabPath))}
            />
          </div>
        {:else}
          {@const vaultItem = vaultItemStore.get(tabFile) || {
            id: "0",
            title: openedNotes[tabFile]?.title || tabFile,
            relative_path: tabFile,
            abs_path: openedNotes[tabFile]?.abs_path,
          }}
          {@const note = openedNotes[tabFile]}
          {@const content = note?.content ?? ""}
          {@const isLoading = note?.isLoading ?? false}
          {@const isVisibleTab = tabPath === activePath}
          {@const hiddenViewMode = isTabCopy(tabPath) ? modeOfTab(tabPath) : ((note?.viewMode ?? 'reading') as MarkdownViewMode)}
          {@const generatedIndex = isGeneratedOkfIndex(tabFile, content)}
          {@const paneEditing = generatedIndex ? false : !isVisibleTab ? hiddenViewMode !== 'reading' : isRight ? isSplitEditing : isEditing}
          {@const paneViewMode = generatedIndex ? 'reading' : !isVisibleTab ? hiddenViewMode : isRight ? (!isSplitEditing ? 'reading' : splitMarkdownViewMode) : (!isEditing ? 'reading' : markdownViewMode)}
          {@const isDrawing = isDrawingTab(tabFile, content)}
          <div
            class="tab-pane"
            class:hidden={tabPath !== activePath}
            class:full-pane={isDiagramFile(tabFile) ||
              isImageFile(tabFile) ||
              isDrawing ||
              isDrawioFile(tabFile) ||
              isArchimateFile(tabFile) ||
              isCanvasFile(tabFile) ||
              isPdfFile(tabFile) ||
              isExcelFile(tabFile) ||
              isDocxFile(tabFile) ||
              isSelfReloading(tabFile) ||
              isPluginFile(tabFile) ||
              tabFile.startsWith('synapse://')}
          >
            {#if !tabFile.startsWith('synapse://')}
              <BreadCrumb
                path={isStandaloneMode ? (tabPath.split(/[\\/]/).pop() || tabPath) : tabPath}
                fullPath={isStandaloneMode || !appSettings.lastOpenedFolder ? tabFile : `${appSettings.lastOpenedFolder.replace(/[\\/]+$/, '')}/${tabFile}`}
                dragPath={isStandaloneMode ? undefined : tabFile}
                readOnly={isStandaloneMode}
                {isGitRepo}
                {gitStatuses}
                onNavigateFolder={handleBreadcrumbNavigateFolder}
                {renameRequest}
                onRenameFile={(newName) =>
                  handleRenameItem(tabFile, newName).catch((err) => {
                    showWorkspaceToast(
                      t('explorer.errors.rename', { detail: err instanceof Error ? err.message : String(err) }),
                    );
                  })}
                onOpenFileWithDefaultApp={(p) => systemApi.openFileWithDefaultApp(p)}
                onShowItemInFolder={(p) => systemApi.showItemInFolder(p)}
                onOpenInNewWindow={handleOpenInNewWindow}
                onOpenDiff={(p, staged) => selectTab(staged ? `diff-staged:${p}` : `diff:${p}`)}
                onRefreshGit={refreshGitStatus}
                onGitRestore={handleGitRestoreFiles}
              />
            {/if}
            {#if isLoading}
              <div class="content-loading">
                <span class="spinner"></span>
                <span>{t('workspace.loadingFromDisk')}</span>
              </div>
            {:else}
              <!-- Estos visores no se vuelven a montar al recargar: lo hacen ellos, sin perder dónde estaban -->
              {#key isSelfReloading(tabFile) ? undefined : note?.lastReloaded}
                {#if isPluginFile(tabFile) && synapseApp}
                  {#key pluginReloads}
                    <PluginView app={synapseApp} path={tabFile} isActive={tabPath === activePath} />
                  {/key}
                {:else if isArchimateFile(tabFile)}
                  <ArchimateViewer
                    {content}
                    isActive={tabPath === activePath}
                    readOnly={!paneEditing}
                    vimMode={isVimMode}
                    onChange={(updatedContent) => {
                      if (openedNotes[tabFile]) {
                        openedNotes[tabFile].content = updatedContent;
                      }
                      debouncedPersistVaultItemToRust(vaultItem);
                    }}
                  />
                {:else if isCanvasFile(tabFile)}
                  <CanvasEditor
                    {content}
                    filePath={tabFile}
                    isActive={tabPath === activePath}
                    readOnly={!paneEditing || lockedFiles.has(tabFile)}
                    vimMode={isVimMode}
                    readFile={readVaultText}
                    onNavigate={(target: string, options?: { newTab?: boolean }) => handleNavigateLink(target, tabPath, options)}
                    onChange={(updatedContent) => {
                      if (openedNotes[tabFile]) {
                        openedNotes[tabFile].content = updatedContent;
                      }
                      debouncedPersistVaultItemToRust(vaultItem);
                    }}
                  />
                {:else if isDrawioFile(tabFile)}
                  <DrawioViewer
                    filePath={tabFile}
                    format="xml"
                    {content}
                    onSaveXml={(xml) => {
                      if (openedNotes[tabFile]) {
                        openedNotes[tabFile].content = xml;
                      }
                      cancelPendingSave(tabFile);
                      persistVaultItemToRust(vaultItem);
                    }}
                  />
                {:else if isDrawioImage(tabFile) && drawioPngTabs.has(tabPath)}
                  <DrawioViewer
                    filePath={tabFile}
                    format={tabFile.toLowerCase().endsWith(".svg") ? "xmlsvg" : "xmlpng"}
                    onSavedPng={() => {
                      recentSaveTimestamps[tabFile] = Date.now();
                      // Las otras pestañas de la imagen (en lectura) muestran lo recién guardado
                      imageReloads.set(tabFile, Date.now());
                    }}
                    onExit={() => closeDrawioEditor(tabPath)}
                  />
                {:else if isDiagramFile(tabFile)}
                  {#if isD2File(tabFile)}
                    <D2Viewer
                      bind:this={diagramViewers[tabPath]}
                      {content}
                      isActive={tabPath === activePath}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                    />
                  {:else if isPlantUmlFile(tabFile)}
                    <PlantUmlViewer
                      bind:this={diagramViewers[tabPath]}
                      {content}
                      isActive={tabPath === activePath}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                    />
                  {:else if isDbmlFile(tabFile)}
                    <DbmlViewer
                      {content}
                      isActive={tabPath === activePath}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                    />
                  {:else if appSettings.mermaidRenderer === 'mermaidjs'}
                    <MermaidViewer
                      bind:this={diagramViewers[tabPath]}
                      {content}
                      isActive={tabPath === activePath}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                    />
                  {:else}
                    <MermanViewer
                      bind:this={diagramViewers[tabPath]}
                      {content}
                      isActive={tabPath === activePath}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                    />
                  {/if}
                {:else if tabFile.toLowerCase().endsWith('.board.md')}
                  <BoardEditor
                    {content}
                    path={tabFile}
                    vimMode={isVimMode}
                    readOnly={!paneEditing || lockedFiles.has(tabFile)}
                    onChange={(updatedContent) => {
                      if (openedNotes[tabFile]) {
                        openedNotes[tabFile].content = updatedContent;
                      }
                      debouncedPersistVaultItemToRust(vaultItem);
                    }}
                    beforeConvert={() => savedBoardContent(tabFile)}
                    onConverted={() => reloadConvertedBoard(tabFile)}
                  />
                {:else if isDrawing}
                  {#if getExcalidrawViewerForTab(tabPath) === 'obsidian'}
                    <ObsidianExcalidrawViewer
                      bind:this={excalidrawViewers[tabPath]}
                      {content}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      {synapseApp}
                      onSwitchToNative={() => switchExcalidrawViewerForTab(tabPath, 'native')}
                      onNavigate={(target: string, options?: { newTab?: boolean }) => handleNavigateLink(target, undefined, options)}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSave={(savedContent) => {
                        if (savedContent && openedNotes[tabFile]) {
                          openedNotes[tabFile].content = savedContent;
                        }
                        persistVaultItemToRust(vaultItem);
                      }}
                    />
                  {:else}
                    <ExcalidrawViewer
                      bind:this={excalidrawViewers[tabPath]}
                      {content}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      onSwitchToObsidian={() => switchExcalidrawViewerForTab(tabPath, 'obsidian')}
                      onChange={(updatedContent) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedContent;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSave={(savedContent) => {
                        if (savedContent && openedNotes[tabFile]) {
                          openedNotes[tabFile].content = savedContent;
                        }
                        persistVaultItemToRust(vaultItem);
                      }}
                    />
                  {/if}
                {:else if isMarkdownFile(tabFile)}
                  {@const fileStem = (tabPath.split(/[\\/]/).pop() || tabPath).replace(/\.[a-zA-Z0-9]+$/, '')}
                  {@const headingPath = (headingLines[tabPath] ?? -1) >= 0 ? headingPathAt(extractHeadingTree(content), headingLines[tabPath]) : []}
                  <div class="editor-title-row synapse-note-title" class:has-heading-path={headingPath.length > 0}>
                    <button
                      type="button"
                      class="editor-outline-btn editor-outline-btn-wide"
                      class:active={outlineOpenFor === tabPath}
                      aria-label={t('workspace.noteOutline')}
                      aria-expanded={outlineOpenFor === tabPath}
                      title={t('workspace.noteOutline')}
                      onclick={() => (outlineOpenFor = outlineOpenFor === tabPath ? null : tabPath)}
                    >
                      <ListTree size={16} />
                      <span class="editor-outline-btn-label">{t('workspace.noteOutlineLabel')}</span>
                      <ChevronDown size={14} class="editor-outline-btn-chevron" />
                    </button>
                    <button
                      type="button"
                      class="editor-outline-btn"
                      class:active={headingStyleMode === 'numbered'}
                      aria-label={headingStyleMode === 'numbered' ? t('workspace.headingStyleNumbered') : t('workspace.headingStyleHierarchy')}
                      title={headingStyleMode === 'numbered' ? t('workspace.headingStyleNumbered') : t('workspace.headingStyleHierarchy')}
                      onclick={toggleHeadingStyleMode}
                    >
                      <ListOrdered size={16} />
                    </button>
                    {#if paneViewMode === 'reading'}
                      <button
                        type="button"
                        class="editor-outline-btn"
                        aria-label={t('workspace.expandAllHeadings')}
                        title={t('workspace.expandAllHeadings')}
                        onclick={() => markdownViewers[tabPath]?.foldAllHeadings(false)}
                      >
                        <ChevronsUpDown size={16} />
                      </button>
                      <button
                        type="button"
                        class="editor-outline-btn"
                        aria-label={t('workspace.collapseAllHeadings')}
                        title={t('workspace.collapseAllHeadings')}
                        onclick={() => markdownViewers[tabPath]?.foldAllHeadings(true)}
                      >
                        <ChevronsDownUp size={16} />
                      </button>
                    {/if}
                    {#if outlineOpenFor === tabPath}
                      <HeadingOutline
                        {content}
                        currentLine={headingLines[tabPath] ?? -1}
                        numbered={headingStyleMode === 'numbered'}
                        onToggleNumbered={toggleHeadingStyleMode}
                        onClose={() => (outlineOpenFor = null)}
                        onSelect={(h) => {
                          outlineOpenFor = null;
                          pendingScrollHeadings[tabPath] = { text: h.raw, id: ++headingRequestId };
                        }}
                      />
                    {/if}
                  {#if headingPath.length > 0}
                    <nav class="editor-heading-path" aria-label={t('workspace.noteLocationAria')}>
                      <span class="editor-heading-path-inner">{#each headingPath as h, i (h.line)}{#if i > 0}<span class="editor-heading-sep">›</span>{/if}<button type="button" class="editor-heading-crumb" class:current={i === headingPath.length - 1} onclick={() => (pendingScrollHeadings[tabPath] = { text: h.raw, id: ++headingRequestId })}>{h.text}</button>{/each}</span>
                    </nav>
                  {:else}
                  <!-- El campo toma el ancho de su texto para que la ruta de títulos quede a continuación -->
                  <span class="editor-title-sizer" data-value={fileStem || t('workspace.fileTitlePlaceholder')}>
                  <input
                    type="text"
                    size="1"
                    class="editor-title-input"
                    readonly={editingTitleFor !== tabPath}
                    onclick={() => {
                      if (editingTitleFor === tabPath) return;
                      if (titleClickTimer) clearTimeout(titleClickTimer);
                      titleClickTimer = setTimeout(() => {
                        titleClickTimer = null;
                        if (editingTitleFor !== tabPath) {
                          outlineOpenFor = outlineOpenFor === tabPath ? null : tabPath;
                        }
                      }, 220);
                    }}
                    ondblclick={(e) => {
                      if (titleClickTimer) {
                        clearTimeout(titleClickTimer);
                        titleClickTimer = null;
                      }
                      outlineOpenFor = null;
                      editingTitleFor = tabPath;
                      const target = e.currentTarget as HTMLInputElement;
                      tick().then(() => {
                        target.focus();
                        target.select();
                      });
                    }}
                    title={editingTitleFor === tabPath ? undefined : t('workspace.clickForOutlineTitle')}
                    value={fileStem}
                    oninput={(e) => {
                      const target = e.currentTarget as HTMLInputElement;
                      const sizer = target.parentElement;
                      if (sizer) sizer.dataset.value = target.value || t('workspace.fileTitlePlaceholder');
                    }}
                    onchange={(e) => {
                      const target = e.currentTarget as HTMLInputElement;
                      handleTitleInputChange(vaultItem, target.value, target);
                    }}
                    onblur={() => {
                      if (editingTitleFor === tabPath) editingTitleFor = null;
                    }}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Escape') {
                        if (e.key === 'Escape') {
                          e.currentTarget.value = fileStem;
                          const sizer = e.currentTarget.parentElement;
                          if (sizer) sizer.dataset.value = fileStem || t('workspace.fileTitlePlaceholder');
                        }
                        editingTitleFor = null;
                        e.currentTarget.blur();
                      }
                    }}
                    placeholder={t('workspace.fileTitlePlaceholder')}
                  />
                  </span>
                  {/if}
                    <span class="editor-title-spacer"></span>
                    {#if isMarkdownFile(tabPath) && !isStandaloneMode}
                      <NoteAiMenu
                        bind:open={() => noteAiMenuTab === tabPath, (v) => (noteAiMenuTab = v ? tabPath : null)}
                        shortcut={shortcutsConfig.workspace.note_ai}
                        onRun={(action) => runNoteAiAction(tabPath, action)}
                      />
                    {/if}
                    {#if isMarkdownFile(tabPath) && paneEditing}
                      <TableInsertButton getView={() => markdownViewers[tabPath]?.getView()} />
                    {/if}
                    {#if isMarkdownFile(tabPath)}
                      <button
                        type="button"
                        class="editor-outline-btn editor-copy-btn"
                        aria-label={t('replyCopy.copy')}
                        title={t('replyCopy.hint')}
                        onclick={() => copyNote(content, tabPath)}
                      >
                        {#if copiedNote === tabPath}<Check size={16} />{:else}<Copy size={16} />{/if}
                      </button>
                    {/if}
                  </div>

                  <div class="editor-main-content">
                    <MarkdownViewer
                      bind:this={markdownViewers[tabPath]}
                      onHeadingLineChange={(line) => (headingLines[tabPath] = line)}
                      onJump={(from, to) => {
                        if (tabPath !== activeTabPath || performance.now() <= jumpSuppressedUntil) return;
                        tabHistory.recordJump(tabPath, from, to, 1);
                        suppressJumps();
                      }}
                      {content}
                      filePath={tabFile}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      viewMode={paneViewMode}
                      isActive={tabPath === activePath}
                      {headingStyleMode}
                      scrollToTerms={pendingScrollTerms[tabPath]}
                      scrollToHeading={pendingScrollHeadings[tabPath]}
                      onNavigate={(target: string, options?: { newTab?: boolean }) => handleNavigateLink(target, tabPath, options)}
                      onChange={(updatedMarkdown: string) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedMarkdown;
                        }
                        const fm = updatedMarkdown.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
                        const titleMatch = fm?.[1].match(/^title:[ \t]*(.+)$/m);
                        const nextTitle = titleMatch?.[1]?.trim().replace(/^["']|["']$/g, '').trim();
                        if (nextTitle && openedNotes[tabFile] && openedNotes[tabFile].title !== nextTitle) {
                          openedNotes[tabFile].title = nextTitle;
                          vaultItem.title = nextTitle;
                          vaultItemStore.patch(tabFile, { title: nextTitle });
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                      editorExtensions={pluginEditorExtensions}
                      gitBaseContent={gitBaseContents[tabFile] ?? null}
                      {gitStatuses}
                      {lockedFiles}
                      isMarkdown={true}
                    />
                    {#if paneEditing}
                      <NoteAiSelectionToolbar getView={() => markdownViewers[tabPath]?.getView()} aiEnabled={!isStandaloneMode && !!appSettings.lastOpenedFolder} cwd={appSettings.lastOpenedFolder ?? ''} note={tabPath.split('/').pop() ?? tabPath} />
                    {/if}
                  </div>
                {:else if tabFile.startsWith(AGENT_IMAGE_TAB_PREFIX)}
                  {@const agentImg = agentImages.get(tabFile)}
                  {#if agentImg}
                    <div class="agent-image-pane">
                      <div class="agent-image-bar">
                        <span>{t('workspace.agentImageSession')}</span>
                        <button type="button" class="agent-image-save" onclick={() => saveAgentImage(tabFile)}>
                          <ImageDown size={14} /> {t('workspace.saveInVault')}
                        </button>
                      </div>
                      <ImageViewer src={`data:${agentImg.mimeType};base64,${agentImg.data}`} alt={agentImg.name} />
                    </div>
                  {:else}
                    <div class="agent-image-missing">{t('workspace.agentImageExpired')}</div>
                  {/if}
                {:else if tabFile.startsWith("synapse://graph")}
                  {@const targetFocus = tabFile.slice("synapse://graph".length).replace(/^:/, "") || currentActiveNonGraphPath}
                  <GraphViewer
                    activeNotePath={targetFocus}
                    onSelectNote={(notePath: string) => selectTab(notePath)}
                  />
                {:else if isImageFile(tabFile)}
                  <ImageViewer
                    reloadKey={imageReloads.get(tabFile)}
                    src={note?.abs_path || tabPath}
                    alt={vaultItem.title || tabPath}
                    {content}
                    drawio={isDrawioImage(tabFile)}
                    onEditWithDrawio={() => {
                      const editor = otherEditorTab(tabPath);
                      if (editor) focusTab(editor);
                      else drawioPngTabs.add(tabPath);
                    }}
                  />
                {:else if isPdfFile(tabFile)}
                  <PdfViewer
                    bind:this={pdfViewers[tabPath]}
                    src={tabFile}
                    reloadKey={note?.lastReloaded || 0}
                    onDirtyChange={(dirty) => {
                      if (dirty) {
                        syncState = "saving";
                      }
                    }}
                    onSaved={() => {
                      syncState = "synced";
                    }}
                  />
                {:else if isExcelFile(tabFile)}
                  <SpreadsheetViewer bind:this={officeViewers[tabPath]} path={tabFile} reloadKey={note?.lastReloaded || 0} />
                {:else if isDocxFile(tabFile)}
                  <DocxViewer bind:this={officeViewers[tabPath]} path={tabFile} reloadKey={note?.lastReloaded || 0} />
                {:else if isModelFile(tabFile)}
                  <ModelViewer path={tabFile} reloadKey={note?.lastReloaded || 0} />
                {:else if isMediaFile(tabFile)}
                  <MediaViewer path={tabFile} reloadKey={note?.lastReloaded || 0} />
                {:else if isNotebookFile(tabFile)}
                  <NotebookViewer
                    bind:this={officeViewers[tabPath]}
                    path={tabFile}
                    reloadKey={note?.lastReloaded || 0}
                    onNavigate={(target: string, options?: { newTab?: boolean }) => handleNavigateLink(target, tabPath, options)}
                  />
                {:else if !paneEditing && isOpenApiContent(tabFile, content)}
                  <!-- OpenAPI/Swagger: Scalar en Lectura; en Edición cae en el editor de código -->
                  <div class="editor-main-content openapi-pane">
                    <OpenApiViewer {content} path={tabFile} readFile={readVaultText} watchFiles />
                  </div>
                {:else if isCodeFile(tabFile)}
                  <div class="editor-main-content code-file-pane">
                    {#if /\.(ya?ml|json)$/i.test(tabFile)}
                      <!-- Índice de claves del YAML/JSON (como el de títulos de Markdown) -->
                      <button
                        type="button"
                        class="editor-outline-btn code-outline-btn"
                        class:active={outlineOpenFor === tabPath}
                        aria-label={t('workspace.keysOutline')}
                        title={t('workspace.keysOutline')}
                        onclick={() => (outlineOpenFor = outlineOpenFor === tabPath ? null : tabPath)}
                      >
                        <ListTree size={16} />
                      </button>
                      {#if outlineOpenFor === tabPath}
                        {@const keyTree = extractKeyTree(content)}
                        <div class="code-outline-anchor">
                          <HeadingOutline
                            {content}
                            nodes={keyTree}
                            align="right"
                            label={t('workspace.keysOutline')}
                            emptyText={t('workspace.noKeysFound')}
                            showLevel={false}
                            searchPlaceholder={t('workspace.searchKeyPlaceholder')}
                            currentLine={keyLineAt(keyTree, tabSelections[tabPath]?.cursorLine ?? 1)}
                            onClose={() => (outlineOpenFor = null)}
                            onSelect={(h) => {
                              outlineOpenFor = null;
                              refJumps[tabFile] = h.raw;
                            }}
                          />
                        </div>
                      {/if}
                    {/if}
                    <CodeEditor
                      bind:this={codeEditors[tabPath]}
                      {content}
                      readOnly={!paneEditing}
                      vimMode={isVimMode}
                      softWrap={isSoftWrap}
                      onRequestEdit={generatedIndex ? undefined : () => enterCodeEditMode(tabPath, isRight)}
                      mode={/\.ya?ml$/i.test(tabFile) ? 'yaml' : /\.json$/i.test(tabFile) ? 'json' : /\.sql$/i.test(tabFile) ? 'sql' : 'markdown'}
                      filePath={tabFile}
                      gitBaseContent={gitBaseContents[tabFile] ?? null}
                      scrollToTerms={pendingScrollTerms[tabPath]}
                      onOpenRef={openJsonRef}
                      onNotify={showWorkspaceToast}
                      jumpPointer={refJumps[tabFile] ?? null}
                      onJumped={() => delete refJumps[tabFile]}
                      onChange={(updatedCode) => {
                        if (openedNotes[tabFile]) {
                          openedNotes[tabFile].content = updatedCode;
                        }
                        debouncedPersistVaultItemToRust(vaultItem);
                      }}
                      onSelectionChange={(info: SelectionInfo) => handleSelectionChange(tabPath, info)}
                    />
                  </div>
                {:else}
                  <div class="editor-main-content">
                    <pre
                      style="padding: 24px; font-family: var(--code-font, monospace); white-space: pre-wrap; overflow-y: auto; height: 100%;">{content}</pre>
                  </div>
                {/if}
              {/key}
            {/if}
          </div>
        {/if}
        {/if}
      {/each}
    {/if}
  {/snippet}

  <!-- 3. ÁREA DE TRABAJO PRINCIPAL -->
  <main class="main-workspace synapse-main" class:is-resizing={isResizingSidebar || isResizingSplit}>
    {#if !isSplit}
      <!-- MODO NORMAL: UN SOLO PANEL -->
      <WorkspacePane
        paneId="single"
        bind:isEditing
        tabs={tabsInfo}
        {activeTabPath}
        {canGoBack}
        {canGoForward}
        onNavigateBack={navigateBack}
        onNavigateForward={navigateForward}
        isMarkdownFile={isMarkdownTab}
        showViewToggle={(hasActiveContent && !isGeneratedOkfIndex(activeFile ?? '', openedNotes[activeFile ?? '']?.content ?? '')) || isDrawioImage(activeFile) || isEditableDiffTab(activeTabPath)}
        markdownViewMode={!isEditing ? "reading" : markdownViewMode}
        onChangeMarkdownView={handleChangeMarkdownView}
        title={getTabDisplayTitle(activeTabPath, currentVaultItem.relative_path || currentVaultItem.title)}
        showSaveButton={(!autoSave || (!!activeTabPath && lockedFiles.has(activeTabPath))) &&
          isEditing &&
          !!activeTabPath &&
          !isSyntheticTab(activeTabPath) &&
          (!currentVaultItem.relative_path ||
            isMarkdownFile(currentVaultItem.relative_path) ||
            isCodeFile(currentVaultItem.relative_path) ||
            isDrawingTab(currentVaultItem.relative_path, activeContent) ||
            isPdfFile(currentVaultItem.relative_path))}
        showWindowControls={true}
        isSplitActive={false}
        bind:containerRef={editorContainerRef}
        showSplitDropZoneOverlay={isDragOverSplitRight}
        onSelectTab={(path) => selectTab(path)}
        onRenameTab={isStandaloneMode ? undefined : (p) => requestRenameTab(p, selectTab)}
        {fullPathOf}
        onCloseTab={(path) => requestCloseTab(path)}
        onCloseAllTabs={requestCloseAllTabs}
        onCloseOtherTabs={requestCloseOtherTabs}
        onCloseTabsToRight={requestCloseTabsToRight}
        onOpenInNewWindow={handleOpenInNewWindow}
        onReorderTab={reorderTab}
        onReceiveTab={receiveTabFromOtherWindow}
        onNewTab={handleNewEmptyTab}
        onNewFile={() => createNewVaultItem()}
        onOpenQuickOpen={openQuickOpenModal}
        onSplitView={handleSplitView}
        onDuplicateTab={(p) => duplicateTab(p, 'left')}
        onToggleView={toggleViewMode}
        onSave={() => {
          if (activeTabPath && currentVaultItem.relative_path) {
            requestManualSave(currentVaultItem);
          }
        }}
        onOpenCommandPalette={() => (isPaletteOpen = true)}
        onHeaderAction={(a) => handleHeaderAction(a, 'left')}
        onToggleAgent={() => setAgentPanelOpen(!isAgentPanelOpen)}
        isAgentOpen={isAgentPanelOpen}
        onPointerDown={() => { activeFocusedPane = 'left'; }}
        onDragOver={handleEditorDragOver}
        onDragLeave={handleEditorDragLeave}
        onDrop={handleEditorDrop}
      >
        {@render renderPaneContent(openTabPaths, activeTabPath, false)}
      </WorkspacePane>
    {:else}
      <!-- MODO DIVIDIDO: DOS PANELES LADO A LADO -->
      <div class="split-workspace-container" bind:this={splitContainerRef}>
        <!-- PANEL IZQUIERDO -->
        <WorkspacePane
          paneId="left"
          isSplit={true}
          style="width: {splitRatio}%;"
          bind:isEditing
          tabs={tabsInfo}
          {activeTabPath}
          {canGoBack}
          {canGoForward}
          onNavigateBack={navigateBack}
          onNavigateForward={navigateForward}
          isMarkdownFile={isMarkdownTab}
          showViewToggle={(hasActiveContent && !isGeneratedOkfIndex(activeFile ?? '', openedNotes[activeFile ?? '']?.content ?? '')) || isDrawioImage(activeFile) || isEditableDiffTab(activeTabPath)}
          markdownViewMode={!isEditing ? "reading" : markdownViewMode}
          onChangeMarkdownView={handleChangeMarkdownView}
          title={getTabDisplayTitle(activeTabPath, currentVaultItem.relative_path || currentVaultItem.title)}
          showSaveButton={(!autoSave || (!!activeTabPath && lockedFiles.has(activeTabPath))) &&
            isEditing &&
            !!activeTabPath &&
            !isSyntheticTab(activeTabPath) &&
            (!currentVaultItem.relative_path ||
              isMarkdownFile(currentVaultItem.relative_path) ||
              isCodeFile(currentVaultItem.relative_path) ||
              isDrawingTab(currentVaultItem.relative_path, activeContent) ||
              isPdfFile(currentVaultItem.relative_path))}
          showWindowControls={false}
          isSplitActive={true}
          onSelectTab={(path) => selectTab(path)}
        onRenameTab={isStandaloneMode ? undefined : (p) => requestRenameTab(p, selectTab)}
        {fullPathOf}
          onCloseTab={(path) => requestCloseTab(path)}
          onCloseAllTabs={requestCloseAllTabs}
          onCloseOtherTabs={requestCloseOtherTabs}
          onCloseTabsToRight={requestCloseTabsToRight}
          onOpenInNewWindow={handleOpenInNewWindow}
          onReorderTab={reorderTab}
          onReceiveTab={(p, idx, src) => receiveTabFromSplitOrWindow(p, false, idx, src)}
          onNewTab={handleNewEmptyTab}
          onNewFile={() => createNewVaultItem()}
          onOpenQuickOpen={openQuickOpenModal}
          onSplitView={handleSplitView}
          onDuplicateTab={(p) => duplicateTab(p, 'left')}
          onToggleView={toggleViewMode}
          onSave={() => {
            if (activeTabPath && currentVaultItem.relative_path) {
              requestManualSave(currentVaultItem);
            }
          }}
          onOpenCommandPalette={() => (isPaletteOpen = true)}
          onToggleAgent={() => setAgentPanelOpen(!isAgentPanelOpen)}
          isAgentOpen={isAgentPanelOpen}
          onPointerDown={() => { activeFocusedPane = 'left'; }}
          onDragOver={(e) => handlePaneDragOver(e, 'left')}
          onDrop={(e) => handlePaneDrop(e, 'left')}
        >
          {@render renderPaneContent(openTabPaths, activeTabPath, false)}
        </WorkspacePane>

        <!-- DIVISOR REDIMENSIONABLE -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="split-resizer"
          class:is-resizing={isResizingSplit}
          onpointerdown={handleSplitResizeStart}
          title={t('workspace.resizePanesTitle')}
        >
          <div class="split-resizer-line"></div>
        </div>

        <!-- PANEL DERECHO -->
        <WorkspacePane
          paneId="right"
          isSplit={true}
          style="width: {100 - splitRatio}%;"
          bind:isEditing={isSplitEditing}
          tabs={rightTabsInfo}
          activeTabPath={activeSplitTabPath}
          canGoBack={false}
          canGoForward={false}
          isMarkdownFile={isMarkdownSplitTab}
          showViewToggle={(hasActiveSplitContent && !isGeneratedOkfIndex(activeSplitFile ?? '', openedNotes[activeSplitFile ?? '']?.content ?? '')) || isDrawioImage(activeSplitFile) || isEditableDiffTab(activeSplitTabPath)}
          markdownViewMode={!isSplitEditing ? "reading" : splitMarkdownViewMode}
          onChangeMarkdownView={handleChangeSplitMarkdownView}
          title={getTabDisplayTitle(activeSplitTabPath, currentSplitVaultItem.relative_path || currentSplitVaultItem.title)}
          showSaveButton={(!autoSave || (!!activeSplitTabPath && lockedFiles.has(activeSplitTabPath))) &&
            isSplitEditing &&
            !!activeSplitTabPath &&
            !isSyntheticTab(activeSplitTabPath) &&
            (!currentSplitVaultItem.relative_path ||
              isMarkdownFile(currentSplitVaultItem.relative_path) ||
              isCodeFile(currentSplitVaultItem.relative_path) ||
              isDrawingTab(currentSplitVaultItem.relative_path, openedNotes[activeSplitTabPath]?.content) ||
              isPdfFile(currentSplitVaultItem.relative_path))}
          showWindowControls={true}
          isSplitActive={true}
          onSelectTab={(path) => selectSplitTab(path)}
          onRenameTab={isStandaloneMode ? undefined : (p) => requestRenameTab(p, selectSplitTab)}
          {fullPathOf}
          onCloseTab={(path) => requestCloseSplitTab(path)}
          onCloseAllTabs={closeAllSplitTabs}
          onCloseOtherTabs={closeOtherSplitTabs}
          onCloseTabsToRight={closeSplitTabsToRight}
          onOpenInNewWindow={handleOpenInNewWindow}
          onReorderTab={reorderSplitTab}
          onReceiveTab={(p, idx, src) => receiveTabFromSplitOrWindow(p, true, idx, src)}
          onNewTab={handleNewSplitEmptyTab}
          onNewFile={() => createNewVaultItem()}
          onOpenQuickOpen={openQuickOpenModal}
          onSplitView={handleSplitView}
          onDuplicateTab={(p) => duplicateTab(p, 'right')}
          onToggleView={toggleSplitViewMode}
          onSave={() => {
            if (activeSplitTabPath && currentSplitVaultItem.relative_path) {
              requestManualSave(currentSplitVaultItem);
            }
          }}
          onOpenCommandPalette={() => (isPaletteOpen = true)}
          onToggleAgent={() => setAgentPanelOpen(!isAgentPanelOpen)}
          isAgentOpen={isAgentPanelOpen}
          onPointerDown={() => { activeFocusedPane = 'right'; }}
          onDragOver={(e) => handlePaneDragOver(e, 'right')}
          onDrop={(e) => handlePaneDrop(e, 'right')}
        >
          {@render renderPaneContent(splitTabPaths, activeSplitTabPath, true)}
        </WorkspacePane>
      </div>
    {/if}

    <!-- BARRA DE ESTADO INFERIOR -->
    <StatusBar
      wordCount={vaultItemStore.count > 0 && currentFocusedTabPath ? displayWordCount : 0}
      charCount={vaultItemStore.count > 0 && currentFocusedTabPath ? displayCharCount : 0}
      line={vaultItemStore.count > 0 && currentFocusedTabPath ? displayLine : 0}
      col={vaultItemStore.count > 0 && currentFocusedTabPath ? displayCol : 0}
      hasSelection={vaultItemStore.count > 0 && !!currentFocusedTabPath && currentSelection.hasSelection}
      syncStatus={syncState}
      isVimMode={isVimMode}
      showSoftWrap={isEditingCodeMirror}
      isSoftWrap={isSoftWrap}
      encoding={currentEncoding}
      isMarkdownFile={isMarkdownTab}
      markdownViewMode={!isEditing ? 'reading' : markdownViewMode}
      mcpStatus={mcpStatus}
      pluginStatusContainerRef={handlePluginStatusBarRef}
      onToggleMcp={handleToggleMcp}
      onCopyMcpUrl={copyMcpUrlToClipboard}
      onToggleVim={() => appSettings.toggleVimMode()}
      onToggleSoftWrap={() => appSettings.toggleSoftWrap()}
      onToggleMarkdownView={toggleMarkdownViewMode}
      onChangeMarkdownView={handleChangeMarkdownView}
      onOpenCommandPalette={() => (isPaletteOpen = true)}
      onChangeEncoding={handleChangeEncoding}
      onOpenFile={openFromAgentChat}
    />
    <NoteAiStar />
  </main>

  {#if (isAgentPanelOpen || agentPanelMounted) && !isDetachedWindow && !showWelcomeScreen}
    <AcpPanel
      open={isAgentPanelOpen}
      cwd={isStandaloneMode ? null : (appSettings.lastOpenedFolder ?? null)}
      onClose={() => setAgentPanelOpen(false)}
      onOpenSettings={openAgentSettings}
      onOpenNote={openFromAgentChat}
      onOutsideFile={openOutsideFileFromAgent}
    />
  {/if}

  <!-- Permisos que pide el MCP (por ejemplo, consultar otra bóveda) -->
  {#if !isDetachedWindow}<McpConfirm />{/if}

  <!-- 4. PALETA DE COMANDOS (OVERLAY CTRL+P) -->
  <CommandPalette bind:isOpen={isPaletteOpen}/>
  <ThemePicker bind:isOpen={isThemePickerOpen} />
  <GitMissingDialog bind:open={gitMissingOpen} />
  {#if linkChoice}
  <LinkChooser
    target={linkChoice.target}
    candidates={linkChoice.candidates}
    canFix={linkChoice.canFix}
    onPick={onLinkChosen}
    onClose={() => (linkChoice = null)}
  />
{/if}
<ZoomDialog bind:open={zoomDialogOpen} />
  {#if !isDetachedWindow}
    <UpdateNotice onShowNotes={() => { appUpdates.noticeOpen = false; selectTab(UPDATE_NOTES_TAB); }} />
  {/if}
  <ShortcutsPanel bind:isOpen={isShortcutsPanelOpen}/>

  <!-- 5. BUSCADOR RÁPIDO DE ARCHIVOS (OVERLAY CTRL+O) -->
  <QuickOpen
    bind:isOpen={isQuickOpenOpen}
    bind:searchQuery={quickOpenSearchQuery}
    {recentFiles}
    onSelectFile={handleSelectQuickOpenFile}
    onRevealFolder={handleBreadcrumbNavigateFolder}
  />

  <!-- 6. BÚSQUEDA EN EL CONTENIDO DE NOTAS (FULL-TEXT SEARCH CTRL+SHIFT+F) -->
  <FullTextSearch
    bind:isOpen={isFullTextSearchOpen}
    bind:searchQuery={ftsSearchQuery}
    onSelectHit={handleSelectFullTextHit}
  />

  {#if noteAi.open}
    <NoteAiWindow onConfigureAgent={openAgentSettings}>
      {#if agentStore.noteChat}
        <AcpChat
          cwd={appSettings.lastOpenedFolder ?? null}
          onOpenSettings={openAgentSettings}
          onOpenNote={openFromAgentChat}
          onOutsideFile={openOutsideFileFromAgent}
          conv={agentStore.noteChat}
        />
      {/if}
    </NoteAiWindow>
  {/if}
  <SettingsPanel
    bind:open={isSettingsOpen}
    bind:section={settingsSection}
    onOpenLogViewer={() => {
      isSettingsOpen = false;
      isLogViewerOpen = true;
    }}
  />
  <LogViewerDialog bind:open={isLogViewerOpen} />

  <!-- 7. GESTOR Y EXPLORADOR DE PLUGINS DE LA COMUNIDAD DE OBSIDIAN -->
  <PluginApprovalDialog />
  <CommunityPluginsModal
    bind:open={isPluginsModalOpen}
    app={synapseApp}
    repository={vaultRepository}
  />

  <!-- 8. DIÁLOGO DE ADVERTENCIA PARA ARCHIVOS BLOQUEADOS CON CAMBIOS SIN PERSISTIR -->
  <UnsavedChangesDialog
    bind:open={unsavedDialogOpen}
    files={unsavedDialogFiles}
    isWindowClose={unsavedDialogIsWindowClose}
    isManualSave={pendingCloseAction?.type === 'manual-save'}
    isRename={pendingCloseAction?.type === 'rename'}
    loading={isForceSavingUnsaved}
    onAbort={handleUnsavedDialogAbort}
    onDiscard={handleUnsavedDialogDiscard}
    onForceSave={handleUnsavedDialogForceSave}
  />

  <!-- Índice (Ctrl+F12) centrado: se mueve por la cabecera y se redimensiona por los bordes -->
  {#if outlineDialogFor}
    {@const tab = outlineDialogFor}
    {@const o = outlineFor(tab)}
    <ResizableDialog
      open={true}
      onClose={() => (outlineDialogFor = null)}
      title={isKeyOutlineFile(tab) ? t('workspace.keysOutline') : t('workspace.noteOutline')}
      description={tab.split("/").pop() ?? tab}
      sizeKey="synapse.outlineDialog.size"
      defaultSize={{ w: 760, h: 620 }}
      minSize={{ w: 320, h: 240 }}
      class="outline-dialog"
      bodyPadding="0"
    >
      {#snippet icon()}<ListTree size={20} />{/snippet}
      <HeadingOutline
        content={o.text}
        nodes={o.nodes}
        embedded
        label={isKeyOutlineFile(tab) ? t('workspace.keysOutline') : t('workspace.noteOutline')}
        emptyText={isKeyOutlineFile(tab) ? t('workspace.noKeysFound') : t('workspace.noHeadingsFound')}
        showLevel={!isKeyOutlineFile(tab)}
        numbered={!isKeyOutlineFile(tab) && headingStyleMode === 'numbered'}
        onToggleNumbered={isKeyOutlineFile(tab) ? undefined : toggleHeadingStyleMode}
        searchPlaceholder={isKeyOutlineFile(tab) ? t('workspace.searchKeyPlaceholder') : t('workspace.searchHeadingPlaceholder')}
        currentLine={o.current}
        onClose={() => (outlineDialogFor = null)}
        onSelect={(h) => selectOutlineEntry(tab, h)}
      />
    </ResizableDialog>
  {/if}

  <!-- 9. DIÁLOGOS DE GESTIÓN DE GIT (BRANCHES, COMMITS, HISTORIAL DE ARCHIVO) -->
  <GitManagementDialogs
    {gitBranch}
    {gitStatuses}
    onRefreshGit={refreshGitStatus}
    onViewRevision={(p, rev) => selectTab(`rev:${rev}:${p}`)}
    onDiffRevision={(p, rev) => selectTab(`diff-rev:${rev}:${p}`)}
    onPatchRevision={(p, rev) => selectTab(`diff-commit:${rev}:${p}`)}
    onCompareRevisions={(p, from, to) => selectTab(`diff-commit:${from}..${to}:${p}`)}
    onAskAgent={(p, from, to, message) => agentStore.askAboutRevisions({ path: vaultAbs(p), name: p.split('/').pop() || p }, from, to, message)}
  />

  {#if workspaceToastMessage}
    <div class="workspace-toast">
      <Check class="workspace-toast-icon" />
      <span>{workspaceToastMessage}</span>
    </div>
  {/if}
</div>

<style>
  .workspace-layout {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    flex-direction: row;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
    overscroll-behavior: none;
    background-color: var(--bg-primary, #ffffff);
  }

  .workspace-layout.welcome-active > :not(:global(.welcome-root)) {
    display: none !important;
  }

  :global(body.is-resizing-col) {
    cursor: col-resize !important;
    user-select: none !important;
  }

  .main-workspace {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    overflow: hidden;
  }

  .main-workspace.is-resizing {
    pointer-events: none;
    user-select: none;
  }

  .tab-pane {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    flex: 1;
    overflow: hidden;
  }

  .tab-pane.hidden {
    display: none !important;
  }

  .tab-pane.full-pane {
    padding: 0;
  }

  .content-loading {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    height: 100%;
    color: var(--text-secondary, #656d76);
    font-size: 14px;
  }

  .spinner {
    width: 16px;
    height: 16px;
    border: 2px solid var(--border-primary, #d0d7de);
    border-top-color: var(--accent, #0969da);
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .editor-title-input {
    font-size: 24px;
    font-weight: 700;
    color: var(--text-primary, #1f2328);
    background: transparent;
    border: none;
    outline: none;
    padding: 16px 24px 8px 24px;
    font-family: inherit;
  }

  .editor-title-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 16px 8px;
  }

  .editor-title-row.has-heading-path {
    padding: 8px 16px;
    border-bottom: 1px solid var(--border-primary, rgba(0, 0, 0, 0.08));
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04);
  }

  .editor-title-sizer {
    display: inline-grid;
    min-width: 0;
    max-width: 70%;
    flex: 0 1 auto;
  }

  .editor-title-sizer::after,
  .editor-title-sizer .editor-title-input {
    grid-area: 1 / 1;
    min-width: 0;
    width: auto;
    font-size: 24px;
    font-weight: 700;
    font-family: inherit;
    padding: 0;
  }

  .editor-title-sizer::after {
    content: attr(data-value) ' ';
    visibility: hidden;
    white-space: pre;
    overflow: hidden;
  }

  .editor-title-spacer {
    flex: 1;
  }

  .editor-title-input[readonly] {
    cursor: pointer;
  }

  .editor-title-sizer .editor-title-input:not([readonly]) {
    background: var(--bg-secondary, rgba(127, 127, 127, 0.08));
    border: 1px solid var(--accent, #2563eb);
    border-radius: 6px;
    padding: 2px 8px;
    margin: -3px -9px;
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent, #2563eb) 20%, transparent);
    cursor: text;
  }

  .editor-heading-path {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    /* Si no entra, se recorta por la izquierda: siempre se ve el título actual */
    direction: rtl;
    text-align: left;
    font-size: 18px;
    color: var(--text-secondary, #656d76);
  }

  .editor-heading-path-inner {
    direction: ltr;
    unicode-bidi: isolate;
  }

  .editor-heading-sep {
    margin: 0 4px;
    opacity: 0.6;
  }

  .editor-heading-crumb {
    border: none;
    background: transparent;
    padding: 2px 3px;
    border-radius: 4px;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }

  .editor-heading-crumb:hover {
    background: var(--bg-hover, rgba(0, 0, 0, 0.06));
    color: var(--text-primary, #1f2328);
  }

  .editor-heading-crumb.current {
    color: var(--text-primary, #1f2328);
    font-weight: 600;
  }

  .editor-outline-btn {
    align-self: center;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: 4px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
  }

  .code-file-pane {
    position: relative;
  }
  .code-outline-btn {
    position: absolute;
    top: 4px;
    right: 18px;
    z-index: 5;
    margin: 0;
    background: var(--bg-primary, #fff);
    border: 1px solid var(--border-secondary, #e1e4e8);
  }
  .code-outline-anchor {
    position: absolute;
    top: 34px;
    right: 18px;
    z-index: 50;
  }
  .code-outline-anchor :global(.heading-outline) {
    top: 0;
    left: auto;
    right: 0;
  }

  .editor-outline-btn:hover,
  .editor-outline-btn.active {
    background: var(--bg-hover, rgba(0, 0, 0, 0.06));
    color: var(--text-primary, #1f2328);
  }

  /* Botón del índice de la nota: más ancho, con etiqueta y flecha, para distinguirlo de los iconos vecinos */
  .editor-outline-btn-wide {
    gap: 6px;
    height: 24px;
    padding: 0 8px 0 7px;
    border: 1px solid var(--border-primary, rgba(0, 0, 0, 0.15));
    background: var(--bg-primary, transparent);
    color: var(--text-primary, #1f2328);
    font-size: 13px;
    line-height: 1;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .editor-outline-btn-wide :global(.editor-outline-btn-chevron) {
    color: var(--text-secondary, #656d76);
    transition: transform 0.15s ease;
  }

  .editor-outline-btn-wide.active :global(.editor-outline-btn-chevron) {
    transform: rotate(180deg);
  }

  .editor-title-input::placeholder {
    color: var(--text-secondary, #656d76);
  }

  .editor-main-content {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    height: 100%;
    overflow: hidden;
  }

  .split-workspace-container {
    flex: 1;
    display: flex;
    flex-direction: row;
    width: 100%;
    min-height: 0;
    overflow: hidden;
    position: relative;
  }

  .split-resizer {
    width: 6px;
    height: 100%;
    cursor: col-resize;
    position: relative;
    flex-shrink: 0;
    user-select: none;
    z-index: 20;
    background-color: var(--border-primary, #d0d7de);
    transition: background-color 0.15s ease;
  }

  .split-resizer:hover,
  .split-resizer.is-resizing {
    background-color: var(--accent, #0969da);
  }

  .split-resizer-line {
    width: 100%;
    height: 100%;
  }

  /* Notificación Toast rápida en Workspace */
  .workspace-toast {
    position: fixed;
    bottom: 38px;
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
    animation: workspace-toast-fade-in 0.15s ease-out;
  }

  :global(.workspace-toast-icon) {
    width: 14px;
    height: 14px;
    color: var(--success);
    flex-shrink: 0;
  }

  @keyframes workspace-toast-fade-in {
    from {
      opacity: 0;
      transform: translate(-50%, 6px);
    }
    to {
      opacity: 1;
      transform: translate(-50%, 0);
    }
  }
  .agent-image-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .agent-image-pane > :global(:last-child) {
    flex: 1;
    min-height: 0;
  }
  .agent-image-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-secondary);
    font-size: 12px;
  }
  .agent-image-bar span {
    flex: 1;
  }
  .agent-image-save {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
  }
  .agent-image-save:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .agent-image-missing {
    padding: 24px;
    color: var(--text-secondary);
  }
</style>
