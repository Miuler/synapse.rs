<script lang="ts">
  import type { NodeProps } from '@xyflow/svelte';
  import { FolderTree, Layers, MessageSquareText } from 'lucide-svelte';
  import type { DbmlGroupNodeData } from '../lib/dbml-layout';

  let { data }: NodeProps = $props();
  const groupData = $derived(data as DbmlGroupNodeData);
</script>

<div
  class="dbml-group-container"
  data-dbml-group={groupData.label}
  data-dbml-group-kind={groupData.kind}
  style:--group-color={groupData.color}
>
  <div class="dbml-group-header">
    <span class="dbml-group-icon">
      {#if groupData.kind === 'schema'}
        <Layers size={13} />
      {:else}
        <FolderTree size={13} />
      {/if}
    </span>
    <span class="dbml-group-label">{groupData.label}</span>
    <span class="dbml-group-kind">{groupData.kind === 'schema' ? 'namespace' : 'group'}</span>
    <span class="dbml-group-count">{groupData.count}</span>
  </div>
  {#if groupData.showNotes && groupData.note}
    <div class="dbml-group-note" title={groupData.note} style:--note-lines={groupData.noteLines}>
      <MessageSquareText size={11} />
      <span>{groupData.note}</span>
    </div>
  {/if}
</div>

<style>
  .dbml-group-container {
    width: 100%;
    height: 100%;
    border-radius: 12px;
    border: 1.5px dashed color-mix(in srgb, var(--group-color, #3b82f6) 55%, var(--border-primary, #94a3b8));
    background: color-mix(in srgb, var(--group-color, #3b82f6) 6%, var(--bg-secondary, #f8fafc));
    box-sizing: border-box;
    pointer-events: all;
  }

  .dbml-group-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    border-bottom: 1px solid color-mix(in srgb, var(--group-color, #3b82f6) 22%, transparent);
    background: color-mix(in srgb, var(--group-color, #3b82f6) 12%, transparent);
    border-radius: 10px 10px 0 0;
    font-size: 12px;
    font-weight: 700;
    color: var(--text-primary, #1f2328);
    cursor: grab;
  }

  .dbml-group-header:active {
    cursor: grabbing;
  }

  .dbml-group-icon {
    display: inline-flex;
    color: var(--group-color, #3b82f6);
  }

  .dbml-group-kind {
    font-size: 10px;
    font-weight: 500;
    padding: 1px 6px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--group-color, #3b82f6) 18%, transparent);
    color: var(--text-secondary, #475569);
  }

  .dbml-group-count {
    margin-left: auto;
    font-size: 10px;
    font-weight: 600;
    color: var(--text-muted, #64748b);
  }

  .dbml-group-note {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    padding: 2px 12px;
    font-size: 11px;
    line-height: 14px;
    color: var(--text-secondary, #57606a);
    font-style: italic;
  }

  .dbml-group-note :global(svg) {
    flex-shrink: 0;
    margin-top: 1px;
  }

  .dbml-group-note span {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: var(--note-lines, 1);
    line-clamp: var(--note-lines, 1);
    overflow: hidden;
    min-width: 0;
  }
</style>
