import { EditorView, Decoration, type DecorationSet, WidgetType } from '@codemirror/view';
import { StateField, type EditorState, Facet } from '@codemirror/state';
import { mountBoardReferences, taskReference } from '@entities/board';
import { vaultApi } from '@entities/vault-item';
import { activeFilePathFacet } from './mermaid-extension';
import { extractWikilinkTokens, isNoteTarget, type WikilinkToken } from './link-resolver';

import { extractImageTokens } from './image-resolver';

export type NavigateHandler = (path: string, options?: { newTab?: boolean }) => void;

export const onNavigateFacet = Facet.define<NavigateHandler, NavigateHandler>({
  combine: (values) => values[values.length - 1] || (() => {}),
});

const resolvedLinkCache = new Map<string, string>();
/** Cómo dejar de vigilar el tablero de un enlace a una tarea. */
const watched = new WeakMap<HTMLElement, () => void>();

class WikilinkWidget extends WidgetType {
  constructor(
    readonly token: WikilinkToken,
    readonly resolvedPath?: string,
    readonly basePath?: string | null,
  ) {
    super();
  }

  eq(other: WikilinkWidget): boolean {
    return (
      other.token.raw === this.token.raw &&
      other.token.target === this.token.target &&
      other.token.displayText === this.token.displayText &&
      other.token.anchor === this.token.anchor &&
      other.resolvedPath === this.resolvedPath &&
      other.basePath === this.basePath
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-wikilink-widget';
    span.setAttribute('data-target', this.token.target);

    const anchor = document.createElement('a');
    anchor.className = 'cm-wikilink-anchor';
    anchor.textContent = this.token.displayText;
    anchor.title = this.resolvedPath || this.token.target;
    anchor.href = '#';

    const cacheKey = `${this.basePath || ''}::${this.token.target}`;

    // Manejar clic para navegar a la nota correspondiente
    anchor.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const onNav = view.state.facet(onNavigateFacet);
      const navOpts = e.ctrlKey || e.metaKey ? { newTab: true } : undefined;
      // El de una tarea ya pintada abre su tablero en ella
      if (anchor.dataset.boardTaskId) {
        onNav(anchor.dataset.internalPath!, navOpts);
        return;
      }
      const targetPath = this.resolvedPath || resolvedLinkCache.get(cacheKey);
      // `[[nota#Título]]` y `![[nota#Título]]` abren la nota y van a ese encabezado
      const withAnchor = (path: string) =>
        this.token.anchor && !path.includes('#') ? `${path}#${this.token.anchor}` : path;

      if (targetPath) {
        onNav(withAnchor(targetPath), navOpts);
      } else {
        vaultApi.resolveVaultLink(this.token.target, this.basePath).then((p) => {
          const finalPath = p || this.token.target;
          resolvedLinkCache.set(cacheKey, finalPath);
          onNav(withAnchor(finalPath), navOpts);
        });
      }
    });

    span.appendChild(anchor);

    // Un enlace a la tarea de un tablero muestra su referencia, título y estado
    const paintTask = (path: string) => {
      if (watched.has(span) || !taskReference(path)) return;
      anchor.classList.add('internal-link');
      anchor.dataset.internalPath = path;
      watched.set(span, mountBoardReferences(span, this.basePath ?? null, vaultApi, () => view.requestMeasure()));
    };
    // `[[ado-1]]` no nombra el tablero: se sabe al resolverlo
    const known = this.resolvedPath || resolvedLinkCache.get(cacheKey);
    paintTask(this.token.target);
    if (known && this.token.displayText === this.token.target) paintTask(known);

    // Precargar en caché si aún no está
    if (!resolvedLinkCache.has(cacheKey)) {
      vaultApi.resolveVaultLink(this.token.target, this.basePath).then((resolved) => {
        if (resolved) {
          resolvedLinkCache.set(cacheKey, resolved);
          anchor.title = resolved;
          if (this.token.displayText === this.token.target) paintTask(resolved);
        }
      });
    }

    return span;
  }

  destroy(dom: HTMLElement): void {
    watched.get(dom)?.();
    watched.delete(dom);
  }

  ignoreEvent(event: Event): boolean {
    // Permitir clic para navegar sin mover el cursor inmediatamente
    if (event.type === 'click') return true;
    return false;
  }
}

function buildWikilinkDecorations(state: EditorState): DecorationSet {
  try {
    const widgets: any[] = [];
    const selectionRanges = state.selection.ranges;
    const basePath = state.facet(activeFilePathFacet);
    const doc = state.doc;

    for (let i = 1; i <= doc.lines; i++) {
      const line = doc.line(i);
      const tokens = extractWikilinkTokens(line.text, line.from);

      for (const token of tokens) {
        // Los archivos de imagen son gestionados visualmente por image-extension
        if (token.isImage) continue;
        // Un embed solo es un enlace si apunta a una nota; el resto (Excalidraw, PDF...) no se toca
        if (token.isEmbed && !isNoteTarget(token.target)) continue;

        const hasCursor = selectionRanges.some(
          (r) => r.from <= token.to && r.to >= token.from
        );

        if (!hasCursor) {
          const cacheKey = `${basePath || ''}::${token.target}`;
          const resolved = resolvedLinkCache.get(cacheKey);
          const deco = Decoration.replace({
            widget: new WikilinkWidget(token, resolved, basePath),
            inclusive: false,
          });
          widgets.push(deco.range(token.from, token.to));
        }
      }
    }

    widgets.sort((a, b) => a.from - b.from);
    return Decoration.set(widgets, true);
  } catch (err) {
    console.error('Error generando decoraciones de WikiLinks:', err);
    return Decoration.none;
  }
}

export const wikilinkLivePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildWikilinkDecorations(state);
  },
  update(decorations, transaction) {
    if (transaction.docChanged || transaction.selection) {
      return buildWikilinkDecorations(transaction.state);
    }
    return decorations;
  },
  provide(field) {
    return EditorView.decorations.from(field);
  },
});

const MD_LINK_RE = /(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;

/** Permite abrir con Ctrl+clic (Cmd+clic en macOS) enlaces o embeds incluso en texto crudo. */
export const ctrlClickLinkExtension = EditorView.domEventHandlers({
  click(event, view) {
    if (!(event.ctrlKey || event.metaKey)) return false;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos == null) return false;
    const line = view.state.doc.lineAt(pos);
    const onNav = view.state.facet(onNavigateFacet);

    const openTarget = (raw: string) => {
      event.preventDefault();
      event.stopPropagation();
      if (/^(?:https?:\/\/|mailto:|tel:)/i.test(raw)) {
        window.open(raw, '_blank', 'noopener,noreferrer');
      } else {
        let decoded = raw;
        try {
          decoded = decodeURIComponent(raw);
        } catch {
          // Mantener original si contiene un `%` literal
        }
        onNav(decoded, { newTab: true });
      }
      return true;
    };

    for (const tok of extractImageTokens(line.text, line.from)) {
      if (pos >= tok.from && pos <= tok.to) return openTarget(tok.src);
    }
    for (const tok of extractWikilinkTokens(line.text, line.from)) {
      if (pos >= tok.from && pos <= tok.to) {
        const target = tok.anchor && !tok.target.includes('#') ? `${tok.target}#${tok.anchor}` : tok.target;
        return openTarget(target);
      }
    }
    MD_LINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = MD_LINK_RE.exec(line.text)) !== null) {
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (pos >= from && pos <= to) return openTarget(m[1]);
    }
    return false;
  },
});
