<script lang="ts">
  import { onMount } from 'svelte';
  import {
    vaultRepository,
    type GitFileRevisionResult,
  } from '@shared/repositories';
  import { diffSides, loadSide } from '../lib/diff-sides';
  import { renderSideToImage } from '../lib/render-to-image';
  import { appSettings } from '@entities/settings';
  import {
    isImageFile,
    isPdfFile,
    isDrawingFile,
    isDiagramFile,
    isD2File,
    isPlantUmlFile,
    isDbmlFile,
  } from '@entities/file-type';
  import { ImageViewer } from '@features/image-viewer';
  import { PdfViewer } from '@features/pdf-viewer';
  import { ExcalidrawViewer } from '@features/excalidraw-editor';
  import { MermaidViewer } from '@features/mermaid-editor';
  import { D2Viewer } from '@features/d2-editor';
  import { PlantUmlViewer } from '@features/plantuml-editor';
  import { DbmlViewer } from '@features/dbml-editor';
  import { MermanViewer } from '@features/merman-editor';
  import { AlertCircle, HardDrive, GitCommit, Split, Eye, Pencil } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';

  interface Props {
    filePath: string;
    isStaged?: boolean;
    baseRevision?: string;
    /** Compara `filePath` con este otro archivo de la bóveda (panel izquierdo) en lugar de con Git. */
    compareWith?: string;
    /** Parche de un commit: el archivo en ese commit contra su commit padre. */
    commitRevision?: string;
    fromRevision?: string;
    /** Muestra cada lado convertido en imagen (tipos distintos o draw.io). */
    renderToImage?: boolean;
  }

  let { filePath, isStaged = false, baseRevision, compareWith, commitRevision, fromRevision, renderToImage = false }: Props = $props();
  // Como en todo Synapse: izquierda = «antes» (Git, revisión anterior), derecha = «después» (disco, versión nueva)
  const sides = $derived(diffSides({ filePath, isStaged, baseRevision, compareWith, commitRevision, fromRevision }));
  /** Solo se puede editar el panel derecho («después») cuando es el archivo en disco. */
  const afterIsDisk = $derived(sides.after.kind === 'disk');

  let loading = $state(true);
  let error = $state<string | null>(null);
  let gitRevision = $state<GitFileRevisionResult | null>(null);
  let localContent = $state<string>('');
  let localDataUrl = $state<string | null>(null);

  // Por defecto el archivo local inicia en modo lectura (read-only)
  let isLocalEditable = $state(false);

  let splitRatio = $state(50);
  let isResizing = $state(false);
  let containerRef = $state<HTMLDivElement | null>(null);

  let saveTimeout: ReturnType<typeof setTimeout> | null = null;
  let isSavingLocal = $state(false);
  const fileName = $derived(filePath.split('/').pop() || filePath);

  function persistLocalChanges(newContent: string) {
    localContent = newContent;
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(async () => {
      try {
        isSavingLocal = true;
        await vaultRepository.saveNote({
          relativePath: filePath,
          title: fileName,
          content: newContent,
          encoding: 'UTF-8',
        });
      } catch (err) {
        console.error('Error al guardar cambios locales desde visual diff:', err);
      } finally {
        isSavingLocal = false;
      }
    }, 600);
  }
  const isDrawing = $derived(!renderToImage && isDrawingFile(filePath));
  const isDiagram = $derived(!renderToImage && isDiagramFile(filePath));
  const isPdf = $derived(!renderToImage && isPdfFile(filePath));
  const isImage = $derived(renderToImage || (isImageFile(filePath) && !isDrawing));

  async function loadData() {
    loading = true;
    error = null;
    try {
      if (renderToImage) {
        const [before, after] = await Promise.all([renderSideToImage(sides.before), renderSideToImage(sides.after)]);
        gitRevision = { path: sides.before.path, revision: '', content: null, data_url: before, is_binary: true, exists: before !== null };
        localContent = '';
        localDataUrl = after;
        return;
      }
      const binary = isImage || isPdf;
      const [before, after] = await Promise.all([loadSide(sides.before, binary), loadSide(sides.after, binary)]);
      gitRevision = {
        path: sides.before.path,
        revision: sides.before.kind === 'rev' ? sides.before.rev : '',
        content: before.content,
        data_url: before.dataUrl,
        is_binary: binary,
        exists: before.exists,
      };
      localContent = after.content ?? '';
      localDataUrl = after.dataUrl;
    } catch (err: unknown) {
      console.error('Error cargando diff visual:', err);
      error = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const _p = filePath;
    const _s = isStaged;
    const _r = baseRevision;
    const _c = compareWith;
    const _k = commitRevision;
    const _f = fromRevision;
    const _i = renderToImage;
    loadData();
  });

  function handleResizeStart(e: MouseEvent | PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    isResizing = true;
    document.body.classList.add('is-resizing-col');

    const handlePointerMove = (ev: MouseEvent | PointerEvent) => {
      if (!containerRef) return;
      const rect = containerRef.getBoundingClientRect();
      const relativeX = ev.clientX - rect.left;
      const percentage = (relativeX / rect.width) * 100;
      splitRatio = Math.max(15, Math.min(85, percentage));
    };

    const handlePointerUp = () => {
      isResizing = false;
      document.body.classList.remove('is-resizing-col');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }
</script>

<div class="visual-diff-root" bind:this={containerRef}>
  {#if loading}
    <div class="state-container">
      <div class="spinner"></div>
      <p>{t('diffViewer.visual.loading', { suffix: compareWith ? '' : t('diffViewer.visual.loadingDiskVsGit') })}</p>
    </div>
  {:else if error}
    <div class="state-container error">
      <AlertCircle size={32} class="error-icon" />
      <h3>{t('diffViewer.visual.errorTitle')}</h3>
      <p>{error}</p>
    </div>
  {:else}
    <!-- PANEL DERECHO («después»): DISCO DURO (WORKING TREE) o la versión nueva. Va primero en el
         código y `order` lo coloca a la derecha -->
    <div class="pane right-pane after-pane" style="width: {100 - splitRatio}%; order: 3">
      <div class="pane-header">
        <div class="pane-tag local">
          <HardDrive size={13} />
          <span>{sides.afterLabel}{#if afterIsDisk && !compareWith && (isDrawing || isDiagram)}{isLocalEditable ? t('diffViewer.visual.editableTag') : t('diffViewer.visual.readOnlyTag')}{/if}</span>
        </div>
        <div class="pane-header-right">
          {#if afterIsDisk && (isDrawing || isDiagram)}
            <div class="mode-toggle-group" role="group" aria-label={t('diffViewer.visual.editModeGroupAria')}>
              <button
                type="button"
                class="mode-toggle-btn"
                class:active={!isLocalEditable}
                onclick={() => (isLocalEditable = false)}
                title={t('diffViewer.visual.readingTitle')}
              >
                <Eye size={12} />
                <span>{t('diffViewer.visual.readingLabel')}</span>
              </button>
              <button
                type="button"
                class="mode-toggle-btn"
                class:active={isLocalEditable}
                onclick={() => (isLocalEditable = true)}
                title={t('diffViewer.visual.writingTitle')}
              >
                <Pencil size={12} />
                <span>{t('diffViewer.visual.writingLabel')}</span>
              </button>
            </div>
          {/if}
          {#if isSavingLocal}
            <span class="saving-indicator">{t('diffViewer.visual.saving')}</span>
          {/if}
          <span class="pane-filename" title={filePath}>{fileName}</span>
        </div>
      </div>

      <div class="pane-content">
        {#if isDrawing}
          <ExcalidrawViewer
            content={localContent}
            filePath={filePath}
            readOnly={!isLocalEditable}
            onChange={(updated) => persistLocalChanges(updated)}
            onSave={(updated) => updated && persistLocalChanges(updated)}
          />
        {:else if isDiagram}
          {#if isD2File(filePath)}
            <D2Viewer
              content={localContent}
              readOnly={!isLocalEditable}
              onChange={(updated) => persistLocalChanges(updated)}
            />
          {:else if isPlantUmlFile(filePath)}
            <PlantUmlViewer
              content={localContent}
              readOnly={!isLocalEditable}
              onChange={(updated) => persistLocalChanges(updated)}
            />
          {:else if isDbmlFile(filePath)}
            <DbmlViewer
              content={localContent}
              readOnly={!isLocalEditable}
              onChange={(updated) => persistLocalChanges(updated)}
            />
          {:else if appSettings.mermaidRenderer === 'mermaidjs'}
            <MermaidViewer
              content={localContent}
              readOnly={!isLocalEditable}
              onChange={(updated) => persistLocalChanges(updated)}
            />
          {:else}
            <MermanViewer
              content={localContent}
              readOnly={!isLocalEditable}
              onChange={(updated) => persistLocalChanges(updated)}
            />
          {/if}
        {:else if isPdf}
          <PdfViewer src={localDataUrl || filePath} />
        {:else if isImage}
          <ImageViewer src={localDataUrl || filePath} alt="Local: {fileName}" />
        {/if}
      </div>
    </div>

    <!-- SEPARADOR / RESIZER -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="resizer"
      style="order: 2"
      class:resizing={isResizing}
      onpointerdown={handleResizeStart}
      role="separator"
      aria-orientation="vertical"
      aria-valuenow={splitRatio}
      tabindex="0"
      title={t('diffViewer.visual.resizerTitle')}
    >
      <div class="resizer-handle">
        <Split size={12} />
      </div>
    </div>

    <!-- PANEL IZQUIERDO («antes»): GIT (HEAD, STAGED O REVISIÓN ANTERIOR) -->
    <div class="pane left-pane before-pane" style="width: {splitRatio}%; order: 1">
      <div class="pane-header">
        <div class="pane-tag git" class:is-revision={Boolean(baseRevision || commitRevision)}>
          <GitCommit size={13} />
          <span>{sides.beforeLabel}</span>
        </div>
        {#if compareWith}
          <span class="pane-rev-info">{t('diffViewer.visual.comparedFile')}</span>
        {:else if !gitRevision?.exists}
          <span class="not-in-git-badge">{t('diffViewer.visual.missingBadge')}</span>
        {/if}
      </div>

      <div class="pane-content">
        {#if !gitRevision?.exists}
          <div class="empty-git-state">
            <p>{t('diffViewer.visual.missingText', { label: sides.beforeLabel })}</p>
          </div>
        {:else if isDrawing}
          <ExcalidrawViewer content={gitRevision.content || ''} filePath={filePath} readOnly={true} />
        {:else if isDiagram}
          {#if isD2File(filePath)}
            <D2Viewer content={gitRevision.content || ''} readOnly={true} />
          {:else if isPlantUmlFile(filePath)}
            <PlantUmlViewer content={gitRevision.content || ''} readOnly={true} />
          {:else if isDbmlFile(filePath)}
            <DbmlViewer content={gitRevision.content || ''} readOnly={true} />
          {:else if appSettings.mermaidRenderer === 'mermaidjs'}
            <MermaidViewer content={gitRevision.content || ''} readOnly={true} />
          {:else}
            <MermanViewer content={gitRevision.content || ''} readOnly={true} />
          {/if}
        {:else if isPdf}
          <PdfViewer src={gitRevision.data_url || ''} />
        {:else if isImage}
          <ImageViewer src={gitRevision.data_url || ''} alt="Git: {fileName}" />
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .visual-diff-root {
    display: flex;
    width: 100%;
    height: 100%;
    position: relative;
    overflow: hidden;
    background-color: var(--bg-primary, #0f1115);
  }

  .state-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    gap: 12px;
    color: var(--text-muted, #8b949e);
  }

  .state-container.error {
    color: var(--danger);
  }

  .spinner {
    width: 24px;
    height: 24px;
    border: 2px solid var(--border-primary, rgba(255, 255, 255, 0.1));
    border-top-color: var(--accent, #38bdf8);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow: hidden;
    position: relative;
  }

  .left-pane {
    border-right: 1px solid var(--border-primary, rgba(255, 255, 255, 0.08));
  }

  .right-pane {
    border-left: 1px solid var(--border-primary, rgba(255, 255, 255, 0.08));
  }

  .pane-header {
    height: 34px;
    min-height: 34px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px;
    background-color: var(--bg-secondary, #161b22);
    border-bottom: 1px solid var(--border-primary, rgba(255, 255, 255, 0.08));
    font-size: 11px;
    user-select: none;
  }

  .pane-tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    padding: 2px 7px;
    border-radius: 4px;
  }

  .pane-tag.local {
    background-color: var(--accent-bg);
    color: var(--accent);
    border: 1px solid var(--accent-border);
  }

  .pane-tag.git {
    background-color: var(--warning-bg);
    color: var(--warning);
    border: 1px solid var(--warning-border);
  }

  .pane-tag.git.is-revision {
    background-color: var(--purple-bg);
    color: var(--purple);
    border: 1px solid var(--purple-border);
  }

  .pane-header-right {
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: 65%;
  }

  .mode-toggle-group {
    display: inline-flex;
    align-items: center;
    background-color: var(--bg-tertiary, #161b22);
    border: 1px solid var(--border-primary, #30363d);
    border-radius: 4px;
    padding: 1px;
    gap: 2px;
  }

  .mode-toggle-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 3px;
    border: none;
    background: transparent;
    color: var(--text-secondary, #8b949e);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
  }

  .mode-toggle-btn:hover {
    color: var(--text-primary, #f0f6fc);
    background-color: var(--hover-bg);
  }

  .mode-toggle-btn.active {
    background-color: var(--accent, #38bdf8);
    color: var(--on-accent);
    font-weight: 600;
  }

  .saving-indicator {
    color: var(--accent, #38bdf8);
    font-size: 10px;
    font-weight: 500;
  }

  .pane-filename,
  .pane-rev-info {
    color: var(--text-secondary, #8b949e);
    font-size: 11px;
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .not-in-git-badge {
    background-color: var(--danger-bg);
    color: var(--danger);
    padding: 1px 6px;
    border-radius: 3px;
    font-size: 10px;
    font-weight: 500;
  }

  .pane-content {
    flex: 1;
    height: calc(100% - 34px);
    overflow: hidden;
    position: relative;
    background-color: var(--bg-primary, #0f1115);
  }

  .empty-git-state {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    padding: 24px;
    text-align: center;
    color: var(--text-muted, #8b949e);
    font-size: 13px;
  }

  .resizer {
    width: 6px;
    margin: 0 -3px;
    cursor: col-resize;
    z-index: 20;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.15s ease;
  }

  .resizer:hover,
  .resizer.resizing {
    background-color: var(--accent, #38bdf8);
  }

  .resizer-handle {
    opacity: 0;
    pointer-events: none;
    background-color: var(--accent, #38bdf8);
    color: var(--on-accent);
    border-radius: 3px;
    padding: 4px 1px;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: opacity 0.15s;
  }

  .resizer:hover .resizer-handle,
  .resizer.resizing .resizer-handle {
    opacity: 1;
  }
</style>
