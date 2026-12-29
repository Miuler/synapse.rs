import { EditorView, Decoration, type DecorationSet, WidgetType } from '@codemirror/view';
import { StateField, type EditorState } from '@codemirror/state';
import { activeFilePathFacet } from './mermaid-extension';
import { onNavigateFacet } from './wikilink-extension';
import { onVaultImagesChanged, resolveVaultImageUrl } from '@entities/vault-item';
import { extractImageTokens, type ImageToken } from './image-resolver';
import { renderExcalidrawToSvg } from '@shared/lib/diagrams';
import { vaultRepository } from '@shared/repositories';
import { t } from '@shared/lib/i18n';

/** Cómo dejar de escuchar los cambios de las imágenes, por el DOM de cada widget. */
const stopWatching = new WeakMap<HTMLElement, () => void>();

class ImageWidget extends WidgetType {
  constructor(
    readonly token: ImageToken,
    readonly basePath?: string | null,
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return (
      other.token.raw === this.token.raw &&
      other.token.src === this.token.src &&
      other.token.alt === this.token.alt &&
      other.token.width === this.token.width &&
      other.token.height === this.token.height &&
      other.basePath === this.basePath
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = 'cm-image-widget-wrapper';

    const card = document.createElement('div');
    card.className = 'cm-image-card';

    // Header flotante con acciones discretas
    const actions = document.createElement('div');
    actions.className = 'cm-image-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'cm-image-action-btn';
    editBtn.title = t('readingView.imageEditTitle');
    editBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
      </svg>
      <span>${t('readingView.imageEdit')}</span>
    `;
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({
        selection: { anchor: this.token.from },
        scrollIntoView: true,
      });
      view.focus();
    });
    actions.appendChild(editBtn);
    card.appendChild(actions);

    const imgContainer = document.createElement('div');
    imgContainer.className = 'cm-image-content';

    const loadingPlaceholder = document.createElement('div');
    loadingPlaceholder.className = 'cm-image-loading';
    loadingPlaceholder.innerHTML = `
      <span class="cm-image-spinner"></span>
      <span>${t('readingView.imageLoading')}</span>
    `;
    imgContainer.appendChild(loadingPlaceholder);

    // Comprobar si el token es un dibujo Excalidraw
    const cleanSrcLower = this.token.src.toLowerCase().split('?')[0].split('#')[0];
    const isExcalidraw = /\.(?:excalidraw|excalidraw\.json|excalidraw\.md)$/i.test(cleanSrcLower);

    if (isExcalidraw) {
      editBtn.title = t('readingView.drawingEditTitle');
      loadingPlaceholder.innerHTML = `
        <span class="cm-image-spinner"></span>
        <span>${t('readingView.drawingLoading')}</span>
      `;

      const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';

      // Cargar contenido del archivo de la bóveda y renderizar con caché
      const renderDrawing = async () => {
        try {
          // Resolver ruta relativa completa
          let targetPath = this.token.src.trim().replace(/^['"]|['"]$/g, '').split('#')[0].trim();
          if (this.basePath && !targetPath.startsWith('/')) {
            const lastSlash = this.basePath.lastIndexOf('/');
            const baseDir = lastSlash >= 0 ? this.basePath.slice(0, lastSlash) : '';
            targetPath = baseDir ? `${baseDir}/${targetPath}` : targetPath;
          }
          targetPath = targetPath.replace(/^\/+/, '');

          const note = await vaultRepository.readNote(targetPath);
          if (!note || !note.content) {
            throw new Error(t('readingView.drawingNotFound', { path: targetPath }));
          }

          const svgString = await renderExcalidrawToSvg(note.content, targetPath, isDark);
          imgContainer.replaceChildren();

          if (svgString) {
            const svgWrapper = document.createElement('div');
            svgWrapper.className = 'cm-excalidraw-svg-wrapper';
            svgWrapper.style.width = this.token.width || '100%';
            if (this.token.height) svgWrapper.style.height = this.token.height;
            svgWrapper.innerHTML = svgString;

            svgWrapper.addEventListener('click', (e) => {
              e.preventDefault();
              if (e.ctrlKey || e.metaKey) {
                e.stopPropagation();
                view.state.facet(onNavigateFacet)(this.token.src, { newTab: true });
                return;
              }
              view.dispatch({
                selection: { anchor: this.token.from },
                scrollIntoView: true,
              });
              view.focus();
            });

            imgContainer.appendChild(svgWrapper);
          } else {
            throw new Error(t('readingView.drawingSvgFailed'));
          }
        } catch (err: any) {
          imgContainer.replaceChildren();
          const errorEl = document.createElement('div');
          errorEl.className = 'cm-image-error';
          errorEl.innerHTML = `
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="10"/>
              <line x1="12" y1="8" x2="12" y2="12"/>
              <line x1="12" y1="16" x2="12.01" y2="16"/>
            </svg>
            <span>${t('readingView.drawingLoadError')} <code>${escapeHtml(err?.message || this.token.src)}</code></span>
          `;
          imgContainer.appendChild(errorEl);
        }
        view.requestMeasure();
      };
      void renderDrawing();
      stopWatching.set(container, onVaultImagesChanged(() => void renderDrawing()));

      card.appendChild(imgContainer);

      if (this.token.alt && this.token.alt !== this.token.src) {
        const caption = document.createElement('div');
        caption.className = 'cm-image-caption';
        caption.textContent = this.token.alt;
        card.appendChild(caption);
      }

      container.appendChild(card);
      return container;
    }

    const img = document.createElement('img');
    img.alt = this.token.alt || t('readingView.defaultImageAlt');
    if (this.token.title) {
      img.title = this.token.title;
    }
    img.className = 'cm-image-element';

    if (this.token.width) {
      img.style.width = this.token.width;
    }
    if (this.token.height) {
      img.style.height = this.token.height;
    }

    // Permitir clic para enfocar y editar, o Ctrl+clic para abrir en nueva pestaña
    img.addEventListener('click', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation();
        view.state.facet(onNavigateFacet)(this.token.src, { newTab: true });
        return;
      }
      view.dispatch({
        selection: { anchor: this.token.from },
        scrollIntoView: true,
      });
      view.focus();
    });

    const clearStatus = () => {
      loadingPlaceholder.remove();
      imgContainer.querySelector('.cm-image-error')?.remove();
    };

    img.onload = () => {
      clearStatus();
      view.requestMeasure();
    };

    img.onerror = () => {
      clearStatus();
      const errorEl = document.createElement('div');
      errorEl.className = 'cm-image-error';
      errorEl.innerHTML = `
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
          <rect width="18" height="18" x="3" y="3" rx="2" ry="2"/>
          <circle cx="9" cy="9" r="2"/>
          <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>
        </svg>
        <span>${t('readingView.imageLoadFailed')} <code>${escapeHtml(this.token.src)}</code></span>
      `;
      imgContainer.appendChild(errorEl);
      view.requestMeasure();
    };

    // Resolver URL asíncronamente
    const loadImage = async () => {
      const resolvedUrl = await resolveVaultImageUrl(this.token.src, this.basePath);
      if (!resolvedUrl) {
        img.remove();
        img.onerror?.(new Event('error'));
      } else if (img.src !== resolvedUrl || !img.isConnected) {
        img.src = resolvedUrl;
        imgContainer.appendChild(img);
      }
    };
    void loadImage();
    stopWatching.set(container, onVaultImagesChanged(() => void loadImage()));

    card.appendChild(imgContainer);

    // Caption opcional si tiene descripción
    if (this.token.alt && this.token.alt !== this.token.src) {
      const caption = document.createElement('div');
      caption.className = 'cm-image-caption';
      caption.textContent = this.token.alt;
      card.appendChild(caption);
    }

    container.appendChild(card);
    return container;
  }

  destroy(dom: HTMLElement) {
    stopWatching.get(dom)?.();
    stopWatching.delete(dom);
  }

  ignoreEvent(event: Event): boolean {
    return event.type === 'mousedown';
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function buildImageDecorations(state: EditorState): DecorationSet {
  try {
    const widgets: any[] = [];
    const selectionRanges = state.selection.ranges;
    const basePath = state.facet(activeFilePathFacet);
    const doc = state.doc;

    for (let i = 1; i <= doc.lines; i++) {
      const line = doc.line(i);
      const tokens = extractImageTokens(line.text, line.from);

      for (const token of tokens) {
        const hasCursor = selectionRanges.some(
          (r) => r.from <= token.to && r.to >= token.from
        );

        if (!hasCursor) {
          const deco = Decoration.replace({
            widget: new ImageWidget(token, basePath),
            inclusive: false,
          });
          widgets.push(deco.range(token.from, token.to));
        }
      }
    }

    widgets.sort((a, b) => a.from - b.from);
    return Decoration.set(widgets, true);
  } catch (err) {
    console.error('Error al generar decoraciones de imágenes en vivo:', err);
    return Decoration.none;
  }
}

export const imageLivePreviewField = StateField.define<DecorationSet>({
  create(state: EditorState): DecorationSet {
    return buildImageDecorations(state);
  },
  update(decorations: DecorationSet, tr): DecorationSet {
    if (tr.docChanged || tr.selection) {
      return buildImageDecorations(tr.state);
    }
    return decorations.map(tr.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});
