<script lang="ts">
  // Visor de cuadernos de Jupyter (.ipynb) en solo lectura: celdas de texto y de código con los
  // resultados que tienen guardados. No ejecuta nada.
  import { ExternalLink, TriangleAlert } from 'lucide-svelte';
  import { vaultRepository } from '@shared/repositories';
  import { systemApi } from '@shared/api';
  import { t } from '@shared/lib/i18n';
  import { isExternalUrl } from '@shared/lib/external-link';
  import { DomFindBar } from '@shared/ui/find-bar';
  import { onVaultImagesChanged, resolveVaultImageUrl } from '@features/markdown-editor';
  import '@shared/lib/markdown-callouts/callouts.css';
  import { ansiToHtml } from '../lib/ansi';
  import { parseNotebook, type Notebook } from '../lib/notebook';
  import { cellLanguage, loadHighlighter, renderNotebookHtml, renderNotebookMarkdown, type Highlighter } from '../lib/render';

  interface Props {
    /** Ruta relativa a la bóveda */
    path: string;
    /** Cambia cuando el archivo cambió en disco: se vuelve a leer sin perder el desplazamiento */
    reloadKey?: number;
    onNavigate?: (target: string, options?: { newTab?: boolean }) => void;
  }
  let { path, reloadKey = 0, onNavigate }: Props = $props();

  /** Jupyter puede estar guardando todavía: antes de dar el error se lee otra vez. */
  const RETRY_DELAY_MS = 400;

  let notebook = $state.raw<Notebook | null>(null);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let highlight = $state.raw<Highlighter | null>(null);
  let scroller = $state<HTMLDivElement | null>(null);
  let generation = 0;

  async function load(file: string) {
    const gen = ++generation;
    loading = true;
    const read = async () => parseNotebook(new TextDecoder().decode(await vaultRepository.readBinary(file)));
    try {
      const next = await read().catch(async () => {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        return read();
      });
      if (gen !== generation) return;
      notebook = next;
      error = null;
    } catch (e) {
      if (gen !== generation) return;
      console.error('[NotebookViewer] No se pudo leer el cuaderno.', { path: file, error: e });
      notebook = null;
      error = t('notebookViewer.errorCorrupt');
    }
    loading = false;
  }

  $effect(() => {
    void reloadKey;
    void load(path);
    return () => generation++;
  });

  void loadHighlighter().then(
    (h) => (highlight = h),
    (e) => console.warn('No se pudo cargar el coloreado de código:', e),
  );

  // Imágenes de la bóveda: al pintar, y otra vez si cambian en disco
  async function loadImages() {
    for (const img of scroller?.querySelectorAll<HTMLImageElement>('img[data-vault-src]') ?? []) {
      const url = await resolveVaultImageUrl(img.dataset.vaultSrc!, path);
      if (url && img.src !== url) img.src = url;
    }
  }
  $effect(() => {
    if (notebook && scroller) void loadImages();
  });
  $effect(() => onVaultImagesChanged(() => void loadImages()));

  // Un enlace relativo sacaría al webview de la app: se abre en Synapse
  function onClick(event: MouseEvent) {
    const href = (event.target as Element | null)?.closest?.('a[href]')?.getAttribute('href') ?? '';
    const external: boolean = isExternalUrl(href);
    if (!href || external) return; // los de la web los abre la app en el navegador
    event.preventDefault();
    if (!href.startsWith('#')) onNavigate?.(href, event.ctrlKey || event.metaKey ? { newTab: true } : undefined);
  }

  let searchOpen = $state(false);
  let searchRequest = $state(0);
  export function triggerSearch() {
    searchOpen = true;
    searchRequest++;
  }
  function closeSearch() {
    searchOpen = false;
    scroller?.focus();
  }

  function openExternal() {
    systemApi.openFileWithDefaultApp(path).catch((e) => console.warn('No se pudo abrir con la aplicación del sistema:', e));
  }

  const status = $derived.by(() => {
    if (loading && !notebook) return t('notebookViewer.loading');
    if (!notebook) return '';
    const count = notebook.cells.length;
    return `${t('notebookViewer.readOnly')} · ${t(count === 1 ? 'notebookViewer.cellsOne' : 'notebookViewer.cellsMany', { count })}`;
  });
</script>

