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
  import { LayoutGrid, MessageSquareText, RotateCcw } from 'lucide-svelte';
  import { LaserCanvas, LaserToggle, laserShortcuts, LASER_CURSOR } from '@shared/ui/laser-pointer';
  import type { DbmlGroupBy, DbmlNodePosition, DbmlSchema } from '@shared/lib/diagrams';
  import { t } from '@shared/lib/i18n';
  import { buildDbmlGraph, extractNodePositions, type DbmlTableNodeData } from '../lib/dbml-layout';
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

  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let highlightedTableId = $state<string | null>(null);
  let isLaserMode = $state(false);
  let laser: LaserCanvas | undefined = $state();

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
      highlightedTableId,
    });
    nodes = graph.nodes;
    edges = graph.edges;
  });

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

  const groupOptions: { value: DbmlGroupBy; labelKey: string }[] = [
    { value: 'auto', labelKey: 'diagramViewer.dbmlGroupAuto' },
    { value: 'schema', labelKey: 'diagramViewer.dbmlGroupSchema' },
    { value: 'table_group', labelKey: 'diagramViewer.dbmlGroupTableGroup' },
    { value: 'none', labelKey: 'diagramViewer.dbmlGroupNone' },
  ];
</script>

<div
  class="dbml-canvas-root"
  style:cursor={isLaserMode ? LASER_CURSOR : undefined}
  onpointerdown={(e) => {
    if (isLaserMode) laser?.onPointerDown(e);
  }}
  onpointermove={(e) => {
    if (isLaserMode) laser?.onPointerMove(e);
  }}
  onpointerup={(e) => {
    if (isLaserMode) laser?.onPointerUp(e);
  }}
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
      panOnDrag={!isLaserMode}
      zoomOnScroll={!isLaserMode}
      onnodedragstop={handleNodeDragStop}
      onnodepointerenter={handleNodeMouseEnter}
      onnodepointerleave={handleNodeMouseLeave}
    >
      <Background />
      <Controls position="bottom-left" />
      <MiniMap position="bottom-right" pannable zoomable />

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
</style>
