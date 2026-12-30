<!-- Un nodo del lienzo: texto, archivo, enlace, grupo, o el nombre de un tipo desconocido. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/svelte';
  import { Link } from 'lucide-svelte';
  import { FileIcon, isImageFile, isMarkdownFile } from '@entities/file-type';
  import { onVaultImagesChanged, resolveVaultImageUrl } from '@entities/vault-item';
  import { isExternalUrl } from '@shared/lib/external-link';
  import { t } from '@shared/lib/i18n';
  import { cssColor, type CanvasNode } from '../lib/canvas';
  import { getCanvasContext } from '../lib/context';
  import { renderCardMarkdown } from '../lib/markdown';
  import { notePart } from '../lib/subpath';

  let { id, data, selected }: NodeProps = $props();
  const canvas = getCanvasContext();
  const node = $derived(data.node as CanvasNode);
  const color = $derived(cssColor(node.color));
  const editing = $derived(canvas.editing === id);

  // Valores sueltos: cada cambio en el lienzo crea otro `node`, y no por eso hay que releer el archivo
  // ni volver a pintar el Markdown de todas las tarjetas
  const type = $derived(node.type);
  const text = $derived(type === 'text' ? String(node.text ?? '') : '');
  const file = $derived(node.type === 'file' && typeof node.file === 'string' ? node.file : '');
  const subpath = $derived(typeof node.subpath === 'string' ? node.subpath : '');
  const image = $derived(node.type === 'group' ? String(node.background ?? '') : isImageFile(file) ? file : '');
  const isNote = $derived(isMarkdownFile(file));

  /** Texto de la nota; `null` si no está, `undefined` mientras se lee */
  let note = $state<string | null | undefined>();
  $effect(() => {
    if (!isNote) return;
    void canvas.version(file);
    let stale = false;
    void canvas.readFile(file).then((text) => {
      if (!stale) note = text;
    });
    return () => (stale = true);
  });

  let imageUrl = $state<string | undefined>();
  $effect(() => {
    const path = image;
    if (!path) return;
    let stale = false;
    const load = () => void resolveVaultImageUrl(path).then((url) => !stale && (imageUrl = url));
    load();
    const stop = onVaultImagesChanged(load);
    return () => {
      stale = true;
      stop();
    };
  });

  const missing = $derived((isNote && note === null) || (!!file && !!image && imageUrl === ''));
  const html = $derived(
    type === 'text' ? renderCardMarkdown(text) : isNote && note ? renderCardMarkdown(notePart(note, subpath)) : '',
  );
  const background = $derived.by(() => {
    if (node.type !== 'group' || !image || !imageUrl) return undefined;
    const fit = { ratio: 'center / contain no-repeat', repeat: 'repeat' }[String(node.backgroundStyle)] ?? 'center / cover no-repeat';
    return `url(${JSON.stringify(imageUrl)}) ${fit}`;
  });

  /** Imágenes de la bóveda dentro del Markdown, también cuando cambian en disco. */
  const vaultImages = (_html: string) => (host: HTMLElement) => {
    const load = async () => {
      for (const img of host.querySelectorAll<HTMLImageElement>('img[data-vault-src]')) {
        const url = await resolveVaultImageUrl(img.dataset.vaultSrc!, file || canvas.path);
        if (url && img.src !== url) img.src = url;
      }
    };
    void load();
    return onVaultImagesChanged(() => void load());
  };

  // Los enlaces de la web los abre la app en el navegador
  function onclick(event: MouseEvent) {
    const link = (event.target as Element).closest<HTMLElement>('[data-vault-link]');
    if (!link) return;
    event.preventDefault();
    // La ruta de la propia tarjeta ya es relativa a la bóveda; las de dentro de la nota, a la nota
    const from = link.closest('.markdown') ? file || undefined : undefined;
    canvas.open(link.dataset.vaultLink!, event.ctrlKey || event.metaKey, from);
  }

  function focusEnd(input: HTMLInputElement | HTMLTextAreaElement) {
    input.focus({ preventScroll: true });
    // Sin seguir a `node`: cambia con cada letra, y el cursor saltaría al final
    if (untrack(() => node.type) === 'group') input.select();
    else input.setSelectionRange(input.value.length, input.value.length);
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' && !(event.key === 'Enter' && node.type === 'group')) return;
    event.preventDefault();
    event.stopPropagation();
    canvas.finishEditing();
  }
</script>

<NodeResizer
  isVisible={selected && !canvas.readOnly}
  minWidth={40}
  minHeight={30}
  color="var(--accent)"
  onResizeEnd={(_, { x, y, width, height }) => canvas.resize(id, { x, y, width, height })}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class={['card', node.type === 'group' ? 'group' : 'solid', { selected, colored: !!color }]}
  data-canvas-node={id}
  data-canvas-type={node.type}
  style:--card-color={color}
  style:background
  {onclick}
