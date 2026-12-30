<script lang="ts">
  // Botón que abre la lista de carpetas con buscador; cada clic (o Enter) añade o quita una carpeta del filtro.
  import { tick } from 'svelte';
  import { Popover } from 'bits-ui';
  import { Check, Folder, Search, X } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { searchFolders, type GraphFolder } from '../lib/graph-folders';

  interface Props {
    folders: GraphFolder[];
    selected: string[];
    onChange: (selected: string[]) => void;
  }

  let { folders, selected, onChange }: Props = $props();

  /** Filas que se dibujan; con más carpetas hay que buscar. */
  const MAX_ROWS = 200;

  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  let listEl = $state<HTMLElement | null>(null);

  let found = $derived(open ? searchFolders(folders, query) : []);
  let rows = $derived(found.slice(0, MAX_ROWS));
  let label = $derived(
    selected.length === 0
      ? t('graphViewer.folders')
      : selected.length === 1
        ? selected[0].slice(selected[0].lastIndexOf('/') + 1)
        : t('graphViewer.foldersCount', { count: selected.length }),
  );

  function toggle(path: string) {
    onChange(selected.includes(path) ? selected.filter((p) => p !== path) : [...selected, path]);
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(0, Math.min(rows.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      tick().then(() => listEl?.querySelector('.folder-row.active')?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter' && rows[active]) {
      e.preventDefault();
      toggle(rows[active].path);
    }
  }
</script>

<div class={['folder-filter', { active: selected.length > 0 }]}>
  <Popover.Root
    bind:open
    onOpenChange={() => {
      query = '';
      active = 0;
    }}
  >
    <Popover.Trigger class="folder-filter-btn" title={selected.join('\n') || t('graphViewer.foldersTitle')}>
      <Folder size={13} />
      <span class="folder-filter-label">{label}</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content class="graph-folder-popover" align="start" sideOffset={6} aria-label={t('graphViewer.foldersTitle')}>
        <label class="folder-search">
          <Search size={13} />
          <input
            type="text"
            bind:value={query}
            oninput={() => (active = 0)}
            onkeydown={onKeydown}
            placeholder={t('graphViewer.foldersSearch')}
          />
        </label>
        <div class="folder-list" bind:this={listEl}>
          {#each rows as folder, i (folder.path)}
            <button
              type="button"
              tabindex="-1"
              class={['folder-row', { active: i === active, selected: selected.includes(folder.path) }]}
              aria-pressed={selected.includes(folder.path)}
              data-folder={folder.path}
              title={folder.path}
              onclick={() => {
                active = i;
                toggle(folder.path);
              }}
            >
              <span class="folder-check">{#if selected.includes(folder.path)}<Check size={13} />{/if}</span>
              <span class="folder-name">{folder.name}</span>
              <span class="folder-parent">{folder.parent}</span>
              <span class="folder-count">{folder.count}</span>
            </button>
          {:else}
            <div class="folder-note">{t('graphViewer.foldersEmpty')}</div>
          {/each}
          {#if found.length > rows.length}
            <div class="folder-note">{t('graphViewer.foldersMore', { count: found.length - rows.length })}</div>
          {/if}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
  {#if selected.length > 0}
    <button
      type="button"
      class="folder-clear"
      aria-label={t('graphViewer.foldersClear')}
      title={t('graphViewer.foldersClear')}
      onclick={() => onChange([])}
    >
      <X size={12} />
    </button>
  {/if}
</div>

<style>
  .folder-filter {
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    color: var(--text-secondary);
  }

  .folder-filter.active {
    border-color: var(--accent);
    background-color: var(--bg-primary);
    color: var(--accent);
  }

  .folder-filter :global(.folder-filter-btn) {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border: none;
    background: transparent;
    color: inherit;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
  }

  .folder-filter-label {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .folder-clear {
    display: inline-flex;
    padding: 3px 5px 3px 0;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  :global(.graph-folder-popover) {
    z-index: 50;
    display: flex;
    flex-direction: column;
    width: 380px;
    max-width: 90vw;
    padding: 6px;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    background-color: var(--bg-primary);
    box-shadow: var(--popover-shadow);
    font-size: 13px;
  }

  .folder-search {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
    padding: 4px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    color: var(--text-secondary);
  }

  .folder-search:focus-within {
    border-color: var(--accent);
  }

  .folder-search input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
  }

  .folder-list {
    max-height: 320px;
    overflow-y: auto;
  }

  .folder-row {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 4px 6px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .folder-row:hover,
  .folder-row.active {
    background-color: var(--bg-tertiary);
  }

  .folder-row.selected .folder-name,
  .folder-check {
    color: var(--accent);
  }

  .folder-check {
    display: inline-flex;
    flex: none;
    width: 13px;
  }

  .folder-name {
    flex: 0 1 auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .folder-parent {
    flex: 1 1 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
    font-size: 11px;
  }

  .folder-count,
  .folder-note {
    color: var(--text-muted);
    font-size: 12px;
  }

  .folder-note {
    padding: 6px 8px;
  }
</style>
