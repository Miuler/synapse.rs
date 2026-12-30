<!--
  Lienzos JSON Canvas (`.canvas`, https://jsoncanvas.org), los mismos de Obsidian: tarjetas de texto,
  archivos y enlaces, grupos y conexiones. Un archivo que no se puede leer se muestra como texto, para
  corregirlo, y nunca se guarda encima.
-->
<script lang="ts">
  import { SvelteFlowProvider } from '@xyflow/svelte';
  import { TriangleAlert } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { CodeEditor } from '@shared/ui/code-editor';
  import { parseCanvas } from '../lib/canvas';
  import CanvasBoard from './CanvasBoard.svelte';

  interface Props {
    content: string;
    /** Ruta relativa a la bóveda */
    filePath: string;
    readOnly?: boolean;
    isActive?: boolean;
    vimMode?: boolean;
    onChange: (content: string) => void;
    onNavigate?: (target: string, options?: { newTab?: boolean }) => void;
    readFile: (path: string) => Promise<string | null>;
  }
  let { content, filePath, readOnly = false, isActive = true, vimMode = false, onChange, onNavigate, readFile }: Props = $props();

  const error = $derived.by(() => {
    try {
      parseCanvas(content);
      return '';
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
  });

  // Se dibuja al ver la pestaña por primera vez: oculta no tiene tamaño y el lienzo saldría sin encuadrar
  let seen = $state(false);
  $effect(() => {
    if (isActive) seen = true;
  });
</script>

<div class="canvas-editor" data-canvas-path={filePath} data-state={error ? 'error' : 'ready'}>
  {#if error}
    <p class="canvas-error" role="alert"><TriangleAlert size={16} /> {t('canvasEditor.error', { detail: error })}</p>
    <div class="canvas-source"><CodeEditor {content} mode="json" {vimMode} {readOnly} {isActive} {onChange} /></div>
  {:else if seen}
    <SvelteFlowProvider>
      <CanvasBoard {content} {filePath} {readOnly} {onChange} {onNavigate} {readFile} />
    </SvelteFlowProvider>
  {/if}
</div>

<style>
  .canvas-editor {
    display: flex;
    flex-direction: column;
    flex: 1;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .canvas-error {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 8px 12px;
    border-bottom: 1px solid var(--border-primary);
    background: color-mix(in srgb, #e5484d 12%, var(--bg-primary));
    font-size: 13px;
  }
  .canvas-source {
    flex: 1;
    min-height: 0;
  }
</style>