>
  {#if node.type === 'group'}
    {#if editing}
      <input
        class="group-label nodrag nopan"
        aria-label={t('canvasEditor.groupLabel')}
        value={node.label ?? ''}
        {@attach focusEnd}
        oninput={(e) => canvas.setGroupLabel(id, e.currentTarget.value)}
        onkeydown={onKeydown}
        onblur={() => canvas.leaveEditing(id)}
      />
    {:else if node.label}
      <div class="group-label">{node.label}</div>
    {/if}
  {:else if node.type === 'text'}
    {#if editing}
      <textarea
        class="nodrag nopan nowheel"
        aria-label={t('canvasEditor.cardText')}
        value={String(node.text ?? '')}
        {@attach focusEnd}
        oninput={(e) => canvas.setText(id, e.currentTarget.value)}
        onkeydown={onKeydown}
        onblur={() => canvas.leaveEditing(id)}
      ></textarea>
    {:else}
      <div class={['body markdown', { nowheel: selected }]} {@attach vaultImages(html)}>{@html html}</div>
    {/if}
  {:else if node.type === 'file'}
    <button type="button" class="title" title={file + subpath} data-vault-link={file + subpath}>
      <FileIcon path={file} size={14} />
      <span>{file.split('/').pop()}{subpath && ` ${subpath}`}</span>
    </button>
    {#if missing}
      <p class="note">{t('canvasEditor.missing')}</p>
    {:else if image}
      {#if imageUrl}<img class="picture" src={imageUrl} alt={file} draggable="false" />{/if}
    {:else if html}
      <div class={['body markdown', { nowheel: selected }]} {@attach vaultImages(html)}>{@html html}</div>
    {/if}
  {:else if node.type === 'link'}
    <div class="title"><Link size={14} />
      {#if isExternalUrl(node.url)}
        <a href={node.url} title={node.url} draggable="false">{node.url}</a>
      {:else}
        <span>{node.url}</span>
      {/if}
    </div>
  {:else}
    <p class="note">{t('canvasEditor.unknown', { type: String(node.type) })}</p>
  {/if}
</div>

{#each [Position.Top, Position.Right, Position.Bottom, Position.Left] as side (side)}
  <Handle type="source" id={side} position={side} class="canvas-handle {canvas.readOnly ? 'hidden' : ''}" />
{/each}

<style>
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    box-sizing: border-box;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    font-size: 14px;
    color: var(--text-primary);
  }
  .card.colored {
    border-color: var(--card-color);
  }
  .card.selected {
    outline: 2px solid var(--accent);
  }
  /* `contain`: el HTML de una tarjeta no puede salirse de ella */
  .solid {
    overflow: hidden;
    contain: paint;
    background: var(--bg-secondary);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
  }
  .solid.colored {
    background: color-mix(in srgb, var(--card-color) 12%, var(--bg-secondary));
  }
  .group {
    background: color-mix(in srgb, var(--card-color, var(--text-muted)) 8%, transparent);
  }
  .group-label {
    position: absolute;
    bottom: 100%;
    left: 0;
    max-width: 100%;
    box-sizing: border-box;
    margin-bottom: 4px;
    padding: 2px 8px;
    overflow: hidden;
    border: 0;
    border-radius: 5px;
    background: color-mix(in srgb, var(--card-color, var(--text-muted)) 25%, var(--bg-primary));
    color: var(--text-primary);
    font: inherit;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: 6px;
    min-width: 0;
    padding: 6px 10px;
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
    font-size: 12px;
    text-align: left;
  }
  button.title {
    cursor: pointer;
  }
  button.title:hover {
    color: var(--accent);
  }
  .title :is(span, a) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title a {
    color: var(--accent);
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: 8px 12px;
    overflow: auto;
    overflow-wrap: anywhere;
    line-height: 1.5;
  }
  .picture {
    flex: 1;
    min-height: 0;
    width: 100%;
    object-fit: contain;
  }
  .note {
    margin: 0;
    padding: 8px 12px;
    font-size: 13px;
    font-style: italic;
    color: var(--text-secondary);
  }
  textarea {
    flex: 1;
    width: 100%;
    box-sizing: border-box;
    padding: 8px 12px;
    border: 0;
    outline: none;
    resize: none;
    background: transparent;
    color: inherit;
    font: inherit;
    line-height: 1.5;
  }
  .markdown :global(> :first-child) {
    margin-top: 0;
  }
  .markdown :global(> :last-child) {
    margin-bottom: 0;
  }
  .markdown :global(:is(h1, h2, h3, h4, h5, h6)) {
    margin: 0.6em 0 0.3em;
    line-height: 1.25;
  }
  .markdown :global(h1) {
    font-size: 1.5em;
  }
  .markdown :global(h2) {
    font-size: 1.3em;
  }
  .markdown :global(:is(p, ul, ol, pre, blockquote, table)) {
    margin: 0.5em 0;
  }
  .markdown :global(:is(ul, ol)) {
    padding-left: 1.5em;
  }
  .markdown :global(a) {
    color: var(--accent);
  }
  .markdown :global(img) {
    max-width: 100%;
  }
  .markdown :global(blockquote) {
    margin-left: 0;
    padding-left: 10px;
    border-left: 3px solid var(--border-primary);
    color: var(--text-secondary);
  }
  .markdown :global(:is(code, pre)) {
    font-family: var(--code-font, monospace);
    font-size: 0.92em;
  }
  .markdown :global(pre) {
    padding: 8px;
    overflow: auto;
    border-radius: 6px;
    background: var(--bg-tertiary);
  }
  .markdown :global(table) {
    border-collapse: collapse;
  }
  .markdown :global(:is(th, td)) {
    padding: 3px 8px;
    border: 1px solid var(--border-primary);
  }
  :global(.svelte-flow__handle.canvas-handle) {
    z-index: 3;
    width: 10px;
    height: 10px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 0.12s;
  }
  :global(.svelte-flow__node:hover .canvas-handle),
  :global(.svelte-flow__node.selected .canvas-handle),
  :global(.svelte-flow__handle.canvas-handle.connectingto) {
    opacity: 1;
  }
  :global(.svelte-flow__handle.canvas-handle.hidden) {
    opacity: 0;
    pointer-events: none;
  }
</style>
