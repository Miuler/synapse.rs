<script lang="ts">
  // Ventana flotante del chat de IA de la nota: se mueve por su cabecera y cambia de tamaño desde la
  // esquina. El chat de dentro es el mismo del panel del agente (llega en `children`); debajo van las
  // sugerencias y lo que se puede hacer con la última respuesta.
  import { Eraser, Minus, X } from 'lucide-svelte';
  import { onMount, type Snippet } from 'svelte';
  import { t } from '@shared/lib/i18n';
  import { loadWindow, placeWindow, saveWindow, type WindowBox } from '@shared/lib/floating-window';
  import { wordDiff } from '../lib/diff';
  import { noteAi } from '../model/note-ai.svelte';
  import { SUGGESTIONS } from '../model/types';

  interface Props {
    onConfigureAgent: () => void;
    children: Snippet;
  }
  let { onConfigureAgent, children }: Props = $props();

  const WINDOW_KEY = 'synapse.noteAi.window';
  let el = $state<HTMLElement | null>(null);
  let box = $state<WindowBox | null>(null);
  let showDiff = $state(false);
  const viewport = () => ({ w: window.innerWidth, h: window.innerHeight });
  const result = $derived(noteAi.result);
  const parts = $derived(showDiff && result ? wordDiff(noteAi.original, result) : []);

  onMount(() => {
    box = placeWindow(loadWindow(WINDOW_KEY), null, viewport());
    const resized = new ResizeObserver(() => {
      if (!el?.offsetWidth || !box || (el.offsetWidth === box.w && el.offsetHeight === box.h)) return;
      box = { ...box, w: el.offsetWidth, h: el.offsetHeight };
      saveWindow(WINDOW_KEY, box);
    });
    resized.observe(el!);
    const fit = () => box && (box = placeWindow(box, null, viewport()));
    window.addEventListener('resize', fit);
    return () => {
      resized.disconnect();
      window.removeEventListener('resize', fit);
    };
  });

  function startDrag(e: PointerEvent) {
    if (e.button !== 0 || !box || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const x0 = e.clientX - box.x;
    const y0 = e.clientY - box.y;
    const move = (ev: PointerEvent) => (box = placeWindow({ ...box!, x: ev.clientX - x0, y: ev.clientY - y0 }, null, viewport()));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (box) saveWindow(WINDOW_KEY, box);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="note-ai-window"
  role="dialog"
  aria-label={t('noteAi.title')}
  tabindex="-1"
  data-testid="note-ai-window"
  bind:this={el}
  style:left="{box?.x ?? 0}px"
  style:top="{box?.y ?? 0}px"
  style:width="{box?.w ?? 420}px"
  style:height="{box?.h ?? 460}px"
  style:visibility={box ? 'visible' : 'hidden'}
  onkeydown={(e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      noteAi.minimize();
    }
  }}
>
  <header onpointerdown={startDrag}>
    <span class="title">✨ {t('noteAi.title')}</span>
    <button type="button" title={t('noteAi.clear')} aria-label={t('noteAi.clear')} data-testid="note-ai-clear" onclick={() => noteAi.clear()}>
      <Eraser size={14} />
    </button>
    <button type="button" title={t('noteAi.minimize')} aria-label={t('noteAi.minimize')} data-testid="note-ai-minimize" onclick={() => noteAi.minimize()}>
      <Minus size={14} />
    </button>
    <button type="button" title={t('noteAi.close')} aria-label={t('noteAi.close')} data-testid="note-ai-close" onclick={() => void noteAi.close()}>
      <X size={14} />
    </button>
  </header>
  {#if noteAi.noAgent}
    <div class="no-agent" data-testid="note-ai-no-agent">
      <p>{t('noteAi.noAgent')}</p>
      <button
        type="button"
        class="primary"
        data-testid="note-ai-configure"
        onclick={() => {
          void noteAi.close();
          onConfigureAgent();
        }}>{t('noteAi.configureAgent')}</button
      >
    </div>
  {:else}
    <div class="chat">{@render children()}</div>
    {#if result}
      <div class="result" data-testid="note-ai-result">
        {#if showDiff}
          <div class="diff" data-testid="note-ai-diff">
            {#each parts as part, i (i)}<span class={part.kind}>{part.text}</span>{/each}
          </div>
        {/if}
        <div class="row">
          {#each SUGGESTIONS as s (s)}
            <button type="button" class="chip" data-suggestion={s} onclick={() => noteAi.suggest(t(`noteAi.suggestions.${s}`))}>
              {t(`noteAi.suggestions.${s}`)}
            </button>
          {/each}
        </div>
        <div class="row actions">
          <button type="button" class="link" data-testid="note-ai-toggle-diff" onclick={() => (showDiff = !showDiff)}>
            {showDiff ? t('noteAi.hideChanges') : t('noteAi.showChanges')}
          </button>
          <span class="spacer"></span>
          <button type="button" class="primary" data-testid="note-ai-replace" onclick={() => noteAi.replace()}>{t('noteAi.replace')}</button>
          <button type="button" data-testid="note-ai-insert" onclick={() => noteAi.insertBelow()}>{t('noteAi.insertBelow')}</button>
          <button type="button" data-testid="note-ai-copy" onclick={() => void noteAi.copy()}>{t('noteAi.copy')}</button>
        </div>
        <p class="hint">{t('noteAi.previewHint')}</p>
      </div>
    {/if}
  {/if}
</div>

<style>
  .note-ai-window {
    position: fixed;
    z-index: 960;
    display: flex;
    flex-direction: column;
    min-width: 320px;
    min-height: 240px;
    overflow: hidden;
    resize: both;
    color: var(--text-primary);
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3);
  }
  header {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 6px 8px;
    cursor: move;
    background: var(--bg-secondary);
    border-bottom: 1px solid var(--border-secondary);
    user-select: none;
  }
  .title {
    flex: 1;
    font-size: 13px;
    font-weight: 600;
  }
  header button {
    display: inline-flex;
    padding: 4px;
    color: var(--text-secondary);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  header button:hover {
    color: var(--text-primary);
    background: var(--bg-tertiary);
  }
  .chat {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .no-agent {
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: flex-start;
    padding: 16px;
    color: var(--text-secondary);
  }
  .result {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-top: 1px solid var(--border-secondary);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .spacer {
    flex: 1;
  }
  .result button {
    padding: 4px 10px;
    font-size: 12px;
    color: var(--text-primary);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 5px;
    cursor: pointer;
  }
  .result button:hover {
    background: var(--bg-tertiary);
  }
  .result .chip {
    border-radius: 12px;
  }
  .result .link {
    padding: 0;
    color: var(--accent);
    background: none;
    border: none;
  }
  .primary,
  .result .primary {
    padding: 5px 12px;
    color: var(--bg-primary);
    background: var(--accent);
    border: 1px solid var(--accent);
    border-radius: 5px;
    cursor: pointer;
  }
  .diff {
    max-height: 160px;
    overflow: auto;
    padding: 8px;
    font-size: 12px;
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
    font-size: 11px;
    color: var(--text-muted);
  }
</style>
