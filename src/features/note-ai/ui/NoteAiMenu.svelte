<script lang="ts">
  // Botón ✨ de la cabecera de la nota con las acciones de IA sobre la nota entera.
  import { Sparkles } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { NOTE_ACTIONS, type NoteAiAction } from '../model/types';

  interface Props {
    open?: boolean;
    shortcut?: string;
    onRun: (action: NoteAiAction) => void;
  }
  let { open = $bindable(false), shortcut = '', onRun }: Props = $props();

  let menu = $state<HTMLDivElement | null>(null);
  let active = $state(0);

  $effect(() => {
    if (!open) return;
    active = 0;
    menu?.focus();
    const close = (e: MouseEvent) => {
      if (!menu?.parentElement?.contains(e.target as Node)) open = false;
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  });

  function choose(action: NoteAiAction) {
    open = false;
    onRun(action);
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : NOTE_ACTIONS.length - 1)) % NOTE_ACTIONS.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(NOTE_ACTIONS[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      open = false;
    }
  }
</script>

<span class="note-ai-menu">
  <button
    type="button"
    class="editor-outline-btn"
    data-testid="note-ai-button"
    aria-label={t('noteAi.button')}
    aria-haspopup="menu"
    aria-expanded={open}
    title={shortcut ? `${t('noteAi.button')} (${shortcut})` : t('noteAi.button')}
    onclick={() => (open = !open)}
  >
    <Sparkles size={16} />
  </button>
  {#if open}
    <div class="menu" role="menu" tabindex="-1" bind:this={menu} onkeydown={onKeydown}>
      {#each NOTE_ACTIONS as action, i (action)}
        <button
          type="button"
          role="menuitem"
          data-action={action}
          class:active={i === active}
          onmouseenter={() => (active = i)}
          onclick={() => choose(action)}>{t(`noteAi.actions.${action}`)}</button
        >
      {/each}
    </div>
  {/if}
</span>

<style>
  .note-ai-menu {
    position: relative;
    display: inline-flex;
  }
  .menu {
    position: absolute;
    top: 100%;
    right: 0;
    z-index: 950;
    display: flex;
    flex-direction: column;
    min-width: 220px;
    padding: 4px;
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2);
    outline: none;
  }
  .menu button {
    padding: 6px 10px;
    font-size: 13px;
    text-align: left;
    color: var(--text-primary);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  .menu button.active {
    background: var(--bg-tertiary);
  }
</style>
