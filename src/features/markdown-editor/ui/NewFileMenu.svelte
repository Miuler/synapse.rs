<script lang="ts">
  // El menú «nuevo archivo» de la pestaña en blanco y del índice de una carpeta.
  import { DropdownMenu } from 'bits-ui';
  import {
    FileText, Plus, ChevronDown, Workflow, Network, Shapes, PenTool, PencilRuler, Kanban,
  } from 'lucide-svelte';
  import { NEW_FILE_KINDS, type NewFileKind } from '../lib/folder-index-actions';

  let {
    label,
    onSelect,
    triggerClass,
    title,
    plusIcon = true,
  }: {
    label: string;
    onSelect: (kind: NewFileKind) => void;
    triggerClass: string;
    title?: string;
    plusIcon?: boolean;
  } = $props();

  // Un icono y un color por tipo, para distinguirlos de un vistazo (en el árbol los diagramas comparten icono)
  const KIND_LOOK: Record<NewFileKind, { icon: typeof FileText; color: string; ext: string }> = {
    markdown: { icon: FileText, color: 'var(--icon-file-color, var(--accent))', ext: '.md' },
    mermaid: { icon: Workflow, color: '#d6336c', ext: '.mmd' },
    d2: { icon: Network, color: '#1c7ed6', ext: '.d2' },
    plantuml: { icon: Shapes, color: '#bf8700', ext: '.puml' },
    excalidraw: { icon: PenTool, color: '#8250df', ext: '.excalidraw' },
    'obsidian-excalidraw': { icon: PencilRuler, color: '#6741d9', ext: '.excalidraw.md' },
    board: { icon: Kanban, color: '#2da44e', ext: '.board.md' },
  };
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger class={triggerClass} {title}>
    {#if plusIcon}<Plus size={16} />{/if}
    <span>{label}</span>
    <ChevronDown size={14} />
  </DropdownMenu.Trigger>
  <DropdownMenu.Portal>
    <DropdownMenu.Content class="empty-new-menu" sideOffset={6}>
      {#each NEW_FILE_KINDS as { kind, label } (kind)}
        {@const look = KIND_LOOK[kind]}
        <DropdownMenu.Item class="empty-new-item" data-kind={kind} onSelect={() => onSelect(kind)}>
          <look.icon size={16} color={look.color} />
          <span class="new-label">{label}</span>
          <span class="new-ext">{look.ext}</span>
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Content>
  </DropdownMenu.Portal>
</DropdownMenu.Root>

<style>
  :global(.empty-new-menu) {
    min-width: 320px;
    padding: 6px;
    background: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 10px;
    box-shadow: var(--popover-shadow);
    z-index: 1000;
    outline: none;
  }

  :global(.empty-new-item) {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    border-radius: 6px;
    font-size: 13px;
    color: var(--text-primary, #1f2328);
    cursor: pointer;
    outline: none;
    user-select: none;
  }

  :global(.empty-new-item[data-highlighted]) {
    background: var(--bg-secondary, #f6f8fa);
  }

  .new-label {
    flex: 1;
    text-align: left;
  }

  .new-ext {
    font-family: var(--mono, monospace);
    font-size: 11px;
    color: var(--text-secondary, #656d76);
  }
</style>
