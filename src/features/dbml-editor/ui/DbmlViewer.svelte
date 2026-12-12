<script lang="ts">
  import { onDestroy } from 'svelte';
  import { DiagramSplitViewer } from '@shared/ui/diagram-viewer';
  import { createRenderScheduler, renderDbmlSvg } from '@shared/lib/diagrams';
  import type { EditorDiagnostic } from '@shared/ui/code-editor';
  import { t } from '@shared/lib/i18n';

  interface Props {
    content: string;
    filePath?: string;
    readOnly?: boolean;
    showEditor?: boolean;
    vimMode?: boolean;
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
    isActive = false,
    onChange,
    onSelectionChange,
  }: Props = $props();

  let svgContent = $state('');
  let error = $state('');
  let diagnostics = $state<EditorDiagnostic[]>([]);
  let isDark = $state(
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark',
  );

  // Re-renderizar si el usuario cambia entre tema claro y oscuro
  $effect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      const nextDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (nextDark !== isDark) {
        isDark = nextDark;
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  });

  async function renderCode(rawCode: string) {
    const res = await renderDbmlSvg(rawCode, isDark);
    if (res.error) {
      error = res.error;
      diagnostics = res.errors.map((e) => ({
        line: e.line,
        column: e.column,
        message: e.message,
        severity: e.severity ?? ('error' as const),
      }));
      return;
    }
    error = '';
    diagnostics = res.errors.map((e) => ({
      line: e.line,
      column: e.column,
      message: e.message,
      severity: e.severity ?? ('warning' as const),
    }));
    svgContent = res.svg || '';
  }

  const scheduler = createRenderScheduler('DBML', renderCode);
  onDestroy(() => scheduler.destroy());

  $effect(() => {
    const rawCode = content;
    void isDark;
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
  {content}
  {filePath}
  engineName="DBML"
  engineTooltip={t('diagramViewer.dbmlTooltip')}
  mode="dbml"
  {svgContent}
  isReady={true}
  {error}
  {diagnostics}
  {readOnly}
  {showEditor}
  {vimMode}
  onRun={() => scheduler.now(content)}
  {isActive}
  loadingMessage={t('diagramViewer.loadingDbml')}
  {onChange}
  {onSelectionChange}
/>
