<script lang="ts">
  import { Dialog } from 'bits-ui';
  import { t } from '@shared/lib/i18n';
  import { loggingApi, type LogEntry } from '@shared/api';
  import { DialogResizeHandles, persistedDialogSize } from '@shared/ui/dialog-resize';

  interface Props {
    open?: boolean;
  }

  let { open = $bindable(false) }: Props = $props();

  const dialogSize = persistedDialogSize(
    'synapse.logViewer.size',
    { w: 960, h: 640 },
    { w: 600, h: 400 },
    { centeredX: true, centeredY: false, maxHeightMargin: 96 },
  );

  const LEVELS = ['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE'] as const;
  type LevelFilter = (typeof LEVELS)[number];

  let entries = $state<LogEntry[]>([]);
  let logDir = $state('');
  let totalBytes = $state(0);
  let loading = $state(false);
  let levelFilter = $state<LevelFilter>('ALL');
  let search = $state('');
  let copiedFeedback = $state(false);

  const filtered = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (levelFilter !== 'ALL' && entry.level.toUpperCase() !== levelFilter) return false;
      if (!q) return true;
      return (
        entry.msg.toLowerCase().includes(q) ||
        entry.target.toLowerCase().includes(q) ||
        entry.level.toLowerCase().includes(q)
      );
    });
  });

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatTime(ts: string): string {
    if (!ts) return '—';
    // Mostrar HH:MM:SS.mmm si es ISO UTC
    const idx = ts.indexOf('T');
    if (idx !== -1) return ts.slice(idx + 1).replace('Z', '');
    return ts;
  }

  async function refresh() {
    loading = true;
    try {
      const res = await loggingApi.readLogs(2000);
      entries = res.entries;
      logDir = res.logDir;
      totalBytes = res.totalBytes;
    } catch (e) {
      console.error('Error al leer logs:', e);
    } finally {
      loading = false;
    }
  }

  async function handleClear() {
    await loggingApi.clearLogs().catch(() => {});
    await refresh();
  }

  async function handleOpenFolder() {
    await loggingApi.openLogsFolder().catch(() => {});
  }

  async function handleCopyVisible() {
    const text = filtered.map((e) => JSON.stringify(e)).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copiedFeedback = true;
      setTimeout(() => (copiedFeedback = false), 1500);
    } catch {}
  }

  $effect(() => {
    if (open) {
      void refresh();
    }
  });
</script>

