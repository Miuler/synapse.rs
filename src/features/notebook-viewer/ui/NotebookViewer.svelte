<script lang="ts">
  // Visor de cuadernos de Jupyter (.ipynb) en solo lectura: celdas de texto y de código con los
  // resultados que tienen guardados. Los pinta jupyter-kit, que se carga al abrir el primero. No
  // ejecuta nada.
  import { onDestroy } from 'svelte';
  import { ExternalLink, TriangleAlert } from 'lucide-svelte';
  import { vaultRepository } from '@shared/repositories';
  import { systemApi } from '@shared/api';
  import { t } from '@shared/lib/i18n';
  import { isExternalUrl } from '@shared/lib/external-link';
  import { DomFindBar } from '@shared/ui/find-bar';
  import { onVaultImagesChanged, resolveVaultImageUrl } from '@features/markdown-editor';
  import { parseNotebook, reuseCells, type Notebook } from '../lib/notebook';
  import type { NotebookView } from '../lib/render';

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
  let host = $state<HTMLDivElement | null>(null);
  let view: (NotebookView & { language: string }) | null = null;
  let scroller = $state<HTMLDivElement | null>(null);
  let shownPath = '';
  let generation = 0;

  function closeView() {
    view?.destroy();
    view = null;
  }
  onDestroy(closeView);

  async function load(file: string) {
    const gen = ++generation;
    loading = true;
    const read = async () => parseNotebook(new TextDecoder().decode(await vaultRepository.readBinary(file)));
    try {
      const next = await read().catch(async () => {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        return read();
      });
      const { mountNotebook } = await import('../lib/render');
      if (gen !== generation || !host) return;
      const shown = reuseCells(next, file === shownPath ? notebook : null);
      if (view && view.language !== shown.language) closeView(); // el lenguaje se fija al crearla
      if (view) view.update(shown);
      else view = { ...mountNotebook(host, shown, (root) => void loadImages(root)), language: shown.language };
      notebook = shown;
      shownPath = file;
      error = null;
    } catch (e) {
      if (gen !== generation) return;
      console.error('[NotebookViewer] No se pudo leer el cuaderno.', { path: file, error: e });
      closeView();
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

  // Imágenes de la bóveda: al pintar, y otra vez si cambian en disco
  async function loadImages(root: HTMLElement | null) {
    for (const img of root?.querySelectorAll<HTMLImageElement>('img[data-vault-src]') ?? []) {
      const url = await resolveVaultImageUrl(img.dataset.vaultSrc!, path);
      if (url && img.src !== url) img.src = url;
    }
  }
  $effect(() => onVaultImagesChanged(() => void loadImages(host)));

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
    {:else if notebook && !notebook.cells.length}
      <p class="notebook-empty">{t('notebookViewer.empty')}</p>
    {/if}
    <div class="notebook-body" class:hidden={!!error} bind:this={host}></div>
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
  .hidden {
    display: none;
  }
  .notebook-empty {
    margin: 0;
    padding: 20px 24px 0;
    text-align: center;
    font-size: 13px;
    font-style: italic;
    color: var(--text-secondary);
  }

  /* El tema de jupyter-kit pone la forma; los colores fijos se cambian por los del tema de Synapse */
  .notebook-body :global(.jknb-root) {
    background: transparent;
    color: var(--text-primary);
    font-family: inherit;
    font-size: 15px;
    line-height: 1.6;
  }
  .notebook-body :global(.jknb-root .cell) {
    margin: 0 0 12px;
    border-left-color: transparent;
  }
  .notebook-body :global(.jknb-root pre),
  .notebook-body :global(.jknb-root code) {
    font-family: var(--code-font, monospace);
    line-height: 1.5;
    color: var(--text-primary);
  }
  .notebook-body :global(.jknb-root .prompt) {
    font-family: var(--code-font, monospace);
    font-size: 12px;
    color: var(--text-secondary);
  }
  .notebook-body :global(.jknb-root .input_area),
  .notebook-body :global(.jknb-root .text_cell_render pre) {
    background: var(--bg-secondary);
    border-color: var(--border-primary);
    border-radius: 6px;
  }
  .notebook-body :global(.jknb-root .input_area pre) {
    padding: 8px 12px;
  }
  .notebook-body :global(.jknb-root pre code) {
    padding: 0;
    border: 0;
    background: none;
  }
  .notebook-body :global(.jknb-root .text_cell_render blockquote) {
    border-left-color: var(--border-primary);
    color: var(--text-secondary);
  }
  .notebook-body :global(.jknb-root .text_cell_render a) {
    color: var(--accent);
  }
  /* `contain`: el HTML de una celda no puede salirse de su sitio ni tapar la app */
  .notebook-body :global(.jknb-root .text_cell_render) {
    contain: paint;
  }
  .notebook-body :global(.jknb-root .output_area) {
    display: flex;
    margin-top: 4px;
  }
  .notebook-body :global(.jknb-root .output_subarea) {
    flex: 1;
    min-width: 0;
    max-height: 600px;
    padding: 4px 12px;
    overflow: auto;
    contain: paint;
    border-radius: 6px;
  }
  .notebook-body :global(.jknb-root .output_subarea pre) {
    padding: 0;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .notebook-body :global(.jknb-root .output_html table:not(.dataframe)) {
    border-collapse: collapse;
  }
  .notebook-body :global(.jknb-root .output_html table:not(.dataframe) :is(th, td)) {
    padding: 4px 8px;
    border: 1px solid var(--border-primary);
  }
  .notebook-body :global(.jknb-root .nb-output-image img) {
    display: block;
    background: #fff;
  }
  .notebook-body :global(.jknb-root .nb-stderr) {
    background: color-mix(in srgb, #d29922 12%, transparent);
  }
  .notebook-body :global(.jknb-root .nb-output-error) {
    background: color-mix(in srgb, #cf222e 10%, transparent);
  }
  .notebook-body :global(.jknb-root .nb-output-unsupported) {
    font-size: 13px;
    font-style: italic;
    color: var(--text-secondary);
  }

  .notebook-body :global(.tok-keyword) {
    color: var(--syntax-keyword, #cf222e);
  }
  .notebook-body :global(.tok-comment) {
    color: var(--syntax-comment, #6e7781);
    font-style: italic;
  }
  .notebook-body :global(.tok-string),
  .notebook-body :global(.tok-string2) {
    color: var(--syntax-string, #0a3069);
  }
  .notebook-body :global(.tok-number),
  .notebook-body :global(.tok-bool),
  .notebook-body :global(.tok-null) {
    color: var(--syntax-number, #0550ae);
  }
  .notebook-body :global(.tok-definition),
  .notebook-body :global(.tok-functionName) {
    color: var(--syntax-function, #8250df);
  }
  .notebook-body :global(.tok-typeName),
  .notebook-body :global(.tok-className),
  .notebook-body :global(.tok-meta) {
    color: var(--syntax-type, #953800);
  }

  .notebook-body :global(.ansi-bold) { font-weight: 600; }
  .notebook-body :global(.ansi-1) { color: #d1363f; }
  .notebook-body :global(.ansi-2) { color: #2c974b; }
  .notebook-body :global(.ansi-3) { color: #b7791f; }
  .notebook-body :global(.ansi-4) { color: #3b82d6; }
  .notebook-body :global(.ansi-5) { color: #a855c7; }
  .notebook-body :global(.ansi-6) { color: #1f97a3; }
  .notebook-body :global(.ansi-7) { color: var(--text-secondary); }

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
