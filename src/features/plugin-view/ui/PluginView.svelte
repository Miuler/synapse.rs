<script lang="ts">
  import { TextFileView, TFile, type SynapseApp, type WorkspaceLeaf } from '@shared/obsidian-api';
  import { t } from '@shared/lib/i18n';

  interface Props {
    app: SynapseApp;
    path: string;
    isActive?: boolean;
  }

  let { app, path, isActive = false }: Props = $props();

  let host = $state<HTMLElement | null>(null);
  let leaf = $state.raw<WorkspaceLeaf | null>(null);
  let error = $state<string | null>(null);

  // Monta el visor del plugin (cargándolo si estaba en espera) y lo cierra al salir
  $effect(() => {
    const el = host;
    const file = path;
    if (!el) return;
    let closed = false;
    let opened: WorkspaceLeaf | null = null;
    error = null;
    (async () => {
      await app.plugins.loadForFile(file);
      if (closed) return;
      const next = await app.workspace.openInHost(el, file);
      if (closed) return void close(next);
      opened = next;
      leaf = next;
    })().catch((e) => {
      console.error(`[PluginView] No se pudo abrir ${file}:`, e);
      if (!closed) error = e instanceof Error ? e.message : String(e);
    });
    return () => {
      closed = true;
      leaf = null;
      if (opened) void close(opened);
    };
  });

  async function close(target: WorkspaceLeaf) {
    const view = target.view;
    try {
      // Guarda lo pendiente antes de cerrar
      if (view instanceof TextFileView && view.file) await view.onUnloadFile(view.file);
    } catch (e) {
      console.error('[PluginView] Error al guardar antes de cerrar:', e);
    }
    target.detach();
  }

  // `app.workspace.activeLeaf` sigue a la pestaña visible
  $effect(() => {
    const current = leaf;
    if (!current || !isActive) return;
    app.workspace.setActiveLeaf(current);
    return () => {
      if (app.workspace.activeLeaf === current) app.workspace.activeLeaf = null;
    };
  });

  // Cambios hechos fuera del visor
  $effect(() => {
    const view = leaf?.view;
    if (!view) return;
    const ref = app.vault.on('modify', async (file: unknown) => {
      if (!(file instanceof TFile) || file.path !== path) return;
      if (view instanceof TextFileView) {
        // Con cambios sin guardar no se pisa lo que está escribiendo el usuario
        if (view.getViewData() !== view.data) return;
        const content = await app.vault.read(file);
        if (content === view.data) return;
        view.data = content;
        view.setViewData(content, false);
      } else {
        await (view as { onLoadFile?: (f: TFile) => Promise<void> }).onLoadFile?.(file);
      }
    });
    return () => app.vault.offref(ref);
  });
</script>

{#if error}
  <div class="plugin-view-error" role="alert">{t('plugins.viewFailed', { detail: error })}</div>
{/if}
<div class="plugin-view" bind:this={host} hidden={!!error}></div>

<style>
  .plugin-view {
    flex: 1;
    min-height: 0;
    height: 100%;
    overflow: hidden;
  }

  .plugin-view :global(:is(.workspace-leaf, .view-container)) {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .plugin-view :global(.view-content) {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  .plugin-view[hidden] {
    display: none;
  }

  .plugin-view-error {
    padding: 24px;
    color: var(--danger, #cf222e);
  }
</style>
