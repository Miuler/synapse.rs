<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import { keepTextEditorSharp } from '../lib/sharp-text-editor';
  import React from 'react';
  import { createRoot, type Root } from 'react-dom/client';
  import { Excalidraw, getSceneVersion } from '@excalidraw/excalidraw';
  import '@excalidraw/excalidraw/index.css';
  import {
    parseExcalidrawContent,
    serializeExcalidrawMarkdown,
    isExcalidrawMarkdown,
  } from '@shared/obsidian-api';
  import { vaultApi } from '@entities/vault-item';
  import { DEFAULT_APP_CONFIG } from '@entities/file-type';
  import { Sparkles } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';

  interface Props {
    content: string;
    filePath?: string;
    readOnly?: boolean;
    onChange?: (content: string) => void;
    onSave?: (content?: string) => void;
    onSwitchToObsidian?: () => void;
  }

  let { content = '', filePath = '', readOnly = false, onChange, onSave, onSwitchToObsidian }: Props = $props();

  let containerRef = $state<HTMLDivElement | null>(null);
  let root: Root | null = null;
  // Instancia imperativa de ExcalidrawAPI no envuelta en $state reactivo profundo para evitar sobrecostos de proxy
  let excalidrawAPI: any = null;

  const drawingChangeDebounceMs = DEFAULT_APP_CONFIG.editor?.drawing_change_debounce_ms ?? 2500;
  // Tope de edición continua: si no hay pausas, se propaga igualmente pasado este tiempo
  const drawingMaxWaitMs = DEFAULT_APP_CONFIG.editor?.drawing_max_wait_ms ?? 15000;
  let firstPendingChangeAt = 0;

  // Mapeo en memoria de archivos/imágenes resueltas (fileId -> { id, dataURL, mimeType })
  let resolvedFilesMap: Record<string, any> = {};
  const pendingOrLoadedFileIds = new Set<string>();
  let suppressOnChange = false;
  let onChangeDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  // Función para resolver y cargar imágenes vinculadas en el diagrama
  async function resolveEmbeddedImages(raw: string, api?: any) {
    if (!raw) return;
    try {
      const parsedDoc = parseExcalidrawContent(raw);
      const embedded = parsedDoc.embeddedFiles || {};
      const fileIdsToResolve = Object.entries(embedded);

      if (fileIdsToResolve.length === 0) return;

      const newFiles: Record<string, any> = {};
      let hasNewFiles = false;

      // Cargar todas las imágenes incrustadas en paralelo
      const loadPromises = fileIdsToResolve.map(async ([fileId, targetPath]) => {
        if (pendingOrLoadedFileIds.has(fileId) || typeof targetPath !== 'string') return;
        pendingOrLoadedFileIds.add(fileId);

        try {
          // Resolver primero la ruta nativa para streaming directo con el protocolo de assets (zero-copy)
          let assetUrl: string | null = null;
          const absPath = await vaultApi.resolveAssetFilePath(targetPath, filePath);
          if (absPath) {
            assetUrl = vaultApi.resolveAssetUrl(absPath);
          } else {
            assetUrl = await vaultApi.readAssetDataUrl(targetPath, filePath);
          }

          if (assetUrl) {
            let mimeType = 'image/png';
            const cleanTarget = targetPath.toLowerCase().split('?')[0].split('#')[0];
            if (cleanTarget.endsWith('.svg')) mimeType = 'image/svg+xml';
            else if (cleanTarget.endsWith('.jpg') || cleanTarget.endsWith('.jpeg')) mimeType = 'image/jpeg';
            else if (cleanTarget.endsWith('.webp')) mimeType = 'image/webp';
            else if (cleanTarget.endsWith('.gif')) mimeType = 'image/gif';
            else if (cleanTarget.endsWith('.bmp')) mimeType = 'image/bmp';
            else if (assetUrl.startsWith('data:')) {
              const mimeMatch = assetUrl.match(/^data:([^;]+);/);
              if (mimeMatch) mimeType = mimeMatch[1];
            }

            const fileRecord = {
              id: fileId,
              dataURL: assetUrl,
              mimeType,
              created: Date.now(),
            };
            resolvedFilesMap[fileId] = fileRecord;
            newFiles[fileId] = fileRecord;
            hasNewFiles = true;
          }
        } catch (err) {
          console.warn('[ExcalidrawViewer] No se pudo resolver imagen incrustada:', { fileId, targetPath, err });
        }
      });

      await Promise.all(loadPromises);

      if (hasNewFiles) {
        const targetApi = api || excalidrawAPI;
        if (targetApi?.addFiles) {
          // Desactivar temporalmente el listener onChange durante addFiles para evitar bucles de renderizado
          suppressOnChange = true;
          try {
            targetApi.addFiles(Object.values(newFiles));
          } finally {
            setTimeout(() => {
              suppressOnChange = false;
            }, 300);
          }
        }
      }
    } catch (e) {
      console.warn('[ExcalidrawViewer] Error procesando embeddedFiles:', e);
    }
  }

  // Guardar la última cadena de contenido conocida en Excalidraw y rastrear cambios locales
  let lastKnownScene = untrack(() => content);
  let lastReadOnly = untrack(() => readOnly);
  let isLocalChange = false;

  function hasSceneDiverged(newContent: string): boolean {
    if (newContent === lastKnownScene) return false;
    if (!excalidrawAPI) return true;

    try {
      const currentElements = excalidrawAPI.getSceneElements?.() || [];
      const currentNonDeleted = currentElements.filter((el: any) => !el.isDeleted);
      const currentVersion = getSceneVersion(currentElements);

      const parsed = parseExcalidrawContent(newContent);
      const newElements = parsed.scene?.elements || [];
      const newNonDeleted = newElements.filter((el: any) => !el.isDeleted);
      const newVersion = getSceneVersion(newElements);

      // Si tanto la cantidad de elementos visibles como la suma de versiones coinciden, no hubo divergencia real
      if (currentNonDeleted.length === newNonDeleted.length && currentVersion === newVersion) {
        return false;
      }
    } catch {
      // En caso de error de parseo o comparación, confiar en la comparación textual
    }

    return true;
  }

  function parseInitialData(raw: string, isReadOnly: boolean) {
    if (!raw || !raw.trim()) {
      return {
        elements: [],
        appState: {
          viewModeEnabled: isReadOnly,
          activeTool: isReadOnly ? { type: 'hand' } : { type: 'selection' },
        },
        files: {},
      };
    }
    try {
      const parsedDoc = parseExcalidrawContent(raw);
      const scene = parsedDoc.scene;
      const appState = scene.appState ? { ...scene.appState } : {};
      appState.viewModeEnabled = isReadOnly;
      // Si estamos en modo edición (no readOnly), asegurarnos de que la herramienta activa no quede atascada en mano
      if (!isReadOnly && (appState.activeTool?.type === 'hand' || !appState.activeTool)) {
        appState.activeTool = { type: 'selection' };
      }
      return {
        elements: scene.elements || [],
        appState,
        files: {
          ...(scene.files || {}),
          ...resolvedFilesMap,
        },
      };
    } catch (e) {
      console.warn('Error al parsear contenido Excalidraw:', e);
      return {
        elements: [],
        appState: {
          viewModeEnabled: isReadOnly,
          activeTool: isReadOnly ? { type: 'hand' } : { type: 'selection' },
        },
        files: {},
      };
    }
  }

  function serializeSceneData(elements: readonly any[], appState: any, files: any): string {
    const isMd = isExcalidrawMarkdown(content) || content.startsWith('---');
    if (isMd) {
      // Para documentos Obsidian Markdown, no persistir archivos incrustados en files JSON (residen en ## Embedded Files)
      const cleanFiles: Record<string, any> = {};
      if (files) {
        for (const [id, record] of Object.entries(files)) {
          if (!resolvedFilesMap[id]) {
            cleanFiles[id] = record;
          }
        }
      }
      return serializeExcalidrawMarkdown(
        {
          elements: elements ? [...elements] : [],
          appState,
          files: cleanFiles,
        },
        content
      );
    }

    return JSON.stringify(
      {
        type: 'excalidraw',
        version: 2,
        source: 'synapse',
        elements: elements || [],
        appState: {
          theme: appState?.theme,
          viewBackgroundColor: appState?.viewBackgroundColor,
          gridSize: appState?.gridSize,
        },
        files: files || {},
      },
      null,
      2
    );
  }

  export function getCurrentSerializedScene(): string {
    let elements: readonly any[] = [];
    let appState: any = {};
    let files: any = {};

    if (excalidrawAPI) {
      elements = excalidrawAPI.getSceneElements?.() || [];
      appState = excalidrawAPI.getAppState?.() || {};
      files = excalidrawAPI.getFiles?.() || {};
      const sig = sceneSignature(elements, files);
      if (sig === lastSceneSignature && lastKnownScene) {
        return lastKnownScene;
      }
      const serialized = serializeSceneData(elements, appState, files);
      lastSceneSignature = sig;
      lastKnownScene = serialized;
      isLocalChange = true;
      return serialized;
    } else {
      const parsed = parseInitialData(content, readOnly);
      elements = parsed.elements;
      appState = parsed.appState;
      files = parsed.files;
    }

    return serializeSceneData(elements, appState, files);
  }

  export function saveCurrentScene(): string {
    const serialized = getCurrentSerializedScene();
    lastKnownScene = serialized;
    isLocalChange = true;
    if (onChange) {
      onChange(serialized);
    }
    if (onSave) {
      onSave(serialized);
    }
    return serialized;
  }

  function triggerSave() {
    if (readOnly) return;
    saveCurrentScene();
  }

  const UI_OPTIONS = {
    canvasActions: {
      loadScene: false,
      saveToActiveFile: false,
      saveAsImage: false,
      export: {
        saveFileToDisk: false,
      },
    },
  };

  let cachedInitialData: any = null;

  function handleExcalidrawAPI(api: any) {
    excalidrawAPI = api;
    if (cachedInitialData?.files && Object.keys(cachedInitialData.files).length > 0) {
      api.addFiles?.(Object.values(cachedInitialData.files));
    }
    // Resolver y cargar imágenes vinculadas del vault (## Embedded Files)
    resolveEmbeddedImages(content, api);
    if (!readOnly && api?.setActiveTool) {
      api.setActiveTool({ type: 'selection' });
    }
  }

  // Firma barata de la escena (id + versión de cada elemento): evita serializar/comprimir cuando solo
  // cambian scroll, zoom, selección o puntero, que Excalidraw notifica en cada movimiento
  let lastSceneSignature = '';
  function sceneSignature(elements: readonly any[], files: any): string {
    let sig = `${elements?.length ?? 0}|${Object.keys(files || {}).length}`;
    for (const el of elements || []) sig += `|${el.id}:${el.version}:${el.versionNonce}`;
    return sig;
  }

  function handleExcalidrawOnChange(elements: readonly any[], appState: any, files: any) {
    if (readOnly || suppressOnChange) return;

    const signature = sceneSignature(elements, files);
    if (signature === lastSceneSignature) return;

    // Si el usuario está redactando texto o interactuando activamente con el lienzo (arrastre,
    // redimensionado, selección o trazo), no ejecutar serializaciones ni compresión LZ en el hilo principal
    const isInteracting = Boolean(
      appState?.editingTextElement ||
        appState?.draggingElement ||
        appState?.resizingElement ||
        appState?.selectionElement ||
        appState?.editingLinearElement ||
        appState?.multiElement
    );
    if (isInteracting) {
      return;
    }

    if (onChangeDebounceTimer) clearTimeout(onChangeDebounceTimer);
    if (!firstPendingChangeAt) firstPendingChangeAt = Date.now();
    const remainingToMaxWait = Math.max(0, drawingMaxWaitMs - (Date.now() - firstPendingChangeAt));
    onChangeDebounceTimer = setTimeout(() => {
      firstPendingChangeAt = 0;
      if (readOnly || suppressOnChange) return;
      const currentAppState = excalidrawAPI?.getAppState?.() || appState;
      if (
        currentAppState?.editingTextElement ||
        currentAppState?.draggingElement ||
        currentAppState?.resizingElement ||
        currentAppState?.selectionElement ||
        currentAppState?.editingLinearElement ||
        currentAppState?.multiElement
      ) {
        return;
      }

      lastSceneSignature = signature;
      const serialized = serializeSceneData(elements, currentAppState, files);
      if (serialized !== lastKnownScene) {
        lastKnownScene = serialized;
        isLocalChange = true;
        if (onChange) onChange(serialized);
      }
    }, Math.min(drawingChangeDebounceMs, remainingToMaxWait));
  }

  function renderReactApp(data: string, isReadOnly: boolean, recomputeInitialData = false) {
    if (!containerRef) return;
    if (!root) {
      root = createRoot(containerRef);
    }

    if (!cachedInitialData || recomputeInitialData) {
      cachedInitialData = parseInitialData(data, isReadOnly);
    }

    const reactElement = React.createElement(Excalidraw, {
      initialData: cachedInitialData,
      excalidrawAPI: handleExcalidrawAPI,
      viewModeEnabled: isReadOnly,
      handleKeyboardGlobally: false,
      UIOptions: UI_OPTIONS,
      onChange: handleExcalidrawOnChange,
    });

    root.render(reactElement);
  }

  // Al perder el foco la ventana se propaga ya el cambio pendiente, sin esperar al debounce
  function flushPendingChange() {
    if (!onChangeDebounceTimer || readOnly || !excalidrawAPI) return;
    clearTimeout(onChangeDebounceTimer);
    onChangeDebounceTimer = null;
    firstPendingChangeAt = 0;
    const serialized = getCurrentSerializedScene();
    if (serialized !== lastKnownScene) {
      lastKnownScene = serialized;
      isLocalChange = true;
      if (onChange) onChange(serialized);
    }
  }

  let stopSharpText: (() => void) | null = null;

  onMount(() => {
    window.addEventListener('blur', flushPendingChange);
    lastKnownScene = content;
    lastReadOnly = readOnly;
    renderReactApp(content, readOnly, true);
    if (containerRef) stopSharpText = keepTextEditorSharp(containerRef);
  });

  onDestroy(() => {
    stopSharpText?.();
    window.removeEventListener('blur', flushPendingChange);
    if (onChangeDebounceTimer) {
      clearTimeout(onChangeDebounceTimer);
      onChangeDebounceTimer = null;
    }
    if (!readOnly && excalidrawAPI) {
      try {
        const serialized = getCurrentSerializedScene();
        if (serialized !== lastKnownScene) {
          lastKnownScene = serialized;
          if (onChange) onChange(serialized);
          if (onSave) onSave(serialized);
        }
      } catch (err) {
        console.warn('Error al vaciar Excalidraw al destruir:', err);
      }
    }
    if (root) {
      root.unmount();
      root = null;
    }
    excalidrawAPI = null;
  });

  $effect(() => {
    const c = content;
    const r = readOnly;

    const readOnlyChanged = r !== lastReadOnly;
    // Si fue originado localmente por el propio visor de Excalidraw, no recargar
    let contentChanged = false;
    if (isLocalChange) {
      isLocalChange = false;
      lastKnownScene = c;
    } else if (c !== lastKnownScene) {
      contentChanged = hasSceneDiverged(c);
    }

    if (!root || !containerRef) return;

    if (readOnlyChanged) {
      lastReadOnly = r;
      // Actualizar siempre la prop React viewModeEnabled en <Excalidraw> mediante root.render
      // para evitar que syncActionResult (ej. al pulsar Escape) lea un this.props.viewModeEnabled obsoleto
      renderReactApp(c, r, false);
      if (excalidrawAPI) {
        excalidrawAPI.updateScene({
          appState: {
            viewModeEnabled: r,
            ...(r ? { activeTool: { type: 'hand' } } : {}),
          },
        });
        if (!r && excalidrawAPI.setActiveTool) {
          excalidrawAPI.setActiveTool({ type: 'selection' });
        }
      }
    }

    // Solo si el contenido cambió externamente y divergió de la escena viva
    if (contentChanged) {
      lastKnownScene = c;
      if (excalidrawAPI) {
        // Si el usuario está escribiendo o interactuando activamente con el lienzo,
        // no sobreescribir la escena viva para no interrumpir el input ni congelar la escritura
        const currentAppState = excalidrawAPI.getAppState?.() || {};
        if (currentAppState.editingTextElement) {
          return;
        }

        const parsed = parseInitialData(c, r);
        cachedInitialData = parsed;
        excalidrawAPI.updateScene({
          elements: parsed.elements,
          appState: {
            ...parsed.appState,
            // Conservar la herramienta activa actual si no estamos en solo lectura (evita volver a 'hand')
            ...(!r && currentAppState.activeTool && currentAppState.activeTool.type !== 'hand'
              ? { activeTool: currentAppState.activeTool }
              : {}),
            viewModeEnabled: r,
          },
          commitToHistory: false,
        });
        if (!r && excalidrawAPI.setActiveTool && (!currentAppState.activeTool || currentAppState.activeTool.type === 'hand')) {
          excalidrawAPI.setActiveTool({ type: 'selection' });
        }
        if (parsed.files && Object.keys(parsed.files).length > 0) {
          excalidrawAPI.addFiles?.(Object.values(parsed.files));
        }
        resolveEmbeddedImages(c, excalidrawAPI);
      } else {
        renderReactApp(c, r, true);
      }
    }
  });

  function handleContainerFocusOut(e: FocusEvent) {
    if (readOnly) return;
    const currentTarget = e.currentTarget as HTMLElement;
    const relatedTarget = e.relatedTarget as HTMLElement | null;
    if (relatedTarget && !currentTarget.contains(relatedTarget)) {
      triggerSave();
      return;
    }
    if (!relatedTarget) {
      requestAnimationFrame(() => {
        if (readOnly || !containerRef) return;
        const activeEl = document.activeElement as HTMLElement | null;
        if (activeEl && activeEl !== document.body && !containerRef.contains(activeEl)) {
          triggerSave();
        }
      });
    }
  }

  function handleContainerKeyDownCapture(e: KeyboardEvent) {
    const isCtrlOrMeta = e.ctrlKey || e.metaKey;
    if (isCtrlOrMeta && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'o') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
    } else if (e.key === 'Escape') {
      // Comportamiento idéntico a Excalidraw Web: al presionar Escape se deselecciona todo
      // y se vuelve a la herramienta de selección sin perder el foco del contenedor de dibujo
      if (!readOnly && excalidrawAPI) {
        setTimeout(() => {
          if (!readOnly && excalidrawAPI) {
            excalidrawAPI.updateScene({
              appState: {
                viewModeEnabled: false,
                selectedElementIds: {},
                selectedGroupIds: {},
                selectedLinearElement: null,
                editingLinearElement: null,
                activeEmbeddable: null,
              },
            });
            if (excalidrawAPI.setActiveTool) {
              excalidrawAPI.setActiveTool({ type: 'selection' });
            }
            if (containerRef) {
              const excalEl = containerRef.querySelector<HTMLElement>('.excalidraw');
              if (excalEl && document.activeElement !== excalEl) {
                excalEl.focus();
              }
            }
          }
        }, 0);
      }
    }
  }
