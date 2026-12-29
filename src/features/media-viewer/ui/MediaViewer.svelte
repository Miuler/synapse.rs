<script lang="ts">
  // Reproductor de vídeo (.mp4, .webm) y audio (.mp3, .wav, .ogg) con los controles del webview.
  // Si el webview no puede reproducir `asset://` (en Linux depende de GStreamer y sus complementos), el
  // archivo se carga en memoria.
  import { onDestroy, untrack } from 'svelte';
  import { ExternalLink, FileMusic, TriangleAlert } from 'lucide-svelte';
  import { vaultRepository } from '@shared/repositories';
  import { systemApi } from '@shared/api';
  import { isVideoFile } from '@entities/file-type';
  import { t } from '@shared/lib/i18n';

  interface Props {
    /** Ruta relativa a la bóveda */
    path: string;
    /** Cambia cuando el archivo cambió en disco: se vuelve a leer desde el mismo punto */
    reloadKey?: number;
  }
  let { path, reloadKey = 0 }: Props = $props();

  /** Más que esto no se carga en memoria. */
  const MAX_IN_MEMORY = 512 * 1024 * 1024;
  const MIME: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
  };

  const isVideo = $derived(isVideoFile(path));
  let media = $state<HTMLMediaElement | null>(null);
  let ready = $state(false);
  let error = $state<string | null>(null);
  let source: 'asset' | 'memory' | null = null;
  let blobUrl = '';
  let shownPath = '';
  let generation = 0;
  /** Por dónde iba, para seguir ahí al recargar el mismo archivo. */
  let resume: { time: number; playing: boolean } | null = null;

  function releaseBlob() {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = '';
  }

  function play(url: string, from: 'asset' | 'memory') {
    if (!media) return;
    source = from;
    media.src = url;
    media.load();
  }

  function fail(message: string) {
    error = message;
    ready = false;
  }

  async function loadInMemory(file: string, gen: number) {
    try {
      const size = (await vaultRepository.getNoteMeta(file))?.stat?.size ?? 0;
      if (gen !== generation) return;
      if (size > MAX_IN_MEMORY) return fail(t('mediaViewer.errorTooBig'));
      const data = await vaultRepository.readBinary(file);
      if (gen !== generation) return;
      if (!data.byteLength) return fail(t('mediaViewer.errorPlay'));
      releaseBlob();
      blobUrl = URL.createObjectURL(new Blob([data], { type: MIME[file.toLowerCase().split('.').pop() ?? ''] }));
      play(blobUrl, 'memory');
    } catch (e) {
      if (gen !== generation) return;
      console.error('[MediaViewer] No se pudo leer el archivo.', { path: file, error: e });
      fail(t('mediaViewer.errorRead'));
    }
  }

  async function load(file: string, version: number) {
    const gen = ++generation;
    resume = media && ready && file === shownPath ? { time: media.currentTime, playing: !media.paused } : null;
    shownPath = file;
    ready = false;
    error = null;
    const absPath = await vaultRepository.resolveAssetFilePath(file).catch(() => null);
    if (gen !== generation) return;
    if (!absPath) return loadInMemory(file, gen);
    const url = vaultRepository.resolveAssetUrl(absPath);
    // El webview guarda en caché cada URL: la versión hace que se relea al cambiar en disco
    play(`${url}${url.includes('?') ? '&' : '?'}v=${version}`, 'asset');
  }

  const mountedAt = Date.now();
  $effect(() => {
    const [file, version] = [path, reloadKey || mountedAt];
    // `load` mira si ya estaba listo: seguirlo aquí lo recargaría sin fin
    if (media) untrack(() => void load(file, version));
  });

  function onLoaded() {
    if (!media) return;
    ready = true;
    error = null;
    if (!resume) return;
    media.currentTime = Math.min(resume.time, Number.isFinite(media.duration) ? media.duration : resume.time);
    if (resume.playing) void media.play().catch(() => {});
    resume = null;
  }

  function onError() {
    if (source === 'asset') void loadInMemory(path, generation);
    else if (source === 'memory') fail(t('mediaViewer.errorPlay'));
  }

  function openExternal() {
    systemApi.openFileWithDefaultApp(path).catch((e) => console.warn('No se pudo abrir con la aplicación del sistema:', e));
  }

  // `media` ya es null al desmontar: se guarda para detener el sonido al cerrar la pestaña
  let element: HTMLMediaElement | null = null;
  $effect(() => {
    if (media) element = media;
  });
  onDestroy(() => {
    generation++;
    source = null;
    element?.pause();
    element?.removeAttribute('src');
    element?.load();
    releaseBlob();
  });
</script>

<div class="media-viewer" data-path={path} data-state={error ? 'error' : ready ? 'ready' : 'loading'}>
  <div class="media-toolbar">
    <span class="media-status">{!ready && !error ? t('mediaViewer.loading') : ''}</span>
    <button type="button" class="toolbar-btn" title={t('mediaViewer.openExternalTitle')} onclick={openExternal}>
      <ExternalLink size={14} /> {t('docxViewer.openExternal')}
    </button>
  </div>
  <div class="media-stage">
    {#if isVideo}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video class:hidden={!!error} controls preload="metadata" bind:this={media} onloadedmetadata={onLoaded} onerror={onError}></video>
    {:else}
      <div class="audio-card" class:hidden={!!error}>
        <FileMusic size={48} strokeWidth={1.4} />
        <p>{path.split(/[\\/]/).pop()}</p>
        <audio controls preload="metadata" bind:this={media} onloadedmetadata={onLoaded} onerror={onError}></audio>
      </div>
    {/if}
    {#if error}
      <div class="media-error" role="alert">
        <TriangleAlert size={36} strokeWidth={1.7} />
        <p class="error-title">{error}</p>
        <p class="error-path">{path}</p>
      </div>
    {/if}
  </div>
</div>

<style>
  .media-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .media-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    min-height: 30px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    font-size: 12px;
  }
  .media-status {
    flex: 1;
    color: var(--text-secondary);
  }
  .toolbar-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .toolbar-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }
  .media-stage {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  video {
    max-width: 100%;
    max-height: 100%;
    background: #000;
  }
  .audio-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: min(480px, 100%);
    color: var(--text-secondary);
  }
  .audio-card audio {
    width: 100%;
  }
  .hidden {
    display: none;
  }
  p {
    margin: 0;
    text-align: center;
    word-break: break-word;
  }
  .media-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    max-width: 520px;
    color: var(--text-secondary);
  }
  .error-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }
  .error-path {
    font-size: 12px;
    font-family: var(--code-font, monospace);
  }
</style>
