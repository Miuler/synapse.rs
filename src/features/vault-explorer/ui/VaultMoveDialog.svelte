<!-- «Mover a…»: elige la carpeta destino con el mismo buscador de carpetas de Ctrl+O. -->
<script lang="ts">
  import { Command } from 'bits-ui';
  import { Folder, FolderInput, Vault } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { ResizableDialog } from '@shared/ui/dialog-resize';
  import { SearchBox } from '@shared/ui/search-box';
  import { vaultRepository, type FolderMeta } from '@shared/repositories';
  import { movablePaths } from '../lib/move-targets';

  interface Props {
    /** Lo que se va a mover. */
    paths: string[];
    /** Carpeta elegida (`''` = la raíz). */
    onSelect: (destDir: string) => void;
    onClose: () => void;
  }

  let { paths, onSelect, onClose }: Props = $props();

  const PAGE = 30;

  let query = $state('');
  let folders = $state<FolderMeta[]>([]);
  /** Búsqueda a la que corresponden `folders`; `null` hasta la primera respuesta. */
  let foldersQuery = $state<string | null>(null);
  let highlighted = $state('');
  /** Enter antes de que llegue la respuesta: se elige el primero cuando llegue. */
  let enterPending = false;

  const search = $derived(query.trim());
  const isStale = $derived(foldersQuery !== search);
  const showRoot = $derived(foldersQuery === '' && movablePaths(paths, '').length > 0);
  const title = $derived(
    paths.length > 1
      ? t('explorer.move.titleMultiple', { count: paths.length })
      : t('explorer.move.titleOne', { name: paths[0]?.split('/').pop() ?? '' }),
  );

  const itemValue = (dir: string) => `dir:${dir}`;

  /** Primeras carpetas que sirven de destino, saltando las páginas que no aportan ninguna. */
  async function findFolders(q: string, isActive: () => boolean): Promise<FolderMeta[]> {
    for (let offset = 0; ; offset += PAGE) {
      const page = await vaultRepository.searchFolders(q, PAGE, offset);
      const useful = page.filter((f) => movablePaths(paths, f.relative_path).length > 0);
      if (useful.length > 0 || page.length < PAGE || !isActive()) return useful;
    }
  }

  $effect(() => {
    const q = search;
    let active = true;
    enterPending = false;
    const timer = setTimeout(async () => {
      const found = await findFolders(q, () => active);
      if (!active) return;
      folders = found;
      foldersQuery = q;
      const first = showRoot ? '' : found[0]?.relative_path;
      highlighted = first === undefined ? '' : itemValue(first);
      if (enterPending && first !== undefined) onSelect(first);
      enterPending = false;
    }, 40);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  let bodyEl = $state<HTMLElement | null>(null);

  // Tras un fotograma: el menú contextual que lo abre devuelve el foco al árbol al cerrarse
  function focusSearch(e: Event) {
    e.preventDefault();
    requestAnimationFrame(() => bodyEl?.querySelector('input')?.focus());
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter' || !isStale) return;
    e.preventDefault();
    e.stopPropagation();
    enterPending = true;
  }
</script>

{#snippet row(dir: string, name: string, parent?: string | null)}
  <Command.Item class="vault-move-item" value={itemValue(dir)} forceMount onSelect={() => onSelect(dir)}>
    {#if dir}<Folder size={15} />{:else}<Vault size={15} />{/if}
    <span class="vault-move-name">{name}</span>
    {#if parent}<span class="vault-move-parent">{parent}/</span>{/if}
  </Command.Item>
{/snippet}

<ResizableDialog
  open
  {onClose}
  {title}
  sizeKey="synapse.moveDialog.size"
  defaultSize={{ w: 560, h: 440 }}
  minSize={{ w: 360, h: 260 }}
  bodyPadding="0"
  onOpenAutoFocus={focusSearch}
  class="vault-move-dialog"
>
  {#snippet icon()}<FolderInput size={18} />{/snippet}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div bind:this={bodyEl} class="vault-move-body" onkeydowncapture={handleKeydown}>
    <Command.Root bind:value={highlighted} class="vault-move-command" loop shouldFilter={false}>
      <SearchBox bind:value={query} placeholder={t('explorer.move.placeholder')} />
      <Command.List class="vault-move-list">
        {#if showRoot}
          {@render row('', t('explorer.move.vaultRoot'))}
        {/if}
        {#each folders as folder (folder.relative_path)}
          {@render row(folder.relative_path, folder.name, folder.parent)}
        {/each}
        {#if foldersQuery !== null && !showRoot && folders.length === 0}
          <div class="vault-move-empty">{t('explorer.move.noFolders')}</div>
        {/if}
      </Command.List>
    </Command.Root>
  </div>

  {#snippet footer()}
    <div class="vault-move-hints">
      <span><kbd>↑</kbd> <kbd>↓</kbd> {t('palette.navigate')}</span>
      <span><kbd>↵</kbd> {t('explorer.move.moveHere')}</span>
      <span><kbd>esc</kbd> {t('common.cancel')}</span>
    </div>
  {/snippet}
</ResizableDialog>

<style>
  .vault-move-body,
  :global(.vault-move-command) {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  :global(.vault-move-list) {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 0;
  }

  :global(.vault-move-item) {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 16px;
    font-size: 13px;
    color: var(--text-primary);
    cursor: pointer;
  }

  :global(.vault-move-item svg) {
    flex-shrink: 0;
    color: var(--accent);
  }

  :global(.vault-move-item:hover),
  :global(.vault-move-item[data-selected]) {
    background: var(--accent-bg, rgba(9, 105, 218, 0.1));
  }

  .vault-move-name {
    flex-shrink: 0;
    max-width: 60%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .vault-move-parent {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .vault-move-empty {
    padding: 24px 16px;
    text-align: center;
    font-size: 13px;
    color: var(--text-secondary);
  }

  .vault-move-hints {
    display: flex;
    gap: 16px;
    margin-right: auto;
    font-size: 11px;
    color: var(--text-secondary);
  }
</style>
