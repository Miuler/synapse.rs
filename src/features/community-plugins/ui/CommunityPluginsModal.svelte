<script lang="ts">
  import { untrack } from 'svelte';
  import { Dialog } from 'bits-ui';
  import {
    Search,
    X,
    Download,
    ExternalLink,
    RefreshCw,
    Loader2,
    Settings,
    Trash2,
    Check,
    AlertCircle,
    ArrowLeft,
    Boxes,
    ArrowUpCircle,
  } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import type { VaultRepository } from '@shared/repositories';
  import type { SynapseApp } from '@shared/obsidian-api';
  import { DialogResizeHandles, dialogOffset, persistedDialogSize } from '@shared/ui/dialog-resize';
  import { pluginApprovals } from '@entities/community-plugin';
  import { communityPluginsState } from '../model/community-plugins.svelte';

  interface Props {
    open?: boolean;
    app: SynapseApp | null;
    repository: VaultRepository;
    onClose?: () => void;
  }

  let {
    open = $bindable(false),
    app,
    repository,
    onClose,
  }: Props = $props();

  let settingContainerEl = $state<HTMLDivElement | null>(null);
  let searchInputValue = $state<string>('');
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  // Inicializar y sincronizar datos al abrir el modal
  $effect(() => {
    if (open) {
      const current = app;
      // Solo al abrir: leen y reescriben el catálogo, y seguirlo repetiría la carga sin fin
      untrack(() => {
        searchInputValue = communityPluginsState.searchQuery;
        void communityPluginsState.refreshInstalled(current, repository);
        void communityPluginsState.loadCatalogue(repository);
      });
    } else {
      communityPluginsState.activeSettingPluginId = null;
    }
  });

  // Renderizar la pestaña de configuración del plugin activo si existe
  $effect(() => {
    const pluginId = communityPluginsState.activeSettingPluginId;
    if (pluginId && app && settingContainerEl) {
      const tab = app.setting.getSettingTab(pluginId);
      if (tab) {
        settingContainerEl.innerHTML = '';
        tab.display();
        settingContainerEl.appendChild(tab.containerEl);
      }
    }
  });

  function closeModal() {
    open = false;
    if (communityPluginsState.activeSettingPluginId && app) {
      const tab = app.setting.getSettingTab(communityPluginsState.activeSettingPluginId);
      tab?.hide();
    }
    communityPluginsState.activeSettingPluginId = null;
    if (onClose) onClose();
  }

  function onSearchInput(val: string) {
    searchInputValue = val;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      communityPluginsState.searchQuery = val;
      communityPluginsState.resetPagination();
    }, 150);
  }

  function clearSearch() {
    searchInputValue = '';
    if (debounceTimer) clearTimeout(debounceTimer);
    communityPluginsState.searchQuery = '';
    communityPluginsState.resetPagination();
  }

  function handleBodyScroll(e: UIEvent) {
    if (communityPluginsState.activeTab !== 'community') return;
    const el = e.currentTarget as HTMLElement;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 350) {
      communityPluginsState.loadMoreCatalogue();
    }
  }

  function formatDownloads(count?: number): string {
    if (!count) return '0';
    if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
    if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
    return count.toString();
  }

  const dialogSize = persistedDialogSize(
    'synapse.communityPlugins.size',
    { w: 900, h: 680 },
    { w: 560, h: 420 },
  );
  const offset = dialogOffset('synapse.communityPlugins.size');
</script>

<Dialog.Root
  {open}
  onOpenChange={(isOpen) => {
    open = isOpen;
    if (!isOpen) closeModal();
  }}
