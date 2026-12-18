<script lang="ts">
  import { tick } from "svelte";
  import { DropdownMenu, Popover, Toggle, ContextMenu } from 'bits-ui';
  import {
    Command,
    Sparkles,
    Code,
    BookOpen,
    ChevronDown,
    Check,
    Search,
    Database,
    Loader2,
    AlertCircle,
    FileText,
    RefreshCw,
    Bot,
    Copy,
    ExternalLink,
    Power,
    Bell,
    AlertTriangle,
    Info,
    Trash2,
    X,
    WrapText,
  } from 'lucide-svelte';
  import { ThemeToggle } from '@features/theme-toggle';
  import SchedulerIndicator from './SchedulerIndicator.svelte';
  import { type MarkdownViewMode } from '@entities/vault-item';
  import { searchRepository, isTauriEnvironment, type FullTextIndexStatus } from '@shared/repositories';
  import { systemApi, type McpRuntimeStatus } from '@shared/api';
  import { listen } from '@tauri-apps/api/event';
  import { i18n, t } from '@shared/lib/i18n';
  import { diagramRenderStatus } from '@shared/lib/diagrams';
  import {
    notificationStore,
    listenBackendNotifications,
    type AppNotification,
  } from '@shared/lib/notifications';

  interface Props {
    wordCount?: number;
    charCount?: number;
    line?: number;
    col?: number;
    hasSelection?: boolean;
    syncStatus?: 'synced' | 'saving' | 'error';
    isVimMode?: boolean;
    showSoftWrap?: boolean;
    isSoftWrap?: boolean;
    encoding?: string;
    isMarkdownFile?: boolean;
    markdownViewMode?: MarkdownViewMode;
    mcpStatus?: McpRuntimeStatus | null;
    pluginStatusContainerRef?: (el: HTMLElement | null) => void;
    onToggleMcp?: () => void;
    onCopyMcpUrl?: () => void;
    onToggleVim?: () => void;
    onToggleSoftWrap?: () => void;
    onToggleMarkdownView?: () => void;
    onChangeMarkdownView?: (newMode: MarkdownViewMode) => void;
    onOpenCommandPalette?: () => void;
    onChangeEncoding?: (newEncoding: string) => void;
    onOpenFile?: (path: string) => void;
  }

  let {
    wordCount = 0,
    charCount = 0,
    line = 0,
    col = 0,
    hasSelection = false,
    syncStatus = 'synced',
    isVimMode = false,
    showSoftWrap = false,
    isSoftWrap = true,
    encoding = '---',
    isMarkdownFile = false,
    markdownViewMode = 'live',
    mcpStatus = null,
    pluginStatusContainerRef,
    onToggleMcp,
    onCopyMcpUrl,
    onToggleVim,
    onToggleSoftWrap,
    onToggleMarkdownView,
    onChangeMarkdownView,
    onOpenCommandPalette,
    onChangeEncoding,
    onOpenFile
  }: Props = $props();

  function pluginContainerAction(node: HTMLElement) {
    pluginStatusContainerRef?.(node);
    return {
      destroy() {
        pluginStatusContainerRef?.(null);
      }
    };
  }

  // Estados para el selector de vistas Markdown
  let isViewMenuOpen = $state(false);

  // Segundos del render de diagrama en curso (se actualiza mientras dura).
  let renderElapsedMs = $state(0);
  $effect(() => {
    if (diagramRenderStatus.active === 0) return;
    const tick = () => (renderElapsedMs = performance.now() - diagramRenderStatus.startedAt);
    tick();
    const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  });
  const formatSeconds = (ms: number) => `${(ms / 1000).toLocaleString(i18n.locale === 'es' ? 'es' : 'en', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  let appVersion = $state('');
  let shortAppVersion = $derived(
    appVersion.replace(/([+-]g?)([0-9a-f]{8})[0-9a-f]+/i, '$1$2')
  );

  $effect(() => {
    systemApi.getAppVersion().then((v) => {
      if (v) appVersion = v;
    }).catch(() => {});
  });

  const MARKDOWN_VIEW_MODES: {
    id: MarkdownViewMode;
    label: string;
    badge: string;
    description: string;
  }[] = [
    {
      id: 'live',
      get label() { return t('statusBar.modes.live'); },
      badge: 'Live Preview',
      get description() { return t('statusBar.modes.liveDesc'); },
    },
    {
      id: 'source',
      get label() { return t('statusBar.modes.source'); },
      badge: 'Source Mode',
      get description() { return t('statusBar.modes.sourceDesc'); },
    },
    {
      id: 'reading',
      get label() { return t('statusBar.modes.reading'); },
      badge: 'Reading View',
      get description() { return t('statusBar.modes.readingDesc'); },
    },
  ];

  function selectMarkdownView(mode: MarkdownViewMode) {
    isViewMenuOpen = false;
    if (onChangeMarkdownView) {
      onChangeMarkdownView(mode);
    } else if (onToggleMarkdownView) {
      onToggleMarkdownView();
    }
  }

  // Estados para el selector de codificación
  let isEncodingMenuOpen = $state(false);
  let searchQuery = $state('');
  let selectedMenuIndex = $state(0);
  let searchInputRef = $state<HTMLInputElement | null>(null);
  let listRef = $state<HTMLDivElement | null>(null);

  const ENCODINGS = [
    { id: 'UTF-8', label: 'UTF-8', get description() { return t('statusBar.encodingDesc.utf8'); } },
    { id: 'UTF-8 con BOM', get label() { return t('statusBar.encodingDesc.utf8BomLabel'); }, get description() { return t('statusBar.encodingDesc.utf8Bom'); } },
    { id: 'ASCII', label: 'ASCII', get description() { return t('statusBar.encodingDesc.ascii'); } },
    { id: 'Windows-1252', label: 'Windows-1252', get description() { return t('statusBar.encodingDesc.win1252'); } },
    { id: 'ISO-8859-1', label: 'ISO-8859-1 (Latin-1)', get description() { return t('statusBar.encodingDesc.iso88591'); } },
    { id: 'ISO-8859-2', label: 'ISO-8859-2 (Latin-2)', get description() { return t('statusBar.encodingDesc.iso88592'); } },
    { id: 'ISO-8859-15', label: 'ISO-8859-15 (Latin-9)', get description() { return t('statusBar.encodingDesc.iso885915'); } },
    { id: 'Windows-1250', label: 'Windows-1250', get description() { return t('statusBar.encodingDesc.win1250'); } },
    { id: 'Windows-1251', label: 'Windows-1251', get description() { return t('statusBar.encodingDesc.win1251'); } },
    { id: 'UTF-16 LE', label: 'UTF-16 LE', get description() { return t('statusBar.encodingDesc.utf16le'); } },
    { id: 'UTF-16 BE', label: 'UTF-16 BE', get description() { return t('statusBar.encodingDesc.utf16be'); } },
    { id: 'Shift_JIS', label: 'Shift_JIS', get description() { return t('statusBar.encodingDesc.shiftJis'); } },
    { id: 'GBK', label: 'GBK / GB2312', get description() { return t('statusBar.encodingDesc.gbk'); } },
    { id: 'Big5', label: 'Big5', get description() { return t('statusBar.encodingDesc.big5'); } },
    { id: 'EUC-KR', label: 'EUC-KR', get description() { return t('statusBar.encodingDesc.eucKr'); } },
  ];

  let filteredEncodings = $derived(
    searchQuery.trim()
      ? ENCODINGS.filter(e =>
          e.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
          e.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
          e.id.toLowerCase().includes(searchQuery.toLowerCase())
        )
      : ENCODINGS
  );

  function isCurrentEncoding(encId: string, label: string): boolean {
    if (!encoding || encoding === '---') return false;
    const normCurrent = encoding.trim().toLowerCase().replace(/[-_\s]/g, '');
    const normId = encId.toLowerCase().replace(/[-_\s]/g, '');
    const normLabel = label.toLowerCase().replace(/[-_\s]/g, '');
    return normCurrent === normId || normCurrent === normLabel;
  }

  function scrollSelectedIntoView() {
    if (!listRef) return;
    const selectedEl = listRef.children[selectedMenuIndex] as HTMLElement | undefined;
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function selectEncoding(encId: string) {
    isEncodingMenuOpen = false;
    if (onChangeEncoding) {
      onChangeEncoding(encId);
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!isEncodingMenuOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredEncodings.length > 0) {
        selectedMenuIndex = (selectedMenuIndex + 1) % filteredEncodings.length;
        tick().then(scrollSelectedIntoView);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredEncodings.length > 0) {
        selectedMenuIndex = (selectedMenuIndex - 1 + filteredEncodings.length) % filteredEncodings.length;
        tick().then(scrollSelectedIntoView);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredEncodings[selectedMenuIndex]) {
        selectEncoding(filteredEncodings[selectedMenuIndex].id);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      isEncodingMenuOpen = false;
    }
  }

  // Estados para el monitor de indexación de fondo
  let indexStatus = $state<FullTextIndexStatus | null>(null);
  let isIndexingMenuOpen = $state(false);
  let isRebuilding = $state(false);

  async function refreshIndexStatus() {
    try {
      const s = await searchRepository.getStatus();
      if (s) {
        indexStatus = s;
      }
    } catch {}
  }

  async function handleRebuildIndex() {
    if (isRebuilding) return;
    try {
      isRebuilding = true;
      await searchRepository.rebuildIndex();
      await refreshIndexStatus();
    } catch (e) {
      console.error('Error al reconstruir índice:', e);
    } finally {
      isRebuilding = false;
    }
  }

  $effect(() => {
    refreshIndexStatus();

    let unlisten: (() => void) | undefined;
    if (isTauriEnvironment()) {
      listen<FullTextIndexStatus>('vault:indexing-status', (event) => {
        indexStatus = event.payload;
      }).then((u) => {
        unlisten = u;
      }).catch((e) => {
        console.warn('Error escuchando eventos de indexación:', e);
      });
    }

    return () => {
      if (unlisten) unlisten();
    };
  });

  $effect(() => {
    if (!indexStatus?.is_indexing) return;
    const interval = setInterval(async () => {
      await refreshIndexStatus();
    }, 800);
    return () => clearInterval(interval);
  });

  // Estado para el centro de notificaciones y errores
  let isNotificationsOpen = $state(false);

  $effect(() => listenBackendNotifications());

  function formatNotificationTime(ts: number): string {
    return new Date(ts).toLocaleTimeString(i18n.locale === 'es' ? 'es' : 'en', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  async function copyNotificationDetail(item: AppNotification) {
    const text = item.detail ? `${item.title}\n${item.detail}` : item.title;
    try {
      await navigator.clipboard.writeText(text);
      showToast(t('notifications.copied'));
    } catch {
      showToast(t('statusBar.clipboardError'));
    }
  }

  // Estado para notificación toast en la barra de estado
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

  async function copyAppVersion() {
    if (!appVersion) return;
    try {
      await navigator.clipboard.writeText(appVersion);
      showToast(t('notifications.copied'));
    } catch {
      showToast(t('statusBar.clipboardError'));
    }
  }

  async function handleCopyMcpUrl() {
    if (onCopyMcpUrl) {
      onCopyMcpUrl();
      showToast(t('statusBar.mcpCopied'));
      return;
    }
    const endpoint = mcpStatus?.endpoint || (mcpStatus?.port ? `http://127.0.0.1:${mcpStatus.port}/mcp` : 'http://127.0.0.1:27182/mcp');
    try {
      await navigator.clipboard.writeText(endpoint);
      showToast(t('statusBar.mcpCopied'));
    } catch (e) {
      console.warn('Error al copiar URL de MCP:', e);
      showToast(t('statusBar.clipboardError'));
    }
  }
