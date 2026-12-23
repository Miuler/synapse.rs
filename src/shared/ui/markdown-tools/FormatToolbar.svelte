<script lang="ts">
  // Barra flotante sobre la selección del editor con los botones de formato Markdown.
  // `children` añade botones propios a continuación (las acciones de IA de las notas).
  import type { Snippet } from 'svelte';
  import type { EditorView } from '@codemirror/view';
  import { Bold, Code, Heading1, Heading2, Heading3, Highlighter, Italic, Link, Quote, Strikethrough } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { applyFormat, makeLink, toggleHeading, toggleInline, toggleQuote, type FormatEdit } from '@shared/lib/markdown-format';

  interface Props {
    getView: () => EditorView | null | undefined;
    ariaLabel?: string;
    /** Botones propios que se añaden tras los de formato. */
    children?: Snippet;
  }
  let { getView, ariaLabel = t('markdownFormat.toolbar'), children }: Props = $props();

  let pos = $state<{ top: number; left: number } | null>(null);

  export function update() {
    const view = getView();
    const sel = view?.state.selection.main;
    if (!view || !sel || sel.empty || !view.contentDOM.contains(document.activeElement) || view.state.readOnly) {
      pos = null;
      return;
    }
    const coords = view.coordsAtPos(sel.from);
    pos = coords ? { top: Math.max(4, coords.top - 38), left: coords.left } : null;
  }

  export function hide() {
    pos = null;
  }

  type FormatId = 'bold' | 'italic' | 'strike' | 'h1' | 'h2' | 'h3' | 'quote' | 'code' | 'highlight' | 'link';
  const FORMATS: { id: FormatId; icon: typeof Bold; edit: (d: string, f: number, t: number) => FormatEdit }[] = [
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
    class="format-toolbar"
    role="toolbar"
    tabindex="-1"
    aria-label={ariaLabel}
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
    {@render children?.()}
  </div>
{/if}

<style>
  .format-toolbar {
    position: fixed;
    z-index: 900;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px;
    color: var(--accent);
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
  }
  .format-toolbar :global(button) {
    padding: 3px 8px;
    font-size: 12px;
    color: var(--text-primary);
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  .format-toolbar :global(button.icon) {
    display: inline-flex;
    padding: 4px 6px;
  }
  .format-toolbar :global(button:hover) {
    background: var(--bg-tertiary);
  }
  .format-toolbar :global(.sep) {
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--border-primary);
  }
</style>
