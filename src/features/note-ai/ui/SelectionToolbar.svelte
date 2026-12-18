<script lang="ts">
  // Barra flotante sobre la selección del editor de Markdown con las acciones de IA.
  import type { EditorView } from '@codemirror/view';
  import { Sparkles } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { noteAi } from '../model/note-ai.svelte';
  import { SELECTION_ACTIONS, type NoteAiAction } from '../model/types';

  interface Props {
    getView: () => EditorView | null | undefined;
    cwd: string;
    /** Nombre de la nota, para el separador del chat. */
    note?: string;
  }
  let { getView, cwd, note = '' }: Props = $props();

  let pos = $state<{ top: number; left: number } | null>(null);

  function update() {
    const view = getView();
    const sel = view?.state.selection.main;
    if (!view || !sel || sel.empty || !view.contentDOM.contains(document.activeElement) || view.state.readOnly || noteAi.working) {
      pos = null;
      return;
    }
    const coords = view.coordsAtPos(sel.from);
    pos = coords ? { top: Math.max(4, coords.top - 38), left: coords.left } : null;
  }

  function run(action: NoteAiAction) {
    const view = getView();
    pos = null;
    if (view) void noteAi.run(view, action, cwd, false, note);
  }

  $effect(() => {
    void noteAi.working;
    update();
  });

  $effect(() => {
    // El editor no avisa de su selección: se mira al soltar el ratón, al teclear y al desplazar
    const onChange = () => requestAnimationFrame(update);
    document.addEventListener('selectionchange', onChange);
    document.addEventListener('mouseup', onChange);
    document.addEventListener('keyup', onChange);
    document.addEventListener('scroll', onChange, true);
    return () => {
      document.removeEventListener('selectionchange', onChange);
      document.removeEventListener('mouseup', onChange);
      document.removeEventListener('keyup', onChange);
      document.removeEventListener('scroll', onChange, true);
    };
  });
</script>

{#if pos}
  <!-- mousedown sin foco: el editor conserva la selección mientras se pulsa -->
  <div
    class="note-ai-toolbar"
    role="toolbar"
    tabindex="-1"
    aria-label={t('noteAi.toolbar')}
    data-testid="note-ai-toolbar"
    style:top="{pos.top}px"
    style:left="{pos.left}px"
    onmousedown={(e) => e.preventDefault()}
  >
    <Sparkles size={14} />
    {#each SELECTION_ACTIONS as action (action)}
      <button type="button" data-action={action} onclick={() => run(action)}>{t(`noteAi.actions.${action}`)}</button>
    {/each}
  </div>
{/if}

<style>
  .note-ai-toolbar {
    position: fixed;
    z-index: 900;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px 3px 8px;
    color: var(--accent);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
  }
  button {
    padding: 3px 8px;
    font-size: 12px;
    color: var(--text-primary);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  button:hover {
    background: var(--bg-tertiary);
  }
</style>