>
  <Dialog.Portal>
    <Dialog.Overlay class="plugin-modal-backdrop" />
    <Dialog.Content
      class={`plugin-modal-content synapse-dialog ${dialogSize.resizing ? 'is-resizing' : ''}`}
      style="{dialogSize.style} {offset.style(dialogSize.size)}"
    >
      <DialogResizeHandles onStart={dialogSize.startResize} />
      <!-- Encabezado del Modal -->
      <div class="plugin-modal-header">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="header-title-row"
          title={t('common.dialogMoveHint')}
          onpointerdown={(e) => offset.startDrag(e, dialogSize.size)}
          ondblclick={(e) => {
            if (!(e.target as HTMLElement).closest('button, input, select, textarea, a')) offset.reset();
          }}
        >
          <div class="header-title-group">
            <Boxes size={22} class="header-icon" />
            <Dialog.Title class="header-title">{t('plugins.title')}</Dialog.Title>
          </div>
          <button class="icon-btn close-btn" onclick={closeModal} title={t('common.closeEsc')}>
            <X size={18} />
          </button>
        </div>

        {#if !communityPluginsState.activeSettingPluginId}
          <!-- Barra de Pestañas y Acciones -->
          <div class="header-tabs-row">
            <div class="tabs-group">
              <button
                class="tab-btn"
                class:active={communityPluginsState.activeTab === 'community'}
                onclick={() => {
                  communityPluginsState.activeTab = 'community';
                  communityPluginsState.resetPagination();
                }}
              >
                {t('plugins.tabs.browse')}
              </button>
              <button
                class="tab-btn"
                class:active={communityPluginsState.activeTab === 'installed'}
                onclick={() => {
                  communityPluginsState.activeTab = 'installed';
                  communityPluginsState.resetPagination();
                }}
              >
                {t('plugins.tabs.installed', { count: communityPluginsState.installed.length })}
                {#if communityPluginsState.updatesAvailableCount > 0}
                  <span class="tab-update-badge" title={t('plugins.updatesAvailableTitle', { count: communityPluginsState.updatesAvailableCount })}>
                    {communityPluginsState.updatesAvailableCount}
                  </span>
                {/if}
              </button>
            </div>

            <div class="header-actions">
              {#if communityPluginsState.activeTab === 'installed'}
                <label class="sort-selector" title={t('plugins.devReloadTitle')}>
                  <input type="checkbox" bind:checked={pluginApprovals.devReload} />
                  <span class="sort-label">{t('plugins.devReload')}</span>
                </label>
                <button
                  class="action-btn-pill"
                  title={t('plugins.checkUpdatesTitle')}
                  onclick={() => communityPluginsState.checkForUpdates(repository)}
                  disabled={communityPluginsState.isCheckingUpdates || communityPluginsState.installed.length === 0}
                >
                  <RefreshCw size={13} class={communityPluginsState.isCheckingUpdates ? 'spin' : ''} />
                  <span>{communityPluginsState.isCheckingUpdates ? t('plugins.checkingUpdates') : t('plugins.checkUpdates')}</span>
                </button>

                {#if communityPluginsState.updatesAvailableCount > 0}
                  <button
                    class="action-btn-pill primary"
                    title={t('plugins.updateAllTitle')}
                    onclick={() => communityPluginsState.updateAllPlugins(app, repository)}
                    disabled={communityPluginsState.isUpdatingAll}
                  >
                    {#if communityPluginsState.isUpdatingAll}
                      <Loader2 size={13} class="spin" />
                      <span>{t('plugins.updating')}</span>
                    {:else}
                      <Download size={13} />
                      <span>{t('plugins.updateAll', { count: communityPluginsState.updatesAvailableCount })}</span>
                    {/if}
                  </button>
                {/if}
              {/if}

              <button
                class="icon-btn refresh-btn"
                title={t('plugins.refreshTitle')}
                onclick={() => {
                  communityPluginsState.refreshInstalled(app, repository);
                  communityPluginsState.loadCatalogue(repository, true);
                }}
                disabled={communityPluginsState.isLoadingCatalogue}
              >
                <RefreshCw size={15} class={communityPluginsState.isLoadingCatalogue ? 'spin' : ''} />
              </button>
            </div>
          </div>

          <!-- Barra de Búsqueda y Filtros -->
          <div class="search-filter-row">
            <div class="search-input-wrapper">
              <Search size={16} class="search-icon" />
              <input
                type="text"
                placeholder={communityPluginsState.activeTab === 'community'
                  ? t('plugins.searchCataloguePlaceholder')
                  : t('plugins.searchInstalledPlaceholder')}
                value={searchInputValue}
                oninput={(e) => onSearchInput(e.currentTarget.value)}
                class="search-input"
              />
              {#if searchInputValue}
                <button
                  class="clear-search-btn"
                  onclick={clearSearch}
                  title={t('plugins.clearSearch')}
                >
                  <X size={14} />
                </button>
              {/if}
            </div>

            {#if communityPluginsState.activeTab === 'community'}
              <label class="sort-selector" title={t('plugins.compatibleOnlyTitle')}>
                <input
                  type="checkbox"
                  bind:checked={communityPluginsState.onlyCompatible}
                  onchange={() => communityPluginsState.resetPagination()}
                />
                <span class="sort-label">{t('plugins.compatibleOnly')}</span>
              </label>
              <div class="sort-selector">
                <span class="sort-label">{t('plugins.sortLabel')}</span>
                <select
                  bind:value={communityPluginsState.sortOrder}
                  onchange={() => communityPluginsState.resetPagination()}
                  class="sort-select"
                >
                  <option value="downloads">{t('plugins.sortDownloads')}</option>
                  <option value="name">{t('plugins.sortName')}</option>
                </select>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Mensajes de Error Global -->
      {#if communityPluginsState.error}
        <div class="alert-error">
          <AlertCircle size={16} />
          <span>{communityPluginsState.error}</span>
          <button class="alert-close" onclick={() => (communityPluginsState.error = null)}>
            <X size={14} />
          </button>
        </div>
      {/if}

      <!-- Cuerpo del Modal -->
      <div class="plugin-modal-body" onscroll={handleBodyScroll}>
        {#if communityPluginsState.activeSettingPluginId}
          <!-- Subvista de Configuración de un Plugin Específico -->
          {@const activeId = communityPluginsState.activeSettingPluginId}
          {@const pluginItem = communityPluginsState.installed.find((i) => i.id === activeId)}
          <div class="settings-subview">
            <div class="settings-subview-header">
              <button
                class="back-btn"
                onclick={() => {
                  if (app) {
                    const tab = app.setting.getSettingTab(activeId);
                    tab?.hide();
                  }
                  communityPluginsState.activeSettingPluginId = null;
                }}
              >
                <ArrowLeft size={16} />
                <span>{t('plugins.backToPlugins')}</span>
              </button>
              <div class="settings-title-info">
                <h3>{pluginItem?.manifest.name || activeId}</h3>
                <span class="plugin-version-badge">v{pluginItem?.manifest.version || '1.0.0'}</span>
              </div>
            </div>
            <div class="settings-container-host" bind:this={settingContainerEl}></div>
          </div>
        {:else if communityPluginsState.activeTab === 'community'}
          <!-- Vista de Explorar Catálogo Comunitario -->
          {#if communityPluginsState.isLoadingCatalogue && communityPluginsState.catalogue.length === 0}
            <div class="loading-state">
              <Loader2 size={32} class="spin" />
              <p>{t('plugins.loadingCatalogue')}</p>
            </div>
          {:else if communityPluginsState.filteredCatalogue.length === 0}
            <div class="empty-state">
              <Boxes size={40} />
              <p>{t('plugins.noSearchResults')}</p>
            </div>
          {:else}
            <div class="catalogue-stats-bar">
              <span>{t('plugins.showingCount', { shown: communityPluginsState.displayedCatalogue.length, total: communityPluginsState.filteredCatalogue.length })}</span>
            </div>
            <div class="plugins-grid">
              {#each communityPluginsState.displayedCatalogue as plugin (plugin.id)}
                {@const isInstalling = communityPluginsState.installingMap[plugin.id]}
                {@const isUpdating = communityPluginsState.updatingMap[plugin.id]}
                {@const isInstalled = communityPluginsState.installed.some((i) => i.id === plugin.id)}
                {@const updateInfo = plugin.updateAvailable}
                <div class="plugin-card" class:installed={isInstalled}>
                  <div class="card-header">
                    <div class="title-area">
                      <h4 class="plugin-title">{plugin.name}</h4>
                      <span class="plugin-author">{t('plugins.byAuthor', { author: plugin.author })}</span>
                    </div>
                    {#if plugin.downloads !== undefined}
                      <div class="downloads-badge" title={t('plugins.totalDownloads', { count: plugin.downloads.toLocaleString() })}>
                        <Download size={13} />
                        <span>{formatDownloads(plugin.downloads)}</span>
                      </div>
                    {/if}
                  </div>

                  <p class="plugin-desc">{plugin.description}</p>

                  <div class="card-footer">
                    <a
                      href="https://github.com/{plugin.repo}"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="repo-link"
                      title={t('plugins.viewRepoTitle')}
                    >
                      <ExternalLink size={13} />
                      <span>{plugin.repo}</span>
                    </a>

                    <div class="action-buttons">
                      {#if isInstalled}
                        {#if updateInfo}
                          <button
                            class="btn-update-card"
                            onclick={() => communityPluginsState.updateSinglePlugin(plugin.id, app, repository)}
                            disabled={isUpdating}
                            title={t('plugins.updateToTitle', { version: updateInfo.latestVersion })}
                          >
                            {#if isUpdating}
                              <Loader2 size={13} class="spin" />
                              <span>{t('plugins.updating')}</span>
                            {:else}
                              <Download size={13} />
                              <span>{t('plugins.updateVersion', { version: updateInfo.latestVersion })}</span>
                            {/if}
                          </button>
                        {:else}
                          <span class="badge-installed">
                            <Check size={14} />
                            {t('plugins.installed')}
                          </span>
                        {/if}
                      {:else}
                        <button
                          class="btn-install"
                          onclick={() => communityPluginsState.installPlugin(plugin, app, repository)}
                          disabled={isInstalling}
                        >
                          {#if isInstalling}
                            <Loader2 size={14} class="spin" />
                            <span>{t('plugins.installing')}</span>
                          {:else}
                            <Download size={14} />
                            <span>{t('plugins.install')}</span>
                          {/if}
                        </button>
                      {/if}
                    </div>
                  </div>
                </div>
              {/each}
            </div>

            {#if communityPluginsState.hasMoreCatalogue}
              <div class="load-more-container">
                <button
                  class="btn-load-more"
                  onclick={() => communityPluginsState.loadMoreCatalogue()}
                >
                  {t('plugins.loadMore', { shown: communityPluginsState.displayedCatalogue.length, total: communityPluginsState.filteredCatalogue.length })}
                </button>
              </div>
            {/if}
          {/if}
        {:else}
          <!-- Vista de Plugins Instalados -->
          {#if communityPluginsState.isLoadingInstalled}
            <div class="loading-state">
              <Loader2 size={32} class="spin" />
              <p>{t('plugins.scanningInstalled')}</p>
            </div>
          {:else if communityPluginsState.filteredInstalled.length === 0}
            <div class="empty-state">
              <Boxes size={40} />
              <p>{t('plugins.noInstalled')}</p>
              <button
                class="btn-primary-action"
                onclick={() => (communityPluginsState.activeTab = 'community')}
              >
                {t('plugins.browseCommunity')}
              </button>
            </div>
          {:else}
            <div class="installed-list">
              {#each communityPluginsState.filteredInstalled as item (item.id)}
                {@const isUninstalling = communityPluginsState.uninstallingMap[item.id]}
                {@const isUpdating = communityPluginsState.updatingMap[item.id]}
                {@const updateInfo = item.updateAvailable}
                <div class="installed-card" class:disabled={!item.isEnabled} class:has-update={!!updateInfo}>
                  <div class="installed-card-main">
                    <div class="item-main">
                      <div class="item-title-row">
                        <h4 class="item-title">{item.manifest.name}</h4>
                        <span class="item-version">v{item.manifest.version}</span>
                        <span class="item-source-badge" title={t('plugins.vaultPathTitle')}>{item.dir}</span>
                      </div>
                      <p class="item-author">{t('plugins.byAuthor', { author: item.manifest.author || t('plugins.unknownAuthor') })}</p>
                      {#if item.manifest.description}
                        <p class="item-desc">{item.manifest.description}</p>
                      {/if}
                    </div>

                    <div class="item-controls">
                      <!-- Switch Activar / Desactivar -->
                      <label class="toggle-switch" title={item.isEnabled ? t('plugins.disablePlugin') : t('plugins.enablePlugin')}>
                        <input
                          type="checkbox"
                          checked={item.isEnabled}
                          onchange={(e) =>
                            communityPluginsState.togglePlugin(
                              item.id,
                              e.currentTarget.checked,
                              app,
                              repository
                            )}
                        />
                        <span class="slider"></span>
                      </label>

                      <!-- Botón Configuración si el plugin tiene PluginSettingTab -->
                      {#if item.hasSettingsTab}
                        <button
                          class="icon-action-btn"
                          title={t('plugins.settingsTitle')}
                          onclick={() => (communityPluginsState.activeSettingPluginId = item.id)}
                        >
                          <Settings size={16} />
                        </button>
                      {/if}

                      <!-- Botón Desinstalar -->
                      <button
                        class="icon-action-btn danger"
                        title={t('plugins.uninstallTitle')}
                        onclick={() => {
                          if (confirm(t('plugins.confirmUninstall', { name: item.manifest.name }))) {
                            communityPluginsState.uninstallPlugin(item.id, app, repository);
                          }
                        }}
                        disabled={isUninstalling}
                      >
                        {#if isUninstalling}
                          <Loader2 size={16} class="spin" />
                        {:else}
                          <Trash2 size={16} />
                        {/if}
                      </button>
                    </div>
                  </div>

                  {#if updateInfo}
                    <div class="item-update-banner">
                      <div class="update-banner-text">
                        <ArrowUpCircle size={15} class="update-icon" />
                        <span>{t('plugins.newVersionAvailable')} <strong>v{updateInfo.latestVersion}</strong> ({t('plugins.currentVersion', { version: item.manifest.version })})</span>
                      </div>
                      <button
                        class="btn-update-item"
                        disabled={isUpdating || communityPluginsState.isUpdatingAll}
                        onclick={() => communityPluginsState.updateSinglePlugin(item.id, app, repository)}
                        title={t('plugins.updatePluginToTitle', { version: updateInfo.latestVersion })}
                      >
                        {#if isUpdating}
                          <Loader2 size={13} class="spin" />
                          <span>{t('plugins.updating')}</span>
                        {:else}
                          <Download size={13} />
                          <span>{t('plugins.updateNow')}</span>
                        {/if}
                      </button>
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        {/if}
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.plugin-modal-backdrop) {
    position: fixed;
    inset: 0;
    background-color: var(--overlay-bg);
    backdrop-filter: blur(4px);
    z-index: 1000;
  }

  :global(.plugin-modal-content) {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 12px;
    box-shadow: var(--modal-shadow);
    z-index: 1001;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: var(--text-primary);
  }

  :global(.plugin-modal-content.is-resizing) {
    user-select: none !important;
  }

  .plugin-modal-header {
    padding: 16px 20px 12px 20px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .header-title-row {
    cursor: move;
    user-select: none;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .header-title-group {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  :global(.header-icon) {
    color: var(--accent);
  }

  :global(.header-title) {
    font-size: 1.15rem;
    font-weight: 600;
    margin: 0;
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    border: none;
    color: var(--text-secondary);
    padding: 6px;
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .icon-btn:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .header-tabs-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .tabs-group {
    display: flex;
    gap: 8px;
    background: var(--bg-primary);
    padding: 3px;
    border-radius: 8px;
    border: 1px solid var(--border-primary);
  }

  .tab-btn {
    background: transparent;
    border: none;
    padding: 6px 14px;
    font-size: 0.85rem;
    font-weight: 500;
    color: var(--text-secondary);
    border-radius: 6px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.15s ease;
  }

  .tab-btn.active {
    background: var(--bg-tertiary);
    color: var(--text-primary);
    box-shadow: var(--card-shadow);
  }

  .tab-update-badge {
    background: var(--accent);
    color: var(--on-accent);
    font-size: 0.72rem;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 10px;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .action-btn-pill {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    color: var(--text-primary);
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 0.82rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .action-btn-pill:hover:not(:disabled) {
    background: var(--bg-tertiary);
    border-color: var(--border-secondary);
  }

  .action-btn-pill.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--on-accent);
  }

  .action-btn-pill.primary:hover:not(:disabled) {
    opacity: 0.9;
  }

  .action-btn-pill:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .search-filter-row {
    display: flex;
    gap: 12px;
    align-items: center;
  }

  .search-input-wrapper {
    flex: 1;
    position: relative;
    display: flex;
    align-items: center;
  }

  :global(.search-icon) {
    position: absolute;
    left: 12px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-input {
    width: 100%;
    padding: 8px 34px 8px 36px;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    color: var(--text-primary);
    font-size: 0.88rem;
    outline: none;
    transition: border-color 0.15s ease;
  }

  .search-input:focus {
    border-color: var(--accent);
  }

  .clear-search-btn {
    position: absolute;
    right: 10px;
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    padding: 2px;
    display: flex;
    align-items: center;
  }

  .sort-selector {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .sort-select {
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    color: var(--text-primary);
    padding: 6px 10px;
    border-radius: 6px;
    font-size: 0.82rem;
    outline: none;
    cursor: pointer;
  }

  .alert-error {
    margin: 10px 20px 0 20px;
    padding: 10px 14px;
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
    border-radius: 6px;
    color: var(--danger);
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 0.85rem;
  }

  .alert-close {
    margin-left: auto;
    background: transparent;
    border: none;
    color: inherit;
    cursor: pointer;
  }

  .plugin-modal-body {
    flex: 1;
    overflow-y: auto;
    padding: 18px 20px;
  }

  .catalogue-stats-bar {
    font-size: 0.78rem;
    color: var(--text-muted);
    margin-bottom: 12px;
  }

  .loading-state,
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    color: var(--text-muted);
    gap: 14px;
    text-align: center;
    min-height: 240px;
  }

  .btn-primary-action {
    background: var(--accent);
    color: var(--on-accent);
    border: none;
    padding: 8px 16px;
    border-radius: 6px;
    font-weight: 500;
    cursor: pointer;
  }

  .plugins-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
    gap: 16px;
  }

  .plugin-card {
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: transform 0.1s ease, border-color 0.15s ease;
  }

  .plugin-card:hover {
    border-color: var(--border-secondary);
  }

  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
  }

  .title-area {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .plugin-title {
    font-size: 0.96rem;
    font-weight: 600;
    margin: 0;
    color: var(--text-primary);
  }

  .plugin-author {
    font-size: 0.78rem;
    color: var(--text-muted);
  }

  .downloads-badge {
    display: flex;
    align-items: center;
    gap: 4px;
    background: var(--bg-tertiary);
    border: 1px solid var(--border-primary);
    padding: 3px 7px;
    border-radius: 12px;
    font-size: 0.75rem;
    color: var(--text-secondary);
  }

  .plugin-desc {
    font-size: 0.84rem;
    color: var(--text-secondary);
    margin: 0;
    line-height: 1.4;
    flex: 1;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .card-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding-top: 8px;
    border-top: 1px solid var(--border-primary);
    font-size: 0.8rem;
    gap: 10px;
  }

  .repo-link {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--text-muted);
    text-decoration: none;
    max-width: 200px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .repo-link:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .action-buttons {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .btn-install {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--accent);
    color: var(--on-accent);
    border: none;
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 0.82rem;
    font-weight: 500;
    cursor: pointer;
    transition: opacity 0.15s ease;
  }

  .btn-install:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .btn-update-card {
    display: flex;
    align-items: center;
    gap: 5px;
    background: var(--accent);
    color: var(--on-accent);
    border: none;
    padding: 5px 10px;
    border-radius: 6px;
    font-size: 0.78rem;
    font-weight: 500;
    cursor: pointer;
  }

  .btn-update-card:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .badge-installed {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--success);
    font-size: 0.82rem;
    font-weight: 500;
  }

  .load-more-container {
    display: flex;
    justify-content: center;
    padding: 24px 0 10px 0;
  }

  .btn-load-more {
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    color: var(--text-primary);
    padding: 8px 20px;
    border-radius: 6px;
    font-size: 0.85rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .btn-load-more:hover {
    background: var(--bg-tertiary);
    border-color: var(--border-secondary);
  }

  /* Vista de Instalados */
  .installed-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .installed-card {
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    padding: 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color 0.15s ease;
  }

  .installed-card.has-update {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }

  .installed-card.disabled {
    opacity: 0.65;
  }

  .installed-card-main {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
  }

  .item-main {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .item-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .item-title {
    font-size: 0.95rem;
    font-weight: 600;
    margin: 0;
  }

  .item-version {
    font-size: 0.78rem;
    color: var(--text-muted);
    background: var(--bg-tertiary);
    padding: 1px 6px;
    border-radius: 4px;
  }

  .item-source-badge {
    font-size: 0.72rem;
    color: var(--text-muted);
  }

  .item-author {
    font-size: 0.78rem;
    color: var(--text-muted);
    margin: 0;
  }

  .item-desc {
    font-size: 0.83rem;
    color: var(--text-secondary);
    margin: 0;
    line-height: 1.35;
  }

  .item-controls {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .item-update-banner {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent);
    border-radius: 6px;
    font-size: 0.82rem;
  }

  .update-banner-text {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-primary);
  }

  :global(.update-icon) {
    color: var(--accent);
  }

  .btn-update-item {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--accent);
    color: var(--on-accent);
    border: none;
    padding: 5px 12px;
    border-radius: 6px;
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
    transition: opacity 0.15s ease;
  }

  .btn-update-item:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  /* Switch */
  .toggle-switch {
    position: relative;
    display: inline-block;
    width: 40px;
    height: 22px;
    cursor: pointer;
  }

  .toggle-switch input {
    opacity: 0;
    width: 0;
    height: 0;
  }

  .slider {
    position: absolute;
    inset: 0;
    background-color: var(--border-primary);
    border-radius: 22px;
    transition: 0.2s;
  }

  .slider:before {
    position: absolute;
    content: "";
    height: 16px;
    width: 16px;
    left: 3px;
    bottom: 3px;
    background-color: var(--on-accent);
    border-radius: 50%;
    transition: 0.2s;
  }

  input:checked + .slider {
    background-color: var(--accent);
  }

  input:checked + .slider:before {
    transform: translateX(18px);
  }

  .icon-action-btn {
    background: transparent;
    border: none;
    color: var(--text-secondary);
    padding: 6px;
    border-radius: 6px;
    cursor: pointer;
    display: flex;
    align-items: center;
    transition: all 0.15s ease;
  }

  .icon-action-btn:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .icon-action-btn.danger:hover {
    background: color-mix(in srgb, var(--danger) 15%, transparent);
    color: var(--danger);
  }

  /* Subvista de Configuración */
  .settings-subview {
    display: flex;
    flex-direction: column;
    gap: 16px;
    height: 100%;
  }

  .settings-subview-header {
    display: flex;
    align-items: center;
    gap: 16px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border-primary);
  }

  .back-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    color: var(--text-primary);
    padding: 6px 12px;
    border-radius: 6px;
    font-size: 0.85rem;
    cursor: pointer;
  }

  .back-btn:hover {
    background: var(--bg-tertiary);
  }

  .settings-title-info {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .settings-title-info h3 {
    margin: 0;
    font-size: 1.05rem;
  }

  .plugin-version-badge {
    font-size: 0.8rem;
    background: var(--bg-secondary);
    padding: 2px 6px;
    border-radius: 4px;
    color: var(--text-muted);
  }

  .settings-container-host {
    flex: 1;
    overflow-y: auto;
  }

  :global(.spin) {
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
</style>
