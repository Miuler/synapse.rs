<script lang="ts">
  // Estrellita flotante del chat de IA de la nota: gira mientras el agente trabaja, lleva un punto si
  // hay una respuesta sin ver y abre el chat al pulsarla. La «x» lo cierra del todo.
  import { Sparkles, X } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { noteAi } from '../model/note-ai.svelte';

  const label = $derived(noteAi.working ? t('noteAi.starWorking') : noteAi.unseen ? t('noteAi.starUnseen') : t('noteAi.star'));
</script>

{#if noteAi.active && !noteAi.open}
  <div class="note-ai-star" data-testid="note-ai-star" data-state={noteAi.working ? 'working' : noteAi.unseen ? 'unseen' : 'idle'}>
    <button type="button" class="star" class:working={noteAi.working} title={label} aria-label={label} onclick={() => noteAi.show()}>
      <Sparkles size={18} />
      {#if noteAi.unseen}<span class="dot"></span>{/if}
    </button>
    <button type="button" class="close" title={t('noteAi.close')} aria-label={t('noteAi.close')} onclick={() => void noteAi.close()}>
      <X size={10} />
    </button>
  </div>
{/if}

<style>
  .note-ai-star {
    position: absolute;
    right: 20px;
    bottom: 40px;
    z-index: 800;
  }
  .star {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    color: var(--accent);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 50%;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.2);
    cursor: pointer;
  }
  .star:hover {
    background: var(--bg-tertiary);
  }
  .star.working :global(svg) {
    animation: spin 1.6s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 9px;
    height: 9px;
    background: var(--accent);
    border: 2px solid var(--bg-secondary);
    border-radius: 50%;
  }
  .close {
    position: absolute;
    top: -6px;
    right: -6px;
    display: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    padding: 0;
    color: var(--text-secondary);
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 50%;
    cursor: pointer;
  }
  .note-ai-star:hover .close {
    display: flex;
  }
</style>
