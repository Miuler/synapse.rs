<script lang="ts">
  import { onDestroy } from 'svelte';
  import { CodeEditor, type EditorDiagnostic } from '@shared/ui/code-editor';
  import { SplitResizer } from '@shared/ui/split-resizer';
  import { diagramLayoutApi } from '@shared/api';
  import {
    createRenderScheduler,
    getDbmlLayout,
    parseDbmlSchema,
    saveDbmlLayout,
    type DbmlGroupBy,
    type DbmlNodePosition,
    type DbmlSchema,
  } from '@shared/lib/diagrams';
  import { t } from '@shared/lib/i18n';
  import DbmlCanvas from './DbmlCanvas.svelte';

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

  const isEditorVisible = $derived(!readOnly || showEditor);

  let schema = $state<DbmlSchema | null>(null);
  let error = $state('');
  let diagnostics = $state<EditorDiagnostic[]>([]);
  let groupBy = $state<DbmlGroupBy>('auto');
  let showNotes = $state(true);
  let savedPositions = $state<Record<string, DbmlNodePosition>>({});

  let editorWidthPct = $state<number | null>(null);
  let isResizing = $state(false);
  let viewerContainerRef = $state<HTMLDivElement | null>(null);

  let isDark = $state(
    typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark',
  );

  $effect(() => {
    if (typeof document === 'undefined') return;
    const observer = new MutationObserver(() => {
      const nextDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (nextDark !== isDark) isDark = nextDark;
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  });

  // Cargar proporción del panel y posiciones guardadas al cambiar de archivo
  $effect(() => {
    const path = filePath;
    editorWidthPct = null;
    savedPositions = {};
    groupBy = 'auto';
    if (!path) return;
    let isCurrent = true;
    diagramLayoutApi.getSplitRatio(path).then((ratio) => {
      if (isCurrent && ratio !== null) editorWidthPct = ratio;
    });
    getDbmlLayout(path).then((layout) => {
      if (!isCurrent || !layout) return;
      savedPositions = layout.positions ?? {};
      if (layout.group_by) groupBy = layout.group_by;
    });
    return () => {
      isCurrent = false;
    };
  });

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  function persistLayout(positions: Record<string, DbmlNodePosition>, nextGroupBy: DbmlGroupBy) {
    if (!filePath) return;
    const targetPath = filePath;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      void saveDbmlLayout(targetPath, { positions, group_by: nextGroupBy });
    }, 250);
  }

  onDestroy(() => {
    if (saveTimer) clearTimeout(saveTimer);
  });

  async function parseCode(rawCode: string) {
    const res = await parseDbmlSchema(rawCode);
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
    schema = res.schema;
  }

  const scheduler = createRenderScheduler('DBML', parseCode);
  onDestroy(() => scheduler.destroy());

  $effect(() => {
    const rawCode = content;
    if (rawCode && rawCode.trim()) {
      scheduler.schedule(rawCode);
    } else {
      schema = { project: null, tables: [], refs: [], table_groups: [], enums: [], notes: [] };
      error = '';
      diagnostics = [];
    }
  });

  function handleResize(deltaX: number) {
    if (!viewerContainerRef) return;
    const totalW = viewerContainerRef.clientWidth;
    if (totalW <= 0) return;
    const basePct = editorWidthPct ?? 40;
    const nextPct = Math.min(75, Math.max(18, basePct + (deltaX / totalW) * 100));
    editorWidthPct = nextPct;
    if (filePath) void diagramLayoutApi.setSplitRatio(filePath, nextPct);
  }
</script>

<div class="dbml-viewer-container" class:is-resizing={isResizing} bind:this={viewerContainerRef}>
  {#if isEditorVisible}
    <div class="dbml-editor-pane" style:width={editorWidthPct !== null ? `${editorWidthPct}%` : undefined}>
      <div class="dbml-editor-header">
        <span>DBML</span>
        <span class="dbml-engine-badge" title={t('diagramViewer.dbmlTooltip')}>
          {t('diagramViewer.dbmlInteractiveBadge')}
        </span>
      </div>
      <div class="dbml-editor-body">
        <CodeEditor
          {content}
          mode="dbml"
          {diagnostics}
          {readOnly}
          {vimMode}
          {softWrap}
          {isActive}
          onRun={() => scheduler.now(content)}
          {onChange}
          {onSelectionChange}
        />
      </div>
    </div>

    <SplitResizer
      onResize={handleResize}
      onResizeStart={() => (isResizing = true)}
      onResizeEnd={() => (isResizing = false)}
    />
  {/if}

  <DbmlCanvas
    {schema}
    {error}
    {groupBy}
    {savedPositions}
    {showNotes}
    colorMode={isDark ? 'dark' : 'light'}
    onGroupByChange={(next) => {
      groupBy = next;
      // Al cambiar el modo de agrupación limpiamos posiciones previas para recalcular contenedores limpiamente
      savedPositions = {};
      persistLayout({}, next);
    }}
    onToggleNotes={() => (showNotes = !showNotes)}
    onPositionsChange={(positions) => {
      savedPositions = positions;
      persistLayout(positions, groupBy);
    }}
    onResetLayout={() => {
      savedPositions = {};
      persistLayout({}, groupBy);
    }}
  />
</div>

<style>
  .dbml-viewer-container {
    display: flex;
    flex-direction: row;
    height: 100%;
    width: 100%;
    box-sizing: border-box;
    position: relative;
    overflow: hidden;
    background: var(--bg-primary, #ffffff);
  }

  .dbml-viewer-container.is-resizing {
    user-select: none;
    cursor: col-resize;
  }

  .dbml-editor-pane {
    width: 40%;
    min-width: 180px;
    height: 100%;
    border-right: 1px solid var(--border-primary, #d0d7de);
    background: var(--bg-secondary, #f6f8fa);
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
  }

  .dbml-editor-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: var(--bg-primary, #ffffff);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
  }

  .dbml-engine-badge {
    font-size: 10px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent, #2563eb) 14%, transparent);
    color: var(--accent, #2563eb);
  }

  .dbml-editor-body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
</style>
