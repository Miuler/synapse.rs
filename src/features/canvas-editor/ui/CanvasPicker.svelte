<!-- Elegir el archivo de la bóveda, o escribir la dirección web, de una tarjeta nueva. -->
<script lang="ts">
  import { Link } from 'lucide-svelte';
  import { FileIcon } from '@entities/file-type';
  import { vaultItemStore } from '@entities/vault-item';
  import { isExternalUrl } from '@shared/lib/external-link';
  import { t } from '@shared/lib/i18n';

  interface Props {
    onPick: (choice: { file: string } | { url: string }) => void;
    onClose: () => void;
  }
  let { onPick, onClose }: Props = $props();

  const MAX_RESULTS = 50;

  let query = $state('');
  let index = $state(0);
  let list = $state<HTMLDivElement | null>(null);

  const url = $derived(isExternalUrl(query) ? query.trim() : '');
  const files = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const found: string[] = [];
    for (const { relative_path: path } of url ? [] : vaultItemStore.items) {
      const lower = path.toLowerCase();
      if (words.every((word) => lower.includes(word))) found.push(path);
      if (found.length === MAX_RESULTS) break;
    }
    return found;
  });
  const options = $derived(url ? [url] : files);

  function choose(option: string | undefined) {
    if (option) onPick(url ? { url: option } : { file: option });
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.length) index = (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      list?.querySelectorAll('[role="option"]')[index]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') choose(options[index]);
    else if (event.key === 'Escape') onClose();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="canvas-picker" onclick={(e) => e.target === e.currentTarget && onClose()}>
  <div class="picker" role="dialog" aria-label={t('canvasEditor.addFile')}>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      autofocus
      type="text"
      role="combobox"
      aria-expanded="true"
      aria-controls="canvas-picker-list"
      placeholder={t('canvasEditor.pickerPlaceholder')}
      bind:value={query}
      oninput={() => (index = 0)}
      onkeydown={onKeydown}
    />
    <div class="options" id="canvas-picker-list" role="listbox" bind:this={list}>
      {#each options as option, i (option)}
        <div
          role="option"
          tabindex="-1"
          aria-selected={i === index}
          class={['option', { active: i === index }]}
          data-path={option}
          onmouseenter={() => (index = i)}
          onclick={() => choose(option)}
        >
          {#if url}<Link size={14} />{:else}<FileIcon path={option} size={14} />{/if}
          <span>{option}</span>
        </div>
      {:else}
        <p>{t('canvasEditor.pickerEmpty')}</p>
      {/each}
    </div>
  </div>
</div>

<style>
  .canvas-picker {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 8vh;
    background: rgba(0, 0, 0, 0.25);
  }
  .picker {
    display: flex;
    flex-direction: column;
    width: min(560px, 92%);
    max-height: 60%;
    overflow: hidden;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    background: var(--bg-primary);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
    font-size: 13px;
  }
  input {
    padding: 10px 12px;
    border: 0;
    border-bottom: 1px solid var(--border-primary);
    outline: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
  }
  .options {
    padding: 4px;
    overflow: auto;
  }
  .option {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 5px;
    color: var(--text-primary);
    cursor: pointer;
  }
  .option span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .option.active {
    background: var(--bg-hover);
  }
  p {
    margin: 0;
    padding: 8px;
    color: var(--text-secondary);
  }
</style>