<div class="notebook-viewer" data-path={path} data-state={error ? 'error' : notebook ? 'ready' : 'loading'}>
  <div class="notebook-toolbar">
    <span class="notebook-status">{status}</span>
    <button type="button" class="toolbar-btn" title={t('notebookViewer.openExternalTitle')} onclick={openExternal}>
      <ExternalLink size={14} /> {t('docxViewer.openExternal')}
    </button>
  </div>
  {#if searchOpen && scroller}
    <DomFindBar {scroller} request={searchRequest} placeholder={t('find.document')} onClose={closeSearch} />
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="notebook-scroll" tabindex="-1" bind:this={scroller} onclick={onClick}>
    {#if error}
      <div class="notebook-error" role="alert">
        <TriangleAlert size={36} strokeWidth={1.7} />
        <p class="error-title">{error}</p>
        <p class="error-path">{path}</p>
      </div>
    {:else if notebook}
      <div class="notebook-body">
        {#if !notebook.cells.length}<p class="notebook-empty">{t('notebookViewer.empty')}</p>{/if}
        {#each notebook.cells as cell, i (i)}
          {#if cell.type === 'markdown'}
            <div class="nb-cell nb-markdown markdown-body">{@html renderNotebookMarkdown(cell.source, cell.attachments)}</div>
          {:else}
            <div class="nb-cell nb-code">
              {#if cell.source.trim()}
                {@const colored = cell.type === 'code' ? highlight?.(cell.source, cellLanguage(cell.source, notebook.language)) : null}
                <div class="nb-row">
                  <span class="nb-prompt">{cell.type === 'code' ? `[${cell.count ?? ' '}]` : ''}</span>
                  <pre class="nb-source"><code>{#if colored}{@html colored}{:else}{cell.source}{/if}</code></pre>
                </div>
              {/if}
              {#each cell.outputs as output, j (j)}
                <div class="nb-row">
                  <span class="nb-prompt"></span>
                  <div class="nb-output" class:nb-stderr={output.type === 'text' && output.stream === 'stderr'} class:nb-traceback={output.type === 'error'}>
                    {#if output.type === 'text' || output.type === 'error'}
                      <pre>{@html ansiToHtml(output.text)}</pre>
                    {:else if output.type === 'image'}
                      <img src={output.src} alt={t('notebookViewer.outputImage')} />
                    {:else if output.type === 'html'}
                      <div class="nb-html">{@html renderNotebookHtml(output.text)}</div>
                    {:else if output.type === 'markdown'}
                      <div class="markdown-body">{@html renderNotebookMarkdown(output.text)}</div>
                    {:else if output.type === 'unsupported'}
                      <p class="nb-unsupported">{t('notebookViewer.unsupportedOutput', { type: output.mime })}</p>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .notebook-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .notebook-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    min-height: 30px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    font-size: 12px;
  }
  .notebook-status {
    flex: 1;
    color: var(--text-secondary);
  }
  .toolbar-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .toolbar-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .notebook-scroll {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .notebook-scroll:focus {
    outline: none;
  }
  .notebook-body {
    max-width: 1000px;
    margin: 0 auto;
    padding: 20px 24px 60px;
  }
  .nb-cell {
    margin-bottom: 14px;
  }
  .nb-markdown {
    padding-left: 56px;
  }
  .nb-markdown :global(img),
  .nb-output :global(img) {
    max-width: 100%;
  }
  .nb-row {
    display: flex;
    gap: 8px;
    margin-bottom: 4px;
  }
  .nb-prompt {
    flex: 0 0 48px;
    padding-top: 9px;
    text-align: right;
    font-family: var(--code-font, monospace);
    font-size: 11px;
    color: var(--text-secondary);
    user-select: none;
  }
  pre {
    margin: 0;
    font-family: var(--code-font, monospace);
    font-size: 13px;
    line-height: 1.5;
  }
  .nb-source {
    flex: 1;
    min-width: 0;
    padding: 8px 12px;
    overflow-x: auto;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-secondary);
  }
  .nb-source code {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
  }
  /* `contain`: el HTML de un resultado no puede salirse de su sitio ni tapar la app */
  .nb-output {
    flex: 1;
    min-width: 0;
    max-height: 600px;
    padding: 4px 12px;
    overflow: auto;
    contain: paint;
    border-radius: 6px;
  }
  .nb-output pre {
    white-space: pre-wrap;
    word-break: break-word;
  }
  .nb-output img {
    display: block;
    background: #fff;
  }
  .nb-stderr {
    background: color-mix(in srgb, #d29922 12%, transparent);
  }
  .nb-traceback {
    background: color-mix(in srgb, #cf222e 10%, transparent);
  }
  .nb-unsupported,
  .notebook-empty {
    margin: 4px 0;
    font-size: 13px;
    font-style: italic;
    color: var(--text-secondary);
  }
  .nb-html {
    font-size: 13px;
  }
  .nb-html :global(table) {
    border-collapse: collapse;
  }
  .nb-html :global(th),
  .nb-html :global(td) {
    padding: 4px 10px;
    border: 1px solid var(--border-primary);
    text-align: right;
  }
  .nb-html :global(th) {
    background: var(--bg-secondary);
  }

  .nb-source :global(.hljs-keyword),
  .nb-source :global(.hljs-literal),
  .nb-source :global(.hljs-built_in) {
    color: var(--syntax-keyword, #cf222e);
  }
  .nb-source :global(.hljs-comment) {
    color: var(--syntax-comment, #6e7781);
    font-style: italic;
  }
  .nb-source :global(.hljs-string) {
    color: var(--syntax-string, #0a3069);
  }
  .nb-source :global(.hljs-number) {
    color: var(--syntax-number, #0550ae);
  }
  .nb-source :global(.hljs-title) {
    color: var(--syntax-function, #8250df);
  }
  .nb-source :global(.hljs-meta),
  .nb-source :global(.hljs-type) {
    color: var(--syntax-type, #953800);
  }

  .nb-output :global(.ansi-bold) { font-weight: 600; }
  .nb-output :global(.ansi-1) { color: #d1363f; }
  .nb-output :global(.ansi-2) { color: #2c974b; }
  .nb-output :global(.ansi-3) { color: #b7791f; }
  .nb-output :global(.ansi-4) { color: #3b82d6; }
  .nb-output :global(.ansi-5) { color: #a855c7; }
  .nb-output :global(.ansi-6) { color: #1f97a3; }
  .nb-output :global(.ansi-7) { color: var(--text-secondary); }

  .notebook-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 100%;
    padding: 32px;
    text-align: center;
    color: var(--text-secondary);
  }
  .notebook-error p {
    margin: 0;
    word-break: break-word;
  }
  .error-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }
  .error-path {
    font-size: 12px;
    font-family: var(--code-font, monospace);
  }
</style>
