<script lang="ts">
  import type { NodeProps } from '@xyflow/svelte';
  import { StickyNote } from 'lucide-svelte';
  import type { DbmlNoteNodeData } from '../lib/dbml-layout';

  let { data }: NodeProps = $props();
  const noteData = $derived(data as DbmlNoteNodeData);
</script>

<div class="dbml-note-card" data-dbml-note={noteData.title}>
  <div class="dbml-note-header">
    <StickyNote size={12} />
    <span>{noteData.title}</span>
  </div>
  <div class="dbml-note-body">{noteData.text}</div>
</div>

<style>
  .dbml-note-card {
    width: 250px;
    background: color-mix(in srgb, #f59e0b 10%, var(--bg-primary, #fffbeb));
    border: 1px solid color-mix(in srgb, #f59e0b 40%, var(--border-primary, #fcd34d));
    border-radius: 8px;
    font-size: 11.5px;
    color: var(--text-primary, #1f2328);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06);
  }

  .dbml-note-header {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    font-weight: 700;
    font-size: 11px;
    border-bottom: 1px solid color-mix(in srgb, #f59e0b 25%, transparent);
    cursor: grab;
  }

  .dbml-note-body {
    padding: 8px 10px;
    white-space: pre-wrap;
    line-height: 1.35;
    color: var(--text-secondary, #475569);
  }
</style>
