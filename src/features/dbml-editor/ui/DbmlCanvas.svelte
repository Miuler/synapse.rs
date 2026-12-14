<script lang="ts">
  import {
    Background,
    Controls,
    MiniMap,
    Panel,
    SvelteFlow,
    SvelteFlowProvider,
    type ColorMode,
    type Edge,
    type Node,
    type NodeTypes,
  } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import {
    Check,
    ChevronDown,
    KeyRound,
    LayoutGrid,
    Map as MapIcon,
    MessageSquareText,
    PanelTop,
    RotateCcw,
    TableProperties,
  } from 'lucide-svelte';
  import { LaserCanvas, LaserToggle, laserShortcuts, LASER_CURSOR } from '@shared/ui/laser-pointer';
  import type { DbmlGroupBy, DbmlNodePosition, DbmlSchema } from '@shared/lib/diagrams';
  import { t } from '@shared/lib/i18n';
  import { appSettings } from '@entities/settings';
  import {
    buildDbmlGraph,
    extractNodePositions,
    type DbmlDetailLevel,
    type DbmlTableNodeData,
  } from '../lib/dbml-layout';
  import DbmlTableNode from './DbmlTableNode.svelte';
  import DbmlGroupNode from './DbmlGroupNode.svelte';
  import DbmlEnumNode from './DbmlEnumNode.svelte';
  import DbmlNoteNode from './DbmlNoteNode.svelte';

  interface Props {
    schema: DbmlSchema | null;
    error?: string;
    groupBy: DbmlGroupBy;
    savedPositions: Record<string, DbmlNodePosition>;
    showNotes: boolean;
    colorMode: ColorMode;
    onGroupByChange?: (next: DbmlGroupBy) => void;
    onToggleNotes?: () => void;
    onPositionsChange?: (positions: Record<string, DbmlNodePosition>) => void;
    onResetLayout?: () => void;
  }

  let {
    schema,
    error = '',
    groupBy = 'auto',
    savedPositions = {},
    showNotes = true,
    colorMode = 'light',
    onGroupByChange,
    onToggleNotes,
    onPositionsChange,
    onResetLayout,
  }: Props = $props();

  const nodeTypes: NodeTypes = {
    dbmlTable: DbmlTableNode,
    dbmlGroup: DbmlGroupNode,
    dbmlEnum: DbmlEnumNode,
    dbmlNote: DbmlNoteNode,
  };

  const DETAIL_KEY = 'synapse.dbml.detailLevel';
  function getDetailStorageKey(): string {
    const vault = appSettings.lastOpenedFolder;
    return vault ? `${DETAIL_KEY}:${vault}` : DETAIL_KEY;
  }
  function loadDetailLevel(): DbmlDetailLevel {
    try {
      const raw = localStorage.getItem(getDetailStorageKey());
      if (raw === 'tables' || raw === 'keys' || raw === 'all') return raw;
    } catch { /* ignore */ }
    return 'all';
  }

  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let highlightedTableId = $state<string | null>(null);
  let expandedTableIds = $state<Set<string>>(new Set());
  let detailLevel = $state<DbmlDetailLevel>(loadDetailLevel());
  $effect(() => {
    void appSettings.lastOpenedFolder;
    detailLevel = loadDetailLevel();
  });
  let detailMenuOpen = $state(false);
  let detailMenuRef = $state<HTMLDivElement | null>(null);
  let showMinimap = $state(true);
  let isLaserMode = $state(false);
  let isLaserDrawing = $state(false);
  let laser = $state<ReturnType<typeof LaserCanvas> | null>(null);

  $effect(() => {
    if (!schema) {
      nodes = [];
      edges = [];
      return;
    }
    const graph = buildDbmlGraph(schema, {
      groupBy,
      savedPositions,
      showNotes,
      detailLevel,
      expandedTableIds,
      onToggleExpand: toggleTableExpand,
      highlightedTableId,
    });
    nodes = graph.nodes;
    edges = graph.edges;
  });

  $effect(() => {
    if (!isLaserMode && isLaserDrawing) {
      isLaserDrawing = false;
      laser?.end();
    }
  });

  function isPointerOverUi(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return Boolean(
      target.closest('.svelte-flow__panel, .svelte-flow__controls, .svelte-flow__minimap, .dbml-error-banner'),
    );
  }

  function handleLaserPointerDownCapture(e: PointerEvent) {
    if (!isLaserMode || e.button !== 0 || isPointerOverUi(e.target)) return;
    e.stopPropagation();
    e.preventDefault();
    isLaserDrawing = true;
    laser?.start(e.clientX, e.clientY);
  }

  function handleLaserPointerMove(e: PointerEvent) {
    if (!isLaserDrawing) return;
    laser?.move(e.clientX, e.clientY);
  }

  function handleLaserPointerEnd() {
    if (!isLaserDrawing) return;
    isLaserDrawing = false;
    laser?.end();
  }

  function handleWindowPointerDown(e: PointerEvent) {
    if (detailMenuOpen && detailMenuRef && e.target instanceof Node && !detailMenuRef.contains(e.target)) {
      detailMenuOpen = false;
    }
  }

  function handleWindowKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape' && detailMenuOpen) {
      detailMenuOpen = false;
    }
  }

  function handleNodeDragStop() {
    onPositionsChange?.(extractNodePositions(nodes));
  }

  function handleNodeMouseEnter({ node }: { node: Node; event: MouseEvent }) {
    if (node.type === 'dbmlTable') {
      const data = node.data as DbmlTableNodeData;
      highlightedTableId = data.table.id;
    }
  }

  function handleNodeMouseLeave() {
    highlightedTableId = null;
  }

  function toggleTableExpand(tableId: string) {
    if (detailLevel === 'all') return;
    const next = new Set(expandedTableIds);
    if (next.has(tableId)) next.delete(tableId);
    else next.add(tableId);
    expandedTableIds = next;
  }

  function handleNodeDblClick({ node }: { node: Node; event: MouseEvent }) {
    if (node.type !== 'dbmlTable') return;
    const { table } = node.data as DbmlTableNodeData;
    toggleTableExpand(table.id);
  }

  const groupOptions: { value: DbmlGroupBy; labelKey: string }[] = [
    { value: 'auto', labelKey: 'diagramViewer.dbmlGroupAuto' },
    { value: 'schema', labelKey: 'diagramViewer.dbmlGroupSchema' },
    { value: 'table_group', labelKey: 'diagramViewer.dbmlGroupTableGroup' },
    { value: 'none', labelKey: 'diagramViewer.dbmlGroupNone' },
  ];

  const detailOptions: { value: DbmlDetailLevel; labelKey: string }[] = [
    { value: 'tables', labelKey: 'diagramViewer.dbmlDetailTables' },
    { value: 'keys', labelKey: 'diagramViewer.dbmlDetailKeys' },
    { value: 'all', labelKey: 'diagramViewer.dbmlDetailAll' },
  ];

  const currentDetailLabel = $derived(
    t(detailOptions.find((o) => o.value === detailLevel)?.labelKey ?? 'diagramViewer.dbmlDetailAll'),
  );
