<script lang="ts">
  // Barra flotante sobre la selección del editor de Markdown: formato y, si hay agente, acciones de IA.
  import type { EditorView } from '@codemirror/view';
  import { Sparkles } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { FormatToolbar } from '@shared/ui/markdown-tools';
  import { noteAi } from '../model/note-ai.svelte';
  import { SELECTION_ACTIONS, type NoteAiAction } from '../model/types';

  interface Props {
    getView: () => EditorView | null | undefined;
    cwd: string;
    /** Con false solo se muestran los botones de formato (sin agente de IA disponible). */
    aiEnabled?: boolean;
    /** Nombre de la nota, para el separador del chat. */
    note?: string;
  }
  let { getView, cwd, aiEnabled = true, note = '' }: Props = $props();

  let bar: FormatToolbar | undefined = $state();

  function run(action: NoteAiAction) {
    const view = getView();
    bar?.hide();
    if (view) void noteAi.run(view, action, cwd, false, note);
  }
</script>

<FormatToolbar bind:this={bar} {getView} ariaLabel={t('markdownFormat.toolbar')}>
  {#if aiEnabled && !noteAi.working}
    <span class="sep"></span>
    <Sparkles size={14} />
    {#each SELECTION_ACTIONS as action (action)}
      <button type="button" data-action={action} onclick={() => run(action)}>{t(`noteAi.actions.${action}`)}</button>
    {/each}
  {/if}
</FormatToolbar>
