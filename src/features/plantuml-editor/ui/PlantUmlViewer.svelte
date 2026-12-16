<script lang="ts">
  import { onDestroy } from 'svelte';
  import { DiagramSplitViewer } from '@shared/ui/diagram-viewer';
  import { createRenderScheduler, renderPlantUmlSvg } from '@shared/lib/diagrams';
  import { appSettings } from '@entities/settings';
  import type { EditorDiagnostic } from '@shared/ui/code-editor';
  import { t } from '@shared/lib/i18n';

  interface Props {
    content: string;
    filePath?: string;
    readOnly?: boolean;
    showEditor?: boolean;
    vimMode?: boolean;
    softWrap?: boolean;
    /** Pestaña activa: al volver a ella, el editor recupera el foco y su cursor. */
    isActive?: boolean;
    onChange?: (content: string) => void;
    onSelectionChange?: (info: any) => void;
  }

  let {
    content = '',
    filePath,
    readOnly = false,
    showEditor = false,
    vimMode = false,
    softWrap = true,
    isActive = false,
    onChange,
    onSelectionChange,
  }: Props = $props();

  let viewer = $state<ReturnType<typeof DiagramSplitViewer> | null>(null);
  /** Ctrl+F: busca en el diagrama; `false` si le toca al editor de código. */
  export function triggerSearch(): boolean {
    return viewer?.triggerSearch() ?? false;
  }

  let svgContent = $state('');
  let error = $state('');
  let diagnostics = $state<EditorDiagnostic[]>([]);

  const server = $derived(appSettings.settings.plantumlServer);

  async function renderCode(rawCode: string) {
    const res = await renderPlantUmlSvg(rawCode, server);
    if (res.error) {
      error = res.error;
      diagnostics = res.errors.map((e) => ({ ...e, severity: 'error' as const }));
      return;
    }
    error = '';
    diagnostics = [];
    svgContent = res.svg || '';
  }

  const scheduler = createRenderScheduler('PlantUML', renderCode);
  onDestroy(() => scheduler.destroy());

  $effect(() => {
    const rawCode = content;
    if (rawCode && rawCode.trim()) {
      scheduler.schedule(rawCode);
    } else {
      svgContent = '';
      error = '';
      diagnostics = [];
    }
  });
</script>

<DiagramSplitViewer
  bind:this={viewer}
  {content}
  {filePath}
  engineName="PlantUML"
  engineTooltip={t('diagramViewer.plantUmlTooltip', { server })}
  mode="plantuml"
  {svgContent}
  isReady={true}
  {error}
  {diagnostics}
  {readOnly}
  {showEditor}
  {vimMode}
  {softWrap}
  onRun={() => scheduler.now(content)}
  {isActive}
  loadingMessage={t('diagramViewer.loadingPlantUml')}
  {onChange}
  {onSelectionChange}
/>
