<script lang="ts">
  // Barra flotante sobre la selección del editor de Markdown con las acciones de IA.
  import type { EditorView } from '@codemirror/view';
  import { Bold, Code, Heading1, Heading2, Heading3, Highlighter, Italic, Link, Quote, Sparkles, Strikethrough } from 'lucide-svelte';
  import { applyFormat, makeLink, toggleHeading, toggleInline, toggleQuote, type FormatEdit } from '@shared/lib/markdown-format';
  import { t } from '@shared/lib/i18n';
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

  let pos = $state<{ top: number; left: number } | null>(null);

  function update() {
    const view = getView();
    const sel = view?.state.selection.main;
    if (!view || !sel || sel.empty || !view.contentDOM.contains(document.activeElement) || view.state.readOnly) {
      pos = null;
      return;
    }
    const coords = view.coordsAtPos(sel.from);
    pos = coords ? { top: Math.max(4, coords.top - 38), left: coords.left } : null;
  }

  const FORMATS: { id: string; icon: typeof Bold; edit: (d: string, f: number, t: number) => FormatEdit }[] = [
    { id: 'bold', icon: Bold, edit: (d, f, t) => toggleInline(d, f, t, '**') },
    { id: 'italic', icon: Italic, edit: (d, f, t) => toggleInline(d, f, t, '*') },
    { id: 'strike', icon: Strikethrough, edit: (d, f, t) => toggleInline(d, f, t, '~~') },
    { id: 'h1', icon: Heading1, edit: (d, f, t) => toggleHeading(d, f, t, 1) },
    { id: 'h2', icon: Heading2, edit: (d, f, t) => toggleHeading(d, f, t, 2) },
    { id: 'h3', icon: Heading3, edit: (d, f, t) => toggleHeading(d, f, t, 3) },
    { id: 'quote', icon: Quote, edit: (d, f, t) => toggleQuote(d, f, t) },
    { id: 'code', icon: Code, edit: (d, f, t) => toggleInline(d, f, t, '`') },
    { id: 'highlight', icon: Highlighter, edit: (d, f, t) => toggleInline(d, f, t, '==') },
    { id: 'link', icon: Link, edit: (d, f, t) => makeLink(d, f, t) },
  ];

  function format(edit: (typeof FORMATS)[number]['edit']) {
    const view = getView();
    if (!view) return;
    const { from, to } = view.state.selection.main;
    applyFormat(view, edit(view.state.doc.toString(), from, to));
    requestAnimationFrame(update);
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
    aria-label={t('markdownFormat.toolbar')}
    data-testid="note-ai-toolbar"
    style:top="{pos.top}px"
    style:left="{pos.left}px"
    onmousedown={(e) => e.preventDefault()}
  >
    {#each FORMATS as f (f.id)}
      <button type="button" class="icon" data-format={f.id} title={t(`markdownFormat.${f.id}`)} aria-label={t(`markdownFormat.${f.id}`)} onclick={() => format(f.edit)}>
        <f.icon size={14} />
      </button>
    {/each}
    {#if aiEnabled && !noteAi.working}
      <span class="sep"></span>
      <Sparkles size={14} />
      {#each SELECTION_ACTIONS as action (action)}
        <button type="button" data-action={action} onclick={() => run(action)}>{t(`noteAi.actions.${action}`)}</button>
      {/each}
    {/if}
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
  button.icon {
    display: inline-flex;
    padding: 4px 6px;
  }
  .sep {
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--border-primary);
  }
  button:hover {
    background: var(--bg-tertiary);
  }
</style>
