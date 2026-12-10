<script lang="ts">
  import { Toolbar, Separator } from 'bits-ui';
  import { AlertCircle, Minus, Plus, Maximize2, PenTool } from 'lucide-svelte';
  import { isDrawioPngFile } from '@entities/file-type';
  import { vaultRepository } from '@shared/repositories';
  import { LaserCanvas, LaserToggle, laserShortcuts, LASER_CURSOR } from '@shared/ui/laser-pointer';
  import { t } from '@shared/lib/i18n';

  interface Props {
    src: string;
    alt?: string;
    content?: string;
    /** Si el archivo es un `.drawio.png`, muestra un botón para editarlo en draw.io. */
    onEditWithDrawio?: () => void;
    /** Lleva un diagrama de draw.io (detectado por su contenido); sin valor, por la extensión. */
    drawio?: boolean;
    /** Al cambiar, vuelve a leer la imagen del disco conservando el zoom y la posición. */
    reloadKey?: number;
  }

  let { src, alt, content, onEditWithDrawio, drawio, reloadKey }: Props = $props();
  const effectiveAlt = $derived(alt ?? t('imageViewer.defaultAlt'));
  const isDrawioPng = $derived(drawio ?? isDrawioPngFile(src));

  let containerRef = $state<HTMLDivElement | null>(null);
  let imgRef = $state<HTMLImageElement | null>(null);
  let resolvedSrc = $state('');
  /** Cada montaje, y cada `reloadKey`, pide la imagen de nuevo (la versión es la hora de montaje). */
  const mountedAt = Date.now();
  const withCacheBuster = (url: string, version: number) => `${url}${url.includes('?') ? '&' : '?'}v=${version}`;
  /** `src` de la imagen ya mostrada: si se recarga la misma, se conservan zoom y posición. */
  let shownSrc = '';
  let isLoading = $state(true);
  let hasLoaded = $state(false);
  let hasError = $state(false);

  $effect(() => {
    let isCurrent = true;
    const currentSrc = src;
    const version = reloadKey ?? mountedAt;
    if (!currentSrc) {
      resolvedSrc = '';
      isLoading = false;
      hasError = false;
      return;
    }

    if (/^(?:https?:\/\/|data:|blob:)/i.test(currentSrc)) {
      resolvedSrc = currentSrc;
      isLoading = false;
      hasError = false;
      return;
    }

    isLoading = true;
    hasError = false;

    if (vaultRepository.isConnected()) {
      // Protocolo de assets de Tauri: el webview lee el archivo directamente, sin pasar la imagen
      // en base64 por el IPC. La data URL queda como último recurso.
      triedDataUrl = false;
      vaultRepository
        .resolveAssetFilePath(currentSrc)
        .then(async (absPath) => {
          if (!isCurrent) return;
          if (absPath) {
            // El webview guarda en caché la URL del asset: sin esto, al volver a montar el visor tras
            // un cambio en disco seguiría mostrando la imagen vieja
            resolvedSrc = withCacheBuster(vaultRepository.resolveAssetUrl(absPath), version);
            isLoading = false;
            hasError = false;
            return;
          }
          await loadAsDataUrl(currentSrc, () => isCurrent);
        })
        .catch((error) => {
          if (!isCurrent) return;
          console.error('[ImageViewer] Error resolviendo la ruta absoluta de la imagen.', { src: currentSrc, error });
          hasError = true;
          isLoading = false;
        });
    } else {
      resolvedSrc = withCacheBuster(vaultRepository.resolveAssetUrl(currentSrc), version);
      isLoading = false;
    }

    return () => {
      isCurrent = false;
    };
  });

  let naturalWidth = $state(0);
  let naturalHeight = $state(0);

  let zoom = $state(1);
  let fitZoom = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let isDragging = $state(false);
  /** Puntero láser: arrastrar dibuja en vez de mover la imagen (la rueda sigue moviendo y haciendo zoom). */
  let laserMode = $state(false);
  let laser = $state<ReturnType<typeof LaserCanvas> | null>(null);
  let dragStartX = 0;
  let dragStartY = 0;

  let isSvg = $derived(
    src.toLowerCase().includes('.svg') ||
    (alt && alt.toLowerCase().endsWith('.svg')) ||
    src.startsWith('data:image/svg') ||
    (content && content.trim().startsWith('<svg'))
  );

  let maxZoom = $derived(isSvg ? 25 : 10);

  function calculateFitZoom() {
    if (!containerRef || !naturalWidth || !naturalHeight) return 1;
    const padding = 64;
    const availW = Math.max(containerRef.clientWidth - padding, 100);
    const availH = Math.max(containerRef.clientHeight - padding, 100);
    const scaleW = availW / naturalWidth;
    const scaleH = availH / naturalHeight;
    return Math.min(scaleW, scaleH, 1);
  }

  function handleImageLoad(e: Event) {
    const img = e.target as HTMLImageElement;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;

    if (nw > 0 && nw !== undefined && nh > 0 && nh !== undefined) {
      naturalWidth = nw;
      naturalHeight = nh;
    } else {
      // Para SVGs sin dimensiones intrínsecas fijas o sólo con viewBox
      const fallbackW = img.clientWidth || (containerRef ? Math.max(containerRef.clientWidth - 96, 300) : 800);
      const fallbackH = img.clientHeight || (containerRef ? Math.max(containerRef.clientHeight - 96, 300) : 600);
      naturalWidth = fallbackW > 0 ? fallbackW : 800;
      naturalHeight = fallbackH > 0 ? fallbackH : 600;
    }

    fitZoom = calculateFitZoom();
    if (shownSrc !== src) {
      zoom = fitZoom;
      panX = 0;
      panY = 0;
    }
    shownSrc = src;
    hasLoaded = true;
    hasError = false;
    isLoading = false;
  }

  // Si el protocolo de assets no pudo servir la imagen, se reintenta una vez como data URL
  let triedDataUrl = false;

  async function loadAsDataUrl(source: string, isCurrent: () => boolean) {
    triedDataUrl = true;
    const dataUrl = await vaultRepository.readAssetDataUrl(source).catch(() => null);
    if (!isCurrent()) return;
    if (dataUrl) {
      resolvedSrc = dataUrl;
      hasError = false;
    } else {
      console.error('[ImageViewer] No se pudo cargar la imagen.', { src: source });
      hasError = true;
    }
    isLoading = false;
  }

  function handleImageError(event: Event) {
    if (!triedDataUrl && vaultRepository.isConnected() && !resolvedSrc.startsWith('data:')) {
      const source = src;
      void loadAsDataUrl(source, () => src === source);
      return;
    }
    const image = event.currentTarget as HTMLImageElement;
    console.error('[ImageViewer] El WebView no pudo decodificar o cargar la imagen.', {
      requestedSrc: src,
      resolvedSrc,
      elementSrc: image.currentSrc || image.src,
      alt,
    });
    hasError = true;
    hasLoaded = false;
    isLoading = false;
  }

  // Reiniciar cuando cambia la imagen resuelta
  $effect(() => {
    if (resolvedSrc && src !== shownSrc) {
      naturalWidth = 0;
      naturalHeight = 0;
      zoom = 1;
      panX = 0;
      panY = 0;
      hasLoaded = false;
    }
  });

  const ZOOM_BUTTON_STEP = 1.1;
  const ZOOM_WHEEL_STEP = 1.05;

  function zoomIn() {
    zoom = Math.min(zoom * ZOOM_BUTTON_STEP, maxZoom);
  }

  function zoomOut() {
    zoom = Math.max(zoom / ZOOM_BUTTON_STEP, 0.05);
  }

  function toggleFitOrActual() {
    if (Math.abs(zoom - fitZoom) < 0.01) {
      zoom = 1;
    } else {
      zoom = fitZoom;
      panX = 0;
      panY = 0;
    }
  }

  function setActualSize() {
    zoom = 1;
    panX = 0;
    panY = 0;
  }

  function fitToWindow() {
    fitZoom = calculateFitZoom();
    zoom = fitZoom;
    panX = 0;
    panY = 0;
  }

  function handleWheel(e: WheelEvent) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (e.deltaY === 0) return;
      const zoomFactor = e.deltaY < 0 ? ZOOM_WHEEL_STEP : 1 / ZOOM_WHEEL_STEP;
      const newZoom = Math.max(0.05, Math.min(zoom * zoomFactor, maxZoom));

      if (containerRef) {
        const rect = containerRef.getBoundingClientRect();
        const mouseX = e.clientX - (rect.left + rect.width / 2);
        const mouseY = e.clientY - (rect.top + rect.height / 2);

        const ratio = newZoom / zoom;
        panX = mouseX - (mouseX - panX) * ratio;
        panY = mouseY - (mouseY - panY) * ratio;
      }

      zoom = newZoom;
    } else if (e.shiftKey) {
      // WebKitGTK entrega Shift + rueda ya girado a `deltaX` (con `deltaY` en 0); otros, en `deltaY`
      panX -= e.deltaX || e.deltaY;
    } else {
      panX -= e.deltaX;
      panY -= e.deltaY;
    }
  }

  /** El arrastre en curso dibuja con el láser (clic izquierdo en modo láser) en vez de mover. */
  let drawing = $state(false);

  // Clic izquierdo: mueve la imagen (o dibuja en modo láser). Clic derecho mantenido: siempre mueve.
  function handlePointerDown(e: PointerEvent) {
    if (e.button > 2) return;
    if (e.button === 1) e.preventDefault(); // sin autodesplazamiento ni pegado del botón del medio
    // La barra de controles está dentro del visor: sus clics no arrastran (la captura los robaría)
    if ((e.target as HTMLElement).closest('.image-controls')) return;
    isDragging = true;
    drawing = laserMode && e.button === 0;
    // Captura: el arrastre sigue aunque el puntero salga del visor (un puntero sintético no se puede capturar)
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* sin captura, el arrastre funciona igual dentro del visor */
    }
    if (drawing) {
      laser?.start(e.clientX, e.clientY);
      return;
    }
    dragStartX = e.clientX - panX;
    dragStartY = e.clientY - panY;
  }

  function handlePointerMove(e: PointerEvent) {
    if (!isDragging) return;
    if (drawing) {
      laser?.move(e.clientX, e.clientY);
    } else {
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
    }
  }

  function handlePointerUp(e: PointerEvent) {
    isDragging = false;
    drawing = false;
    laser?.end();
    const el = e.currentTarget as HTMLElement;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="image-viewer-container"
  bind:this={containerRef}
  onwheel={handleWheel}
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerUp}
  onpointercancel={handlePointerUp}
  oncontextmenu={(e) => e.preventDefault()}
  use:laserShortcuts={{ isActive: () => laserMode, setActive: (v) => (laserMode = v) }}
  role="region"
  aria-label={t('imageViewer.ariaLabel')}
  style="cursor: {isDragging && !drawing ? 'grabbing' : laserMode ? LASER_CURSOR : 'grab'};"
