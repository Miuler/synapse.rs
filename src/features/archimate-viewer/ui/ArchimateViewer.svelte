<!--
  Las vistas de un modelo de Archi (`.archimate`) dibujadas con archimate-js; solo se miran. El XML
  sigue a mano para leerlo o corregirlo.
-->
<script lang="ts">
  import { Maximize, FileCode, X } from 'lucide-svelte';
  import 'diagram-js/assets/diagram-js.css';
  import { t } from '@shared/lib/i18n';
  import { CodeEditor } from '@shared/ui/code-editor';
  import { toExchange, type ExchangeModel } from '../api/archimate.api';

  interface Props {
    content: string;
    vimMode?: boolean;
    readOnly?: boolean;
    isActive?: boolean;
    onChange: (content: string) => void;
  }

  let { content, vimMode = false, readOnly = false, isActive = true, onChange }: Props = $props();

  let source = $state(false);
  let chosen = $state('');
  let error = $state('');
  let canvas = $state<HTMLDivElement>();
  let viewer: any = null;
  /** El modelo que ya importó `viewer`; cambiar de vista no vuelve a importarlo. */
  let imported: ExchangeModel | null = null;
  let model = $state.raw<ExchangeModel | null>(null);
  /** Figura o conexión elegida, de la que se muestran las propiedades. */
  let selected = $state('');
  let details = $derived(model?.concepts[model.drawn[selected] ?? '']);
  let invalid = $state('');

  // El backend traduce el `.archimate`; se repite solo cuando cambia el contenido
  $effect(() => {
    const xml = content;
    let stale = false;
    toExchange(xml)
      .then((result) => !stale && ((model = result), (invalid = '')))
      .catch((cause) => !stale && ((model = null), (invalid = String(cause))));
    return () => (stale = true);
  });

  let views = $derived(model?.views ?? []);
  let view = $derived(views.find((v) => v.id === chosen) ?? views.find((v) => v.nodes) ?? views[0]);
  let folders = $derived([...new Set(views.map((v) => v.folder))]);

  // La librería se carga al abrir el primer modelo
  $effect(() => {
    const container = canvas;
    const shown = view;
    const current = model;
    if (!container || !shown || !current || source || !isActive) return;
    let stale = false;
    void import('archimate-js/lib/NavigatedViewer')
      .then(async ({ default: Viewer }) => {
        if (stale) return;
        // Al volver del XML el lienzo es otro
        if (!viewer || !container.firstChild || imported !== current) {
          viewer?.destroy();
          viewer = new Viewer({ container });
          viewer.on('selection.changed', ({ newSelection }: { newSelection: { id: string; labelTarget?: { id: string } }[] }) => {
            const [element] = newSelection;
            selected = element ? (element.labelTarget ?? element).id : '';
          });
          await viewer.importXML(current.xml, shown.id);
          imported = current;
        }
        const drawn = viewer.getModel().views.diagrams.view.find((v: { identifier: string }) => v.identifier === shown.id);
        selected = '';
        await viewer.openView(drawn);
        viewer.get('canvas').zoom('fit-viewport', 'auto');
        error = '';
      })
      .catch((cause) => !stale && (error = String(cause)));
    return () => (stale = true);
  });
  $effect(() => () => viewer?.destroy());
</script>

<div class="archimate-viewer">
  <header>
    {#if !source && views.length}
      <select aria-label={t('archimate.view')} value={view?.id} onchange={(e) => (chosen = e.currentTarget.value)}>
        {#each folders as folder (folder)}
          <optgroup label={folder}>
            {#each views.filter((v) => v.folder === folder) as option (option.id)}
              <option value={option.id}>{option.name}</option>
            {/each}
          </optgroup>
        {/each}
      </select>
      <button type="button" title={t('archimate.fit')} aria-label={t('archimate.fit')} onclick={() => viewer?.get('canvas').zoom('fit-viewport', 'auto')}>
        <Maximize size={14} />
      </button>
    {/if}
    <button type="button" class="source-toggle" class:active={source} onclick={() => (source = !source)}>
      <FileCode size={14} /> XML
    </button>
  </header>

  {#if source}
    <div class="body"><CodeEditor {content} {vimMode} {readOnly} {isActive} {onChange} /></div>
  {:else}
    {#if invalid || error}<p class="problem" role="alert">{t('archimate.error', { detail: invalid || error })}</p>{/if}
    {#if model && !views.length}<p class="problem">{t('archimate.noViews')}</p>{/if}
    <!-- Los colores de ArchiMate se leen sobre fondo claro, con cualquier tema -->
    <div class="content">
      <div class="body canvas" bind:this={canvas}></div>
      {#if details}
        <aside class="details" aria-label={t('archimate.properties')}>
          <button type="button" class="close" title={t('archimate.close')} aria-label={t('archimate.close')} onclick={() => viewer?.get('selection').select(null)}>
            <X size={14} />
          </button>
          <h3>{details.name || details.type}</h3>
          <p class="type">{details.type}</p>
          <h4>{t('archimate.documentation')}</h4>
          <p class="documentation">{details.documentation || '—'}</p>
          <h4>{t('archimate.properties')}</h4>
          {#if details.properties.length}
            <dl>
              {#each details.properties as [key, value], i (i)}
                <dt>{key}</dt>
                <dd>{value}</dd>
              {/each}
            </dl>
          {:else}
            <p>—</p>
          {/if}
        </aside>
      {/if}
    </div>
  {/if}
</div>

<style>
  .archimate-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  header {
    display: flex;
    gap: 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--border-primary);
  }

  select,
  button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
    font-size: 12px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-secondary);
    color: var(--text-primary);
  }

  select {
    max-width: 320px;
  }

  .source-toggle {
    margin-left: auto;
  }

  button.active {
    border-color: var(--accent);
  }

  .content {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .details {
    width: min(320px, 45%);
    overflow: auto;
    padding: 10px 12px;
    border-left: 1px solid var(--border-primary);
    font-size: 12px;
    overflow-wrap: anywhere;
    user-select: text;
  }

  .details .close {
    float: right;
  }

  h3,
  h4 {
    margin: 0 0 4px;
  }

  h4 {
    margin-top: 12px;
  }

  .type,
  dt {
    margin: 0;
    color: var(--text-secondary);
  }

  .documentation,
  dd {
    white-space: pre-wrap;
  }

  dd {
    margin: 0 0 8px;
  }

  .body {
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .canvas {
    background: #fff;
    cursor: grab;
  }

  .problem {
    margin: 0;
    padding: 6px 12px;
    color: var(--warning, #d97706);
    overflow-wrap: anywhere;
  }
</style>
