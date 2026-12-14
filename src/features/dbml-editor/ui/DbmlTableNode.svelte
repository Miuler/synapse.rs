<script lang="ts">
  import { Handle, Position, type NodeProps } from '@xyflow/svelte';
  import { ChevronsDownUp, ChevronsUpDown, KeyRound, Link2, MessageSquareText } from 'lucide-svelte';
  import { colSourceHandle, colTargetHandle, type DbmlTableNodeData } from '../lib/dbml-layout';

  let { data }: NodeProps = $props();
  const nodeData = $derived(data as DbmlTableNodeData);
  const table = $derived(nodeData.table);
  const visibleColumns = $derived(nodeData.visibleColumns ?? table.columns);
  const fkSet = $derived(new Set(nodeData.fkColumns));
  const isCompact = $derived(visibleColumns.length === 0);
</script>

<div
  class="dbml-table-card"
  class:is-highlighted={nodeData.highlighted}
  class:is-compact={isCompact}
  data-dbml-table={table.id}
  style:--table-accent={nodeData.accentColor}
  ondblclick={() => nodeData.onToggleExpand?.(table.id)}
>
  <!-- Handles de respaldo a nivel de tabla -->
  <Handle type="target" position={Position.Left} id="tgt:__table__" class="dbml-table-fallback-handle" />
  <Handle type="source" position={Position.Right} id="src:__table__" class="dbml-table-fallback-handle" />

  <div class="dbml-table-header">
    <div class="dbml-table-title">
      {#if table.schema && !nodeData.hideSchema}
        <span class="dbml-schema-prefix">{table.schema}</span>
      {/if}
      <div class="dbml-table-name-row">
        <span class="dbml-table-name">{table.name}</span>
        {#if table.alias}
          <span class="dbml-table-alias">as {table.alias}</span>
        {/if}
      </div>
    </div>
    {#if table.note && !nodeData.showNotes}
      <span class="dbml-note-icon" title={table.note}>
        <MessageSquareText size={13} />
      </span>
    {/if}
    {#if nodeData.detailLevel !== 'all' && (nodeData.isExpanded || visibleColumns.length < table.columns.length)}
      <button
        type="button"
        class="dbml-expand-btn"
        class:is-expanded={nodeData.isExpanded}
        onpointerdown={(e) => e.stopPropagation()}
        onclick={(e) => {
          e.stopPropagation();
          nodeData.onToggleExpand?.(table.id);
        }}
      >
        {#if nodeData.isExpanded}
          <ChevronsDownUp size={13} />
        {:else}
          <ChevronsUpDown size={13} />
        {/if}
      </button>
    {/if}
  </div>

  {#if nodeData.showNotes && table.note}
    <div class="dbml-table-note" title={table.note}>
      <MessageSquareText size={11} />
      <span>{table.note}</span>
    </div>
  {/if}

  {#if visibleColumns.length > 0}
    <div class="dbml-columns">
      {#each visibleColumns as col (col.name)}
      {@const isFk = fkSet.has(col.name)}
      <div class="dbml-col-block" title={col.note ?? undefined}>
        <div class="dbml-col-row">
          <Handle
            type="target"
            position={Position.Left}
            id={colTargetHandle(col.name)}
            class="dbml-col-handle"
          />
          <div class="dbml-col-left">
            {#if col.is_pk}
              <span class="dbml-badge pk" title="Primary Key"><KeyRound size={10} />PK</span>
            {:else if isFk}
              <span class="dbml-badge fk" title="Foreign Key"><Link2 size={10} />FK</span>
            {/if}
            <span class="dbml-col-name" class:is-pk={col.is_pk}>{col.name}</span>
          </div>
          <div class="dbml-col-right">
            <span class="dbml-col-type">{col.col_type}</span>
            {#if col.is_not_null}
              <span class="dbml-flag" title="NOT NULL">NN</span>
            {/if}
            {#if col.is_unique}
              <span class="dbml-flag" title="UNIQUE">UQ</span>
            {/if}
            {#if col.note && !nodeData.showNotes}
              <span class="dbml-col-note-dot" title={col.note}>
                <MessageSquareText size={10} />
              </span>
            {/if}
          </div>
          <Handle
            type="source"
            position={Position.Right}
            id={colSourceHandle(col.name)}
            class="dbml-col-handle"
          />
        </div>
        {#if nodeData.showNotes && col.note}
          <div class="dbml-col-note">{col.note}</div>
        {/if}
      </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .dbml-table-card {
    width: 270px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-top: 3px solid var(--table-accent, #3b82f6);
    border-radius: 8px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 12px;
    color: var(--text-primary, #1f2328);
    transition: box-shadow 0.15s ease, border-color 0.15s ease;
    position: relative;
  }

  .dbml-table-card.is-highlighted {
    border-color: var(--accent, #2563eb);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent, #2563eb) 30%, transparent),
      0 6px 18px rgba(0, 0, 0, 0.14);
  }

  .dbml-table-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    border-radius: 5px 5px 0 0;
    cursor: grab;
  }

  .dbml-table-card.is-compact .dbml-table-header {
    border-bottom: none;
    border-radius: 5px;
  }

  .dbml-table-header:active {
    cursor: grabbing;
  }

  .dbml-table-title {
    display: flex;
    align-items: baseline;
    gap: 2px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dbml-schema-prefix {
    display: block;
    color: var(--text-muted, #656d76);
    font-weight: 500;
    font-size: 10px;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dbml-table-name-row {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dbml-table-name {
    font-weight: 700;
    font-size: 13px;
    color: var(--text-primary, #1f2328);
  }

  .dbml-table-alias {
    margin-left: 4px;
    font-size: 10px;
    color: var(--text-muted, #656d76);
    font-style: italic;
  }

  .dbml-note-icon {
    color: var(--text-muted, #656d76);
    display: inline-flex;
    flex-shrink: 0;
  }

  .dbml-expand-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    border: none;
    border-radius: 4px;
    background: none;
    color: var(--text-muted);
    cursor: pointer;
    flex-shrink: 0;
  }

  .dbml-expand-btn:hover {
    color: var(--text-primary);
    background: var(--bg-tertiary);
  }

  .dbml-expand-btn.is-expanded {
    color: var(--accent);
  }

  .dbml-table-note {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    padding: 5px 10px;
    font-size: 11px;
    color: var(--text-secondary, #57606a);
    background: color-mix(in srgb, var(--table-accent, #3b82f6) 6%, var(--bg-primary, #ffffff));
    border-bottom: 1px solid var(--border-secondary, #eaeef2);
    line-height: 1.3;
  }

  .dbml-table-note :global(svg) {
    flex-shrink: 0;
    margin-top: 2px;
    opacity: 0.75;
  }

  .dbml-columns {
    padding: 4px 0;
  }

  .dbml-col-block {
    border-bottom: 1px solid color-mix(in srgb, var(--border-secondary, #eaeef2) 60%, transparent);
  }

  .dbml-col-block:last-child {
    border-bottom: none;
  }

  .dbml-col-row {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 10px;
    min-height: 26px;
  }

  .dbml-col-row:hover {
    background: var(--bg-secondary, #f6f8fa);
  }

  .dbml-col-left {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    overflow: hidden;
  }

  .dbml-col-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 11.5px;
  }

  .dbml-col-name.is-pk {
    font-weight: 700;
  }

  .dbml-col-right {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .dbml-col-type {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 10.5px;
    color: var(--text-muted, #656d76);
  }

  .dbml-badge {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 4px;
    border-radius: 3px;
    font-size: 9px;
    font-weight: 700;
    flex-shrink: 0;
  }

  .dbml-badge.pk {
    background: rgba(245, 158, 11, 0.18);
    color: #d97706;
  }

  .dbml-badge.fk {
    background: rgba(59, 130, 246, 0.16);
    color: #2563eb;
  }

  .dbml-flag {
    font-size: 9px;
    font-weight: 600;
    padding: 0 3px;
    border-radius: 3px;
    background: var(--bg-tertiary, #eaeef2);
    color: var(--text-secondary, #57606a);
  }

  .dbml-col-note-dot {
    display: inline-flex;
    color: var(--text-muted, #656d76);
  }

  .dbml-col-note {
    padding: 0 10px 5px 14px;
    font-size: 10.5px;
    color: var(--text-muted, #656d76);
    font-style: italic;
    line-height: 1.25;
  }

  :global(.dbml-col-handle) {
    width: 7px !important;
    height: 7px !important;
    background: var(--border-primary, #94a3b8) !important;
    border: 1.5px solid var(--bg-primary, #ffffff) !important;
    opacity: 0.75;
  }

  :global(.dbml-table-fallback-handle) {
    width: 1px !important;
    height: 1px !important;
    opacity: 0 !important;
    pointer-events: none;
  }
</style>