</script>

<footer class="status-bar synapse-statusbar">
  <div class="left-group">
    <button
      type="button"
      class="status-item clickable"
      onclick={() => { if (onOpenCommandPalette) onOpenCommandPalette(); }}
      title={t('statusBar.openCommandPalette')}
    >
      <Command size={14} class="icon" />
      <span>Ctrl+P</span>
    </button>

    <div class="divider"></div>

    <div class="status-item">
      <span class="dot {syncStatus}"></span>
      <span>{syncStatus === 'synced' ? t('statusBar.saved') : syncStatus === 'saving' ? t('statusBar.saving') : t('statusBar.saveError')}</span>
    </div>

    {#if diagramRenderStatus.active > 0 || diagramRenderStatus.lastMs !== null}
      <div class="divider"></div>
      <div
        class="status-item diagram-render-status"
        class:rendering={diagramRenderStatus.active > 0}
        title={t('statusBar.diagramRenderHint')}
      >
        {#if diagramRenderStatus.active > 0}
          <Loader2 size={13} class="icon spin" />
          <span>{t('statusBar.renderingEngine', { engine: diagramRenderStatus.engine, seconds: formatSeconds(renderElapsedMs) })}</span>
        {:else}
          <span>{diagramRenderStatus.engine}: {formatSeconds(diagramRenderStatus.lastMs ?? 0)}</span>
        {/if}
      </div>
    {/if}

    <div class="divider"></div>

    <!-- Monitor de Indexación en Segundo Plano -->
    <div class="indexing-container">
      <Popover.Root
        bind:open={isIndexingMenuOpen}
        onOpenChange={(open) => {
          if (open) refreshIndexStatus();
        }}
      >
        <Popover.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              class="status-item clickable indexing-btn"
              class:indexing={indexStatus?.is_indexing}
              class:error={Boolean(indexStatus?.last_error)}
              class:active={isIndexingMenuOpen}
              title={t('statusBar.indexingStatusTitle')}
              {...props}
            >
              {#if indexStatus?.is_indexing}
                <Loader2 size={13} class="icon spin indexing-icon" />
                <span class="indexing-text">
                  {t('statusBar.indexing')}
                  {#if indexStatus.total_to_index && indexStatus.total_to_index > 0}
                    ({indexStatus.indexed_in_batch || 0}/{indexStatus.total_to_index})
                  {/if}
                </span>
              {:else if indexStatus?.last_error}
                <AlertCircle size={13} class="icon error-icon" />
                <span>{t('statusBar.indexError')}</span>
              {:else}
                <Database size={13} class="icon" />
                <span>{t('statusBar.indexReady')}</span>
              {/if}
            </button>
          {/snippet}
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content class="indexing-popover" side="top" align="start" sideOffset={6}>
            <div class="popover-header">
              <div class="header-left">
                <Database size={14} class="header-icon" />
                <span class="header-title">{t('statusBar.searchIndexTitle')}</span>
              </div>
              <span
                class="status-pill"
                class:pill-indexing={indexStatus?.is_indexing}
                class:pill-ready={!indexStatus?.is_indexing && !indexStatus?.last_error}
                class:pill-error={Boolean(indexStatus?.last_error)}
              >
                {#if indexStatus?.is_indexing}
                  <span class="pulse-dot"></span>
                  {t('statusBar.indexing')}
                {:else if indexStatus?.last_error}
                  {t('statusBar.statusError')}
                {:else}
                  {t('statusBar.statusUpToDate')}
                {/if}
              </span>
            </div>

            <div class="popover-body">
              {#if indexStatus?.is_indexing}
                <div class="progress-section">
                  <div class="progress-info">
                    <span class="progress-title">{t('statusBar.indexingDocs')}</span>
                    <span class="progress-count">
                      {t('statusBar.ofTotal', { done: indexStatus.indexed_in_batch || 0, total: indexStatus.total_to_index || 0 })}
                    </span>
                  </div>
                  <div class="progress-bar-bg">
                    <div
                      class="progress-bar-fill"
                      style="width: {indexStatus.total_to_index ? Math.min(100, Math.round(((indexStatus.indexed_in_batch || 0) / indexStatus.total_to_index) * 100)) : 0}%"
                    ></div>
                  </div>
                </div>

                {#if indexStatus.current_file}
                  <div class="current-file-section">
                    <span class="section-label">{t('statusBar.nowProcessing')}</span>
                    <div class="file-badge">
                      <FileText size={12} class="file-icon" />
                      <span class="file-name" title={indexStatus.current_file}>{indexStatus.current_file}</span>
                    </div>
                  </div>
                {/if}
              {:else}
                <div class="stats-grid">
                  <div class="stat-card">
                    <span class="stat-num">{indexStatus?.indexed_docs || 0}</span>
                    <span class="stat-label">{t('statusBar.indexedDocs')}</span>
                  </div>
                  <div class="stat-card">
                    <span class="stat-num">{indexStatus?.pending || 0}</span>
                    <span class="stat-label">{t('statusBar.pendingQueue')}</span>
                  </div>
                </div>

                <div class="engine-info">
                  <span class="engine-label">{t('statusBar.engineLabel')}</span>
                  <span class="engine-value">
                    {indexStatus?.in_memory_fallback ? t('statusBar.engineMemory') : t('statusBar.engineDisk')}
                  </span>
                </div>
              {/if}

              {#if indexStatus?.recent_files && indexStatus.recent_files.length > 0}
                <div class="recent-files-section">
                  <span class="section-label">{t('statusBar.recentFiles')}</span>
                  <div class="recent-files-list">
                    {#each indexStatus.recent_files.slice(-5).reverse() as file}
                      <div class="recent-file-item">
                        <FileText size={12} class="recent-file-icon" />
                        <span class="recent-file-name" title={file}>{file}</span>
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}

              {#if indexStatus?.last_error}
                <div class="error-box">
                  <AlertCircle size={14} class="error-box-icon" />
                  <span>{indexStatus.last_error}</span>
                </div>
              {/if}
            </div>

            <div class="popover-footer">
              <button
                type="button"
                class="rebuild-btn"
                disabled={isRebuilding || indexStatus?.is_indexing}
                onclick={handleRebuildIndex}
              >
                {#if isRebuilding}
                  <Loader2 size={13} class="icon spin" />
                  <span>{t('statusBar.rebuilding')}</span>
                {:else}
                  <RefreshCw size={13} class="icon" />
                  <span>{t('statusBar.reindexVault')}</span>
                {/if}
              </button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>

    <div class="divider"></div>

    <!-- Indicador y Toggle del Servidor MCP Local con Menú Contextual -->
    <ContextMenu.Root>
      <ContextMenu.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="status-item clickable mcp-btn"
            class:mcp-running={mcpStatus?.running}
            onclick={() => { if (onToggleMcp) onToggleMcp(); }}
            title={mcpStatus?.running
              ? t('statusBar.mcpActiveTitle', {
                  endpoint: mcpStatus.endpoint ?? '',
                  vault: mcpStatus.active_vault || t('statusBar.noVault'),
                  requests: mcpStatus.requests_handled ?? 0,
                })
              : t('statusBar.mcpInactiveTitle', { port: mcpStatus?.port || 27182 })}
          >
            <Bot size={13} class="icon mcp-icon" />
            <span class="mcp-label">
              MCP {mcpStatus?.running ? 'ON' : 'OFF'}
            </span>
            {#if mcpStatus?.running}
              <span class="mcp-port-tag">:{mcpStatus.port}</span>
            {/if}
          </button>
        {/snippet}
      </ContextMenu.Trigger>

      <ContextMenu.Portal>
        <ContextMenu.Content class="status-context-menu">
          <ContextMenu.Item
            class="status-context-menu-item"
            onSelect={handleCopyMcpUrl}
          >
            <Copy size={13} class="context-menu-item-icon" />
            <span class="context-menu-item-text">{t('statusBar.copyMcpUrl')}</span>
          </ContextMenu.Item>

          <ContextMenu.Separator class="status-context-menu-divider" />

          <ContextMenu.Item
            class="status-context-menu-item"
            onSelect={() => { if (onToggleMcp) onToggleMcp(); }}
          >
            <Power size={13} class="context-menu-item-icon" />
            <span class="context-menu-item-text">
              {mcpStatus?.running ? t('statusBar.disableMcp') : t('statusBar.enableMcp')}
            </span>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  </div>

  <div class="right-group">
    <!-- Selector desplegable de Modo de Vista Markdown (En vivo / Fuente / Lectura) -->
    {#if isMarkdownFile}
      <div class="md-view-container">
        <DropdownMenu.Root bind:open={isViewMenuOpen}>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <button
                type="button"
                class="status-item clickable md-view-btn"
                class:live-mode={markdownViewMode === 'live'}
                class:source-mode={markdownViewMode === 'source'}
                class:reading-mode={markdownViewMode === 'reading'}
                class:active={isViewMenuOpen}
                title={t('statusBar.mdViewTitle')}
                {...props}
              >
                {#if markdownViewMode === 'live'}
                  <Sparkles size={14} class="icon" />
                  <span>{t('statusBar.modes.live')}</span>
                {:else if markdownViewMode === 'source'}
                  <Code size={14} class="icon" />
                  <span>{t('statusBar.modes.source')}</span>
                {:else}
                  <BookOpen size={14} class="icon" />
                  <span>{t('statusBar.modes.reading')}</span>
                {/if}
                <ChevronDown size={12} class="chevron-icon {isViewMenuOpen ? 'open' : ''}" />
              </button>
            {/snippet}
          </DropdownMenu.Trigger>

          <DropdownMenu.Portal>
            <DropdownMenu.Content class="view-dropdown" side="top" align="end" sideOffset={6}>
              <div class="view-dropdown-header">
                <span class="header-title">{t('statusBar.mdViewHeading')}</span>
                <span class="header-current">
                  {markdownViewMode === 'live' ? t('statusBar.modes.live') : markdownViewMode === 'source' ? t('statusBar.modes.source') : t('statusBar.modes.reading')}
                </span>
              </div>

              <div class="view-options-list">
                {#each MARKDOWN_VIEW_MODES as item}
                  {@const isCurrent = markdownViewMode === item.id}
                  <DropdownMenu.Item
                    class="view-item {isCurrent ? 'current' : ''} mode-{item.id}"
                    onSelect={() => selectMarkdownView(item.id)}
                  >
                    <div class="item-icon-box">
                      {#if item.id === 'live'}
                        <Sparkles size={14} class="item-icon" />
                      {:else if item.id === 'source'}
                        <Code size={14} class="item-icon" />
                      {:else}
                        <BookOpen size={14} class="item-icon" />
                      {/if}
                    </div>

                    <div class="item-text">
                      <div class="item-title-row">
                        <span class="item-label">{item.label}</span>
                        <span class="item-badge">{item.badge}</span>
                      </div>
                      <span class="item-desc">{item.description}</span>
                    </div>

                    {#if isCurrent}
                      <Check size={14} class="check-icon" />
                    {/if}
                  </DropdownMenu.Item>
                {/each}
              </div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <div class="divider"></div>
    {/if}

    {#if showSoftWrap}
      <Toggle.Root
        class="status-item clickable soft-wrap-btn"
        pressed={isSoftWrap}
        onPressedChange={() => { if (onToggleSoftWrap) onToggleSoftWrap(); }}
        title={isSoftWrap ? t('statusBar.disableSoftWrap') : t('statusBar.enableSoftWrap')}
      >
        <WrapText size={13} class="icon" />
        <span>{t('statusBar.softWrap')}</span>
      </Toggle.Root>
      <div class="divider"></div>
    {/if}

    <Toggle.Root
      class="status-item clickable vim-btn"
      pressed={isVimMode}
      onPressedChange={() => { if (onToggleVim) onToggleVim(); }}
      title={isVimMode ? t('statusBar.disableVim') : t('statusBar.enableVim')}
    >
      <span class="vim-badge">VIM</span>
      <span>{isVimMode ? 'ON' : 'OFF'}</span>
    </Toggle.Root>
    <div class="divider"></div>
    {#if hasSelection}
      <span class="selection-badge">sel</span>
    {/if}
    <div
      class="status-item"
      title={hasSelection ? t('statusBar.wordsSelection') : t('statusBar.wordsDocument')}
    >
      <span>{t('statusBar.wordsCount', { count: wordCount })}</span>
    </div>
    <div
      class="status-item"
      title={hasSelection ? t('statusBar.charsSelection') : t('statusBar.charsDocument')}
    >
      <span>{t('statusBar.charsCount', { count: charCount })}</span>
    </div>
    <div class="divider"></div>
    <div
      class="status-item"
      title={hasSelection ? t('statusBar.cursorSelection') : t('statusBar.cursorPosition')}
    >
      <span>{t('statusBar.lineCol', { line, col })}</span>
    </div>
    <div class="divider"></div>
    
    <!-- Selector de Codificación de Caracteres -->
    <div class="encoding-container">
      <Popover.Root
        bind:open={isEncodingMenuOpen}
        onOpenChange={(open) => {
          if (open) {
            searchQuery = '';
            const currentIdx = filteredEncodings.findIndex(e => isCurrentEncoding(e.id, e.label));
            selectedMenuIndex = currentIdx !== -1 ? currentIdx : 0;
            tick().then(() => {
              searchInputRef?.focus();
              scrollSelectedIntoView();
            });
          }
        }}
      >
        <Popover.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              class="status-item clickable encoding-btn"
              class:active={isEncodingMenuOpen}
              title={t('statusBar.changeEncodingTitle')}
              {...props}
            >
              <span class="encoding-text">{encoding || '---'}</span>
              <ChevronDown size={12} class="chevron-icon {isEncodingMenuOpen ? 'open' : ''}" />
            </button>
          {/snippet}
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content class="encoding-dropdown" side="top" align="end" sideOffset={6}>
            <div class="encoding-dropdown-header">
              <span class="header-title">{t('statusBar.saveWithEncoding')}</span>
              <span class="header-current">{t('statusBar.currentEncoding', { encoding: encoding || '---' })}</span>
            </div>

            <div class="encoding-search-box">
              <Search size={14} class="search-icon" />
              <input
                type="text"
                class="encoding-search-input"
                placeholder={t('statusBar.searchEncodingPlaceholder')}
                bind:value={searchQuery}
                bind:this={searchInputRef}
                onkeydown={handleKeydown}
                oninput={() => { selectedMenuIndex = 0; }}
              />
            </div>

            <div class="encoding-options-list" bind:this={listRef}>
              {#if filteredEncodings.length === 0}
                <div class="empty-results">{t('statusBar.noEncodingsFound')}</div>
              {:else}
                {#each filteredEncodings as item, idx}
                  {@const isCurrent = isCurrentEncoding(item.id, item.label)}
                  <button
                    type="button"
                    class="encoding-item"
                    class:selected={idx === selectedMenuIndex}
                    class:current={isCurrent}
                    onmouseenter={() => { selectedMenuIndex = idx; }}
                    onclick={() => selectEncoding(item.id)}
                  >
                    <div class="item-text">
                      <span class="item-label">{item.label}</span>
                      <span class="item-desc">{item.description}</span>
                    </div>
                    {#if isCurrent}
                      <Check size={14} class="check-icon" />
                    {/if}
                  </button>
                {/each}
              {/if}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>

    <!-- Tareas periódicas: solo si hay alguna -->
    <SchedulerIndicator onOpenTarget={onOpenFile} />

    <div class="divider"></div>

    <!-- Centro de Notificaciones y Errores -->
    <div class="notifications-container">
      <Popover.Root
        bind:open={isNotificationsOpen}
        onOpenChange={(open) => {
          if (open) notificationStore.markAllRead();
        }}
      >
        <Popover.Trigger>
          {#snippet child({ props })}
            <button
              type="button"
              class="status-item clickable notifications-btn"
              class:has-errors={notificationStore.unreadErrorCount > 0}
              class:active={isNotificationsOpen}
              title={t('notifications.buttonTitle')}
              {...props}
            >
              <Bell size={13} class="icon" />
              {#if notificationStore.unreadCount > 0}
                <span
                  class="notifications-badge"
                  class:badge-error={notificationStore.unreadErrorCount > 0}
                >
                  {notificationStore.unreadCount > 99 ? '99+' : notificationStore.unreadCount}
                </span>
              {/if}
            </button>
          {/snippet}
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content class="notifications-popover" side="top" align="end" sideOffset={6}>
            <div class="notifications-header">
              <div class="header-left">
                <Bell size={14} class="header-icon" />
                <span class="header-title">{t('notifications.title')}</span>
                {#if notificationStore.items.length > 0}
                  <span class="notifications-count">{notificationStore.items.length}</span>
                {/if}
              </div>
              {#if notificationStore.items.length > 0}
                <button
                  type="button"
                  class="notifications-clear-btn"
                  onclick={() => notificationStore.clear()}
                  title={t('notifications.clearAll')}
                >
                  <Trash2 size={12} />
                  <span>{t('notifications.clearAll')}</span>
                </button>
              {/if}
            </div>

            <div class="notifications-list">
              {#if notificationStore.items.length === 0}
                <div class="notifications-empty">{t('notifications.empty')}</div>
              {:else}
                {#each notificationStore.items as item (item.id)}
                  <div class="notification-item level-{item.level}">
                    <div class="notification-icon">
                      {#if item.level === 'error'}
                        <AlertCircle size={14} />
                      {:else if item.level === 'warning'}
                        <AlertTriangle size={14} />
                      {:else}
                        <Info size={14} />
                      {/if}
                    </div>
                    <div class="notification-body">
                      <div class="notification-meta">
                        <span class="notification-title">{item.title}</span>
                        <span class="notification-time">{formatNotificationTime(item.timestamp)}</span>
                      </div>
                      {#if item.source}
                        <span class="notification-source">{item.source}</span>
                      {/if}
                      {#if item.detail}
                        <pre class="notification-detail">{item.detail}</pre>
                      {/if}
                    </div>
                    <div class="notification-actions">
                      <button
                        type="button"
                        class="notification-action-btn"
                        onclick={() => copyNotificationDetail(item)}
                        title={t('notifications.copyDetail')}
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        class="notification-action-btn"
                        onclick={() => notificationStore.remove(item.id)}
                        title={t('notifications.dismiss')}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                {/each}
              {/if}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>

    <!-- Botón de Alternar Tema (Claro / Oscuro / Sistema) -->
    <ThemeToggle />

    <!-- Versión de la aplicación (solo visible cuando hay espacio suficiente) -->
    {#if appVersion}
      <button
        type="button"
        class="status-version-item"
        title="Synapse v{appVersion}"
        onclick={copyAppVersion}
      >
        v{shortAppVersion}
      </button>
    {/if}

    <!-- Contenedor dinámico de elementos de barra de estado para plugins de Obsidian / Synapse -->
    <div
      class="plugin-status-container"
      use:pluginContainerAction
    ></div>
  </div>
</footer>

{#if toastMessage}
  <div class="status-toast">
    <Check size={14} class="status-toast-icon" />
    <span>{toastMessage}</span>
  </div>
{/if}

<style>
  .status-bar {
    height: var(--status-bar-height, 28px);
    background-color: var(--bg-secondary, #f6f8fa);
    border-top: 1px solid var(--border-primary, #d0d7de);
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 12px;
    font-size: 11px;
    color: var(--text-secondary, #656d76);
    user-select: none;
    z-index: 20;
    flex-shrink: 0;
    overflow: hidden;
  }

  .status-version-item {
    display: inline-flex;
    align-items: center;
    padding: 0 4px;
    font-size: 10px;
    font-weight: 500;
    opacity: 0.75;
    letter-spacing: 0.02em;
    white-space: nowrap;
    user-select: none;
    flex-shrink: 1;
    background: transparent;
    border: none;
    color: inherit;
    font-family: inherit;
    cursor: pointer;
    border-radius: 3px;
  }

  .status-version-item:hover {
    opacity: 1;
    background: var(--bg-hover, rgba(127, 127, 127, 0.12));
  }

  @container (max-width: 650px) {
    .status-version-item {
      display: none;
    }
  }

  @media (max-width: 750px) {
    .status-version-item {
      display: none;
    }
  }

  .left-group, .right-group {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 100%;
  }

  .status-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 6px;
    height: 20px;
    background: transparent;
    border: none;
    color: inherit;
    cursor: default;
    border-radius: 4px;
    transition: all 0.15s ease;
    font-size: inherit;
    font-family: inherit;
  }

  .status-item.clickable {
    cursor: pointer;
  }

  .status-item.clickable:hover,
  .status-item.clickable.active {
    background: var(--hover-bg, rgba(0, 0, 0, 0.05));
    color: var(--accent, #0969da);
  }

  /* Contenedor del selector de vista Markdown */
  .md-view-container {
    position: relative;
    display: flex;
    align-items: center;
  }

  .md-view-btn {
    font-weight: 500;
    gap: 5px;
    display: flex;
    align-items: center;
  }

  .md-view-btn.live-mode {
    color: var(--success);
    background: color-mix(in srgb, var(--success) 8%, transparent);
    font-weight: 600;
  }

  .md-view-btn.live-mode:hover,
  .md-view-btn.live-mode.active {
    background: color-mix(in srgb, var(--success) 16%, transparent);
  }

  .md-view-btn.source-mode {
    color: var(--accent, #0969da);
    background: var(--accent-bg, rgba(9, 105, 218, 0.08));
    font-weight: 600;
  }

  .md-view-btn.source-mode:hover,
  .md-view-btn.source-mode.active {
    background: var(--accent-bg, rgba(9, 105, 218, 0.16));
  }

  .md-view-btn.reading-mode {
    color: var(--purple);
    background: color-mix(in srgb, var(--purple) 8%, transparent);
    font-weight: 600;
  }

  .md-view-btn.reading-mode:hover,
  .md-view-btn.reading-mode.active {
    background: color-mix(in srgb, var(--purple) 16%, transparent);
  }

  /* Menú desplegable para vistas Markdown */
  :global(.view-dropdown) {
    width: 290px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    box-shadow: var(--popover-shadow, 0 8px 24px rgba(0, 0, 0, 0.14));
    z-index: 1000;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    animation: fadeInSlideUp 0.15s ease-out;
    outline: none;
  }

  @keyframes fadeInSlideUp {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  :global(.view-dropdown .view-dropdown-header) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    background: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
  }

  :global(.view-dropdown .view-options-list) {
    padding: 4px 0;
    display: flex;
    flex-direction: column;
  }

  :global(.view-dropdown .view-item) {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 12px;
    background: transparent;
    border: none;
    cursor: pointer;
    text-align: left;
    transition: background 0.1s ease;
    outline: none;
  }

  :global(.view-dropdown .view-item:hover),
  :global(.view-dropdown .view-item[data-highlighted]) {
    background: var(--hover-bg, rgba(0, 0, 0, 0.04));
  }

  :global(.view-dropdown .view-item.current) {
    background: color-mix(in srgb, var(--accent) 5%, transparent);
  }

  :global(.view-dropdown .view-item.current:hover),
  :global(.view-dropdown .view-item.current[data-highlighted]) {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  :global(.view-dropdown .item-icon-box) {
    width: 28px;
    height: 28px;
    border-radius: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    background: var(--bg-secondary, #f6f8fa);
    color: var(--text-secondary, #656d76);
  }

  :global(.view-dropdown .view-item.mode-live .item-icon-box) {
    color: var(--success);
    background: color-mix(in srgb, var(--success) 10%, transparent);
  }

  :global(.view-dropdown .view-item.mode-source .item-icon-box) {
    color: var(--accent, #0969da);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  :global(.view-dropdown .view-item.mode-reading .item-icon-box) {
    color: var(--purple);
    background: color-mix(in srgb, var(--purple) 10%, transparent);
  }

  :global(.view-dropdown .item-icon) {
    width: 14px;
    height: 14px;
  }

  :global(.view-dropdown .item-text) {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }

  :global(.view-dropdown .item-title-row) {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  :global(.view-dropdown .item-label) {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
  }

  :global(.view-dropdown .item-badge) {
    font-size: 9px;
    padding: 1px 5px;
    border-radius: 4px;
    font-weight: 500;
    background: var(--bg-secondary, #f6f8fa);
    color: var(--text-secondary, #656d76);
    border: 1px solid var(--border-primary, #d0d7de);
  }

  :global(.view-dropdown .view-item.current.mode-live .item-label) {
    color: var(--success);
  }

  :global(.view-dropdown .view-item.current.mode-source .item-label) {
    color: var(--accent, #0969da);
  }

  :global(.view-dropdown .view-item.current.mode-reading .item-label) {
    color: var(--purple);
  }

  :global(.view-dropdown .item-desc) {
    font-size: 10px;
    color: var(--text-secondary, #656d76);
    line-height: 1.3;
  }

  /* Selector de Codificación */
  .encoding-container {
    position: relative;
    display: flex;
    align-items: center;
  }

  .encoding-btn {
    font-weight: 500;
    gap: 4px;
    display: flex;
    align-items: center;
  }

  .encoding-text {
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chevron-icon {
    width: 10px;
    height: 10px;
    opacity: 0.7;
    transition: transform 0.15s ease;
  }

  .chevron-icon.open {
    transform: rotate(180deg);
  }

  /* Menú flotante emergente */
  :global(.encoding-dropdown) {
    width: 290px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    box-shadow: var(--popover-shadow, 0 8px 24px rgba(0, 0, 0, 0.14));
    z-index: 1000;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    animation: fadeInSlideUp 0.15s ease-out;
    outline: none;
  }

  :global(.encoding-dropdown .encoding-dropdown-header) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    background: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
  }

  :global(.header-title) {
    font-weight: 600;
    font-size: 11px;
    color: var(--text-primary, #1f2328);
  }

  :global(.header-current) {
    font-size: 10px;
    color: var(--text-secondary, #656d76);
  }

  :global(.encoding-dropdown .encoding-search-box) {
    display: flex;
    align-items: center;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    gap: 6px;
    background: var(--bg-primary, #ffffff);
  }

  :global(.encoding-dropdown .search-icon) {
    width: 12px;
    height: 12px;
    color: var(--text-secondary, #656d76);
    flex-shrink: 0;
  }

  :global(.encoding-dropdown .encoding-search-input) {
    flex: 1;
    border: none;
    outline: none;
    font-size: 11px;
    background: transparent;
    color: var(--text-primary, #1f2328);
  }

  :global(.encoding-dropdown .encoding-options-list) {
    max-height: 240px;
    overflow-y: auto;
    padding: 4px 0;
  }

  :global(.encoding-dropdown .empty-results) {
    padding: 12px;
    text-align: center;
    font-size: 11px;
    color: var(--text-secondary, #656d76);
  }

  :global(.encoding-dropdown .encoding-item) {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 12px;
    background: transparent;
    border: none;
    cursor: pointer;
    text-align: left;
    transition: background 0.1s ease;
  }

  :global(.encoding-dropdown .encoding-item.selected),
  :global(.encoding-dropdown .encoding-item:hover) {
    background: var(--accent-bg, rgba(9, 105, 218, 0.08));
  }

  :global(.encoding-dropdown .encoding-item.current .item-label) {
    color: var(--accent, #0969da);
    font-weight: 600;
  }

  :global(.check-icon) {
    width: 13px;
    height: 13px;
    color: var(--accent, #0969da);
    flex-shrink: 0;
  }

  .vim-btn {
    font-weight: 600;
  }

  :global(.vim-btn[data-state="on"]),
  .vim-btn.active {
    color: var(--accent, #0969da);
    background: var(--accent-bg, rgba(9, 105, 218, 0.1));
  }

  .vim-badge {
    font-size: 10px;
    padding: 1px 4px;
    background: var(--border-primary, #d0d7de);
    color: var(--text-primary, #1f2328);
    border-radius: 3px;
    font-weight: 700;
  }

  :global(.vim-btn[data-state="on"] .vim-badge) {
    background: var(--accent, #0969da);
    color: var(--on-accent);
  }

  :global(.soft-wrap-btn[data-state="on"]) {
    color: var(--accent, #0969da);
    background: var(--accent-bg, rgba(9, 105, 218, 0.1));
  }

  /* Indicador MCP */
  .mcp-btn {
    font-weight: 600;
    gap: 4px;
    font-size: 11px;
    transition: all 0.2s ease;
  }

  .mcp-btn.mcp-running {
    color: var(--success);
    background: color-mix(in srgb, var(--success) 12%, transparent);
  }

  .mcp-btn.mcp-running:hover {
    background: color-mix(in srgb, var(--success) 20%, transparent);
  }

  .mcp-btn.mcp-running :global(.mcp-icon) {
    opacity: 1;
    color: var(--success);
  }

  .mcp-port-tag {
    font-family: var(--mono, monospace);
    font-size: 10px;
    opacity: 0.85;
  }

  .selection-badge {
    font-size: 9px;
    padding: 1px 4px;
    background: var(--accent-bg, rgba(9, 105, 218, 0.12));
    color: var(--accent, #0969da);
    border-radius: 3px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.5px;
  }

  .divider {
    width: 1px;
    height: 12px;
    background-color: var(--border-primary, #d0d7de);
  }

  .icon {
    width: 12px;
    height: 12px;
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .dot.synced {
    background-color: var(--success);
    box-shadow: 0 0 6px color-mix(in srgb, var(--success) 60%, transparent);
  }

  .dot.saving {
    background-color: var(--warning);
    box-shadow: 0 0 6px color-mix(in srgb, var(--warning) 60%, transparent);
  }

  .dot.error {
    background-color: var(--danger);
    box-shadow: 0 0 6px color-mix(in srgb, var(--danger) 60%, transparent);
  }

  /* Contenedor y botón de indexación */
  .indexing-container {
    position: relative;
    display: flex;
    align-items: center;
  }

  .indexing-btn {
    font-weight: 500;
    gap: 5px;
    display: flex;
    align-items: center;
  }

  .indexing-btn.indexing {
    color: var(--accent, #0969da);
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    font-weight: 600;
  }

  .indexing-btn.error {
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 8%, transparent);
  }

  .indexing-icon {
    color: var(--accent, #0969da);
  }

  .error-icon {
    color: var(--danger);
  }

  .spin {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  /* Popover flotante de estado de indexación */
  :global(.indexing-popover) {
    width: 320px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    box-shadow: var(--popover-shadow, 0 8px 24px rgba(0, 0, 0, 0.14));
    z-index: 1000;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    animation: fadeInSlideUp 0.15s ease-out;
    outline: none;
  }

  :global(.indexing-popover .popover-header) {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 12px;
    background: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
  }

  :global(.indexing-popover .header-left) {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  :global(.indexing-popover .header-icon) {
    color: var(--accent, #0969da);
  }

  :global(.indexing-popover .header-title) {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
  }

  :global(.indexing-popover .status-pill) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 10px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 12px;
  }

  :global(.indexing-popover .pill-ready) {
    background: color-mix(in srgb, var(--success) 12%, transparent);
    color: var(--success);
    border: 1px solid color-mix(in srgb, var(--success) 25%, transparent);
  }

  :global(.indexing-popover .pill-indexing) {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent, #0969da);
    border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent);
  }

  :global(.indexing-popover .pill-error) {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    color: var(--danger);
    border: 1px solid color-mix(in srgb, var(--danger) 25%, transparent);
  }

  :global(.indexing-popover .pulse-dot) {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent, #0969da);
    animation: pulse 1.2s infinite;
  }

  @keyframes pulse {
    0%, 100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.4;
      transform: scale(0.85);
    }
  }

  :global(.indexing-popover .popover-body) {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  :global(.indexing-popover .progress-section) {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  :global(.indexing-popover .progress-info) {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-primary, #1f2328);
  }

  :global(.indexing-popover .progress-title) {
    font-weight: 500;
  }

  :global(.indexing-popover .progress-count) {
    font-weight: 600;
    color: var(--accent, #0969da);
  }

  :global(.indexing-popover .progress-bar-bg) {
    width: 100%;
    height: 6px;
    background: var(--border-primary, #d0d7de);
    border-radius: 3px;
    overflow: hidden;
  }

  :global(.indexing-popover .progress-bar-fill) {
    height: 100%;
    background: var(--accent, #0969da);
    border-radius: 3px;
    transition: width 0.2s ease;
  }

  :global(.indexing-popover .current-file-section) {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  :global(.indexing-popover .section-label) {
    font-size: 10px;
    font-weight: 600;
    color: var(--text-secondary, #656d76);
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }

  :global(.indexing-popover .file-badge) {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    background: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 5px;
    font-family: monospace;
    font-size: 10px;
    color: var(--text-primary, #1f2328);
    overflow: hidden;
  }

  :global(.indexing-popover .file-name) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.indexing-popover .stats-grid) {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  :global(.indexing-popover .stat-card) {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px;
    background: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 6px;
  }

  :global(.indexing-popover .stat-num) {
    font-size: 16px;
    font-weight: 700;
    color: var(--text-primary, #1f2328);
  }

  :global(.indexing-popover .stat-label) {
    font-size: 10px;
    color: var(--text-secondary, #656d76);
  }

  :global(.indexing-popover .engine-info) {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: var(--text-secondary, #656d76);
    padding: 0 2px;
  }

  :global(.indexing-popover .engine-value) {
    font-weight: 500;
  }

  :global(.indexing-popover .recent-files-section) {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  :global(.indexing-popover .recent-files-list) {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 100px;
    overflow-y: auto;
  }

  :global(.indexing-popover .recent-file-item) {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 10px;
    font-family: monospace;
    color: var(--text-secondary, #656d76);
    overflow: hidden;
  }

  :global(.indexing-popover .recent-file-name) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :global(.indexing-popover .error-box) {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 6px 8px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--danger) 8%, transparent);
    border: 1px solid color-mix(in srgb, var(--danger) 25%, transparent);
    color: var(--danger);
    font-size: 10px;
  }

  :global(.indexing-popover .popover-footer) {
    padding: 8px 12px;
    background: var(--bg-secondary, #f6f8fa);
    border-top: 1px solid var(--border-primary, #d0d7de);
    display: flex;
    justify-content: flex-end;
  }

  :global(.indexing-popover .rebuild-btn) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 10px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 500;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    color: var(--text-primary, #1f2328);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  :global(.indexing-popover .rebuild-btn:hover:not(:disabled)) {
    background: var(--hover-bg, rgba(0, 0, 0, 0.05));
    border-color: var(--accent, #0969da);
    color: var(--accent, #0969da);
  }

  :global(.indexing-popover .rebuild-btn:disabled) {
    opacity: 0.6;
    cursor: not-allowed;
  }

  /* Menú Contextual Bits-UI de la Barra de Estado */
  :global(.status-context-menu) {
    min-width: 220px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    box-shadow: var(--popover-shadow, 0 8px 24px rgba(0, 0, 0, 0.12));
    border-radius: 8px;
    padding: 4px;
    z-index: 9999;
    animation: scaleIn 0.1s ease-out;
    outline: none;
  }

  @keyframes scaleIn {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }

  :global(.status-context-menu .status-context-menu-divider) {
    height: 1px;
    background: var(--border-primary, #d0d7de);
    margin: 4px 0;
  }

  :global(.status-context-menu .status-context-menu-item) {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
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

  :global(.status-context-menu .status-context-menu-item:hover),
  :global(.status-context-menu .status-context-menu-item[data-highlighted]) {
    background: var(--accent-bg, rgba(9, 105, 218, 0.08));
    color: var(--accent, #0969da);
  }

  :global(.status-context-menu .status-context-menu-item[data-disabled]),
  :global(.status-context-menu .status-context-menu-item:disabled) {
    opacity: 0.5;
    cursor: not-allowed;
    pointer-events: none;
  }

  :global(.status-context-menu .context-menu-item-icon) {
    width: 13px;
    height: 13px;
    flex-shrink: 0;
    color: var(--text-secondary, #656d76);
  }

  :global(.status-context-menu .status-context-menu-item:hover .context-menu-item-icon),
  :global(.status-context-menu .status-context-menu-item[data-highlighted] .context-menu-item-icon) {
    color: var(--accent, #0969da);
  }

  :global(.status-context-menu .context-menu-item-text) {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Notificación Toast rápida en StatusBar */
  .status-toast {
    position: fixed;
    bottom: 36px;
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

  :global(.status-toast-icon) {
    color: var(--success);
    flex-shrink: 0;
  }

  /* Contenedor e items para plugins de la comunidad */
  .plugin-status-container {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  :global(.plugin-status-container .status-bar-item) {
    display: inline-flex;
    align-items: center;
    font-size: 11px;
    font-family: inherit;
    color: var(--text-secondary, #8b949e);
    padding: 0 4px;
    cursor: default;
    user-select: none;
    white-space: nowrap;
  }

  :global(.plugin-status-container .status-bar-item:hover) {
    color: var(--text-primary, #ffffff);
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

  .notifications-container {
    display: inline-flex;
    align-items: center;
  }

  .notifications-btn {
    position: relative;
    gap: 4px;
  }

  .notifications-btn.has-errors {
    color: var(--error, #ef4444);
  }

  .notifications-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 15px;
    height: 15px;
    padding: 0 4px;
    border-radius: 999px;
    font-size: 9px;
    font-weight: 700;
    line-height: 1;
    background-color: var(--accent, #2f81f7);
    color: #ffffff;
  }

  .notifications-badge.badge-error {
    background-color: var(--error, #ef4444);
  }

  :global(.notifications-popover) {
    width: 380px;
    max-width: calc(100vw - 24px);
    max-height: 420px;
    background-color: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.22);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 1000;
  }

  .notifications-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    background-color: var(--bg-secondary, #f6f8fa);
  }

  .notifications-count {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background-color: var(--bg-tertiary, #eaeef2);
    color: var(--text-secondary, #656d76);
  }

  .notifications-clear-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 7px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary, #656d76);
    font-size: 11px;
    cursor: pointer;
  }

  .notifications-clear-btn:hover {
    background-color: var(--bg-tertiary, #eaeef2);
    color: var(--text-primary, #1f2328);
  }

  .notifications-list {
    overflow-y: auto;
    max-height: 360px;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .notifications-empty {
    padding: 24px 12px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted, #6e7781);
  }

  .notification-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-primary, #d0d7de);
    background-color: var(--bg-secondary, #f6f8fa);
  }

  .notification-item.level-error {
    border-color: color-mix(in srgb, var(--error, #ef4444) 40%, var(--border-primary, #d0d7de));
  }

  .notification-icon {
    flex-shrink: 0;
    margin-top: 1px;
    color: var(--text-secondary, #656d76);
  }

  .notification-item.level-error .notification-icon {
    color: var(--error, #ef4444);
  }

  .notification-item.level-warning .notification-icon {
    color: var(--warning, #d97706);
  }

  .notification-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .notification-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .notification-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
    word-break: break-word;
  }

  .notification-time {
    flex-shrink: 0;
    font-size: 10px;
    color: var(--text-muted, #6e7781);
  }

  .notification-source {
    align-self: flex-start;
    font-size: 10px;
    padding: 0 5px;
    border-radius: 3px;
    background-color: var(--bg-tertiary, #eaeef2);
    color: var(--text-secondary, #656d76);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .notification-detail {
    margin: 2px 0 0;
    padding: 6px 8px;
    border-radius: 4px;
    background-color: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    line-height: 1.4;
    color: var(--text-secondary, #656d76);
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
    max-height: 120px;
    overflow-y: auto;
  }

  .notification-actions {
    display: flex;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .notification-action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted, #6e7781);
    cursor: pointer;
  }

  .notification-action-btn:hover {
    background-color: var(--bg-tertiary, #eaeef2);
    color: var(--text-primary, #1f2328);
  }
</style>
