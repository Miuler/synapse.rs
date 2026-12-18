<script lang="ts">
  // Carga, errores y vista previa con diff de una acción de IA; la nota solo cambia al confirmar.
  import { t } from '@shared/lib/i18n';
  import { wordDiff } from '../lib/diff';
  import { noteAi } from '../model/note-ai.svelte';

  interface Props {
    onConfigureAgent: () => void;
  }
  let { onConfigureAgent }: Props = $props();

  const parts = $derived(noteAi.phase === 'preview' ? wordDiff(noteAi.original, noteAi.result) : []);
  const title = $derived(noteAi.action ? t(`noteAi.actions.${noteAi.action}`) : '');

  function onKeydown(e: KeyboardEvent) {
    if (noteAi.phase !== 'idle' && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      noteAi.cancel();
    }
  }
</script>

<svelte:window onkeydowncapture={onKeydown} />

{#if noteAi.phase !== 'idle'}
  <div class="note-ai-backdrop">
    <div class="note-ai-dialog" role="dialog" aria-modal="true" aria-label={title} data-testid="note-ai-dialog" data-phase={noteAi.phase}>
      <header>✨ {title}</header>
      {#if noteAi.phase === 'running'}
        <p class="status"><span class="spinner"></span>{t('noteAi.running')}</p>
        <footer><button type="button" data-testid="note-ai-cancel" onclick={() => noteAi.cancel()}>{t('noteAi.cancel')}</button></footer>
      {:else if noteAi.phase === 'no-agent'}
        <p class="status">{t('noteAi.noAgent')}</p>
        <footer>
          <button
            type="button"
            class="primary"
            data-testid="note-ai-configure"
            onclick={() => {
              noteAi.cancel();
              onConfigureAgent();
            }}>{t('noteAi.configureAgent')}</button
          >
          <button type="button" onclick={() => noteAi.cancel()}>{t('common.close')}</button>
        </footer>
      {:else if noteAi.phase === 'error'}
        <p class="status error">
          {noteAi.error === 'changed' ? t('noteAi.changed') : t('noteAi.error', { error: noteAi.error })}
        </p>
        <footer><button type="button" onclick={() => noteAi.cancel()}>{t('common.close')}</button></footer>
      {:else}
        <div class="diff" data-testid="note-ai-diff">
          {#each parts as part, i (i)}<span class={part.kind}>{part.text}</span>{/each}
        </div>
        <p class="hint">{t('noteAi.previewHint')}</p>
        <footer>
          <button type="button" class="primary" data-testid="note-ai-replace" onclick={() => noteAi.replace()}>{t('noteAi.replace')}</button>
          <button type="button" data-testid="note-ai-insert" onclick={() => noteAi.insertBelow()}>{t('noteAi.insertBelow')}</button>
          <button type="button" data-testid="note-ai-copy" onclick={() => noteAi.copy()}>{t('noteAi.copy')}</button>
          <button type="button" data-testid="note-ai-discard" onclick={() => noteAi.cancel()}>{t('noteAi.discard')}</button>
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .note-ai-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.3);
  }
  .note-ai-dialog {
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: min(720px, 90vw);
    max-height: 80vh;
    padding: 14px 16px;
    color: var(--text-primary);
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3);
  }
  header {
    font-weight: 600;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    color: var(--text-secondary);
  }
  .status.error {
    color: var(--text-primary);
  }
  .spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--border-primary);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .diff {
    overflow: auto;
    padding: 10px;
    font-size: 13px;
    line-height: 1.5;
    white-space: pre-wrap;
    background: var(--bg-secondary);
    border: 1px solid var(--border-secondary);
    border-radius: 6px;
  }
  .removed {
    color: var(--text-muted);
    text-decoration: line-through;
    background: rgba(220, 60, 60, 0.15);
  }
  .added {
    background: rgba(60, 170, 90, 0.2);
  }
  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  button {
    padding: 5px 12px;
    color: var(--text-primary);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 5px;
    cursor: pointer;
  }
  button:hover {
    background: var(--bg-tertiary);
  }
  .primary {
    color: var(--bg-primary);
    background: var(--accent);
    border-color: var(--accent);
  }
</style>
