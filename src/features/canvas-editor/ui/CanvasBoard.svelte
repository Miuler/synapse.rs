<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import {
    Background,
    ConnectionMode,
    Controls,
    MarkerType,
    MiniMap,
    Panel,
    SvelteFlow,
    useSvelteFlow,
    type Connection,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
  } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import { FilePlus, Group, Redo2, StickyNote, Trash2, Undo2 } from 'lucide-svelte';
  import { isTauriEnvironment } from '@shared/api';
  import { t } from '@shared/lib/i18n';
  import { resolveRelativePath, vaultApi, vaultItemStore } from '@entities/vault-item';
  import {
    addEdge,
    addNode,
    cssColor,
    drawableEdges,
    drawableNodes,
    newId,
    nodesInside,
    parseCanvas,
    patchEdge,
    patchNode,
    placeNodes,
    PRESET_COLORS,
    removeItems,
    serializeCanvas,
    type CanvasDoc,
    type CanvasEdge,
    type CanvasNode,
    type Rect,
    type Side,
  } from '../lib/canvas';
  import { setCanvasContext } from '../lib/context';
  import CanvasCard from './CanvasCard.svelte';
  import CanvasEdgeLine from './CanvasEdgeLine.svelte';
  import CanvasPicker from './CanvasPicker.svelte';

  interface Props {
    /** Un lienzo válido: lo comprueba `CanvasEditor` */
    content: string;
    filePath: string;
    readOnly: boolean;
    onChange: (content: string) => void;
    onNavigate?: (target: string, options?: { newTab?: boolean }) => void;
    readFile: (path: string) => Promise<string | null>;
  }
  let { content, filePath, readOnly, onChange, onNavigate, readFile }: Props = $props();

  const nodeTypes: NodeTypes = { card: CanvasCard };
  const edgeTypes: EdgeTypes = { line: CanvasEdgeLine };
  /** Conexión sin color: se distingue sobre fondo claro y oscuro */
  const EDGE_COLOR = '#8b949e';
  const MAX_UNDO = 100;

  const flow = useSvelteFlow();
  let root = $state<HTMLDivElement | null>(null);

  // El documento manda; `nodes` y `edges` son su dibujo, que Svelte Flow mueve mientras se arrastra
  let doc = $state.raw<CanvasDoc>(untrack(() => parseCanvas(content)));
  /** Último texto leído o escrito: el que vuelve por `content` tras un cambio propio no se relee */
  let text = untrack(() => content);
  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);
  let undoStack = $state.raw<CanvasDoc[]>([]);
  let redoStack = $state.raw<CanvasDoc[]>([]);
  let editing = $state<string | null>(null);
  /** El texto que se está escribiendo ya tiene su paso de deshacer */
  let typed = false;
  let picking = $state(false);

  function draw(select?: string) {
    const drawnNodes = drawableNodes(doc);
    const before = new Map(nodes.map((n) => [n.id, n]));
    nodes = drawnNodes.map((node) => ({
      id: node.id,
      type: 'card',
      position: { x: node.x, y: node.y },
      width: node.width,
      height: node.height,
      measured: before.get(node.id)?.measured,
      selected: select ? node.id === select : (before.get(node.id)?.selected ?? false),
      // Los grupos, al fondo; las conexiones, entre los grupos y las tarjetas
      zIndex: node.type === 'group' ? 0 : 2,
      data: { node },
    }));
    const selectedEdges = new Set(edges.filter((e) => e.selected).map((e) => e.id));
    edges = drawableEdges(doc, drawnNodes).map(({ edge, fromSide, toSide }) => {
      const color = cssColor(edge.color) ?? EDGE_COLOR;
      const arrow = { type: MarkerType.ArrowClosed, color, width: 16, height: 16 };
      return {
        id: edge.id,
        type: 'line',
        source: edge.fromNode,
        sourceHandle: fromSide,
        target: edge.toNode,
        targetHandle: toSide,
        markerStart: edge.fromEnd === 'arrow' ? arrow : undefined,
        markerEnd: edge.toEnd === 'none' ? undefined : arrow,
        selected: !select && selectedEdges.has(edge.id),
        zIndex: 1,
        data: { edge, color },
      };
    });
  }
  untrack(() => draw());

  // El archivo cambió en disco o en otra pestaña
  $effect.pre(() => {
    if (content === text) return;
    text = content;
    untrack(() => {
      doc = parseCanvas(content);
      undoStack = redoStack = [];
      editing = null;
      draw();
    });
  });

  function show(next: CanvasDoc, select?: string) {
    doc = next;
    text = serializeCanvas(doc, text);
    draw(select);
    onChange(text);
  }

  /** Aplica un cambio del usuario. Los que no cambian nada no tocan el archivo. */
  function commit(next: CanvasDoc, { select, undoable = true }: { select?: string; undoable?: boolean } = {}) {
    if (next === doc || readOnly) return;
    if (undoable) {
      undoStack = [...undoStack.slice(1 - MAX_UNDO), doc];
      redoStack = [];
    }
    show(next, select);
  }

  function undo() {
    const previous = undoStack.at(-1);
    if (!previous || readOnly) return;
    undoStack = undoStack.slice(0, -1);
    redoStack = [...redoStack, doc];
    edit(null);
    show(previous);
  }

  function redo() {
    const next = redoStack.at(-1);
    if (!next || readOnly) return;
    redoStack = redoStack.slice(0, -1);
    undoStack = [...undoStack, doc];
    edit(null);
    show(next);
  }

  function edit(id: string | null) {
    editing = id;
    typed = false;
  }

  /** Lo escrito de una vez se deshace de una vez. */
  function commitText(next: CanvasDoc) {
    commit(next, { undoable: !typed });
    typed = true;
  }

  // Un solo aviso para todas las tarjetas que muestran archivos
  const versions = new SvelteMap<string, number>();
  onMount(() => {
    if (!isTauriEnvironment()) return;
    const stop = vaultApi.onFilesChanged(({ paths, deleted }) => {
      for (const path of [...paths, ...deleted]) versions.set(path, (versions.get(path) ?? 0) + 1);
    });
    return () => void stop.then((unlisten) => unlisten());
  });

  setCanvasContext({
    get path() {
      return filePath;
    },
    get readOnly() {
      return readOnly;
    },
    get editing() {
      return readOnly ? null : editing;
    },
    edit,
    finishEditing() {
      edit(null);
      root?.focus({ preventScroll: true });
    },
    leaveEditing(id) {
      // Al cambiar de ventana se sigue escribiendo a la vuelta
      if (editing === id && document.hasFocus()) edit(null);
    },
    setText: (id, value) => commitText(patchNode(doc, id, { text: value })),
    setGroupLabel: (id, value) => commitText(patchNode(doc, id, { label: value || undefined })),
    setEdgeLabel: (id, value) => commitText(patchEdge(doc, id, { label: value || undefined })),
    resize: (id, rect) => commit(placeNodes(doc, new Map([[id, rect]]))),
    open(target, newTab, from) {
      const [path, ...anchor] = target.split('#');
      const near = from && path ? resolveRelativePath(path, from) : '';
      const resolved = near && vaultItemStore.has(near) ? [near, ...anchor].join('#') : target;
      onNavigate?.(resolved, newTab ? { newTab: true } : undefined);
    },
    readFile: (path) => readFile(path),
    version: (path) => versions.get(path) ?? 0,
  });

  // Al mover un grupo va con él lo que tiene dentro
  let origin = { x: 0, y: 0 };
  let followers = new Map<string, { x: number; y: number }>();

  function startDrag(dragged: Node[]) {
    if (!dragged.length) return;
    const all = drawableNodes(doc);
    const ids = new Set(dragged.map((n) => n.id));
    const first = all.find((n) => n.id === dragged[0].id);
    if (first) origin = { x: first.x, y: first.y };
    followers = new Map(
      all
        .filter((n) => n.type === 'group' && ids.has(n.id))
        .flatMap((group) => nodesInside(all, group))
        .filter((n) => !ids.has(n.id))
        .map((n) => [n.id, { x: n.x, y: n.y }]),
    );
  }

  function followedPlaces(dragged: Node[]): Map<string, { x: number; y: number }> {
    const dx = dragged[0].position.x - origin.x;
    const dy = dragged[0].position.y - origin.y;
    return new Map([...followers].map(([id, from]) => [id, { x: from.x + dx, y: from.y + dy }]));
  }

  function drag(dragged: Node[]) {
    if (!dragged.length || !followers.size) return;
    const places = followedPlaces(dragged);
    nodes = nodes.map((n) => (places.has(n.id) ? { ...n, position: places.get(n.id)! } : n));
  }

  function stopDrag(dragged: Node[]) {
    if (!dragged.length) return;
    commit(placeNodes(doc, new Map([...followedPlaces(dragged), ...dragged.map((n) => [n.id, n.position] as const)])));
    followers = new Map();
  }

  function connect({ source, target, sourceHandle, targetHandle }: Connection) {
    const edge: CanvasEdge = {
      id: newId(),
      fromNode: source,
      fromSide: sourceHandle as Side,
      toNode: target,
      toSide: targetHandle as Side,
    };
    commit(addEdge(doc, edge));
  }

  const selectedNodes = $derived(nodes.filter((n) => n.selected).map((n) => n.id));
  const selectedEdges = $derived(edges.filter((e) => e.selected).map((e) => e.id));
  const hasSelection = $derived(selectedNodes.length + selectedEdges.length > 0);

  function removeSelection() {
    commit(removeItems(doc, new Set(selectedNodes), new Set(selectedEdges)));
  }

  function paint(color: string | undefined) {
    let next = doc;
    for (const id of selectedNodes) next = patchNode(next, id, { color });
    for (const id of selectedEdges) next = patchEdge(next, id, { color });
    commit(next);
  }

  /** Añade una tarjeta centrada en `at` (en pantalla) o en lo que se ve, sin tapar otra igual. */
  function add(card: Partial<CanvasNode> & { type: string }, size: { width: number; height: number }, at?: { x: number; y: number }) {
    const box = root!.getBoundingClientRect();
    const center = flow.screenToFlowPosition(at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 });
    const rect: Rect = { x: Math.round(center.x - size.width / 2), y: Math.round(center.y - size.height / 2), ...size };
    while (doc.nodes?.some((n) => n?.x === rect.x && n?.y === rect.y)) {
      rect.x += 30;
      rect.y += 30;
    }
    const id = newId();
    commit(addNode(doc, { id, ...card, ...rect } as CanvasNode), { select: id });
    return id;
  }

  const addText = (at?: { x: number; y: number }) => edit(add({ type: 'text', text: '' }, { width: 260, height: 120 }, at));

  /** Un grupo alrededor de lo elegido, o vacío si no hay nada elegido. */
  function addGroup() {
    const inside = drawableNodes(doc).filter((n) => selectedNodes.includes(n.id));
    if (!inside.length) {
      edit(add({ type: 'group', label: t('canvasEditor.group') }, { width: 480, height: 320 }));
      return;
    }
    const margin = 30;
    const x = Math.min(...inside.map((n) => n.x)) - margin;
    const y = Math.min(...inside.map((n) => n.y)) - margin;
    const width = Math.max(...inside.map((n) => n.x + n.width)) + margin - x;
    const height = Math.max(...inside.map((n) => n.y + n.height)) + margin - y;
    const id = newId();
    commit(addNode(doc, { id, type: 'group', x, y, width, height, label: t('canvasEditor.group') }), { select: id });
    edit(id);
  }

  function pick(choice: { file: string } | { url: string }) {
    picking = false;
    if ('file' in choice) add({ type: 'file', file: choice.file }, { width: 400, height: 300 });
    else add({ type: 'link', url: choice.url }, { width: 320, height: 90 });
    root?.focus({ preventScroll: true });
  }

  const isTyping = (target: EventTarget | null) => target instanceof Element && !!target.closest('input, textarea, .canvas-picker');

  // Aquí y no en Svelte Flow, que escucha en toda la ventana: Supr en el explorador borraría tarjetas
  function onKeydown(event: KeyboardEvent) {
    if (readOnly || isTyping(event.target)) return;
    const key = event.key.toLowerCase();
    const ctrl = event.ctrlKey || event.metaKey;
    if ((key === 'delete' || key === 'backspace') && hasSelection) removeSelection();
    else if (ctrl && !event.altKey && key === 'z') event.shiftKey ? redo() : undo();
    else if (ctrl && !event.altKey && key === 'y') redo();
    else if (key === 'enter' && !ctrl && selectedNodes.length + selectedEdges.length === 1) editItem(selectedNodes[0] ?? selectedEdges[0]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  /** Escribe en una tarjeta de texto, el nombre de un grupo o la etiqueta de una conexión. */
  function editItem(id: string) {
    const node = doc.nodes?.find((n) => n?.id === id);
    if (!node || node.type === 'text' || node.type === 'group') edit(id);
  }

  function onDblclick(event: MouseEvent) {
    if (readOnly || isTyping(event.target) || !(event.target instanceof Element)) return;
    if (event.target.classList.contains('svelte-flow__pane')) return addText({ x: event.clientX, y: event.clientY });
    const item = event.target.closest('.svelte-flow__node, .svelte-flow__edge')?.getAttribute('data-id');
    if (item) editItem(item);
  }

  let isDark = $state(document.documentElement.getAttribute('data-theme') === 'dark');
  $effect(() => {
    const observer = new MutationObserver(() => (isDark = document.documentElement.getAttribute('data-theme') === 'dark'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="canvas-board"
  role="application"
  aria-label={t('canvasEditor.ariaLabel')}
  tabindex="-1"
  bind:this={root}
  onkeydown={onKeydown}
  ondblclick={onDblclick}
  onpointerdown={(e) => {
    if (!isTyping(e.target)) root?.focus({ preventScroll: true });
  }}
>
  <SvelteFlow
    bind:nodes
    bind:edges
    {nodeTypes}
    {edgeTypes}
    forceColorMode={isDark ? 'dark' : 'light'}
    fitView
    fitViewOptions={{ maxZoom: 1, padding: 0.1 }}
    minZoom={0.05}
    maxZoom={3}
    zIndexMode="manual"
    connectionMode={ConnectionMode.Loose}
    nodesDraggable={!readOnly}
    nodesConnectable={!readOnly}
    deleteKey={null}
    disableKeyboardA11y
    zoomOnDoubleClick={false}
    isValidConnection={(c) => c.source !== c.target}
    onconnect={connect}
    onnodedragstart={({ nodes: dragged }) => startDrag(dragged)}
    onnodedrag={({ nodes: dragged }) => drag(dragged)}
    onnodedragstop={({ nodes: dragged }) => stopDrag(dragged)}
    onselectiondragstart={(_, dragged) => startDrag(dragged)}
    onselectiondrag={(_, dragged) => drag(dragged)}
    onselectiondragstop={(_, dragged) => stopDrag(dragged)}
  >
    <Background />
    <Controls position="bottom-left" showLock={false} />
    <MiniMap position="bottom-right" pannable zoomable />
    {#if !readOnly}
      <Panel position="top-center">
        <div class="canvas-toolbar" role="toolbar" aria-label={t('canvasEditor.toolbar')}>
          <button type="button" data-canvas-action="text" title={t('canvasEditor.addText')} onclick={() => addText()}>
            <StickyNote size={15} />
          </button>
          <button type="button" data-canvas-action="file" title={t('canvasEditor.addFile')} onclick={() => (picking = true)}>
            <FilePlus size={15} />
          </button>
          <button type="button" data-canvas-action="group" title={t('canvasEditor.addGroup')} onclick={addGroup}>
            <Group size={15} />
          </button>
          <span class="separator"></span>
          <button type="button" data-canvas-action="undo" title={t('canvasEditor.undo')} disabled={!undoStack.length} onclick={undo}>
            <Undo2 size={15} />
          </button>
          <button type="button" data-canvas-action="redo" title={t('canvasEditor.redo')} disabled={!redoStack.length} onclick={redo}>
            <Redo2 size={15} />
          </button>
          {#if hasSelection}
            <span class="separator"></span>
            <button type="button" class="swatch none" data-canvas-color="" title={t('canvasEditor.noColor')} aria-label={t('canvasEditor.noColor')} onclick={() => paint(undefined)}></button>
            {#each Object.entries(PRESET_COLORS) as [preset, color] (preset)}
              <button type="button" class="swatch" data-canvas-color={preset} title={t('canvasEditor.color', { number: preset })} aria-label={t('canvasEditor.color', { number: preset })} style:background={color} onclick={() => paint(preset)}></button>
            {/each}
            <span class="separator"></span>
            <button type="button" data-canvas-action="delete" title={t('canvasEditor.delete')} onclick={removeSelection}>
              <Trash2 size={15} />
            </button>
          {/if}
        </div>
      </Panel>
    {/if}
    {#if !nodes.length}
      <Panel position="center-left" class="canvas-empty">
        {t(readOnly ? 'canvasEditor.emptyReading' : 'canvasEditor.empty')}
      </Panel>
    {/if}
  </SvelteFlow>
  {#if picking && !readOnly}
    <CanvasPicker
      onPick={pick}
      onClose={() => {
        picking = false;
        root?.focus({ preventScroll: true });
      }}
    />
  {/if}
</div>

<style>
  .canvas-board {
    position: relative;
    flex: 1;
    min-height: 0;
    outline: none;
  }
  .canvas-board :global(.svelte-flow) {
    background: var(--bg-primary);
    --xy-controls-button-background-color: var(--bg-primary);
    --xy-controls-button-color: var(--text-primary);
    --xy-controls-button-border-color: var(--border-primary);
    --xy-minimap-background-color: var(--bg-secondary);
  }
  .canvas-board :global(.canvas-empty) {
    left: 0;
    right: 0;
    text-align: center;
    font-size: 13px;
    color: var(--text-secondary);
    pointer-events: none;
  }
  .canvas-toolbar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    background: var(--bg-primary);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  }
  .canvas-toolbar button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }
  .canvas-toolbar button:not(.swatch):hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .canvas-toolbar button:disabled {
    opacity: 0.4;
    pointer-events: none;
  }
  .canvas-toolbar .swatch {
    width: 16px;
    height: 16px;
    border-radius: 50%;
  }
  .canvas-toolbar .swatch.none {
    border: 1px solid var(--text-muted);
  }
  .separator {
    width: 1px;
    height: 16px;
    margin: 0 2px;
    background: var(--border-primary);
  }
</style>