</script>

<div
  class="excalidraw-container"
  bind:this={containerRef}
  onkeydowncapture={handleContainerKeyDownCapture}
  onfocusout={handleContainerFocusOut}
>
  {#if onSwitchToObsidian}
    <button
      type="button"
      class="switch-to-obsidian-btn"
      onclick={() => {
        triggerSave();
        onSwitchToObsidian?.();
      }}
      title={t('excalidrawViewer.switchObsidianTitle')}
    >
      <Sparkles size={13} />
      <span>{t('excalidrawViewer.switchObsidian')}</span>
    </button>
  {/if}
</div>

<style>
  .excalidraw-container {
    width: 100%;
    height: 100%;
    min-height: 500px;
    position: relative;
    overflow: hidden;
  }

  .switch-to-obsidian-btn {
    position: absolute;
    bottom: 14px;
    right: 14px;
    z-index: 100;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 6px;
    background-color: color-mix(in srgb, var(--bg-secondary, #f6f8fa) 92%, transparent);
    backdrop-filter: blur(8px);
    border: 1px solid var(--border-primary, #d0d7de);
    color: var(--text-primary, #1f2328);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    box-shadow: var(--card-shadow);
    transition: all 0.15s ease;
  }

  .switch-to-obsidian-btn:hover {
    background-color: var(--bg-tertiary, #eaeef2);
    border-color: var(--accent, #6366f1);
    color: var(--accent, #6366f1);
  }

  .excalidraw-container :global(.excalidraw) {
    height: 100% !important;
    width: 100% !important;
  }
</style>
