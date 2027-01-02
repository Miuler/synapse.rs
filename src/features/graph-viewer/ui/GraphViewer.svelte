<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import ForceGraph from 'force-graph';
  import ForceGraph3D from '3d-force-graph';
  import type { VaultGraphData, GraphNode } from '@entities/vault-item';
  import { vaultApi } from '@entities/vault-item';
  import { isDiagramFile, isDrawingFile, isDrawioFile, isDrawioPngFile, isImageFile, isMarkdownFile, isOfficeFile, isPdfFile } from '@entities/file-type';
  import { filterGraph } from '../lib/graph-filter';
  import { listFolders } from '../lib/graph-folders';
  import { hasDetail, linkedCharge, orphanRing } from '../lib/graph-layout';
  import { COLOR_MODES, groupNodes, NONE, OTHER, type ColorMode } from '../lib/graph-groups';
  import { cssVar, withAlpha, onThemeChange } from '@shared/lib/theme-colors';
  import { Globe, Crosshair, RefreshCw, Layers, Search, Ghost, Box, Unlink } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import FolderFilter from './FolderFilter.svelte';

  interface Props {
    activeNotePath?: string | null;
    onSelectNote?: (path: string) => void;
  }

  let { activeNotePath = null, onSelectNote }: Props = $props();

  let containerEl = $state<HTMLDivElement | null>(null);
  let graphInstance: any = null;

  /** Colores del tema (variables `--graph-*`): el canvas/WebGL no ve el CSS, se leen y se releen al cambiar de tema. */
  function readColors() {
    return {
      bg: cssVar('--graph-bg', '#0d1117'),
      node: cssVar('--graph-node', '#3b82f6'),
      active: cssVar('--graph-node-active', '#2563eb'),
      ring: cssVar('--graph-node-ring', '#ffffff'),
      label: cssVar('--graph-label', '#374151'),
      ghost: cssVar('--graph-ghost', '#9ca3af'),
      ghostLabel: cssVar('--graph-ghost-label', '#6b7280'),
      link: cssVar('--graph-link', 'rgba(150, 150, 150, 0.35)'),
    };
  }
  let colors = readColors();

  /** Repinta con los colores del tema actual sin reiniciar la simulación. */
  function applyThemeColors() {
    colors = readColors();
    paintNodes();
    if (!graphInstance) return;
    if (is3DMode) {
      graphInstance.backgroundColor(colors.bg).nodeColor(graphInstance.nodeColor()).linkColor(graphInstance.linkColor());
    } else {
      // Reasignar los accesores obliga a force-graph a redibujar aunque la simulación ya esté quieta
      graphInstance.nodeCanvasObject(graphInstance.nodeCanvasObject()).linkColor(graphInstance.linkColor());
    }
  }

  // Estado del Grafo
  let isGlobalMode = $state(false);
  let is3DMode = $state(false);
  let depth = $state(1);
  let isLoading = $state(false);
  let showGhostNodes = $state(true);
  let showOrphans = $state(true);
  let searchQuery = $state('');
  /** `searchQuery` con una pausa, para no rehacer el grafo con cada tecla. */
  let appliedQuery = $state('');
  let colorMode = $state<ColorMode>('folder');
  let selectedFolders = $state.raw<string[]>([]);
  /** Tras elegir carpetas se encuadra lo que queda: puede estar lejos de lo que se veía. */
  let fitPending = false;
  let hiddenGroups = $state.raw<ReadonlySet<string>>(new Set());
  let rawGraphData = $state.raw<VaultGraphData>({ nodes: [], links: [] });

  function nodeType(path: string): string {
    if (isDiagramFile(path) || isDrawingFile(path) || isDrawioFile(path) || isDrawioPngFile(path)) return 'diagram';
    if (isMarkdownFile(path)) return 'note';
    if (isImageFile(path)) return 'image';
    if (isPdfFile(path) || isOfficeFile(path)) return 'document';
    return 'file';
  }

  let groups = $derived(groupNodes(rawGraphData.nodes, colorMode, nodeType));
  let folders = $derived(listFolders(rawGraphData.nodes));
  let visible = $derived(
    filterGraph(rawGraphData.nodes, rawGraphData.links, {
      query: appliedQuery,
      ghosts: showGhostNodes,
      orphans: showOrphans,
      folders: selectedFolders,
      hidden: hiddenGroups.size ? (n) => !n.is_ghost && hiddenGroups.has(groups.keyOf(n)) : undefined,
      focus: isGlobalMode ? null : activeNotePath,
    })
  );

  let totalNodes = $derived(visible.nodes.length);
  let totalLinks = $derived(visible.links.length);

  const TYPE_LABELS = {
    note: 'graphViewer.typeNote',
    diagram: 'graphViewer.typeDiagram',
    image: 'graphViewer.typeImage',
    document: 'graphViewer.typeDocument',
    file: 'graphViewer.typeFile',
    week: 'graphViewer.ageWeek',
    month: 'graphViewer.ageMonth',
    year: 'graphViewer.ageYear',
    older: 'graphViewer.ageOlder',
  } as const;
  const MODE_LABELS = {
    folder: 'graphViewer.colorFolder',
    tag: 'graphViewer.colorTag',
    type: 'graphViewer.colorType',
    age: 'graphViewer.colorAge',
  } as const;

  function groupLabel(key: string): string {
    if (key === OTHER) return t('graphViewer.groupOther');
    if (key === NONE) return t(colorMode === 'folder' ? 'graphViewer.groupRoot' : 'graphViewer.groupNone');
    if (colorMode === 'tag') return `#${key}`;
    return colorMode === 'folder' ? key : t(TYPE_LABELS[key as keyof typeof TYPE_LABELS]);
  }

  function toggleGroup(key: string) {
    const next = new Set(hiddenGroups);
    if (!next.delete(key)) next.add(key);
    hiddenGroups = next;
  }

  /** Nodos ya dibujados: se reutilizan para que filtrar no mueva los que siguen a la vista. */
  let nodeCache = new Map<string, any>();

  /** Zoom y parte del grafo que se ve, en sus coordenadas: lo de fuera no se dibuja. */
  let view = { scale: 1, x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
  /** Nodos que no se dibujan a este zoom por estar poco conectados. */
  let hiddenByZoom = $state(0);

  function updateView(scale: number) {
    // Margen para los nodos cortados por el borde y sus nombres
    const margin = 40 / scale;
    const from = graphInstance.screen2GraphCoords(0, 0);
    const to = graphInstance.screen2GraphCoords(graphInstance.width(), graphInstance.height());
    view = { scale, x0: from.x - margin, y0: from.y - margin, x1: to.x + margin, y1: to.y + margin };
  }

  const isShown = (node: any) => hasDetail(node.degree, view.scale, totalNodes) || node.id === activeNotePath;

  function countHidden() {
    if (!graphInstance || is3DMode) hiddenByZoom = 0;
    else hiddenByZoom = graphInstance.graphData().nodes.filter((n: any) => !isShown(n)).length;
  }

  function paintNodes() {
    const palette = new Map(groups.list.map((g) => [g.key, cssVar(g.color, colors.node)]));
    for (const node of nodeCache.values()) node.color = palette.get(groups.keyOf(node)) ?? colors.node;
  }

  // El texto emergente se interpreta como HTML
  const escapeHtml = (text: string) =>
    text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

  function nodeTooltip(node: any): string {
    if (node.is_ghost) return `${escapeHtml(node.label)} (${t('graphViewer.ghostHint')})`;
    return `${escapeHtml(node.label)} (${escapeHtml(node.id)})<br>${escapeHtml(groupLabel(groups.keyOf(node)))}`;
  }

  async function loadGraph() {
    isLoading = true;
    try {
      const focus = isGlobalMode ? null : activeNotePath;
      const data = await vaultApi.getVaultGraph(focus, isGlobalMode ? null : depth);
      rawGraphData = data;
    } catch (err) {
      console.error('Error cargando datos del grafo:', err);
    } finally {
      isLoading = false;
    }
  }

  function syncGraphData() {
    if (!graphInstance || !containerEl) return;

    let hasNew = false;
    // `x`/`y` solo sirven al crear el nodo: copiarlas en cada filtro lo devolvería a su posición inicial
    const nodes = visible.nodes.map(({ x, y, ...data }) => {
      let node = nodeCache.get(data.id);
      if (!node) {
        hasNew = true;
        // En 3D faltaría la z: allí las calcula la simulación
        const start = is3DMode || x == null ? {} : { x, y };
        nodeCache.set(data.id, (node = start));
      }
      return Object.assign(node, data);
    });
    paintNodes();
    for (const node of nodes) node.degree = 0;
    for (const { source, target } of visible.links) {
      nodeCache.get(source).degree++;
      nodeCache.get(target).degree++;
    }

    // Con posiciones ya calculadas basta un paso, que coloca los nodos sueltos en su anillo
    const placed = isGlobalMode && !is3DMode && visible.nodes.some((n) => n.x != null);

    graphInstance
      .linkDirectionalParticles(isGlobalMode ? 0 : 2)
      .warmupTicks(!hasNew ? 0 : placed ? 1 : isGlobalMode ? 35 : 15)
      .cooldownTicks(isGlobalMode ? 80 : 150)
      .d3AlphaDecay(isGlobalMode ? 0.05 : 0.02)
      .d3VelocityDecay(isGlobalMode ? 0.4 : 0.3)
      .graphData({
        nodes,
        links: visible.links.map((l) => ({ ...l })),
      });

    countHidden();

    if (!isGlobalMode || fitPending) {
      fitPending = false;
      setTimeout(() => {
        if (graphInstance) graphInstance.zoomToFit(400, 40);
      }, 300);
    }
  }

  // Redibujar al cargar datos o cambiar un filtro
  $effect(() => {
    visible;
    untrack(syncGraphData);
  });

  // Cambiar de criterio solo recolorea: no mueve los nodos
  $effect(() => {
    groups;
    untrack(applyThemeColors);
  });

  $effect(() => {
    const query = searchQuery;
    const timer = setTimeout(() => (appliedQuery = query), 200);
    return () => clearTimeout(timer);
  });

  function initForceGraph() {
    colors = readColors();
    if (!containerEl) return;

    if (graphInstance) {
      try {
        graphInstance._destructor?.();
      } catch {}
      containerEl.innerHTML = '';
      graphInstance = null;
    }

    nodeCache = new Map();

    const width = containerEl.clientWidth || 800;
    const height = containerEl.clientHeight || 600;

    if (is3DMode) {
      // Motor WebGL 3D acelerado completamente por GPU
      graphInstance = new ForceGraph3D(containerEl)
        .width(width)
        .height(height)
        .backgroundColor(colors.bg)
        .nodeId('id')
        .nodeLabel(nodeTooltip)
        .nodeVal((node: any) => (node.is_ghost ? 1.5 : Math.max(2, Math.min(node.val * 1.5, 12))))
        .nodeColor((node: any) => {
          if (node.is_ghost) return colors.ghost;
          if (activeNotePath && node.id === activeNotePath) return colors.active;
          return node.color || colors.node;
        })
        .linkColor(() => colors.link)
        .linkWidth(0.8)
        .warmupTicks(isGlobalMode ? 30 : 10)
        .cooldownTicks(isGlobalMode ? 80 : 120)
        .onNodeClick((node: any) => {
          if (node && node.id && onSelectNote) {
            onSelectNote(node.id);
          }
        });
    } else {
      // Motor Canvas 2D
      graphInstance = new ForceGraph(containerEl)
        .width(width)
        .height(height)
        .backgroundColor('transparent')
        .nodeId('id')
        .nodeLabel(nodeTooltip)
        .nodeVal((node: any) => (node.is_ghost ? 2.5 : Math.max(3, Math.min(node.val * 2, 18))))
        .nodeCanvasObject((node: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const isFocused = activeNotePath && node.id === activeNotePath;
          // Al menos 2,5 px en pantalla: más pequeño no se vería
          const radius = Math.max(3, Math.min((node.val || 1) * 2, 16), 1.25 / globalScale);

          // De lejos un punto de 2 px se ve igual como cuadrado, y es más barato
          if (!node.is_ghost && !isFocused && radius * globalScale < 1.5) {
            ctx.fillStyle = node.color || colors.node;
            ctx.fillRect(node.x - radius, node.y - radius, radius * 2, radius * 2);
            return;
          }

          // Dibujar círculo del nodo
          ctx.beginPath();
          ctx.arc(node.x, node.y, radius, 0, 2 * Math.PI, false);

          if (node.is_ghost) {
            ctx.setLineDash([3, 2]);
            ctx.strokeStyle = colors.ghost;
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = withAlpha(colors.ghost, 0.15);
            ctx.fill();
            ctx.setLineDash([]);
          } else {
            ctx.fillStyle = isFocused ? colors.active : node.color || colors.node;
            ctx.fill();

            if (isFocused) {
              ctx.lineWidth = 2;
              ctx.strokeStyle = colors.ring;
              ctx.stroke();
            }
          }

          // Nombre si hay suficiente zoom o si el filtro deja pocos nodos
          const showLabel = globalScale >= 1.2 || isFocused || (appliedQuery.trim() && totalNodes <= 60);
          if (showLabel) {
            const fontSize = Math.max(10 / globalScale, 3);
            ctx.font = `${fontSize}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillStyle = node.is_ghost ? colors.ghostLabel : colors.label;
            ctx.fillText(node.label, node.x, node.y + radius + 2);
          }
        })
        .onRenderFramePre((_ctx: CanvasRenderingContext2D, scale: number) => updateView(scale))
        .nodeVisibility(
          (node: any) => node.x >= view.x0 && node.x <= view.x1 && node.y >= view.y0 && node.y <= view.y1 && isShown(node)
        )
        .linkVisibility((link: any) => isShown(link.source) && isShown(link.target))
        .onZoomEnd(({ k }: { k: number }) => {
          view.scale = k;
          countHidden();
        })
        .linkSource('source')
        .linkTarget('target')
        .linkColor((link: any) => {
          const targetNode = typeof link.target === 'object' ? link.target : null;
          return targetNode?.is_ghost ? withAlpha(colors.ghost, 0.35) : colors.link;
        })
        .linkDirectionalParticles(isGlobalMode ? 0 : 2)
        .linkDirectionalParticleSpeed(0.006)
        .linkDirectionalParticleWidth(1.5)
        .warmupTicks(isGlobalMode ? 40 : 15)
        .cooldownTicks(isGlobalMode ? 100 : 200)
        .d3AlphaDecay(isGlobalMode ? 0.05 : 0.02)
        .d3VelocityDecay(isGlobalMode ? 0.4 : 0.3)
        .onNodeClick((node: any) => {
          if (node && node.id && onSelectNote) {
            onSelectNote(node.id);
          }
        });
    }

    if (!is3DMode) {
      // `theta` más alto: repulsión algo menos exacta, a la mitad de coste
      graphInstance.d3Force('charge', linkedCharge(graphInstance.d3Force('charge').theta(1.5)));
      graphInstance.d3Force('orphans', orphanRing());
    }

    loadGraph();
  }

  // Recargar al cambiar de nota activa en modo local
  $effect(() => {
    if (!isGlobalMode && activeNotePath !== undefined) {
      loadGraph();
    }
  });

  // Re-ajustar tamaño al redimensionar ventana
  function handleResize() {
    if (graphInstance && containerEl) {
      graphInstance.width(containerEl.clientWidth).height(containerEl.clientHeight);
    }
  }

  onMount(() => {
    initForceGraph();
    window.addEventListener('resize', handleResize);
    const stopTheme = onThemeChange(applyThemeColors);

    return () => {
      stopTheme();
      window.removeEventListener('resize', handleResize);
      if (graphInstance) {
        try {
          graphInstance._destructor?.();
        } catch {
          // Ignorar si ya fue desmontado
        }
        graphInstance = null;
      }
    };
  });
</script>

<div class="graph-viewer-wrapper">
  <!-- Barra de Controles Superior -->
  <div class="graph-toolbar">
    <div class="mode-toggles">
      <button
        class="toggle-btn"
        class:active={!isGlobalMode}
        onclick={() => {
          isGlobalMode = false;
          loadGraph();
        }}
        title={t('graphViewer.localTitle')}
      >
        <Crosshair size={14} />
        <span>{t('graphViewer.local')}</span>
      </button>

      <button
        class="toggle-btn"
        class:active={isGlobalMode}
        onclick={() => {
          isGlobalMode = true;
          loadGraph();
        }}
        title={t('graphViewer.vaultTitle')}
      >
        <Globe size={14} />
        <span>{t('graphViewer.vault')}</span>
      </button>
    </div>

    {#if !isGlobalMode}
      <div class="depth-selector">
        <Layers size={13} class="icon-muted" />
        <span class="label">{t('graphViewer.hops')}</span>
        <select
          value={depth}
          onchange={(e) => {
            depth = Number((e.target as HTMLSelectElement).value);
            loadGraph();
          }}
          class="depth-select"
        >
          <option value={1}>{t('graphViewer.depthOne')}</option>
          <option value={2}>{t('graphViewer.depthMany', { count: 2 })}</option>
          <option value={3}>{t('graphViewer.depthMany', { count: 3 })}</option>
        </select>
      </div>
    {/if}

    <!-- Filtro de Nodos Fantasma -->
    <button
      class="toggle-ghost-btn"
      class:active={showGhostNodes}
      onclick={() => (showGhostNodes = !showGhostNodes)}
      title={showGhostNodes ? t('graphViewer.hideGhosts') : t('graphViewer.showGhosts')}
    >
      <Ghost size={13} />
      <span>{t('graphViewer.ghosts')}</span>
    </button>

    <button
      class={['toggle-ghost-btn', 'orphans-btn', { active: showOrphans }]}
      aria-pressed={showOrphans}
      onclick={() => (showOrphans = !showOrphans)}
      title={showOrphans ? t('graphViewer.hideOrphans') : t('graphViewer.showOrphans')}
    >
      <Unlink size={13} />
      <span>{t('graphViewer.orphans')}</span>
    </button>

    <label class="depth-selector">
      <span class="label">{t('graphViewer.colorBy')}</span>
      <select
        class="depth-select color-select"
        bind:value={colorMode}
        onchange={() => (hiddenGroups = new Set())}
      >
        {#each COLOR_MODES as mode (mode)}
          <option value={mode}>{t(MODE_LABELS[mode])}</option>
        {/each}
      </select>
    </label>

    <FolderFilter
      {folders}
      selected={selectedFolders}
      onChange={(next) => {
        fitPending = true;
        selectedFolders = next;
      }}
    />

    <!-- Alternador 2D / 3D WebGL -->
    <button
      class="toggle-ghost-btn"
      class:active={is3DMode}
      onclick={() => {
        is3DMode = !is3DMode;
        initForceGraph();
      }}
      title={is3DMode ? t('graphViewer.switch2d') : t('graphViewer.switch3d')}
    >
      <Box size={13} />
      <span>{is3DMode ? '3D WebGL' : '2D Canvas'}</span>
    </button>

    <!-- Barra de Búsqueda Rápida de Nodos -->
    <div class="graph-search-bar">
      <Search size={13} class="search-icon" />
      <input
        type="text"
        placeholder={t('graphViewer.searchPlaceholder')}
        title={t('graphViewer.searchHelp')}
        bind:value={searchQuery}
        class="search-input"
      />
    </div>

    <div class="stats-badge">
      {#if !isGlobalMode && activeNotePath}
        <span class="focus-label" title={activeNotePath}>
          {t('graphViewer.notePrefix')} <strong>{activeNotePath.split('/').pop()}</strong>
        </span>
        <span class="dot">•</span>
      {/if}
      <span>{t('graphViewer.nodesCount', { count: totalNodes })}</span>
      <span class="dot">•</span>
      <span>{t('graphViewer.linksCount', { count: totalLinks })}</span>
      {#if hiddenByZoom > 0}
        <span class="dot">•</span>
        <span class="zoom-hint">{t('graphViewer.zoomHint', { count: hiddenByZoom })}</span>
      {/if}
    </div>

    <button
      class="refresh-btn"
      onclick={loadGraph}
      title={t('graphViewer.reloadTitle')}
      disabled={isLoading}
    >
      <span class={isLoading ? 'spinning' : ''} style="display: inline-flex;">
        <RefreshCw size={13} />
      </span>
    </button>
  </div>

  <!-- Contenedor del Canvas de force-graph -->
  <div class="graph-canvas-container" bind:this={containerEl}></div>

  {#if groups.list.length > 0}
    <div class="graph-legend">
      {#each groups.list as group (group.key)}
        <button
          class={['legend-item', { off: hiddenGroups.has(group.key) }]}
          aria-pressed={!hiddenGroups.has(group.key)}
          onclick={() => toggleGroup(group.key)}
          title={t('graphViewer.legendToggle')}
        >
          <span class="legend-dot" style:background-color="var({group.color})"></span>
          <span class="legend-name">{groupLabel(group.key)}</span>
          <span class="legend-count">{group.count}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .graph-viewer-wrapper {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background-color: var(--bg-primary, #ffffff);
  }

  .graph-toolbar {
    position: absolute;
    top: 12px;
    left: 12px;
    right: 12px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    padding: 6px 12px;
    border-radius: 8px;
    background-color: var(--bg-secondary, rgba(246, 248, 250, 0.85));
    backdrop-filter: blur(8px);
    border: 1px solid var(--border-primary, rgba(208, 215, 222, 0.8));
    z-index: 10;
    box-shadow: var(--card-shadow);
  }

  .mode-toggles {
    display: inline-flex;
    background-color: var(--bg-tertiary, #eaeef2);
    border-radius: 6px;
    padding: 2px;
  }

  .toggle-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    border: none;
    background: transparent;
    padding: 4px 10px;
    font-size: 12px;
    font-weight: 500;
    color: var(--text-secondary, #656d76);
    border-radius: 4px;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .toggle-btn.active {
    background-color: var(--bg-primary, #ffffff);
    color: var(--accent, #0969da);
    box-shadow: var(--card-shadow);
  }

  .depth-selector {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary, #656d76);
  }

  .depth-select {
    border: 1px solid var(--border-primary, #d0d7de);
    background-color: var(--bg-primary, #ffffff);
    color: var(--text-primary, #1f2328);
    font-size: 11px;
    border-radius: 4px;
    padding: 2px 6px;
    cursor: pointer;
  }

  .toggle-ghost-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    font-size: 11px;
    font-weight: 500;
    color: var(--text-secondary, #656d76);
    background: transparent;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .toggle-ghost-btn:hover {
    background-color: var(--bg-tertiary, #eaeef2);
  }

  .toggle-ghost-btn.active {
    background-color: var(--bg-primary, #ffffff);
    color: var(--accent, #0969da);
    border-color: var(--accent, #0969da);
  }

  .graph-search-bar {
    position: relative;
    display: flex;
    align-items: center;
  }

  .graph-search-bar :global(.search-icon) {
    position: absolute;
    left: 8px;
    color: var(--text-muted, #8c959f);
  }

  .search-input {
    width: 190px;
    padding: 2px 6px 2px 24px;
    font-size: 11px;
    background-color: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    color: var(--text-primary, #1f2328);
    outline: none;
    transition: width 0.2s ease;
  }

  .search-input:focus {
    width: 240px;
    border-color: var(--accent, #0969da);
  }

  .stats-badge {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-muted, #8c959f);
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .focus-label {
    color: var(--accent, #0969da);
    font-weight: 500;
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dot {
    opacity: 0.5;
  }

  .refresh-btn {
    background: transparent;
    border: none;
    cursor: pointer;
    color: var(--text-secondary, #656d76);
    padding: 4px;
    border-radius: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .refresh-btn:hover {
    background-color: var(--bg-tertiary, #eaeef2);
    color: var(--text-primary, #1f2328);
  }

  .spinning {
    animation: spin 1s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  .graph-legend {
    position: absolute;
    left: 12px;
    bottom: 12px;
    z-index: 10;
    display: flex;
    flex-direction: column;
    max-width: 220px;
    max-height: 45%;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    background-color: var(--bg-secondary);
  }

  .legend-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 8px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-primary);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .legend-item:hover {
    background-color: var(--bg-tertiary);
  }

  .legend-item.off {
    opacity: 0.45;
    text-decoration: line-through;
  }

  .legend-dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }

  .legend-name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .legend-count {
    color: var(--text-muted);
  }

  .graph-canvas-container {
    flex: 1;
    width: 100%;
    height: 100%;
  }
</style>