</script>

<svelte:window onpointerdown={handleWindowPointerDown} onkeydown={handleWindowKeyDown} />

<div
  class="dbml-canvas-root"
  class:laser-active={isLaserMode}
  oncontextmenu={(e) => e.preventDefault()}
  style:--laser-cursor={LASER_CURSOR}
  onpointerdowncapture={handleLaserPointerDownCapture}
  onpointermove={handleLaserPointerMove}
  onpointerup={handleLaserPointerEnd}
  onpointercancel={handleLaserPointerEnd}
  use:laserShortcuts={{ isActive: () => isLaserMode, setActive: (v) => (isLaserMode = v) }}
>
  {#if error}
    <div class="dbml-error-banner">
      <div class="dbml-error-title">{t('diagramViewer.renderErrorTitle', { engine: 'DBML' })}</div>
      <pre>{error}</pre>
    </div>
  {/if}

  <SvelteFlowProvider>
    <SvelteFlow
      bind:nodes
      bind:edges
      {nodeTypes}
      {colorMode}
      fitView
      minZoom={0.15}
      maxZoom={3}
      nodesConnectable={false}
      nodesDraggable={!isLaserMode}
      elementsSelectable={!isLaserMode}
      panOnDrag={isLaserMode ? [1, 2] : [0, 1, 2]}
      zoomOnScroll={!isLaserMode}
      onnodedragstop={handleNodeDragStop}
      onnodedblclick={handleNodeDblClick}
      onnodepointerenter={handleNodeMouseEnter}
      onnodepointerleave={handleNodeMouseLeave}
    >
      <Background />
      <Controls position="bottom-left" />
      {#if showMinimap}
        <MiniMap position="bottom-right" pannable zoomable />
      {/if}

      <Panel position="top-right">
        <div class="dbml-toolbar" role="toolbar" aria-label={t('diagramViewer.dbmlToolbarAria')}>
          <div class="dbml-group-segmented" title={t('diagramViewer.dbmlGroupTooltip')}>
            <LayoutGrid size={13} />
            {#each groupOptions as opt (opt.value)}
              <button
                type="button"
                class="dbml-tool-btn"
                class:active={groupBy === opt.value}
                data-dbml-group-mode={opt.value}
                onclick={() => onGroupByChange?.(opt.value)}
              >
                {t(opt.labelKey)}
              </button>
            {/each}
          </div>

          <span class="dbml-toolbar-sep"></span>

          <div class="dbml-detail-dropdown" bind:this={detailMenuRef}>
            <button
              type="button"
              class="dbml-tool-btn"
              class:active={detailLevel !== 'all' || detailMenuOpen}
              data-dbml-detail-trigger
              aria-haspopup="menu"
              aria-expanded={detailMenuOpen}
              title={t('diagramViewer.dbmlDetailTitle')}
              onclick={() => (detailMenuOpen = !detailMenuOpen)}
            >
              {#if detailLevel === 'tables'}
                <PanelTop size={13} />
              {:else if detailLevel === 'keys'}
                <KeyRound size={13} />
              {:else}
                <TableProperties size={13} />
              {/if}
              <span>{currentDetailLabel}</span>
              <ChevronDown size={12} />
            </button>

            {#if detailMenuOpen}
              <div class="dbml-detail-menu" role="menu" aria-label={t('diagramViewer.dbmlDetailTitle')}>
                <div class="dbml-detail-menu-header">{t('diagramViewer.dbmlDetailTitle')}</div>
                {#each detailOptions as opt (opt.value)}
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={detailLevel === opt.value}
                    class="dbml-detail-item"
                    class:selected={detailLevel === opt.value}
                    data-dbml-detail-option={opt.value}
                    onclick={() => {
                      detailLevel = opt.value;
                      if (opt.value === 'all') expandedTableIds = new Set();
                      detailMenuOpen = false;
                      try { localStorage.setItem(getDetailStorageKey(), opt.value); } catch { /* ignore */ }
                    }}
                  >
                    <span class="dbml-detail-item-icon">
                      {#if opt.value === 'tables'}
                        <PanelTop size={14} />
                      {:else if opt.value === 'keys'}
                        <KeyRound size={14} />
                      {:else}
                        <TableProperties size={14} />
                      {/if}
                    </span>
                    <span class="dbml-detail-item-label">{t(opt.labelKey)}</span>
                    {#if detailLevel === opt.value}
                      <Check size={13} class="dbml-detail-item-check" />
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </div>

          <span class="dbml-toolbar-sep"></span>

          <button
            type="button"
            class="dbml-tool-btn"
            class:active={showNotes}
            data-dbml-toggle-notes
            title={t('diagramViewer.dbmlToggleNotes')}
            onclick={() => onToggleNotes?.()}
          >
            <MessageSquareText size={13} />
            <span>{t('diagramViewer.dbmlNotesLabel')}</span>
          </button>

          <button
            type="button"
            class="dbml-tool-btn"
            class:active={showMinimap}
            data-dbml-toggle-minimap
            title={t('diagramViewer.dbmlToggleMinimap')}
            onclick={() => (showMinimap = !showMinimap)}
          >
            <MapIcon size={13} />
          </button>

          <button
            type="button"
            class="dbml-tool-btn"
            data-dbml-reset-layout
            title={t('diagramViewer.dbmlResetLayout')}
            onclick={() => onResetLayout?.()}
          >
            <RotateCcw size={13} />
          </button>

          <span class="dbml-toolbar-sep"></span>

          <LaserToggle bind:active={isLaserMode} />
        </div>
      </Panel>
    </SvelteFlow>
  </SvelteFlowProvider>

  <LaserCanvas bind:this={laser} active={isLaserMode} />
</div>

<style>
  .dbml-canvas-root {
    position: relative;
    flex: 1;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg-primary, #ffffff);
  }

  .dbml-canvas-root :global(.svelte-flow) {
    background: var(--bg-primary, #ffffff);
    --xy-edge-label-background-color: var(--bg-secondary, #f6f8fa);
    --xy-edge-label-color: var(--text-secondary, #475569);
    --xy-controls-button-background-color: var(--bg-primary, #ffffff);
    --xy-controls-button-color: var(--text-primary, #1f2328);
    --xy-controls-button-border-color: var(--border-primary, #d0d7de);
    --xy-minimap-background-color: var(--bg-secondary, #f6f8fa);
  }

  .dbml-canvas-root :global(.svelte-flow__edge-text) {
    font-size: 10px;
    font-weight: 600;
  }

  .dbml-error-banner {
    position: absolute;
    top: 12px;
    left: 12px;
    z-index: 20;
    max-width: 460px;
    padding: 10px 12px;
    border-radius: 8px;
    background: color-mix(in srgb, #ef4444 12%, var(--bg-primary, #ffffff));
    border: 1px solid #ef4444;
    color: var(--text-primary, #1f2328);
    font-size: 12px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.12);
  }

  .dbml-error-title {
    font-weight: 700;
    margin-bottom: 4px;
    color: #dc2626;
  }

  .dbml-error-banner pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11px;
  }

  .dbml-toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border-radius: 8px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
    font-size: 11.5px;
  }

  .dbml-group-segmented {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    color: var(--text-muted, #64748b);
    padding-left: 4px;
  }

  .dbml-tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 7px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary, #475569);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .dbml-tool-btn:hover {
    background: var(--bg-secondary, #f1f5f9);
    color: var(--text-primary, #1f2328);
  }

  .dbml-tool-btn.active {
    background: color-mix(in srgb, var(--accent, #2563eb) 16%, transparent);
    color: var(--accent, #2563eb);
    font-weight: 600;
  }

  .dbml-toolbar-sep {
    width: 1px;
    height: 16px;
    background: var(--border-primary, #d0d7de);
    margin: 0 2px;
  }

  .dbml-canvas-root.laser-active,
  .dbml-canvas-root.laser-active :global(.svelte-flow__pane),
  .dbml-canvas-root.laser-active :global(.svelte-flow__node),
  .dbml-canvas-root.laser-active :global(.dbml-table-header) {
    cursor: var(--laser-cursor, crosshair) !important;
  }

  .dbml-detail-dropdown {
    position: relative;
  }

  .dbml-detail-menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 175px;
    padding: 4px;
    border-radius: 8px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dbml-detail-menu-header {
    padding: 4px 8px 5px;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--text-muted, #64748b);
    border-bottom: 1px solid var(--border-secondary, #eaeef2);
    margin-bottom: 2px;
  }

  .dbml-detail-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-primary, #1f2328);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
    transition: background 0.12s ease, color 0.12s ease;
  }

  .dbml-detail-item:hover {
    background: var(--bg-secondary, #f1f5f9);
  }

  .dbml-detail-item.selected {
    color: var(--accent, #2563eb);
    font-weight: 600;
  }

  .dbml-detail-item-icon {
    display: inline-flex;
    align-items: center;
    color: inherit;
    opacity: 0.85;
  }

  .dbml-detail-item-label {
    flex: 1;
  }
</style>
