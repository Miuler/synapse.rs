<script lang="ts">
  import type { HTMLAttributes } from 'svelte/elements';

  /**
   * Tirador vertical para cambiar un ancho arrastrando: zona de agarre amplia y línea fina.
   * El padre debe tener `position: relative` y colocarlo con `style` (`left` o `right`).
   */
  interface Props extends HTMLAttributes<HTMLDivElement> {
    /** Hay un arrastre en curso: la línea se queda visible aunque el puntero se salga. */
    active?: boolean;
  }

  let { active = false, class: className = '', ...rest }: Props = $props();
</script>

<!-- El padre aporta los eventos y el nombre accesible -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div role="separator" aria-orientation="vertical" tabindex="-1" {...rest} class={['resize-handle', className]} class:active></div>

<style>
  .resize-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 16px;
    cursor: col-resize;
    z-index: 50;
    user-select: none;
    touch-action: none;
    outline: none;
  }

  .resize-handle::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 7px;
    width: 3px;
    background-color: transparent;
    transition: background-color 0.15s ease;
  }

  .resize-handle:hover::after,
  .resize-handle:active::after,
  .resize-handle:focus-visible::after,
  .resize-handle.active::after,
  :global(body.is-resizing-col .sidebar-panel) .resize-handle::after,
  :global(.sidebar-panel.is-resizing) .resize-handle::after {
    background-color: var(--accent, #0969da);
  }
</style>
