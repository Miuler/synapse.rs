<!-- Una conexión del lienzo, con su etiqueta. -->
<script lang="ts">
  import { BaseEdge, EdgeLabel, getBezierPath, type EdgeProps } from '@xyflow/svelte';
  import { t } from '@shared/lib/i18n';
  import type { CanvasEdge } from '../lib/canvas';
  import { getCanvasContext } from '../lib/context';

  let { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerStart, markerEnd, selected, data }: EdgeProps = $props();
  const canvas = getCanvasContext();
  const edge = $derived(data!.edge as CanvasEdge);
  const [path, labelX, labelY] = $derived(getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }));

  function focusEnd(input: HTMLInputElement) {
    input.focus({ preventScroll: true });
    input.select();
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    canvas.finishEditing();
  }
</script>

<BaseEdge {path} {markerStart} {markerEnd} style="stroke: {data!.color}; stroke-width: {selected ? 3.5 : 2}" />

{#if canvas.editing === id}
  <EdgeLabel x={labelX} y={labelY}>
    <input
      class="nodrag nopan"
      aria-label={t('canvasEditor.edgeLabel')}
      value={edge.label ?? ''}
      {@attach focusEnd}
      oninput={(e) => canvas.setEdgeLabel(id, e.currentTarget.value)}
      onkeydown={onKeydown}
      onblur={() => canvas.leaveEditing(id)}
    />
  </EdgeLabel>
{:else if edge.label}
  <EdgeLabel x={labelX} y={labelY} selectEdgeOnClick>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span data-canvas-edge-label={id} ondblclick={() => !canvas.readOnly && canvas.edit(id)}>{edge.label}</span>
  </EdgeLabel>
{/if}

<style>
  input,
  span {
    display: block;
    max-width: 260px;
    padding: 2px 6px;
    border-radius: 4px;
    background: var(--bg-primary);
    color: var(--text-primary);
    font: inherit;
    font-size: 13px;
  }
  input {
    width: 160px;
    border: 1px solid var(--accent);
    outline: none;
  }
</style>
