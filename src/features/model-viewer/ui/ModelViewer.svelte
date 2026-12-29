<script lang="ts">
  // Visor de modelos 3D (.glb, .gltf, .stl, .obj, .3mf) en solo lectura: girar, acercar y mover con el ratón. Three.js y el
  // lector de cada formato se cargan al abrir el primer modelo.
  import { onMount } from 'svelte';
  import { Rotate3d, TriangleAlert } from 'lucide-svelte';
  import { vaultRepository } from '@shared/repositories';
  import { onThemeChange } from '@shared/lib/theme-colors';
  import { t } from '@shared/lib/i18n';
  import { toModelError, type ModelError } from '../lib/glb';
  import type { ModelScene } from '../lib/model-scene';

  interface Props {
    /** Ruta relativa a la bóveda */
    path: string;
    /** Cambia cuando el archivo cambió en disco: se vuelve a leer conservando la cámara */
    reloadKey?: number;
  }
  let { path, reloadKey = 0 }: Props = $props();

  /** Un programa puede estar escribiendo el archivo todavía: antes de dar el error se lee otra vez. */
  const RETRY_DELAY_MS = 400;

  let host: HTMLDivElement;
  let loading = $state(true);
  let error = $state<ModelError | null>(null);
  let scene: Promise<ModelScene> | null = null;
  let shownPath = '';
  let generation = 0;

  const errorTitle = $derived(
    error &&
      {
        corrupt: () => t('modelViewer.errorCorrupt'),
        empty: () => t('modelViewer.errorEmpty'),
        compression: () => t('modelViewer.errorCompression'),
        missing: () => t('modelViewer.errorMissing', { file: error?.message ?? '' }),
        webgl: () => t('modelViewer.errorWebgl'),
      }[error.code](),
  );

  onMount(() => {
    let destroyed = false;
    let mounted: ModelScene | null = null;
    scene = import('../lib/model-scene').then(({ createModelScene }) => {
      if (destroyed) throw new Error('closed');
      return (mounted = createModelScene(host));
    });
    scene.catch(() => {}); // el error lo muestra `load`
    const offTheme = onThemeChange(() => mounted?.refreshTheme());
    return () => {
      destroyed = true;
      generation++;
      offTheme();
      mounted?.dispose();
    };
  });

  async function load(file: string) {
    const gen = ++generation;
    const isCurrent = () => gen === generation;
    loading = true;
    const read = async () => {
      const view = await scene!;
      if (isCurrent()) await view.load(file, (p) => vaultRepository.readBinary(p), { keepCamera: file === shownPath, isCurrent });
    };
    try {
      await read().catch(async (e) => {
        if (!isCurrent() || toModelError(e).code !== 'corrupt') throw e;
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        if (isCurrent()) await read();
      });
      if (!isCurrent()) return;
      shownPath = file;
      error = null;
    } catch (e) {
      if (!isCurrent()) return;
      console.error('[ModelViewer] No se pudo mostrar el modelo.', { path: file, error: e });
      error = toModelError(e);
    }
    loading = false;
  }

  $effect(() => {
    void reloadKey;
    void load(path);
  });

  async function resetView() {
    (await scene)?.resetView();
  }
</script>

<div class="model-viewer" data-path={path} data-state={loading ? 'loading' : error ? 'error' : 'ready'}>
  <div class="model-toolbar">
    <span class="model-status">{loading ? t('modelViewer.loading') : error ? '' : t('modelViewer.hint')}</span>
    <button type="button" class="toolbar-btn reset-view" title={t('modelViewer.resetViewTitle')} disabled={!!error} onclick={resetView}>
      <Rotate3d size={14} /> {t('modelViewer.resetView')}
    </button>
  </div>
  <div class="model-stage">
    <div class="model-canvas" role="img" aria-label={t('modelViewer.ariaLabel')} bind:this={host}></div>
    {#if error}
      <div class="model-error" role="alert">
        <TriangleAlert size={36} strokeWidth={1.7} />
        <p class="error-title">{errorTitle}</p>
        <p class="error-path">{path}</p>
        {#if error.message !== error.code && error.code !== 'missing'}<p class="error-detail">{error.message}</p>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .model-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .model-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    min-height: 30px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    font-size: 12px;
  }
  .model-status {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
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
  .toolbar-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .toolbar-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .model-stage {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  /* El lienzo va fuera del flujo: si contara, impediría encoger la pestaña */
  .model-canvas {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: var(--bg-primary);
    cursor: grab;
  }
  .model-canvas:active {
    cursor: grabbing;
  }
  .model-canvas :global(canvas) {
    display: block;
  }
  .model-error {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 32px;
    text-align: center;
    background: var(--bg-primary);
    color: var(--text-secondary);
  }
  .model-error p {
    margin: 0;
    word-break: break-word;
  }
  .error-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }
  .error-path,
  .error-detail {
    font-size: 12px;
    font-family: var(--code-font, monospace);
  }
</style>
