<script lang="ts">
  import type { NodeProps } from '@xyflow/svelte';
  import type { DbmlEnumNodeData } from '../lib/dbml-layout';

  let { data }: NodeProps = $props();
  const enumData = $derived(data as DbmlEnumNodeData);
  const en = $derived(enumData.enumDef);
</script>

<div class="dbml-enum-card" data-dbml-enum={en.id}>
  <div class="dbml-enum-header">
    <span class="dbml-enum-tag">&laquo;enum&raquo;</span>
    <span class="dbml-enum-name">
      {#if en.schema}<span class="dbml-enum-schema">{en.schema}.</span>{/if}{en.name}
    </span>
  </div>
  <div class="dbml-enum-values">
    {#each en.values as val (val.name)}
      <div class="dbml-enum-row" title={val.note ?? undefined}>
        <span class="dbml-enum-val">{val.name}</span>
        {#if enumData.showNotes && val.note}
          <span class="dbml-enum-note">{val.note}</span>
        {/if}
      </div>
    {/each}
  </div>
</div>

<style>
  .dbml-enum-card {
    width: 210px;
    background: var(--bg-primary, #ffffff);
    border: 1.5px dashed var(--border-primary, #94a3b8);
    border-radius: 8px;
    font-size: 11.5px;
    color: var(--text-primary, #1f2328);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06);
  }

  .dbml-enum-header {
    display: flex;
    flex-direction: column;
    padding: 6px 10px;
    background: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px dashed var(--border-primary, #cbd5e1);
    border-radius: 6px 6px 0 0;
    cursor: grab;
  }

  .dbml-enum-tag {
    font-size: 9.5px;
    color: var(--text-muted, #64748b);
    font-style: italic;
  }

  .dbml-enum-name {
    font-weight: 700;
    font-size: 12px;
  }

  .dbml-enum-schema {
    font-weight: 500;
    color: var(--text-muted, #64748b);
  }

  .dbml-enum-values {
    padding: 4px 10px 6px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .dbml-enum-row {
    display: flex;
    flex-direction: column;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11px;
  }

  .dbml-enum-note {
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 10px;
    color: var(--text-muted, #64748b);
    font-style: italic;
  }
</style>
