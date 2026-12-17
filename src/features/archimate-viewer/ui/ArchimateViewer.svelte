<!--
  Las vistas de un modelo de Archi (`.archimate`) dibujadas con archimate-js; solo se miran. El XML
  sigue a mano para leerlo o corregirlo.
-->
<script lang="ts">
  import { Maximize, FileCode } from 'lucide-svelte';
  import 'diagram-js/assets/diagram-js.css';
  import { t } from '@shared/lib/i18n';
  import { CodeEditor } from '@shared/ui/code-editor';
  import { parseArchi, type ArchiView } from '../model/archi';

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

  let model = $derived.by((): { views: ArchiView[]; error: string } => {
    try {
      return { views: parseArchi(content), error: '' };
    } catch (cause) {
      return { views: [], error: String(cause) };
    }
  });
  let view = $derived(model.views.find((v) => v.id === chosen) ?? model.views.find((v) => v.nodes.length) ?? model.views[0]);
  let folders = $derived([...new Set(model.views.map((v) => v.folder))]);

  // La librería se carga al abrir el primer modelo
  $effect(() => {
    const container = canvas;
    const shown = view;
    if (!container || !shown || source || !isActive) return;
    let stale = false;
    void Promise.all([import('archimate-js/lib/NavigatedViewer'), import('../model/render')])
      .then(async ([{ default: Viewer }, { renderView, factories }]) => {
        if (stale) return;
        viewer?.destroy();
        viewer = new Viewer({ container, additionalModules: [factories] });
        error = '';
        await renderView(viewer, shown);
      })
      .catch((cause) => !stale && (error = String(cause)));
    return () => (stale = true);
  });
  $effect(() => () => viewer?.destroy());
</script>

<div class="archimate-viewer">
  <header>
    {#if !source && model.views.length}
      <select aria-label={t('archimate.view')} value={view?.id} onchange={(e) => (chosen = e.currentTarget.value)}>
        {#each folders as folder (folder)}
          <optgroup label={folder}>
            {#each model.views.filter((v) => v.folder === folder) as option (option.id)}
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
    {#if model.error || error}<p class="problem" role="alert">{t('archimate.error', { detail: model.error || error })}</p>{/if}
    {#if !model.error && !model.views.length}<p class="problem">{t('archimate.noViews')}</p>{/if}
    <!-- Los colores de ArchiMate se leen sobre fondo claro, con cualquier tema -->
    <div class="body canvas" bind:this={canvas}></div>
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

  .body {
    flex: 1;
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
