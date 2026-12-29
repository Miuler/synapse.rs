<script lang="ts" module>
  /** Rectángulo en unidades del viewBox del diagrama. */
  export interface Box {
    x: number;
    y: number;
    w: number;
    h: number;
  }
</script>

<script lang="ts">
  // Busca en el texto de un diagrama SVG. El resaltado es otro SVG encima con el mismo viewBox: sigue
  // al zoom y al arrastre sin volver a medir, y no toca el del diagrama.
  import { tick, untrack } from 'svelte';
  import { FindBar } from '@shared/ui/find-bar';
  import { searchSvgRanges } from '@shared/lib/text-search';
  import { t } from '@shared/lib/i18n';

  interface Props {
    /** Panel que contiene el diagrama; su primer SVG es el diagrama. */
    pane: HTMLElement;
    /** SVG dibujado: si cambia, se vuelve a buscar. */
    svgContent: string;
    viewBox: string;
    request: number;
    /** Pide dejar a la vista una coincidencia; `lineHeight` es el alto de su texto. */
    onReveal: (box: Box, lineHeight: number) => void;
    onClose: () => void;
  }
  let { pane, svgContent, viewBox, request, onReveal, onClose }: Props = $props();

  interface Match {
    /** Un rectángulo por línea de texto. */
    lines: Box[];
    box: Box;
  }

  let query = $state('');
  let matches = $state.raw<Match[]>([]);
  let index = $state(0);
  let aspect = $state('xMidYMid meet');

  const path = (lines: Box[]) => lines.map(({ x, y, w, h }) => `M${x} ${y}h${w}v${h}h${-w}z`).join('');
  const others = $derived(path(matches.flatMap((m, i) => (i === index ? [] : m.lines))));
  const active = $derived(matches[index] ? path(matches[index].lines) : '');

  /** Rectángulo `r` llevado a las unidades del diagrama (su contorno, si el texto está girado). */
  function toBox(r: { x: number; y: number; width: number; height: number }, m: DOMMatrix): Box {
    const ps = [
      [r.x, r.y],
      [r.x + r.width, r.y],
      [r.x, r.y + r.height],
      [r.x + r.width, r.y + r.height],
    ].map(([x, y]) => new DOMPoint(x, y).matrixTransform(m));
    const x = Math.min(...ps.map((p) => p.x));
    const y = Math.min(...ps.map((p) => p.y));
    return { x, y, w: Math.max(...ps.map((p) => p.x)) - x, h: Math.max(...ps.map((p) => p.y)) - y };
  }

  /** Un rectángulo por línea de la coincidencia; ninguno si el texto no se ve. */
  function linesOf(range: Range, toUnits: DOMMatrix): Box[] {
    const text = range.startContainer.parentElement?.closest<SVGTextElement>('text');
    if (!text) return [...range.getClientRects()].filter((r) => r.width && r.height).map((r) => toBox(r, toUnits));
    // Etiqueta SVG: WebKit sitúa mal un Range que abarca parte del texto, así que se mide por caracteres
    const ctm = text.getScreenCTM();
    const whole = text.getBoundingClientRect();
    if (!ctm || !whole.width || !whole.height) return [];
    const length = text.textContent?.length ?? 0;
    // Con espacios colapsados las posiciones no coinciden: se marca la etiqueta entera
    if (text.getNumberOfChars() !== length) return [toBox(whole, toUnits)];
    const before = document.createRange();
    before.setStart(text, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const start = before.toString().length;
    const end = Math.min(length, start + range.toString().length);
    const rows: DOMRect[] = [];
    for (let i = start; i < end; i++) {
      const c = text.getExtentOfChar(i);
      if (!c.width || !c.height) continue;
      const row = rows.at(-1);
      if (row && Math.abs(row.y - c.y) < c.height / 2) {
        const right = Math.max(row.right, c.x + c.width);
        row.x = Math.min(row.x, c.x);
        row.width = right - row.x;
      } else rows.push(new DOMRect(c.x, c.y, c.width, c.height));
    }
    const m = toUnits.multiply(ctm);
    return rows.map((r) => toBox(r, m));
  }

  function measure(): Match[] {
    const svg = svgContent ? pane.querySelector<SVGSVGElement>('.svg-container svg') : null;
    const toUnits = svg?.getScreenCTM()?.inverse();
    if (!svg || !toUnits) return [];
    aspect = svg.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet';
    const found: Match[] = [];
    for (const range of searchSvgRanges(svg, query)) {
      const lines = linesOf(range, toUnits);
      if (!lines.length) continue;
      const x = Math.min(...lines.map((l) => l.x));
      const y = Math.min(...lines.map((l) => l.y));
      const w = Math.max(...lines.map((l) => l.x + l.w)) - x;
      const h = Math.max(...lines.map((l) => l.y + l.h)) - y;
      found.push({ lines, box: { x, y, w, h } });
    }
    // El orden del SVG no es el de lectura (Mermaid dibuja antes las flechas que los nodos)
    return found.sort((p, q) => p.box.y - q.box.y || p.box.x - q.box.x);
  }

  function show(i: number) {
    index = i;
    const m = matches[i];
    if (m) onReveal(m.box, m.lines[0].h);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  function run() {
    clearTimeout(timer);
    timer = undefined;
    matches = measure();
    show(0);
    // Con el diagrama alejado el webview redondea a píxeles enteros: ya acercado, se mide bien
    tick().then(() => {
      if (!timer) matches = measure();
    });
  }

  function step(by: number) {
    if (timer) run();
    else if (matches.length) show((index + by + matches.length) % matches.length);
  }

  $effect(() => {
    void query;
    untrack(() => {
      clearTimeout(timer);
      timer = setTimeout(run, 120);
    });
    return () => clearTimeout(timer);
  });

  // Diagrama redibujado: se busca otra vez sin mover la vista
  $effect(() => {
    void svgContent;
    let current = true;
    tick().then(() => {
      if (!current || timer) return;
      matches = measure();
      index = Math.min(index, Math.max(0, matches.length - 1));
    });
    return () => {
      current = false;
    };
  });
</script>

{#if matches.length && viewBox}
  <svg class="find-marks" {viewBox} preserveAspectRatio={aspect} aria-hidden="true">
    <path class="match" d={others} />
    <path class="match active" d={active} />
  </svg>
{/if}

<!-- El panel mueve el diagrama con el mouse y la rueda: aquí no -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="diagram-find" onpointerdown={(e) => e.stopPropagation()} onwheel={(e) => e.stopPropagation()}>
  <FindBar bind:query count={matches.length} {index} {request} placeholder={t('find.diagram')} onStep={step} {onClose} />
</div>

<style>
  .find-marks {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .match {
    fill: rgba(255, 223, 93, 0.45); /* fijo: resaltado de búsqueda, no depende del tema */
  }
  .match.active {
    fill: rgba(255, 150, 50, 0.5); /* fijo: resaltado de búsqueda, no depende del tema */
    stroke: #ff9632; /* fijo: resaltado de búsqueda, no depende del tema */
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }
  .diagram-find {
    position: absolute;
    top: 8px;
    right: 8px;
    width: min(340px, calc(100% - 16px));
    border: 1px solid var(--border-primary);
    border-bottom: none;
    border-radius: 6px;
    overflow: hidden;
    box-shadow: var(--card-shadow-hover);
    cursor: default;
    z-index: 11;
  }
</style>