>
  {#if isLoading}
    <div class="image-loading">
      <div class="loading-spinner"></div>
      <p class="loading-text">{t('imageViewer.loading')}</p>
    </div>
  {:else if hasError || !resolvedSrc}
    <div class="image-error">
      <AlertCircle size={36} strokeWidth={1.7} />
      <p class="error-title">{t('imageViewer.errorTitle')}</p>
      <p class="error-path">{effectiveAlt || src}</p>
    </div>
  {:else}
    <div
      class="image-viewport"
      style="transform: translate({panX}px, {panY}px);"
    >
      <img
        bind:this={imgRef}
        src={resolvedSrc}
        alt={effectiveAlt}
        onload={handleImageLoad}
        onerror={handleImageError}
        class:is-svg={isSvg}
        style={naturalWidth > 0
          ? `width: ${Math.round(naturalWidth * zoom)}px; height: ${Math.round(naturalHeight * zoom)}px; opacity: 1;`
          : 'max-width: 90vw; max-height: 80vh; opacity: 0;'}
        draggable="false"
      />
    </div>

    <LaserCanvas bind:this={laser} active={laserMode} />

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <Toolbar.Root
      class="image-controls"
      aria-label={t('imageViewer.controlsAria')}
      onmousedown={(e) => e.stopPropagation()}
    >
      {#if isSvg}
        <span class="format-badge" title={t('imageViewer.svgTitle')}>SVG</span>
        <Separator.Root class="divider" orientation="vertical" />
      {/if}

      <Toolbar.Button class="ctrl-btn" onclick={zoomOut} aria-label={t('imageViewer.zoomOutAria')}>
        <Minus size={16} />
      </Toolbar.Button>
      <Toolbar.Button class="zoom-level-btn" onclick={toggleFitOrActual} aria-label={t('imageViewer.toggleFitAria')}>
        {Math.round(zoom * 100)}%
      </Toolbar.Button>
      <Toolbar.Button class="ctrl-btn" onclick={zoomIn} aria-label={t('imageViewer.zoomInAria')}>
        <Plus size={16} />
      </Toolbar.Button>
      <Separator.Root class="divider" orientation="vertical" />
      <Toolbar.Button class="ctrl-btn text-btn" onclick={setActualSize} aria-label={t('imageViewer.actualSizeAria')}>
        1:1
      </Toolbar.Button>
      <Toolbar.Button class="ctrl-btn" onclick={fitToWindow} aria-label={t('imageViewer.fitWindowAria')}>
        <Maximize2 size={16} />
      </Toolbar.Button>
      <Separator.Root class="divider" orientation="vertical" />
      <LaserToggle bind:active={laserMode} />
      {#if isDrawioPng && onEditWithDrawio}
        <Separator.Root class="divider" orientation="vertical" />
        <Toolbar.Button class="ctrl-btn text-btn drawio-edit-btn" onclick={onEditWithDrawio} aria-label={t('imageViewer.editDrawioAria')}>
          <PenTool size={16} /> {t('imageViewer.openDrawio')}
        </Toolbar.Button>
      {/if}
    </Toolbar.Root>
  {/if}
</div>

<style>
  .image-viewer-container {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background-color: var(--bg-primary, #ffffff);
    background-image:
      linear-gradient(45deg, var(--border-subtle, rgba(0, 0, 0, 0.04)) 25%, transparent 25%),
      linear-gradient(-45deg, var(--border-subtle, rgba(0, 0, 0, 0.04)) 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, var(--border-subtle, rgba(0, 0, 0, 0.04)) 75%),
      linear-gradient(-45deg, transparent 75%, var(--border-subtle, rgba(0, 0, 0, 0.04)) 75%);
    background-size: 20px 20px;
    background-position: 0 0, 0 10px, 10px -10px, -10px 0px;
    user-select: none;
  }

  .image-viewport {
    display: flex;
    align-items: center;
    justify-content: center;
    will-change: transform;
    pointer-events: none;
    transform-origin: center center;
  }

  img {
    display: block;
    max-width: none;
    max-height: none;
    border-radius: 4px;
    box-shadow: var(--popover-shadow);
    pointer-events: none;
    image-rendering: auto;
    transition: opacity 0.15s ease;
  }

  img:not(.is-svg) {
    image-rendering: -webkit-optimize-contrast;
  }

  img.is-svg {
    image-rendering: auto;
  }

  .image-loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    color: var(--text-secondary, #656d76);
    user-select: none;
  }

  .loading-text {
    font-size: 13px;
    margin: 0;
  }

  .loading-spinner {
    width: 28px;
    height: 28px;
    border: 3px solid var(--border-subtle, rgba(0, 0, 0, 0.1));
    border-top-color: var(--accent, #0969da);
    border-radius: 50%;
    animation: img-spin 0.8s linear infinite;
  }

  @keyframes img-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .image-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--text-secondary, #656d76);
    padding: 32px;
    text-align: center;
  }

  .error-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary, #1f2328);
    margin: 0;
  }

  .error-path {
    font-size: 12px;
    color: var(--text-secondary, #656d76);
    font-family: var(--code-font, monospace);
    margin: 0;
    word-break: break-all;
  }

  :global(.image-controls) {
    position: absolute;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    background: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 20px;
    box-shadow: var(--popover-shadow);
    z-index: 10;
  }

  .format-badge {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.05em;
    padding: 2px 6px;
    background: var(--accent-bg, rgba(9, 105, 218, 0.1));
    color: var(--accent, #0969da);
    border-radius: 10px;
    border: 1px solid var(--accent-border, rgba(9, 105, 218, 0.25));
  }

  :global(.ctrl-btn) {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary, #24292f);
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  :global(.ctrl-btn:hover) {
    background-color: var(--bg-hover, rgba(0, 0, 0, 0.08));
  }

  :global(.text-btn) {
    font-size: 11px;
    font-weight: 700;
    font-family: var(--code-font, monospace);
  }

  :global(.zoom-level-btn) {
    border: none;
    background: transparent;
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    min-width: 44px;
    text-align: center;
    color: var(--text-secondary, #57606a);
    font-family: var(--code-font, monospace);
    padding: 2px 6px;
    border-radius: 4px;
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  :global(.zoom-level-btn:hover) {
    background-color: var(--bg-hover, rgba(0, 0, 0, 0.08));
    color: var(--text-primary, #24292f);
  }

  :global(.image-controls .divider) {
    width: 1px;
    height: 16px;
    background-color: var(--border-primary, #d0d7de);
    margin: 0 2px;
  }
</style>