<Dialog.Root bind:open>
  <Dialog.Portal>
    <Dialog.Overlay class="log-viewer-overlay" />
    <Dialog.Content
      class="log-viewer-dialog synapse-dialog"
      style="width: {dialogSize.w}px; height: {dialogSize.h}px;"
    >
      <DialogResizeHandles size={dialogSize} />

      <div class="log-viewer-header">
        <Dialog.Title class="log-viewer-title">{t('settings.logs.viewerTitle')}</Dialog.Title>
        <div class="log-viewer-header-actions">
          <button type="button" class="log-btn" onclick={refresh} disabled={loading}>
            {t('settings.logs.refresh')}
          </button>
          <button type="button" class="log-btn" onclick={handleCopyVisible} disabled={filtered.length === 0}>
            {copiedFeedback ? t('settings.logs.copied') : t('settings.logs.copyAll')}
          </button>
          <button type="button" class="log-btn" onclick={handleOpenFolder}>
            {t('settings.logs.openFolder')}
          </button>
          <button type="button" class="log-btn danger" onclick={handleClear}>
            {t('settings.logs.clearLogs')}
          </button>
          <Dialog.Close class="log-close-btn" aria-label={t('common.close')}>×</Dialog.Close>
        </div>
      </div>

      <div class="log-viewer-toolbar">
        <div class="log-level-filters" role="group" aria-label={t('settings.logs.levelLabel')}>
          {#each LEVELS as lvl (lvl)}
            <button
              type="button"
              class="log-level-chip level-{lvl.toLowerCase()}"
              class:active={levelFilter === lvl}
              onclick={() => (levelFilter = lvl)}
            >
              {lvl === 'ALL' ? t('settings.logs.allLevels') : lvl}
            </button>
          {/each}
        </div>
        <input
          type="text"
          class="log-search-input"
          bind:value={search}
          placeholder={t('settings.logs.searchPlaceholder')}
          autocomplete="off"
          spellcheck="false"
        />
      </div>

      <div class="log-grid-wrap">
        {#if filtered.length === 0}
          <div class="log-empty">{t('settings.logs.empty')}</div>
        {:else}
          <table class="log-grid">
            <thead>
              <tr>
                <th class="col-time">{t('settings.logs.colTime')}</th>
                <th class="col-level">{t('settings.logs.colLevel')}</th>
                <th class="col-target">{t('settings.logs.colTarget')}</th>
                <th class="col-msg">{t('settings.logs.colMessage')}</th>
              </tr>
            </thead>
            <tbody>
              {#each filtered as entry, i (i)}
                <tr class="log-row level-{entry.level.toLowerCase()}">
                  <td class="col-time" title={entry.ts}>{formatTime(entry.ts)}</td>
                  <td class="col-level">
                    <span class="log-badge badge-{entry.level.toLowerCase()}">{entry.level}</span>
                  </td>
                  <td class="col-target" title={entry.target}>{entry.target}</td>
                  <td class="col-msg">{entry.msg}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </div>

      <div class="log-viewer-footer">
        <span>{t('settings.logs.stats', { shown: filtered.length, total: entries.length, size: formatBytes(totalBytes) })}</span>
        {#if logDir}
          <span class="log-dir-path" title={logDir}>{logDir}</span>
        {/if}
      </div>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  :global(.log-viewer-overlay) {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    z-index: 9500;
  }

  :global(.log-viewer-dialog) {
    position: fixed;
    top: 48px;
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 96px);
    display: flex;
    flex-direction: column;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 10px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
    z-index: 9501;
    color: var(--text-primary);
    overflow: hidden;
  }

  .log-viewer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-primary);
  }

  :global(.log-viewer-title) {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .log-viewer-header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .log-btn {
    padding: 4px 10px;
    font-size: 12px;
    border-radius: 5px;
    border: 1px solid var(--border-primary);
    background: var(--bg-tertiary);
    color: var(--text-primary);
    cursor: pointer;
  }

  .log-btn:hover:not(:disabled) {
    border-color: var(--accent);
  }

  .log-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .log-btn.danger:hover:not(:disabled) {
    border-color: #ef4444;
    color: #ef4444;
  }

  :global(.log-close-btn) {
    background: transparent;
    border: none;
    color: var(--text-secondary);
    font-size: 18px;
    line-height: 1;
    cursor: pointer;
    padding: 2px 6px;
  }

  .log-viewer-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-primary);
  }

  .log-level-filters {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .log-level-chip {
    padding: 3px 9px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 999px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .log-level-chip.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .log-search-input {
    flex: 1;
    min-width: 180px;
    max-width: 320px;
    padding: 5px 10px;
    font-size: 12px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
    outline: none;
  }

  .log-search-input:focus {
    border-color: var(--accent);
  }

  .log-grid-wrap {
    flex: 1;
    overflow: auto;
    background: var(--bg-primary);
  }

  .log-empty {
    padding: 32px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
  }

  .log-grid {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--font-mono, monospace);
    font-size: 12px;
  }

  .log-grid th {
    position: sticky;
    top: 0;
    text-align: left;
    padding: 6px 10px;
    background: var(--bg-secondary);
    border-bottom: 1px solid var(--border-primary);
    color: var(--text-secondary);
    font-weight: 600;
    font-size: 11px;
  }

  .log-grid td {
    padding: 5px 10px;
    border-bottom: 1px solid var(--border-secondary, var(--border-primary));
    vertical-align: top;
  }

  .col-time {
    white-space: nowrap;
    color: var(--text-muted);
    width: 105px;
  }

  .col-level {
    white-space: nowrap;
    width: 72px;
  }

  .col-target {
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-secondary);
  }

  .col-msg {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .log-badge {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 10px;
    font-weight: 700;
  }

  .badge-error {
    background: rgba(239, 68, 68, 0.18);
    color: #ef4444;
  }

  .badge-warn {
    background: rgba(245, 158, 11, 0.18);
    color: #d97706;
  }

  .badge-info {
    background: rgba(59, 130, 246, 0.16);
    color: #3b82f6;
  }

  .badge-debug {
    background: rgba(16, 185, 129, 0.16);
    color: #10b981;
  }

  .badge-trace {
    background: rgba(148, 163, 184, 0.18);
    color: var(--text-muted);
  }

  .log-viewer-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 16px;
    font-size: 11px;
    color: var(--text-muted);
    border-top: 1px solid var(--border-primary);
    background: var(--bg-secondary);
  }

  .log-dir-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 55%;
  }
</style>
