<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { Marked } from 'marked';
  import { noSetextMarked } from '@shared/lib/markdown-no-setext';
  import { tableSpanExtension, tableCellAttrs, type SpanTableCell } from '@shared/lib/markdown-tables';
  import { calloutMarkedExtension } from '@shared/lib/markdown-callouts';
  import '@shared/lib/markdown-callouts/callouts.css';
  import { decorateFolderIndex, isGeneratedFolderIndex } from '../lib/folder-index-actions';
  import { taskAwareCopy } from '@shared/lib/rich-copy';
  import { Search, ChevronUp, ChevronDown, X } from 'lucide-svelte';
  import { resolveIncludes } from '../lib/include-resolver';
  import { appSettings } from '@entities/settings';
  import { renderUnifiedDiagramSvg, renderExcalidrawToSvg } from '@shared/lib/diagrams';
  import { vaultRepository, type GitFileStatusKind } from '@shared/repositories';
  import { parseImageDimensions } from '../lib/image-resolver';
  import { resolveMarkdownWikilinks } from '../lib/link-resolver';
  import { applyFolds, revealFolded, setAllFolds, toggleFold } from '../lib/reading-fold';
  import { findHeadingIndex, type HeadingTarget } from '../lib/heading-anchor';
  import { expandSectionEmbeds, type EmbedLoader } from '../lib/section-embed';
  import { vaultApi, onVaultImagesChanged, resolveVaultImageUrl } from '@entities/vault-item';
  import { mountBoardReferences } from '@entities/board';
  import { extractYouTubeId, getYouTubeThumbnailUrl } from '../lib/youtube';
  import { extractFrontmatterAndBody } from '../lib/frontmatter-extractor';
  import { highlightMarkedExtension } from '../lib/highlight-extension';
  import NoteProperties from './NoteProperties.svelte';
  import { i18n, t } from '@shared/lib/i18n';

  interface Props {
    content: string;
    filePath?: string | null;
    scrollToTerms?: string[];
    scrollToHeading?: HeadingTarget;
    onNavigate?: (path: string, options?: { newTab?: boolean }) => void;
    isActive?: boolean;
    vimMode?: boolean;
    gitStatuses?: Record<string, GitFileStatusKind>;
    lockedFiles?: Set<string>;
    /** Estilo visual de encabezados en lectura: jerarquía (sangría+guía+color) o numerados. */
    headingStyleMode?: 'hierarchy' | 'numbered';
    /** La nota ya está pintada (las imágenes y diagramas pueden seguir cargando). */
    onRendered?: () => void;
    /** Tecla en lectura antes de los atajos de Vim; `true` si ya la atendió (p. ej. las marcas `m{letra}`). */
    onVimKey?: (e: KeyboardEvent) => boolean;
  }

  let {
    content = '',
    filePath = null,
    scrollToTerms = [],
    scrollToHeading,
    onNavigate,
    isActive = true,
    vimMode = false,
    gitStatuses = {},
    lockedFiles,
    headingStyleMode = 'hierarchy',
    onRendered,
    onVimKey,
  }: Props = $props();

  let containerRef = $state<HTMLDivElement | null>(null);
  let renderedHtml = $state('');
  let hasH1 = $derived(/<h1[\s>]/i.test(renderedHtml));
  let frontmatterData = $state<Record<string, any>>({});
  let cleanupFolderIndex: (() => void) | null = null;
  let cleanupBoards: (() => void) | null = null;

  const article = () => containerRef?.querySelector<HTMLElement>('.markdown-body') ?? null;

  /** Pliega o despliega todos los títulos de la nota. */
  export function foldAllHeadings(fold: boolean) {
    const el = article();
    if (el) setAllFolds(el, filePath, fold);
  }

  /** Despliega las secciones que ocultan a `target`. */
  export function reveal(target: Element) {
    const el = article();
    if (el) revealFolded(el, filePath, target);
  }

  /** Vuelve al principio de la nota. */
  export function scrollToTop() {
    article()?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  export function focus() {
    tick().then(() => {
      requestAnimationFrame(() => {
        autoFocus();
      });
    });
  }

  function autoFocus() {
    if (!containerRef || !isActive) return;
    const activeEl = document.activeElement;
    if (activeEl && (containerRef.contains(activeEl) || activeEl.closest('[role="dialog"]'))) return;
    // No quitarle el foco a un campo donde el usuario está escribiendo (p. ej. renombrar en el breadcrumb)
    if (activeEl?.matches('input, textarea, select')) return;
    containerRef.focus({ preventScroll: true });
  }

  $effect(() => {
    const active = isActive;
    if (active) {
      tick().then(() => {
        requestAnimationFrame(() => {
          autoFocus();
        });
      });
    }
  });

  $effect(() => {
    if (!containerRef) return;
    const ro = new ResizeObserver(() => {
      if (isActive && containerRef && containerRef.clientHeight > 0) {
        autoFocus();
      }
    });
    ro.observe(containerRef);
    return () => ro.disconnect();
  });

  // Estado del panel de búsqueda en modo lectura
  let showSearchBar = $state(false);
  let searchQuery = $state('');
  let caseSensitive = $state(false);
  let matchCount = $state(0);
  let currentMatchIndex = $state(0);
  let searchInputRef = $state<HTMLInputElement | null>(null);
  let matchesNodes: HTMLElement[] = [];
  let activeMark: HTMLElement | null = null;
  // Una nota grande puede tener miles de coincidencias: se busca al dejar de escribir.
  const SEARCH_DEBOUNCE_MS = 150;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchPending = $state(false);

  function cancelScheduledSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = null;
    searchPending = false;
  }

  function scheduleSearch() {
    cancelScheduledSearch();
    searchPending = true;
    searchTimer = setTimeout(performSearch, SEARCH_DEBOUNCE_MS);
  }

  function flushScheduledSearch() {
    if (searchTimer) performSearch();
  }

  onDestroy(() => {
    cancelScheduledSearch();
    cleanupFolderIndex?.();
    cleanupFolderIndex = null;
    cleanupBoards?.();
    cleanupBoards = null;
  });

  export function triggerSearch() {
    showSearchBar = true;
    tick().then(() => {
      searchInputRef?.focus();
      searchInputRef?.select();
    });
  }

  export function closeSearch() {
    cancelScheduledSearch();
    showSearchBar = false;
    searchQuery = '';
    clearHighlights();
    containerRef?.focus({ preventScroll: true });
  }

  function clearHighlights() {
    if (!containerRef) return;
    const marks = containerRef.querySelectorAll('mark.reading-search-highlight');
    const parents = new Set<Node>();
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
      parents.add(parent);
    });
    parents.forEach((parent) => parent.normalize());
    matchesNodes = [];
    activeMark = null;
    matchCount = 0;
    currentMatchIndex = 0;
  }

  function performSearch() {
    cancelScheduledSearch();
    clearHighlights();
    const query = searchQuery.trim();
    if (!containerRef || !query) return;

    const article = containerRef.querySelector('.markdown-body');
    if (!article) return;

    // Buscar en los nodos de texto de .markdown-body ignorando scripts/estilos
    const walker = document.createTreeWalker(
      article,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          const tagName = parent.tagName.toUpperCase();
          if (tagName === 'SCRIPT' || tagName === 'STYLE') {
            return NodeFilter.FILTER_REJECT;
          }
          if (parent.closest('.reading-search-bar')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    const nodesToReplace: { node: Text; matches: { start: number; end: number }[] }[] = [];
    let textNode: Node | null = walker.nextNode();

    while (textNode) {
      const text = textNode.textContent || '';
      const flags = caseSensitive ? 'g' : 'gi';
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);
      const matches: { start: number; end: number }[] = [];
      let m: RegExpExecArray | null;

      while ((m = regex.exec(text)) !== null) {
        matches.push({ start: m.index, end: m.index + m[0].length });
      }

      if (matches.length > 0) {
        nodesToReplace.push({ node: textNode as Text, matches });
      }

      textNode = walker.nextNode();
    }

    const createdMarks: HTMLElement[] = [];

    for (const { node, matches } of nodesToReplace) {
      const parent = node.parentNode;
      if (!parent) continue;

      const fullText = node.textContent || '';
      const fragment = document.createDocumentFragment();
      let lastIdx = 0;

      for (const { start, end } of matches) {
        if (start > lastIdx) {
          fragment.appendChild(document.createTextNode(fullText.substring(lastIdx, start)));
        }
        const mark = document.createElement('mark');
        mark.className = 'reading-search-highlight';
        mark.textContent = fullText.substring(start, end);
        fragment.appendChild(mark);
        createdMarks.push(mark);
        lastIdx = end;
      }

      if (lastIdx < fullText.length) {
        fragment.appendChild(document.createTextNode(fullText.substring(lastIdx)));
      }

      parent.replaceChild(fragment, node);
    }

    matchesNodes = createdMarks;
    matchCount = createdMarks.length;
    currentMatchIndex = createdMarks.length > 0 ? 1 : 0;

    if (createdMarks.length > 0) {
      updateActiveHighlight();
    }
  }

  function updateActiveHighlight() {
    activeMark?.classList.remove('reading-search-active');
    activeMark = matchesNodes[currentMatchIndex - 1] ?? null;
    activeMark?.classList.add('reading-search-active');
    if (activeMark) reveal(activeMark);
    activeMark?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function findNext() {
    flushScheduledSearch();
    if (matchCount === 0) return;
    currentMatchIndex = currentMatchIndex >= matchCount ? 1 : currentMatchIndex + 1;
    updateActiveHighlight();
  }

  function findPrevious() {
    flushScheduledSearch();
    if (matchCount === 0) return;
    currentMatchIndex = currentMatchIndex <= 1 ? matchCount : currentMatchIndex - 1;
    updateActiveHighlight();
  }

  function handleSearchKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        findPrevious();
      } else {
        findNext();
      }
    }
  }

  let lastGPressTime = 0;
  let lastZPressTime = 0;

  function handleWrapperKeyDown(e: KeyboardEvent) {
    const isFind = (e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F');
    if (isFind) {
      e.preventDefault();
      e.stopPropagation();
      triggerSearch();
      return;
    }

    // Si el usuario está interactuando con un input, textarea o contenido editable, no interceptar teclas
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      (e.target as HTMLElement)?.isContentEditable
    ) {
      return;
    }

    if (!containerRef) return;

    if (onVimKey?.(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // Atajos estilo Vim en modo lectura:
    // 1. Búsqueda con '/' estilo Vim
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      triggerSearch();
      return;
    }

    // 2. Siguiente / anterior coincidencia con 'n' / 'N' si hay búsqueda activa
    if (searchQuery && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === 'n') {
        e.preventDefault();
        findNext();
        return;
      }
      if (e.key === 'N') {
        e.preventDefault();
        findPrevious();
        return;
      }
    }

    // 3. Desplazamiento vertical elemental ('j' para bajar, 'k' para subir)
    if (e.key === 'j' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollBy({ top: 60, behavior: 'auto' });
      return;
    }
    if (e.key === 'k' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollBy({ top: -60, behavior: 'auto' });
      return;
    }

    // 4. Desplazamiento de media página ('d' / 'Ctrl+d' para bajar, 'u' / 'Ctrl+u' para subir)
    const isHalfDown =
      ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) ||
      (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'd');
    if (isHalfDown) {
      e.preventDefault();
      containerRef.scrollBy({
        top: Math.max(100, containerRef.clientHeight * 0.5),
        behavior: 'smooth',
      });
      return;
    }

    const isHalfUp =
      ((e.ctrlKey || e.metaKey) && (e.key === 'u' || e.key === 'U')) ||
      (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'u');
    if (isHalfUp) {
      e.preventDefault();
      containerRef.scrollBy({
        top: -Math.max(100, containerRef.clientHeight * 0.5),
        behavior: 'smooth',
      });
      return;
    }

    // 5. Desplazamiento línea a línea con Ctrl+e y Ctrl+y
    if ((e.ctrlKey || e.metaKey) && (e.key === 'e' || e.key === 'E')) {
      e.preventDefault();
      containerRef.scrollBy({ top: 60, behavior: 'auto' });
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      containerRef.scrollBy({ top: -60, behavior: 'auto' });
      return;
    }

    // 6. 'gg' para ir al inicio del documento
    if (e.key === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      if (now - lastGPressTime < 500) {
        e.preventDefault();
        containerRef.scrollTo({ top: 0, behavior: 'smooth' });
        lastGPressTime = 0;
      } else {
        lastGPressTime = now;
      }
      return;
    }

    // 'zM' / 'zR': plegar y desplegar todos los títulos
    if ((e.key === 'M' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey && Date.now() - lastZPressTime < 500) {
      e.preventDefault();
      foldAllHeadings(e.key === 'M');
      lastZPressTime = 0;
      return;
    }
    if (e.key === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      lastZPressTime = Date.now();
      return;
    }

    // 7. 'G' para ir al final del documento
    if (e.key === 'G' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollTo({ top: containerRef.scrollHeight, behavior: 'smooth' });
      return;
    }

    // 8. Desplazamiento horizontal ('h' izquierda, 'l' derecha)
    if (e.key === 'h' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollBy({ left: -60, behavior: 'auto' });
      return;
    }
    if (e.key === 'l' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollBy({ left: 60, behavior: 'auto' });
      return;
    }

    // 9. '0' al inicio horizontal, '$' al final horizontal
    if (e.key === '0' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollTo({ left: 0, behavior: 'smooth' });
      return;
    }
    if (e.key === '$' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      containerRef.scrollTo({ left: containerRef.scrollWidth, behavior: 'smooth' });
      return;
    }
  }

  const marked = new Marked();
  marked.use(noSetextMarked());

  marked.use(tableSpanExtension());
  marked.use(calloutMarkedExtension());
  marked.use(highlightMarkedExtension());

  marked.use({
    renderer: {
      tablecell(token: SpanTableCell) {
        if (token.hidden) return '';
        if (!token.header) {
          const m = /^\[([ xX])\]$/.exec(token.text.trim());
          if (m) {
            return `<td${tableCellAttrs(token)}><input type="checkbox" class="md-table-checkbox" disabled${m[1] !== ' ' ? ' checked' : ''} /></td>\n`;
          }
        }
        return false;
      },
      link({ href, title, text }: { href: string; title?: string | null; text: string }) {
        const safeHref = href || '';
        const isExternal = /^(?:https?:\/\/|mailto:|tel:)/i.test(safeHref);
        const anchor = `<a href="${escapeHtml(safeHref)}" class="${isExternal ? 'external-link' : 'internal-link'}" ${isExternal ? 'target="_blank" rel="noopener noreferrer"' : ''} ${title ? `title="${escapeHtml(title)}"` : ''} data-internal-path="${escapeHtml(safeHref)}">${text}</a>`;
        const youtubeId = isExternal ? extractYouTubeId(safeHref) : null;
        if (!youtubeId) return anchor;
        const thumb = `<a href="${escapeHtml(safeHref)}" class="external-link youtube-thumb-link" target="_blank" rel="noopener noreferrer" data-internal-path="${escapeHtml(safeHref)}"><img src="${getYouTubeThumbnailUrl(youtubeId)}" alt="${t('readingView.youtubeThumbAlt')}" loading="lazy" /></a>`;
        return `${anchor}<br />${thumb}`;
      },
      image({ href, title, text }: { href: string; title?: string | null; text: string }) {
        const { cleanAlt, width, height } = parseImageDimensions(text || '');
        const style = [
          width ? `width: ${width};` : '',
          height ? `height: ${height};` : '',
        ].filter(Boolean).join(' ');

        let cleanHref = href || '';
        try {
          cleanHref = decodeURI(cleanHref);
        } catch {
          // Mantener original si falla
        }

        const isReady = /^(?:https?:\/\/|data:|blob:|asset:\/\/)/i.test(cleanHref);

        return `<figure class="reading-image-figure" data-raw-src="${escapeHtml(cleanHref)}" data-alt="${escapeHtml(cleanAlt)}" data-title="${escapeHtml(title || '')}">
          <div class="reading-image-container">
            <img class="reading-image-el" ${isReady ? `src="${escapeHtml(cleanHref)}"` : ''} alt="${escapeHtml(cleanAlt)}" ${title ? `title="${escapeHtml(title)}"` : ''} ${style ? `style="${style}"` : ''} loading="lazy" />
          </div>
          ${cleanAlt ? `<figcaption class="reading-image-caption">${escapeHtml(cleanAlt)}</figcaption>` : ''}
        </figure>`;
      },
      code({ text, lang }: { text: string; lang?: string }) {
        const cleanLang = (lang || '').trim().toLowerCase();
        if (/^(?:mermaid|mermair|mermai|merman)$/i.test(cleanLang)) {
          return `<div class="reading-mermaid-card" data-code="${encodeURIComponent(text)}" data-engine="mermaid">
            <div class="reading-mermaid-header">
              <span class="reading-mermaid-badge">${t('readingView.mermaidBadge')}</span>
            </div>
            <div class="reading-mermaid-body">
              <span class="reading-mermaid-loading">${t('readingView.loadingDiagram')}</span>
            </div>
          </div>`;
        }
        if (cleanLang === 'd2') {
          return `<div class="reading-mermaid-card" data-code="${encodeURIComponent(text)}" data-engine="d2">
            <div class="reading-mermaid-header">
              <span class="reading-mermaid-badge">${t('readingView.d2Badge')}</span>
            </div>
            <div class="reading-mermaid-body">
              <span class="reading-mermaid-loading">${t('readingView.loadingDiagram')}</span>
            </div>
          </div>`;
        }
        if (cleanLang === 'board') {
          return `<div class="board-ref" data-code="${encodeURIComponent(text)}"></div>`;
        }
        if (cleanLang === 'excalidraw') {
          return `<div class="reading-excalidraw-card" data-code="${encodeURIComponent(text)}">
            <div class="reading-mermaid-header">
              <span class="reading-mermaid-badge">${t('readingView.excalidrawBadge')}</span>
            </div>
            <div class="reading-excalidraw-body">
              <span class="reading-mermaid-loading">${t('readingView.loadingDrawing')}</span>
            </div>
          </div>`;
        }
        return false;
      },
    },
  });

  async function renderImages() {
    if (!containerRef) return;
    const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
    const figures = containerRef.querySelectorAll<HTMLElement>('.reading-image-figure');
    for (const fig of figures) {
      const rawSrc = fig.getAttribute('data-raw-src') || '';
      if (!rawSrc) continue;

      const cleanSrcLower = rawSrc.toLowerCase().split('?')[0].split('#')[0];
      const isExcalidraw = /\.(?:excalidraw|excalidraw\.json|excalidraw\.md)$/i.test(cleanSrcLower);

      if (isExcalidraw) {
        // Renderizado especial de Excalidraw embebido con caché
        const container = fig.querySelector<HTMLElement>('.reading-image-container');
        if (!container) continue;

        try {
          let targetPath = rawSrc.trim().replace(/^['"]|['"]$/g, '').split('#')[0].trim();
          if (filePath && !targetPath.startsWith('/')) {
            const lastSlash = filePath.lastIndexOf('/');
            const baseDir = lastSlash >= 0 ? filePath.slice(0, lastSlash) : '';
            targetPath = baseDir ? `${baseDir}/${targetPath}` : targetPath;
          }
          targetPath = targetPath.replace(/^\/+/, '');

          const note = await vaultRepository.readNote(targetPath);
          if (note && note.content) {
            const svgString = await renderExcalidrawToSvg(note.content, targetPath, isDark);
            if (svgString) {
              container.innerHTML = `<div class="reading-excalidraw-svg-wrapper">${svgString}</div>`;
              continue;
            }
          }
        } catch (err) {
          console.warn('Error renderizando Excalidraw en modo lectura:', err);
        }
      }

      const img = fig.querySelector<HTMLImageElement>('.reading-image-el');
      if (!img) continue;

      try {
        const resolvedUrl = await resolveVaultImageUrl(rawSrc, filePath);
        if (resolvedUrl && img.src !== resolvedUrl) {
          img.src = resolvedUrl;
        } else if (!resolvedUrl && !/^(?:https?:|data:|blob:|asset:)/i.test(rawSrc)) {
          // Varios archivos con ese nombre: no se elige ninguno, se avisa y se ofrece elegir
          const r = await vaultApi.resolveVaultLinkDetailed(rawSrc, filePath).catch(() => null);
          if (r?.status === 'ambiguous') {
            const container = fig.querySelector<HTMLElement>('.reading-image-container');
            if (container) {
              const name = escapeHtml(rawSrc.split('/').pop() ?? rawSrc);
              container.innerHTML = `<div class="reading-link-ambiguous">${t('readingView.ambiguousFiles', { count: r.candidates.length, name })} <button type="button" data-ambiguous-target="${escapeHtml(rawSrc)}">${t('readingView.ambiguousChoose')}</button></div>`;
            }
          }
        }
      } catch (err) {
        console.warn('Error resolviendo imagen en modo lectura:', err);
      }
    }
  }

  async function renderDiagrams() {
    if (!containerRef) return;
    const isDark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';

    // 1. Renderizar tarjetas de bloques ```excalidraw
    const excalidrawCards = containerRef.querySelectorAll<HTMLDivElement>('.reading-excalidraw-card');
    for (const card of excalidrawCards) {
      const rawCode = card.getAttribute('data-code');
      if (!rawCode) continue;
      const code = decodeURIComponent(rawCode);
      const body = card.querySelector('.reading-excalidraw-body');
      if (!body) continue;

      try {
        const resolvedCode = await resolveIncludes(code, filePath);
        const svgString = await renderExcalidrawToSvg(resolvedCode, filePath || undefined, isDark);
        if (svgString) {
          body.innerHTML = `<div class="reading-excalidraw-svg-wrapper">${svgString}</div>`;
        } else {
          body.innerHTML = `<div class="reading-mermaid-empty">${t('readingView.emptyDrawing')}</div>`;
        }
      } catch (err: any) {
        body.innerHTML = `
          <div class="reading-mermaid-error">
            <div class="error-badge">${t('readingView.excalidrawError')}</div>
            <pre>${escapeHtml(String(err?.message || err))}</pre>
          </div>
        `;
      }
    }

    // 2. Renderizar diagramas Mermaid y D2
    const cards = containerRef.querySelectorAll<HTMLDivElement>('.reading-mermaid-card');
    for (const card of cards) {
      const rawCode = card.getAttribute('data-code');
      if (!rawCode) continue;
      const engine = card.getAttribute('data-engine') === 'd2' ? 'd2' : appSettings.mermaidRenderer;
      const code = decodeURIComponent(rawCode);
      const body = card.querySelector('.reading-mermaid-body');
      if (!body) continue;

      try {
        const resolvedCode = await resolveIncludes(code, filePath);
        const { svg, error } = await renderUnifiedDiagramSvg(resolvedCode, 'cm-diagram', engine);
        if (error) {
          body.innerHTML = `
            <div class="reading-mermaid-error">
              <div class="error-badge">${t('readingView.mermaidSyntaxError')}</div>
              <pre>${escapeHtml(error)}</pre>
            </div>
          `;
        } else if (svg) {
          body.innerHTML = `<div class="reading-mermaid-svg">${svg}</div>`;
        } else {
          body.innerHTML = `<div class="reading-mermaid-empty">${t('readingView.emptyDiagram')}</div>`;
        }
      } catch (e) {
        body.innerHTML = `
          <div class="reading-mermaid-error">
            <div class="error-badge">${t('readingView.diagramProcessError')}</div>
            <pre>${escapeHtml(String(e instanceof Error ? e.message : e))}</pre>
          </div>
        `;
      }
    }
  }

  function escapeHtml(str: unknown): string {
    if (typeof str !== 'string') return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  onMount(() => {
    renderDiagrams();
    renderImages();
    return onVaultImagesChanged(() => void renderImages());
  });

  // Lee las notas que se incrustan con `![[nota#Título]]`
  const embedLoader: EmbedLoader = {
    resolvePath: (target, baseFile) => vaultApi.resolveVaultLink(target, baseFile),
    readContent: async (path) => (await vaultRepository.readNote(path))?.content ?? null,
  };

  /** Lleva al encabezado con ese texto; si no hay ninguno, busca el texto como cualquier otro término. */
  export function goToHeading(heading: string) {
    if (!containerRef || !heading) return;
    const headings = [...containerRef.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
    const el = headings[findHeadingIndex(headings.map((h) => h.textContent ?? ''), heading)];
    if (el) {
      reveal(el);
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    scrollToMatch([heading]);
  }

  // Una sola vez por búsqueda global: abre la barra de búsqueda con el término ya cargado
  // (sin reabrirla si el usuario la cierra y el contenido se vuelve a renderizar).
  let lastAppliedTerms: string[] | null = null;
  function loadSearchTerm(terms: string[], term: string) {
    if (lastAppliedTerms === terms) return;
    lastAppliedTerms = terms;
    searchQuery = term;
    showSearchBar = true;
    performSearch();
  }

  export function scrollToMatch(terms: string[]) {
    if (!containerRef || !terms || terms.length === 0) return;
    for (const term of terms) {
      const cleanTerm = term.trim().toLowerCase();
      if (!cleanTerm) continue;
      const walker = document.createTreeWalker(containerRef, NodeFilter.SHOW_TEXT);
      let node: Node | null = walker.nextNode();
      while (node) {
        if (node.textContent && node.textContent.toLowerCase().includes(cleanTerm)) {
          const parent = node.parentElement;
          if (parent) {
            reveal(parent);
            parent.scrollIntoView({ behavior: 'smooth', block: 'center' });
            loadSearchTerm(terms, term.trim());
            return;
          }
        }
        node = walker.nextNode();
      }
    }
  }

  let imageMenu = $state<{
    x: number;
    y: number;
    rawSrc: string;
    isInternal: boolean;
    imgEl: HTMLImageElement;
  } | null>(null);

  $effect(() => {
    if (!imageMenu) return;
    const close = () => (imageMenu = null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  });

  async function copyImageToClipboard(imgEl: HTMLImageElement) {
    try {
      const w = imgEl.naturalWidth || imgEl.width;
      const h = imgEl.naturalHeight || imgEl.height;
      if (!w || !h) return;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(imgEl, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      }
    } catch (err) {
      console.error('Error al copiar imagen al portapapeles:', err);
    }
  }

  function handleContainerContextMenu(event: MouseEvent) {
    const figure = (event.target as HTMLElement).closest<HTMLElement>('.reading-image-figure');
    const imgEl = figure?.querySelector<HTMLImageElement>('img.reading-image-el');
    if (!figure || !imgEl) return;
    event.preventDefault();
    event.stopPropagation();
    const rawSrc = figure.getAttribute('data-raw-src') || '';
    const isInternal = !!rawSrc && !/^(?:https?:\/\/|data:|blob:)/i.test(rawSrc);
    imageMenu = { x: event.clientX, y: event.clientY, rawSrc, isInternal, imgEl };
  }

  function handleContainerClick(event: MouseEvent) {
    imageMenu = null;
    const foldButton = (event.target as HTMLElement).closest<HTMLElement>('.reading-fold');
    if (foldButton) {
      toggleFold(event.currentTarget as HTMLElement, filePath, foldButton, event.altKey);
      return;
    }
    // «Elegir cuál» de una imagen incrustada ambigua: el espacio de trabajo pregunta y puede fijarla
    const ambiguous = (event.target as HTMLElement).closest<HTMLElement>('[data-ambiguous-target]');
    if (ambiguous) {
      event.preventDefault();
      onNavigate?.(ambiguous.dataset.ambiguousTarget ?? '');
      return;
    }
    // Ctrl+clic (Cmd+clic en macOS) sobre una imagen incrustada la abre en una nueva pestaña
    if (event.ctrlKey || event.metaKey) {
      const figure = (event.target as HTMLElement).closest<HTMLElement>('.reading-image-figure');
      if (figure) {
        const rawSrc = figure.getAttribute('data-raw-src') || '';
        if (rawSrc && !/^(?:https?:\/\/|data:|blob:)/i.test(rawSrc)) {
          event.preventDefault();
          event.stopPropagation();
          onNavigate?.(rawSrc, { newTab: true });
          return;
        }
      }
    }
    const target = (event.target as HTMLElement).closest('a');
    if (!target) return;

    const href = target.getAttribute('href');
    if (!href) return;

    const isExternal = /^(?:https?:\/\/|mailto:|tel:)/i.test(href);
    if (!isExternal) {
      event.preventDefault();
      event.stopPropagation();
      const internalPath = target.getAttribute('data-internal-path') || href;
      let decoded = internalPath;
      try {
        decoded = decodeURIComponent(internalPath);
      } catch {
        // Mantener original si contiene un `%` literal
      }
      if (onNavigate) {
        onNavigate(decoded, event.ctrlKey || event.metaKey ? { newTab: true } : undefined);
      }
    }
  }

  $effect(() => {
    void i18n.locale;
    const raw = content;
    let isCurrent = true;

    // Extraer frontmatter antes de resolver wikilinks y parsear markdown
    const extracted = extractFrontmatterAndBody(raw);
    frontmatterData = extracted.metadata;
    const bodyContent = extracted.cleanContent;

    expandSectionEmbeds(bodyContent, embedLoader, filePath)
      .then((expanded) => resolveMarkdownWikilinks(expanded, filePath))
      .then(async (transformed) => {
      if (!isCurrent) return;
      try {
        const parsed = await marked.parse(transformed);
        renderedHtml = typeof parsed === 'string' ? parsed : '';
      } catch (err) {
        console.error('Error parseando markdown en modo lectura:', err);
        renderedHtml = escapeHtml(transformed);
      }

      await tick();
      if (!isCurrent) return;
      renderDiagrams();
      renderImages();
      const folds = article();
      if (folds) applyFolds(folds, filePath);
      // Índice de carpeta generado: botones de acción y vista tipo explorador
      const body = containerRef?.querySelector<HTMLElement>('.markdown-body');
      cleanupFolderIndex?.();
      cleanupFolderIndex = null;
      if (body && isGeneratedFolderIndex(filePath, raw)) {
        const folder = filePath!.includes('/') ? filePath!.slice(0, filePath!.lastIndexOf('/')) : '';
        cleanupFolderIndex = decorateFolderIndex(body, folder, untrack(() => ({ gitStatuses, lockedFiles })));
      } else {
        body?.classList.remove('okf-folder-index');
      }
      // Bloques `board` y enlaces a tareas; un índice de carpeta se queda como explorador
      cleanupBoards?.();
      cleanupBoards = body && !isGeneratedFolderIndex(filePath, raw) ? mountBoardReferences(body, filePath, vaultApi) : null;
      onRendered?.();
      if (scrollToHeading) {
        goToHeading(scrollToHeading.text);
      } else if (scrollToTerms && scrollToTerms.length > 0) {
        scrollToMatch(scrollToTerms);
      }
      if (isActive) {
        autoFocus();
      }
    }).catch((err) => {
      console.error('Error resolviendo wikilinks en modo lectura:', err);
      if (!isCurrent) return;
      try {
        const parsed = marked.parse(bodyContent);
        renderedHtml = typeof parsed === 'string' ? (parsed as string) : '';
      } catch {
        renderedHtml = escapeHtml(bodyContent);
      }
      tick().then(() => isCurrent && onRendered?.());
    });

    return () => {
      isCurrent = false;
    };
  });

  $effect(() => {
    if (scrollToTerms && scrollToTerms.length > 0 && renderedHtml) {
      tick().then(() => {
        scrollToMatch(scrollToTerms);
      });
    }
  });
  $effect(() => {
    const target = scrollToHeading;
    if (target && renderedHtml) {
      tick().then(() => {
        goToHeading(target.text);
      });
    }
  });
  $effect(() => {
    // Re-decorar badges de Git y candados al actualizarse sin regenerar el HTML
    const statuses = gitStatuses;
    const locked = lockedFiles;
    const path = filePath;
    const raw = content;
    const html = renderedHtml;
    if (!html || !isGeneratedFolderIndex(path, raw)) return;
    tick().then(() => {
      const body = containerRef?.querySelector<HTMLElement>('.markdown-body');
      if (!body) return;
      cleanupFolderIndex?.();
      const folder = path!.includes('/') ? path!.slice(0, path!.lastIndexOf('/')) : '';
      cleanupFolderIndex = decorateFolderIndex(body, folder, { gitStatuses: statuses, lockedFiles: locked });
    });
  });

  $effect(() => {
    // Si se re-renderiza el HTML y la barra de búsqueda está abierta, refrescar
    if (renderedHtml && untrack(() => showSearchBar && searchQuery)) {
      tick().then(() => {
        performSearch();
      });
    }
  });

  $effect(() => {
    if (!renderedHtml) return;
    tick().then(() => {
      const body = containerRef?.querySelector<HTMLElement>('.markdown-body');
      if (!body) return;
      for (const table of body.querySelectorAll<HTMLTableElement>('table')) {
        // 1. Anchos manuales vía comentario <!-- cols: 110px, 25%, auto -->
        let prev = table.previousSibling;
        while (prev && prev.nodeType === Node.TEXT_NODE && !prev.textContent?.trim()) {
          prev = prev.previousSibling;
        }
        if (prev && prev.nodeType === Node.COMMENT_NODE) {
          const match = /^\s*cols\s*:\s*(.+)$/i.exec(prev.textContent ?? '');
          if (match) {
            const widths = match[1].split(',').map((w) => w.trim()).filter(Boolean);
            const existing = table.querySelector('colgroup');
            if (existing) existing.remove();
            const colgroup = document.createElement('colgroup');
            for (const w of widths) {
              const col = document.createElement('col');
              if (w !== 'auto') col.style.width = w;
              colgroup.appendChild(col);
            }
            table.prepend(colgroup);
            table.style.tableLayout = 'fixed';
          }
        }
        // 2. Evitar corte en guiones para códigos cortos sin espacios (ej. CP-S2-01)
        for (const td of table.querySelectorAll<HTMLTableCellElement>('td:not([colspan])')) {
          const txt = td.textContent?.trim() ?? '';
          if (txt.length > 0 && txt.length <= 18 && !/\s/.test(txt)) {
            td.style.whiteSpace = 'nowrap';
          }
        }
      }
    });
  });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="markdown-reading-wrapper synapse-reading"
  bind:this={containerRef}
  onkeydown={handleWrapperKeyDown}
  tabindex="-1"
>
  {#if showSearchBar}
    <div class="reading-search-bar" role="search">
      <div class="reading-search-input-wrapper">
        <Search size={14} class="reading-search-icon" />
        <input
          bind:this={searchInputRef}
          type="text"
          class="reading-search-input"
          placeholder={t('readingView.searchPlaceholder')}
          bind:value={searchQuery}
          oninput={scheduleSearch}
          onkeydown={handleSearchKeyDown}
        />
        {#if searchQuery}
          <button
            type="button"
            class="reading-search-icon-btn"
            title={t('readingView.clearSearch')}
            onclick={() => {
              cancelScheduledSearch();
              searchQuery = '';
              clearHighlights();
              searchInputRef?.focus();
            }}
          >
            <X size={12} />
          </button>
        {/if}
      </div>

      <div class="reading-search-info">
        {#if searchQuery && !searchPending}
          <span class="reading-search-count">
            {matchCount > 0 ? t('readingView.matchesCount', { current: currentMatchIndex, total: matchCount }) : t('readingView.noMatches')}
          </span>
        {/if}
      </div>

      <div class="reading-search-actions">
        <button
          type="button"
          class="reading-search-btn"
          title={t('readingView.prevMatch')}
          disabled={matchCount === 0}
          onclick={findPrevious}
        >
          <ChevronUp size={14} />
        </button>
        <button
          type="button"
          class="reading-search-btn"
          title={t('readingView.nextMatch')}
          disabled={matchCount === 0}
          onclick={findNext}
        >
          <ChevronDown size={14} />
        </button>
        <button
          type="button"
          class="reading-search-btn reading-search-case-btn"
          class:active={caseSensitive}
          title={t('readingView.matchCase')}
          onclick={() => {
            caseSensitive = !caseSensitive;
            performSearch();
          }}
        >
          Aa
        </button>
        <button
          type="button"
          class="reading-search-btn reading-search-close-btn"
          title={t('readingView.closeSearch')}
          onclick={closeSearch}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  {/if}

  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <article
    class="markdown-body"
    class:heading-hierarchy={headingStyleMode === 'hierarchy'}
    class:heading-numbered={headingStyleMode === 'numbered'}
    class:heading-has-h1={hasH1}
    onclick={handleContainerClick}
    oncontextmenu={handleContainerContextMenu}
    oncopy={(e) => {
      // Con casillas de tarea: se copian como ☐ / ✅ para que lleguen a un correo o a Teams
      const out = taskAwareCopy(window.getSelection(), e.currentTarget as HTMLElement);
      if (!out || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData('text/html', out.html);
      e.clipboardData.setData('text/plain', out.text);
    }}
  >
    {#if Object.keys(frontmatterData).length > 0}
      <NoteProperties
        metadata={frontmatterData}
        defaultMode={appSettings.propertiesViewMode === 'hidden' ? 'hidden' : 'collapsed'}
        {onNavigate}
        onTagClick={(tag) => {
          if (onNavigate) {
            onNavigate(`#${tag}`);
          }
        }}
      />
    {/if}
    {#if renderedHtml}
      {@html renderedHtml}
    {:else}
      <p class="empty-doc">{t('readingView.emptyDoc')}</p>
    {/if}
  </article>

  {#if imageMenu}
    {@const m = imageMenu}
    <div
      class="reading-image-menu"
      role="menu"
      style="left: {m.x}px; top: {m.y}px;"
      onclick={(e) => e.stopPropagation()}
    >
      {#if m.isInternal}
        <button
          type="button"
          role="menuitem"
          onclick={() => {
            imageMenu = null;
            onNavigate?.(m.rawSrc, { newTab: true });
          }}
        >
          {t('readingView.openInNewTab')}
        </button>
      {/if}
      <button
        type="button"
        role="menuitem"
        onclick={() => {
          const el = m.imgEl;
          imageMenu = null;
          void copyImageToClipboard(el);
        }}
      >
        {t('readingView.copyImage')}
      </button>
    </div>
  {/if}
</div>

<style>
  .reading-image-menu {
    position: fixed;
    z-index: 1200;
    min-width: 170px;
    padding: 4px;
    border-radius: 8px;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .reading-image-menu button {
    display: flex;
    align-items: center;
    width: 100%;
    padding: 6px 10px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-primary);
    font-size: 12.5px;
    text-align: left;
    cursor: pointer;
  }

  .reading-image-menu button:hover {
    background: var(--bg-tertiary);
  }
  :global(.youtube-thumb-link) {
    display: inline-block;
    max-width: 360px;
    margin: 4px 0 12px;
    border-radius: 8px;
    overflow: hidden;
    line-height: 0;
  }

  :global(.youtube-thumb-link img) {
    display: block;
    width: 100%;
    margin: 0;
  }

  .markdown-reading-wrapper {
    width: 100%;
    height: 100%;
    overflow-y: auto;
    padding: 24px 32px;
    box-sizing: border-box;
    background-color: var(--bg-primary, #ffffff);
    color: var(--text-primary, #1f2328);
    font-family: var(--font-text, var(--main-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif));
    line-height: 1.7;
    position: relative;
    outline: none;
  }

  /* Barra de búsqueda flotante en vista de lectura */
  .reading-search-bar {
    position: sticky;
    top: 0;
    z-index: 20;
    margin: -16px -24px 16px -24px;
    padding: 6px 12px;
    display: flex;
    align-items: center;
    gap: 8px;
    background-color: var(--bg-secondary, #f6f8fa);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 6px;
    box-shadow: var(--popover-shadow);
  }

  .reading-search-input-wrapper {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 160px;
    max-width: 320px;
  }

  :global(.reading-search-icon) {
    position: absolute;
    left: 8px;
    color: var(--text-secondary, #656d76);
    pointer-events: none;
  }

  .reading-search-input {
    width: 100%;
    height: 28px;
    padding: 0 26px 0 28px;
    font-size: 13px;
    font-family: inherit;
    color: var(--text-primary, #1f2328);
    background-color: var(--bg-primary, #ffffff);
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    outline: none;
    box-sizing: border-box;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .reading-search-input:focus {
    border-color: var(--accent, #0969da);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 20%, transparent);
  }

  .reading-search-icon-btn {
    position: absolute;
    right: 6px;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 2px;
    border: none;
    background: transparent;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
    border-radius: 3px;
  }

  .reading-search-icon-btn:hover {
    color: var(--text-primary, #1f2328);
    background-color: var(--bg-secondary, #f6f8fa);
  }

  .reading-search-info {
    font-size: 12px;
    color: var(--text-secondary, #656d76);
    min-width: 70px;
    user-select: none;
  }

  .reading-search-count {
    white-space: nowrap;
  }

  .reading-search-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .reading-search-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 26px;
    min-width: 26px;
    padding: 0 6px;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    background-color: var(--bg-primary, #ffffff);
    color: var(--text-primary, #1f2328);
    cursor: pointer;
    font-size: 11px;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .reading-search-btn:hover:not(:disabled) {
    background-color: var(--bg-secondary, #f6f8fa);
    border-color: var(--text-secondary, #656d76);
  }

  .reading-search-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .reading-search-case-btn {
    font-weight: 600;
  }

  .reading-search-case-btn.active {
    background-color: color-mix(in srgb, var(--accent) 15%, transparent);
    border-color: var(--accent, #0969da);
    color: var(--accent, #0969da);
  }

  .reading-search-close-btn:hover {
    color: var(--error-text, #cf222e);
  }

  :global(mark.reading-search-highlight) {
    background-color: rgba(255, 223, 93, 0.45); /* fijo: resaltado de búsqueda, no depende del tema */
    color: inherit;
    border-radius: 2px;
    padding: 1px 2px;
  }

  :global(mark.reading-search-highlight.reading-search-active) {
    background-color: #ff9632 !important; /* fijo: resaltado de búsqueda, no depende del tema */
    color: #000000 !important; /* fijo: texto sobre resaltado naranja */
    outline: 2px solid #ff9632; /* fijo: resaltado de búsqueda, no depende del tema */
    border-radius: 2px;
  }

  .markdown-body {
    max-width: 100%;
    margin: 0;
    font-size: calc(15px * var(--content-zoom, 1));
  }

  /* Plegado por títulos */
  .markdown-body :global(> :is(h1, h2, h3, h4, h5, h6)) {
    position: relative;
  }

  /* Modo 1: Jerarquía visual (sangría progresiva + barra guía + escala + color por nivel) */
  .markdown-body.heading-hierarchy :global(> h2) {
    font-size: 1.55em;
    font-weight: 700;
  }

  .markdown-body.heading-hierarchy :global(> h3) {
    margin-left: 14px;
    padding-left: 10px;
    border-left: 2px solid color-mix(in srgb, var(--h2-color, var(--accent, #5fb878)) 40%, transparent);
    color: var(--h3-color, #56b6c2);
    font-size: 1.32em;
    font-weight: 600;
  }

  .markdown-body.heading-hierarchy :global(> h4) {
    margin-left: 28px;
    padding-left: 10px;
    border-left: 2px solid color-mix(in srgb, var(--h3-color, #56b6c2) 42%, transparent);
    color: var(--text-primary, #e6edf3);
    font-size: 1.18em;
    font-weight: 600;
  }

  .markdown-body.heading-hierarchy :global(> h5) {
    margin-left: 42px;
    padding-left: 10px;
    border-left: 2px solid color-mix(in srgb, var(--text-secondary, #8b949e) 35%, transparent);
    color: var(--text-secondary, #9aa5b1);
    font-size: 1.08em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .markdown-body.heading-hierarchy :global(> h6) {
    margin-left: 56px;
    padding-left: 10px;
    border-left: 2px solid color-mix(in srgb, var(--text-muted, #6e7681) 30%, transparent);
    color: var(--text-muted, #8b949e);
    font-size: 1.02em;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  /* Modo 2: Numeración automática (1., 1.1., 1.1.1.) */
  .markdown-body.heading-numbered {
    counter-reset: h1-c h2-c;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h1) {
    counter-increment: h1-c;
    counter-reset: h2-c h3-c h4-c h5-c h6-c;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h1::before) {
    content: counter(h1-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body.heading-numbered :global(> h2) {
    counter-increment: h2-c;
    counter-reset: h3-c h4-c h5-c h6-c;
  }

  .markdown-body.heading-numbered :global(> h2::before) {
    content: counter(h2-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h2::before) {
    content: counter(h1-c) '.' counter(h2-c) '. ';
  }

  .markdown-body.heading-numbered :global(> h3) {
    counter-increment: h3-c;
    counter-reset: h4-c h5-c h6-c;
  }

  .markdown-body.heading-numbered :global(> h3::before) {
    content: counter(h2-c) '.' counter(h3-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h3::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '. ';
  }

  .markdown-body.heading-numbered :global(> h4) {
    counter-increment: h4-c;
    counter-reset: h5-c h6-c;
  }

  .markdown-body.heading-numbered :global(> h4::before) {
    content: counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h4::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '. ';
  }

  .markdown-body.heading-numbered :global(> h5) {
    counter-increment: h5-c;
    counter-reset: h6-c;
  }

  .markdown-body.heading-numbered :global(> h5::before) {
    content: counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h5::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '. ';
  }

  .markdown-body.heading-numbered :global(> h6) {
    counter-increment: h6-c;
  }

  .markdown-body.heading-numbered :global(> h6::before) {
    content: counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '.' counter(h6-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .markdown-body.heading-numbered.heading-has-h1 :global(> h6::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '.' counter(h6-c) '. ';
  }

  .markdown-body :global(.reading-fold-hidden) {
    display: none !important;
  }

  .markdown-body :global(.reading-fold) {
    position: absolute;
    left: -26px;
    top: 0;
    width: 24px;
    height: 1lh;
    font: inherit;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.12s;
  }

  .markdown-body :global(.reading-fold::before) {
    content: '';
    position: absolute;
    left: 8px;
    top: calc(50% - 6px);
    width: 7px;
    height: 7px;
    border: solid currentColor;
    border-width: 0 2px 2px 0;
    transform: rotate(45deg);
  }

  .markdown-body :global(.reading-fold[aria-expanded='false']::before) {
    top: calc(50% - 4px);
    left: 6px;
    transform: rotate(-45deg);
  }

  .markdown-body :global(:is(h1, h2, h3, h4, h5, h6):hover > .reading-fold),
  .markdown-body :global(.reading-fold:focus-visible),
  .markdown-body :global(.reading-folded > .reading-fold) {
    opacity: 1;
  }

  .markdown-body :global(.reading-fold:hover) {
    color: var(--accent);
  }

  /* Señal de que hay contenido oculto */
  .markdown-body :global(.reading-folded::after) {
    content: ' …';
    color: var(--text-muted, var(--text-secondary));
  }

  .empty-doc {
    color: var(--text-secondary, #656d76);
    font-style: italic;
  }

  /* Sección de otra nota incrustada con ![[nota#Título]] */
  :global(.markdown-body .note-embed) {
    margin: 1em 0;
    padding: 0.25em 1em;
    border-left: 3px solid var(--accent, #0969da);
    background: var(--bg-secondary, rgba(127, 127, 127, 0.08));
    border-radius: 0 6px 6px 0;
  }

  :global(.markdown-body .note-embed > :first-child) {
    margin-top: 0.4em;
  }

  /* Títulos por nivel con las variables --hN-* de los temas (las mismas que en el editor) */
  :global(.markdown-body h1) {
    font-family: var(--h1-font, inherit);
    font-size: var(--h1-size, 2em);
    font-weight: var(--h1-weight, 700);
    color: var(--h1-color, inherit);
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    margin-top: 24px;
    margin-bottom: 16px;
  }

  :global(.markdown-body h2) {
    font-family: var(--h2-font, inherit);
    font-size: var(--h2-size, 1.5em);
    font-weight: var(--h2-weight, 600);
    color: var(--h2-color, inherit);
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    margin-top: 24px;
    margin-bottom: 16px;
  }

  :global(.markdown-body h3) {
    font-family: var(--h3-font, inherit);
    font-size: var(--h3-size, 1.25em);
    font-weight: var(--h3-weight, 600);
    color: var(--h3-color, inherit);
    margin-top: 24px;
    margin-bottom: 12px;
  }

  :global(.markdown-body h4) {
    font-family: var(--h4-font, inherit);
    font-size: var(--h4-size, 1em);
    font-weight: var(--h4-weight, 700);
    color: var(--h4-color, inherit);
  }

  :global(.markdown-body h5) {
    font-family: var(--h5-font, inherit);
    font-size: var(--h5-size, 0.83em);
    font-weight: var(--h5-weight, 700);
    color: var(--h5-color, inherit);
  }

  :global(.markdown-body h6) {
    font-family: var(--h6-font, inherit);
    font-size: var(--h6-size, 0.67em);
    font-weight: var(--h6-weight, 700);
    color: var(--h6-color, inherit);
  }

  :global(.markdown-body p) {
    margin-top: 0;
    margin-bottom: 16px;
  }

  :global(.markdown-body ul),
  :global(.markdown-body ol) {
    padding-left: 2em;
    margin-top: 0;
    margin-bottom: 16px;
  }

  :global(.markdown-body li) {
    margin-top: 0.25em;
  }

  :global(.markdown-body blockquote) {
    padding: 0 1em;
    color: var(--text-secondary, #656d76);
    border-left: 0.25em solid var(--border-primary, #d0d7de);
    margin: 0 0 16px 0;
  }

  :global(.markdown-body table) {
    border-collapse: collapse;
    width: 100%;
    margin-bottom: 16px;
  }

  :global(.markdown-body th),
  :global(.markdown-body td) {
    padding: 6px 13px;
    border: 1px solid var(--border-primary, #d0d7de);
  }

  :global(.markdown-body th) {
    font-weight: 600;
    background-color: var(--bg-secondary, #f6f8fa);
  }

  :global(.markdown-body th[rowspan]),
  :global(.markdown-body td[rowspan]) {
    vertical-align: middle;
  }

  :global(.markdown-body pre) {
    background-color: var(--code-block-bg, var(--bg-secondary, #f6f8fa));
    border-radius: 6px;
    padding: 16px;
    overflow: auto;
    font-size: 85%;
    line-height: 1.45;
  }

  :global(.markdown-body code) {
    font-family: var(--code-font, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace);
    font-size: 90%;
    padding: 0.1em 0.3em;
    margin: 0;
    /* Sutil: un velo del color del texto (más claro en tema oscuro); el editor usa la misma variable */
    background-color: var(--code-inline-bg, color-mix(in srgb, var(--text-primary, #1f2328) 7%, transparent));
    border: none;
    border-radius: 4px;
  }

  :global(.markdown-body pre code) {
    background-color: transparent;
    padding: 0;
    /* El estilo global de `code` (en línea) trae borde: en un bloque se dibujaría en cada línea */
    border: none;
    border-radius: 0;
  }

  :global(.markdown-body a) {
    color: var(--accent, #0969da);
    text-decoration: underline;
  }

  :global(.markdown-body a.internal-link) {
    color: var(--accent, #0969da);
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
    font-weight: 500;
    transition: opacity 0.15s ease, text-decoration-color 0.15s ease;
  }

  :global(.markdown-body a.internal-link:hover) {
    opacity: 0.8;
    text-decoration-thickness: 2px;
  }

  /* Figuras e imágenes en modo lectura */
  :global(.reading-image-figure) {
    margin: 20px 0;
    padding: 0;
    text-align: center;
  }

  :global(.reading-image-container) {
    display: inline-block;
    max-width: 100%;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--border-primary, #d0d7de);
    box-shadow: var(--card-shadow, 0 2px 8px rgba(0, 0, 0, 0.04));
    background-color: var(--bg-primary, #ffffff);
  }

  :global(.reading-image-el) {
    display: block;
    max-width: 100%;
    height: auto;
  }

  :global(.reading-image-caption) {
    margin-top: 8px;
    font-size: calc(13px * var(--content-zoom, 1));
    color: var(--text-secondary, #656d76);
    font-style: italic;
  }

  :global(.reading-mermaid-card) {
    margin: 20px 0;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 8px;
    background-color: var(--bg-primary, #ffffff);
    box-shadow: var(--card-shadow, 0 2px 8px rgba(0, 0, 0, 0.04));
    overflow: hidden;
  }

  :global(.reading-mermaid-header) {
    padding: 6px 12px;
    background-color: var(--bg-secondary, #f6f8fa);
    border-bottom: 1px solid var(--border-primary, #d0d7de);
    display: flex;
    align-items: center;
  }

  :global(.reading-mermaid-badge) {
    font-size: calc(11px * var(--content-zoom, 1));
    font-weight: 600;
    color: var(--text-secondary, #656d76);
  }

  :global(.reading-mermaid-body) {
    padding: 16px;
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: 80px;
  }

  :global(.reading-mermaid-svg) {
    width: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  :global(.reading-mermaid-svg svg) {
    max-width: 100%;
    height: auto;
  }

  :global(.reading-mermaid-error) {
    width: 100%;
    padding: 10px;
    background-color: var(--error-bg, #ffebe9);
    border: 1px solid var(--error-border, rgba(207, 34, 46, 0.3));
    border-radius: 6px;
    color: var(--error-text, #cf222e);
    font-size: calc(12px * var(--content-zoom, 1));
  }

  :global(.reading-mermaid-error .error-badge) {
    font-weight: 600;
    margin-bottom: 4px;
  }

  :global(.reading-mermaid-error pre) {
    margin: 0;
    background: transparent;
    padding: 0;
  }

  :global(.reading-mermaid-loading) {
    font-size: calc(12px * var(--content-zoom, 1));
    color: var(--text-secondary, #656d76);
  }

  :global(.reading-mermaid-empty) {
    font-size: calc(12px * var(--content-zoom, 1));
    color: var(--text-secondary, #656d76);
    font-style: italic;
  }
  :global(.reading-link-ambiguous) {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border: 1px dashed var(--warning, #d29922);
    border-radius: 6px;
    color: var(--text-secondary);
    font-size: 0.9em;
  }
  :global(.reading-link-ambiguous button) {
    padding: 2px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    cursor: pointer;
  }
  .markdown-body :global(.folder-index-actions) {
    display: inline-flex;
    gap: 8px;
    margin-left: 14px;
    vertical-align: middle;
    font-size: 13px;
    font-weight: 400;
    letter-spacing: normal;
    text-transform: none;
  }
  .markdown-body :global(.folder-index-top) {
    display: flex;
    margin: 0 0 12px;
  }
  .markdown-body :global(.folder-index-actions button) {
    padding: 3px 10px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
  .markdown-body :global(.folder-index-new) {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .markdown-body :global(.folder-index-actions button:hover) {
    border-color: var(--accent);
  }

  /* Render tipo VaultExplorer para los index.md OKF */
  .markdown-body :global(ul.okf-explorer-list) {
    list-style: none;
    padding-left: 0;
    margin: 4px 0 18px;
    /* Columnas comunes a todas las filas: icono, nombre (el más largo), insignias y descripción */
    display: grid;
    grid-template-columns: auto minmax(0, max-content) auto minmax(0, 1fr);
    row-gap: 2px;
  }

  .markdown-body :global(ul.okf-explorer-list > li) {
    grid-column: 1 / -1;
  }

  .markdown-body :global(.okf-explorer-row) {
    display: grid;
    grid-template-columns: subgrid;
    align-items: center;
    padding: 5px 10px;
    margin: 0;
    border-radius: 5px;
    font-size: 13.5px;
    line-height: 1.4;
    cursor: pointer;
    transition: background-color 0.12s ease, color 0.12s ease;
    min-width: 0;
  }

  .markdown-body :global(.okf-explorer-row:hover) {
    background-color: var(--hover-bg, rgba(127, 127, 127, 0.08));
  }

  .markdown-body :global(.okf-explorer-row.okf-explorer-folder) {
    font-weight: 600;
  }

  .markdown-body :global(.okf-explorer-icon) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    grid-column: 1;
    grid-row: 1;
    margin-right: 8px;
  }

  .markdown-body :global(.okf-explorer-row > a) {
    grid-column: 2;
    grid-row: 1;
  }

  .markdown-body :global(.okf-explorer-row a) {
    color: var(--text-secondary, #656d76);
    text-decoration: none;
    font-weight: inherit;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .markdown-body :global(.okf-explorer-row.okf-explorer-folder a) {
    color: var(--text-primary, #1f2328);
  }

  .markdown-body :global(.okf-explorer-row:hover a) {
    color: var(--text-primary, #1f2328);
    text-decoration: none;
    opacity: 1;
  }

  .markdown-body :global(.okf-explorer-row.git-modified a) {
    color: var(--git-modified, #d97706);
  }

  .markdown-body :global(.okf-explorer-row.git-staged a) {
    color: var(--git-staged, #16a34a);
  }

  .markdown-body :global(.okf-explorer-row.git-untracked a) {
    color: var(--git-untracked, #ca8a04);
  }

  .markdown-body :global(.okf-explorer-row.git-stashed a) {
    color: var(--git-stashed, var(--purple, #7c3aed));
  }

  .markdown-body :global(.okf-explorer-meta) {
    color: var(--text-muted, #8c959f);
    font-size: 0.86em;
    font-weight: 400;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    grid-column: 4;
    grid-row: 1;
    margin-left: 8px;
  }

  .markdown-body :global(.okf-explorer-badges) {
    grid-column: 3;
    grid-row: 1;
    margin-left: 8px;
    display: inline-flex;
    align-items: center;
    /* Al final de su columna: la insignia de Git queda alineada haya o no candado */
    justify-content: flex-end;
    gap: 6px;
  }

  .markdown-body :global(.okf-explorer-lock) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--text-muted, #8c959f);
  }
</style>
