<script lang="ts">
  import { Command, Dialog } from 'bits-ui';
  import { RefreshCw, Folder } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { SearchBox } from '@shared/ui/search-box';
  import { DialogResizeHandles, persistedDialogSize } from '@shared/ui/dialog-resize';
  import { FileIcon } from '@entities/file-type';
  import { handleRelativePageJump } from '@shared/lib/navigation';
  import {
    searchRepository,
    vaultRepository,
    type FullTextHit,
    type FullTextIndexStatus,
    type FolderMeta,
  } from '@shared/repositories';

  interface Props {
    isOpen?: boolean;
    searchQuery?: string;
    onSelectHit?: (path: string, matchedTerms: string[]) => void;
    onClose?: () => void;
  }

  let {
    isOpen = $bindable(false),
    searchQuery = $bindable(''),
    onSelectHit,
    onClose,
  }: Props = $props();

  let hits = $state<FullTextHit[]>([]);
  let totalHits = $state(0);
  let elapsedMs = $state(0);
  let isLoading = $state(false);
  let isRebuilding = $state(false);
  let selectedFolder = $state<string | null>(null);
  let folderResults = $state<FolderMeta[]>([]);

  const isFolderMode = $derived(searchQuery.trim().startsWith('/'));
  const folderQuery = $derived(isFolderMode ? searchQuery.trim().slice(1).trim() : '');

  function buildEffectiveQuery(q: string, folder: string | null): string {
    const trimmed = q.trim();
    if (!folder) return trimmed;
    const pathToken = folder.includes(' ') ? `path:"${folder}"` : `path:${folder}`;
    return trimmed ? `${pathToken} ${trimmed}` : pathToken;
  }

  function applyFolderFilter(folderPath: string) {
    selectedFolder = folderPath;
    searchQuery = '';
    const input = dialogEl?.querySelector('input');
    queueMicrotask(() => input?.focus());
  }

  function clearFolderFilter() {
    selectedFolder = null;
    const input = dialogEl?.querySelector('input');
    queueMicrotask(() => input?.focus());
  }

  let status = $state<FullTextIndexStatus>({
    indexed_docs: 0,
    pending: 0,
    is_indexing: false,
    in_memory_fallback: false,
  });

  // Dimensiones redimensionables del cuadro de diálogo con persistencia en localStorage
  const dialogSize = persistedDialogSize(
    'synapse.ftsDialog.size',
    { w: 720, h: 520 },
    { w: 450, h: 320 },
    {
      centeredX: true,
      centeredY: false,
      maxHeightMargin: 96,
      legacyKeys: {
        w: 'synapse_fts_width',
        h: 'synapse_fts_height',
      },
    },
  );

  // Refrescar estado del índice al abrir
  $effect(() => {
    if (isOpen) {
      searchRepository.getStatus().then((st) => {
        if (st) status = st;
      });
    }
  });

  // Autocompletado de carpetas cuando la consulta inicia con '/'
  $effect(() => {
    if (!isOpen || !isFolderMode) {
      folderResults = [];
      return;
    }

    const q = folderQuery;
    let active = true;
    const timer = setTimeout(() => {
      vaultRepository
        .searchFolders(q, 30, 0)
        .then((folders) => {
          if (active) {
            folderResults = folders;
            selectedCommandValue = folders[0] ? `folder:${folders[0].relative_path}` : '';
          }
        })
        .catch(() => {
          if (active) folderResults = [];
        });
    }, 40);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  // Búsqueda con Tantivy y debounce de 120ms
  $effect(() => {
    const effectiveQuery = isFolderMode ? '' : buildEffectiveQuery(searchQuery, selectedFolder);
    if (!effectiveQuery || !isOpen) {
      hits = [];
      totalHits = 0;
      elapsedMs = 0;
      isLoading = false;
      return;
    }

    isLoading = true;
    let active = true;

    const timer = setTimeout(() => {
      searchRepository
        .search(effectiveQuery, 50)
        .then((resp) => {
          if (active) {
            hits = resp.hits;
            // Resultados nuevos: Enter abre el primero (la selección anterior puede no estar entre ellos)
            selectedCommandValue = resp.hits[0]?.note_path ?? '';
            totalHits = resp.total_hits;
            elapsedMs = resp.elapsed_ms;
            status = resp.status;
            isLoading = false;
          }
        })
        .catch((err) => {
          if (active) {
            console.error('Error al realizar búsqueda full-text:', err);
            isLoading = false;
          }
        });
    }, 120);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  let listContainerEl = $state<HTMLElement | null>(null);
  let selectedCommandValue = $state('');

  function handleKeyDownRoot(e: KeyboardEvent) {
    if (e.key === 'Backspace' && searchQuery === '' && selectedFolder) {
      e.preventDefault();
      clearFolderFilter();
      return;
    }
    if (e.key === 'Tab' && isFolderMode && folderResults.length > 0) {
      e.preventDefault();
      applyFolderFilter(folderResults[0].relative_path);
      return;
    }
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      e.stopPropagation();

      const allItems = listContainerEl?.querySelectorAll<HTMLElement>('.fts-hit-item');
      if (!allItems || allItems.length === 0) return;

      handleRelativePageJump({
        containerEl: listContainerEl,
        direction: e.key === 'PageDown' ? 'pagedown' : 'pageup',
        items: allItems,
        fallbackItemHeight: 64,
        onSelect: (targetItem) => {
          const val = targetItem.getAttribute('data-value');
          if (val) {
            selectedCommandValue = val;
          }
        },
      });
    }
  }

  function closeDialog() {
    isOpen = false;
    hits = [];
    if (onClose) onClose();
  }

  let dialogEl = $state<HTMLElement | null>(null);

  /** Al abrir, lo recordado queda seleccionado: escribir lo reemplaza. */
  function selectQueryOnOpen(e: Event) {
    e.preventDefault();
    const input = dialogEl?.querySelector('input');
    input?.focus();
    input?.select();
  }

  function selectHit(hit: FullTextHit) {
    if (onSelectHit) {
      onSelectHit(hit.note_path, hit.matched_terms);
    }
    closeDialog();
  }

  async function handleRebuildIndex() {
    if (isRebuilding) return;
    isRebuilding = true;
    try {
      await searchRepository.rebuildIndex();
      const updated = await searchRepository.getStatus();
      if (updated) status = updated;
      const effectiveQuery = buildEffectiveQuery(searchQuery, selectedFolder);
      if (effectiveQuery) {
        const resp = await searchRepository.search(effectiveQuery, 50);
        hits = resp.hits;
        totalHits = resp.total_hits;
        elapsedMs = resp.elapsed_ms;
        status = resp.status;
      }
    } finally {
      isRebuilding = false;
    }
  }
</script>

<Dialog.Root
  open={isOpen}
  onOpenChange={(open) => {
    isOpen = open;
    if (!open) {
      closeDialog();
    }
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay class="fts-backdrop" />
    <Dialog.Content
      bind:ref={dialogEl}
      onOpenAutoFocus={selectQueryOnOpen}
      class={`synapse-dialog fts-container ${dialogSize.resizing ? 'is-resizing' : ''}`}
      style={dialogSize.style}
    >
      <DialogResizeHandles onStart={dialogSize.startResize} showCornerGrip />

      <Dialog.Title class="sr-only">{t('fullTextSearch.dialogTitle')}</Dialog.Title>

      <Command.Root
        class="fts-command-root"
        loop
        shouldFilter={false}
        bind:value={selectedCommandValue}
        onkeydown={handleKeyDownRoot}
      >
        <!-- Barra de búsqueda superior -->
        <SearchBox
          bind:value={searchQuery}
          folderFilter={selectedFolder}
          onClearFolderFilter={clearFolderFilter}
          placeholder={isFolderMode ? t('quickOpen.placeholderFolder') : t('fullTextSearch.placeholder')}
          loading={isLoading}
        />

        <!-- Contenedor de resultados -->
        <Command.List bind:ref={listContainerEl} class="fts-results-container">
          {#if isFolderMode}
            {#if folderResults.length === 0}
              <Command.Empty class="empty-state">
                {t('quickOpen.noFolders')}
              </Command.Empty>
            {:else}
              {#each folderResults as folder (folder.relative_path)}
                <Command.Item
                  value={`folder:${folder.relative_path}`}
                  forceMount={true}
                  onSelect={() => applyFolderFilter(folder.relative_path)}
                  class="fts-hit-item fts-folder-item"
                >
                  <div class="fts-folder-row">
                    <Folder size={15} class="fts-folder-icon" />
                    <span class="fts-folder-name">{folder.name}</span>
                    {#if folder.parent}
                      <span class="fts-folder-parent">{folder.parent}/</span>
                    {/if}
                    <span class="fts-folder-count">{folder.notes_count}</span>
                  </div>
                </Command.Item>
              {/each}
            {/if}
          {:else if searchQuery.trim().length === 0 && !selectedFolder}
            <!-- Guía de sintaxis y tips cuando no hay texto -->
            <div class="fts-guide-box">
              <div class="guide-title">{t('fullTextSearch.guideTitle')}</div>
              <div class="guide-items">
                <div class="guide-item">
                  <span class="guide-badge">{t('fullTextSearch.guide.phrase')}</span>
                  <span class="guide-desc">{t('fullTextSearch.guide.phraseDesc')}</span>
                </div>
                <div class="guide-item">
                  <span class="guide-badge">{t('fullTextSearch.guide.exclude')}</span>
                  <span class="guide-desc">{t('fullTextSearch.guide.excludeDesc')}</span>
                </div>
                <div class="guide-item">
                  <span class="guide-badge">{t('fullTextSearch.guide.path')}</span>
                  <span class="guide-desc">{t('fullTextSearch.guide.pathDesc')}</span>
                </div>
                <div class="guide-item">
                  <span class="guide-badge">kind:markdown</span>
                  <span class="guide-desc">{t('fullTextSearch.guide.kindDesc')}</span>
                </div>
                <div class="guide-item">
                  <span class="guide-badge">{t('fullTextSearch.guide.title')}</span>
                  <span class="guide-desc">{t('fullTextSearch.guide.titleDesc')}</span>
                </div>
                <div class="guide-item">
                  <span class="guide-badge">{t('fullTextSearch.guide.hs')}</span>
                  <span class="guide-desc">{t('fullTextSearch.guide.hsDesc')}</span>
                </div>
              </div>
            </div>
          {:else if hits.length === 0 && !isLoading}
            <Command.Empty class="empty-state">
              {t('fullTextSearch.noResults')} <strong>"{searchQuery}"</strong>
            </Command.Empty>
          {:else}
            {#each hits as hit (hit.note_path)}
              <Command.Item
                value={hit.note_path}
                forceMount={true}
                onSelect={() => selectHit(hit)}
                class="fts-hit-item"
              >
                <div class="fts-hit-main">
                  <div class="fts-hit-header">
                    <FileIcon path={hit.note_path} size={16} class="fts-icon" />
                    <span class="fts-hit-title">
                      {#each hit.title as seg}
                        {#if seg.highlighted}
                          <mark class="fts-mark">{seg.text}</mark>
                        {:else}
                          {seg.text}
                        {/if}
                      {/each}
                    </span>
                    <span class="fts-kind-tag {hit.kind}">{hit.kind}</span>
                    <span class="fts-hit-path" title={hit.note_path}>{hit.note_path}</span>
                  </div>

                  {#if hit.heading && hit.heading.length > 0}
                    <div class="fts-hit-heading">
                      {#each hit.heading as seg}
                        {#if seg.highlighted}
                          <mark class="fts-mark">{seg.text}</mark>
                        {:else}
                          {seg.text}
                        {/if}
                      {/each}
                    </div>
                  {/if}
                  {#if hit.snippet && hit.snippet.length > 0}
                    <div class="fts-hit-snippet">
                      {#each hit.snippet as seg}
                        {#if seg.highlighted}
                          <mark class="fts-mark">{seg.text}</mark>
                        {:else}
                          {seg.text}
                        {/if}
                      {/each}
                    </div>
                  {/if}
                </div>
              </Command.Item>
            {/each}
          {/if}
        </Command.List>

        <!-- Barra de estado inferior -->
        <div class="fts-footer">
          <div class="footer-left">
            {#if status.is_indexing}
              <span class="fts-spinner-small"></span>
              <span class="status-text">{t('fullTextSearch.indexing', { pending: status.pending })}</span>
            {:else}
              <span class="status-text">{t('fullTextSearch.indexCount', { count: status.indexed_docs })}</span>
            {/if}

            {#if status.in_memory_fallback}
              <span class="fallback-tag" title={t('fullTextSearch.memoryTitle')}>{t('fullTextSearch.memoryTag')}</span>
            {/if}

            <button
              type="button"
              class="rebuild-btn"
              onclick={handleRebuildIndex}
              disabled={isRebuilding}
              title={t('fullTextSearch.rebuildTitle')}
            >
              <RefreshCw size={11} class={isRebuilding ? 'spin-icon' : ''} />
              <span>{isRebuilding ? t('fullTextSearch.rebuilding') : t('fullTextSearch.rebuild')}</span>
            </button>
          </div>

          <div class="footer-right">
            {#if searchQuery.trim().length > 0}
              <span class="stats-text">
                {totalHits} {totalHits === 1 ? t('fullTextSearch.resultOne') : t('fullTextSearch.resultMany')} ({elapsedMs.toFixed(1)} ms)
              </span>
            {/if}
            <div class="footer-shortcuts">
              <span><kbd>↑</kbd><kbd>↓</kbd> {t('fullTextSearch.navNavigate')}</span>
              <span><kbd>↵</kbd> {t('fullTextSearch.navOpen')}</span>
              <span><kbd>esc</kbd> {t('fullTextSearch.navClose')}</span>
            </div>
          </div>
        </div>
      </Command.Root>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.fts-backdrop) {
    position: fixed;
    inset: 0;
    z-index: 9998;
    background-color: var(--dialog-backdrop, rgba(0, 0, 0, 0.45));
    animation: fadeIn 0.15s ease-out;
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  :global(.fts-container) {
    position: fixed;
    top: 10%;
    left: 50%;
    transform: translateX(-50%);
    z-index: 9999;
    max-width: 96vw;
    max-height: 85vh;
    background-color: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    box-shadow: 0 16px 36px var(--dialog-shadow, rgba(0, 0, 0, 0.22));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    outline: none;
    animation: slideDown 0.18s cubic-bezier(0.16, 1, 0.3, 1);
  }

  :global(.fts-container.is-resizing) {
    animation: none !important;
    user-select: none !important;
  }

  @keyframes slideDown {
    from { transform: translateX(-50%) translateY(-12px) scale(0.98); opacity: 0; }
    to { transform: translateX(-50%) translateY(0) scale(1); opacity: 1; }
  }

  :global(.fts-container .fts-command-root) {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    flex: 1 1 100%;
    min-height: 0;
    outline: none;
  }

  :global(.fts-container .fts-spinner-small) {
    width: 11px;
    height: 11px;
    border: 2px solid var(--border-primary, #d0d7de);
    border-top-color: var(--accent, #0969da);
    border-radius: 50%;
    animation: spin 0.6s linear infinite;
    display: inline-block;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  :global(.fts-container .fts-results-container) {
    flex: 1 1 0%;
    min-height: 0;
    height: auto !important;
    overflow-y: auto;
    padding: 6px 0;
    outline: none;
  }

  :global(.fts-container .empty-state) {
    padding: 32px 20px;
    text-align: center;
    color: var(--text-secondary, #656d76);
    font-size: 14px;
  }

  /* Guía de sintaxis cuando está vacío */
  .fts-guide-box {
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    color: var(--text-secondary, #656d76);
  }

  .guide-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
  }

  .guide-items {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 10px;
  }

  .guide-item {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 12px;
  }

  .guide-badge {
    font-family: var(--mono, monospace);
    font-size: 11px;
    background: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    padding: 2px 6px;
    color: var(--accent, #0969da);
    white-space: nowrap;
  }

  .guide-desc {
    color: var(--text-secondary, #656d76);
  }

  /* Ítem de resultado */
  :global(.fts-container .fts-hit-item) {
    display: flex;
    flex-direction: column;
    padding: 10px 16px;
    cursor: pointer;
    font-size: 14px;
    color: var(--text-secondary, #656d76);
    user-select: none;
    outline: none;
    contain: layout style paint;
    border-bottom: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.05));
  }

  :global(.fts-container .fts-hit-item:hover),
  :global(.fts-container .fts-hit-item[data-selected]),
  :global(.fts-container .fts-hit-item[data-highlighted]) {
    background-color: var(--accent-bg, rgba(9, 105, 218, 0.08));
    color: var(--text-primary, #1f2328);
  }

  .fts-hit-main {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 100%;
    min-width: 0;
  }

  .fts-hit-header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  :global(.fts-container .fts-icon) {
    flex-shrink: 0;
  }

  .fts-hit-title {
    font-weight: 600;
    color: var(--text-primary, #1f2328);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 14px;
  }

  .fts-kind-tag {
    font-size: 10px;
    text-transform: uppercase;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 3px;
    letter-spacing: 0.03em;
    flex-shrink: 0;
  }

  .fts-kind-tag.markdown {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--accent, #0969da);
  }

  .fts-kind-tag.mermaid,
  .fts-kind-tag.d2 {
    background: color-mix(in srgb, var(--orange, var(--orange, #e36209)) 12%, transparent);
    color: var(--orange, #e36209);
  }

  .fts-kind-tag.code {
    background: color-mix(in srgb, var(--purple) 12%, transparent);
    color: var(--purple);
  }

  .fts-kind-tag.excalidraw {
    background: color-mix(in srgb, var(--success) 12%, transparent);
    color: var(--success);
  }

  .fts-hit-path {
    font-size: 11px;
    color: var(--text-secondary, #656d76);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-left: auto;
    opacity: 0.7;
    max-width: 40%;
  }

  .fts-hit-heading {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.4;
    color: var(--text-primary, #1f2328);
    padding-left: 24px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .fts-hit-snippet {
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-secondary, #656d76);
    padding-left: 24px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    text-overflow: ellipsis;
    word-break: break-word;
  }

  /* Resaltado de coincidencias */
  :global(.fts-container mark.fts-mark) {
    background-color: var(--search-match-bg, rgba(234, 179, 8, 0.35));
    color: inherit;
    font-weight: 600;
    border-radius: 2px;
    padding: 0 1px;
  }

  /* Barra de pie */
  .fts-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    background-color: var(--footer-bg, rgba(0, 0, 0, 0.03));
    border-top: 1px solid var(--border-primary, #d0d7de);
    font-size: 11px;
    color: var(--text-secondary, #656d76);
    flex-shrink: 0;
    margin-top: auto;
  }

  .footer-left {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .footer-right {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .status-text {
    font-weight: 500;
    white-space: nowrap;
  }

  .fallback-tag {
    font-size: 10px;
    padding: 1px 4px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--danger) 10%, transparent);
    color: var(--danger);
    font-weight: 500;
  }

  .rebuild-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: transparent;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 10px;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .rebuild-btn:hover:not(:disabled) {
    background: var(--bg-secondary, #f6f8fa);
    color: var(--text-primary, #1f2328);
    border-color: var(--accent, #0969da);
  }

  .rebuild-btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .spin-icon {
    animation: spin 0.8s linear infinite;
  }

  .stats-text {
    font-weight: 500;
    opacity: 0.85;
    white-space: nowrap;
  }

  .footer-shortcuts {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  :global(.fts-container .fts-footer kbd) {
    font-family: var(--mono, monospace);
    background: var(--bg-secondary, #f6f8fa);
    padding: 1px 4px;
    border-radius: 3px;
    color: var(--text-primary, #1f2328);
    border: 1px solid var(--border-primary, #d0d7de);
  }

  .fts-folder-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-width: 0;
  }

  :global(.fts-folder-icon) {
    color: var(--accent, #0969da);
    flex-shrink: 0;
  }

  .fts-folder-name {
    font-weight: 500;
    color: var(--text-primary, #1f2328);
    white-space: nowrap;
  }

  .fts-folder-parent {
    color: var(--text-muted, #656d76);
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .fts-folder-count {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-muted, #656d76);
    flex-shrink: 0;
  }
</style>
