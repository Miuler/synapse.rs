<script lang="ts">
  import { lineOfTableRow, tableLineRanges, tableRowAtLine } from '../lib/table-anchor';
  import { onMount, onDestroy, untrack, tick } from 'svelte';
  import { basicSetup } from 'codemirror';
  import { EditorView, keymap, type ViewUpdate } from '@codemirror/view';
  import { EditorState, Compartment, Prec, type Text } from '@codemirror/state';
  import { markdown } from '@codemirror/lang-markdown';
  import { noSetextLezer } from '@shared/lib/markdown-no-setext';
  import { yamlFrontmatter } from '@codemirror/lang-yaml';
  import { highlightLivePreviewPlugin } from '../lib/highlight-extension';
  import { mermaidLanguageDescription } from 'codemirror-lang-mermaid';
  import { languages } from '@codemirror/language-data';
  import { syntaxHighlighting, HighlightStyle, foldEffect, unfoldEffect, foldService } from '@codemirror/language';
  import { tags } from '@lezer/highlight';
  import { getCM, vim } from '@replit/codemirror-vim';
  import { MarkKeyReader, PositionMarks } from '../lib/position-marks';
  import { undoRedoExtension, saveEditorHistory, restoreEditorState } from '@shared/lib/editor-history';
  import { commentExtension } from '@shared/lib/editor-comment';
  import { openSearchPanel, searchKeymap, setSearchQuery, SearchQuery } from '@codemirror/search';
  import { mermaidLivePreviewField, activeFilePathFacet } from '../lib/mermaid-extension';
  import { imageLivePreviewField } from '../lib/image-extension';
  import { youtubeLivePreviewField } from '../lib/youtube-extension';
  import { t } from '@shared/lib/i18n';
  import { inlinePreviewPlugin } from '../lib/inline-preview';
  import { frontmatterGuard, frontmatterWrite, hiddenFrontmatterEnd, showFrontmatterYaml } from '../lib/frontmatter-guard';
  import { Strikethrough } from '@lezer/markdown';
  import { tableLivePreviewField, tableRawField } from '../lib/table-extension';
  import type { MarkdownViewMode } from '@entities/vault-item';
  import type { GitFileStatusKind } from '@shared/repositories';
  import { wikilinkLivePreviewField, ctrlClickLinkExtension, onNavigateFacet } from '../lib/wikilink-extension';
  import { boardLivePreviewField } from '../lib/board-extension';
  import { findHeadingLine, extractHeadingTree, flattenHeadings, normalizeHeadingText, type HeadingTarget } from '../lib/heading-anchor';
  import { wikilinkAutocomplete } from '../lib/wikilink-autocomplete';
  import { imagePasteExtension } from '../lib/image-paste';
  import { taskToggleExtension } from '../lib/task-toggle';
  import { calloutLiveExtension } from '../lib/callout-extension';
  import MarkdownReadingView from './MarkdownReadingView.svelte';
  import NoteProperties from './NoteProperties.svelte';
  import { InsertMenu } from '@shared/ui/markdown-tools';
  import { placeCursorOnBlankLine } from '@shared/lib/markdown-format';
  import BoardInsertDialog from './BoardInsertDialog.svelte';
  import { extractFrontmatterAndBody, replaceFrontmatter } from '../lib/frontmatter-extractor';
  import { appSettings } from '@entities/settings';
  import { useWallpaper } from '@entities/settings';
  import { recordSpan } from '@shared/lib/perf-probe';
  import { lineKeymap, minimalChange, foldAllLevels, registerVimFolding, unfoldAll, renameOccurrencesKeymap, markdownNumberedHeadingsExtension, gitDiffGutter, setGitBaseContent } from '@shared/ui/code-editor';

  registerVimFolding();

  export interface SelectionInfo {
    hasSelection: boolean;
    selectedWords: number;
    selectedChars: number;
    selectedLines: number;
    selectedCols: number;
    cursorLine: number;
    cursorCol: number;
  }

  interface Props {
    content: string;
    filePath?: string | null;
    isMarkdown?: boolean;
    readOnly?: boolean;
    vimMode?: boolean;
    softWrap?: boolean;
    viewMode?: MarkdownViewMode;
    isActive?: boolean;
    scrollToTerms?: string[];
    scrollToHeading?: HeadingTarget;
    editorExtensions?: any[];
    onNavigate?: (path: string, options?: { newTab?: boolean }) => void;
    onChange?: (markdown: string) => void;
    onSelectionChange?: (info: SelectionInfo) => void;
    /** Línea (base 0) del título en el que está la parte de arriba de la vista; -1 antes del primero. */
    onHeadingLineChange?: (line: number) => void;
    /** Salto dentro de la nota (índice, enlace `#ancla`, marca `'{letra}`): líneas del archivo (base 1) de origen y destino. */
    onJump?: (from: number, to: number) => void;
    /** Contenido base de Git (HEAD) para mostrar indicadores de líneas nuevas/modificadas en el gutter. */
    gitBaseContent?: string | null;
    gitStatuses?: Record<string, GitFileStatusKind>;
    lockedFiles?: Set<string>;
    headingStyleMode?: 'hierarchy' | 'numbered';
  }

  let {
    content = '',
    filePath = null,
    isMarkdown = true,
    readOnly = false,
    vimMode = false,
    softWrap = true,
    viewMode = 'live',
    isActive = true,
    scrollToTerms = [],
    scrollToHeading,
    editorExtensions = [],
    onNavigate,
    onChange,
    onSelectionChange,
    onHeadingLineChange,
    onJump,
    gitBaseContent = null,
    gitStatuses = {},
    lockedFiles,
    headingStyleMode = 'hierarchy',
  }: Props = $props();

  let containerRef = $state<HTMLDivElement | null>(null);
  let editorView: EditorView | null = null;
  let isInternalUpdate = false;
  let lastContent = $state(untrack(() => content));

  const readOnlyCompartment = new Compartment();
  const vimCompartment = new Compartment();
  const softWrapCompartment = new Compartment();
  const numberingCompartment = new Compartment();
  const viewModeCompartment = new Compartment();
  const filePathCompartment = new Compartment();
  const onNavigateCompartment = new Compartment();
  const pluginExtensionsCompartment = new Compartment();

  let readingViewRef = $state<any>(null);

  // Los index.md llevan el fondo de la pestaña vacía como marca de agua
  const wallpaper = useWallpaper();
  const indexWallpaper = $derived(
    isMarkdown && /(^|\/)index\.md$/i.test(filePath ?? '') ? wallpaper.style : undefined,
  );

  export function triggerSearch() {
    if (viewMode === 'reading') {
      readingViewRef?.triggerSearch();
      return;
    }
    if (editorView) {
      openSearchPanel(editorView as any);
    }
  }

  /** Menú «Insertar»: solo al pulsar el botón derecho en una línea en blanco; en el texto sigue el menú nativo. */
  let insertMenu = $state<{ x: number; y: number } | null>(null);
  let boardDialog = $state<'task' | 'block' | null>(null);

  function handleEditorContextMenu(event: MouseEvent) {
    if (!isMarkdown || !editorView) return;
    if (placeCursorOnBlankLine(editorView, event)) insertMenu = { x: event.clientX, y: event.clientY };
  }

  export function getView(): EditorView | null {
    return editorView;
  }

  export function focus() {
    if (viewMode === 'reading') {
      readingViewRef?.focus();
    } else if (editorView) {
      editorView.requestMeasure();
      editorView.focus();
    }
  }

  /** Posición actual (línea del archivo, base 1): el cursor al editar, el título visible al leer. */
  export function getPosition(): number | undefined {
    if (viewMode === 'reading') return currentHeadingLine() + 1 || 1;
    return editorView ? editorView.state.doc.lineAt(editorView.state.selection.main.head).number : undefined;
  }

  /** Lleva a una posición de `getPosition`; `false` si el visor aún no está listo. */
  export function goToPosition(line: number): boolean {
    if (viewMode === 'reading') {
      if (!readingViewRef) return false;
      const h = [...flatHeadings].reverse().find((x) => x.line <= line - 1);
      if (h) readingViewRef.goToHeading(h.raw);
      else readingViewRef.scrollToTop();
      return true;
    }
    if (!editorView) return false;
    const target = editorView.state.doc.line(Math.min(Math.max(line, 1), editorView.state.doc.lines));
    editorView.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'center' }) });
    return true;
  }

  // Marcas al estilo de Vim (`m{letra}`, `'{letra}`, `` `{letra} ``): las mismas en lectura y edición, mientras la pestaña siga abierta
  const marks = new PositionMarks();
  const markKeys = new MarkKeyReader();

  /** Atiende una tecla de las marcas; `true` si era suya. */
  function handleMarkKey(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) {
      markKeys.reset();
      return false;
    }
    const r = markKeys.feed(e.key);
    if (!r) return false;
    if (r.kind === 'set') setMark(r.letter);
    else if (r.kind === 'jump') jumpToMark(r.letter, r.exact);
    return true;
  }

  function setMark(letter: string) {
    if (viewMode === 'reading') {
      const anchor = currentReadingAnchor();
      const line = anchor ? readingAnchorLine(content.split('\n'), anchor) + 1 : 1;
      marks.set(letter, { line, ch: 0 });
      return;
    }
    if (!editorView) return;
    const head = editorView.state.selection.main.head;
    const line = editorView.state.doc.lineAt(head);
    marks.set(letter, { line: line.number, ch: head - line.from });
  }

  function jumpToMark(letter: string, exact: boolean) {
    const mark = marks.get(letter);
    if (!mark) return;
    // Se avisa antes de mover: al editar, el cambio de cursor que sigue ya no cuenta como otro salto
    const from = getPosition();
    if (from && from !== mark.line) onJump?.(from, mark.line);
    if (viewMode === 'reading') {
      if (mark.line <= 1) readingViewRef?.scrollToTop();
      else scrollReadingToEditorAnchor(mark.line - 1);
      return;
    }
    if (!editorView) return;
    const doc = editorView.state.doc;
    const line = doc.line(Math.min(Math.max(mark.line, 1), doc.lines));
    const ch = exact ? Math.min(mark.ch, line.length) : (/^\s*/.exec(line.text)?.[0].length ?? 0);
    editorView.dispatch({ selection: { anchor: line.from + ch }, effects: EditorView.scrollIntoView(line.from + ch, { y: 'center' }) });
  }

  /** Al editar con Vim, las marcas se atienden antes que el propio Vim (que tiene las suyas, separadas de lectura). */
  const markKeysExtension = Prec.highest(
    EditorView.domEventHandlers({
      keydown(e, view) {
        const vimState = getCM(view)?.state.vim;
        if (!vimState || vimState.insertMode || vimState.visualMode) {
          markKeys.reset();
          return false;
        }
        // A media orden de Vim (`d`, `f`, `r`, un número…) la tecla es suya
        const input = vimState.inputState;
        if (!markKeys.pending && (input.keyBuffer.length || input.operator || input.prefixRepeat.length || input.motionRepeat.length)) return false;
        if (!handleMarkKey(e)) return false;
        e.preventDefault();
        return true;
      },
    }),
  );

  /** Mantiene las marcas en su texto cuando cambia el documento al editar. */
  function remapMarks(update: ViewUpdate) {
    const before = update.startState.doc;
    const after = update.state.doc;
    marks.remap((m) => {
      const old = before.line(Math.min(Math.max(m.line, 1), before.lines));
      const pos = update.changes.mapPos(old.from + Math.min(m.ch, old.length), 1);
      const line = after.lineAt(pos);
      return { line: line.number, ch: pos - line.from };
    });
  }

  /** Pliega o despliega todos los títulos, en lectura o en edición. */
  export function foldAllHeadings(fold: boolean) {
    if (viewMode === 'reading') readingViewRef?.foldAllHeadings(fold);
    else if (editorView) (fold ? foldAllLevels : unfoldAll)(editorView);
  }

  /** Lleva al título o subtítulo con ese texto; si no hay ninguno, busca el texto como cualquier otro término. */
  export function goToHeading(heading: string) {
    if (!heading) return;
    if (viewMode === 'reading') {
      readingViewRef?.goToHeading(heading);
      return;
    }
    if (!editorView) return;
    const doc = editorView.state.doc;
    const index = findHeadingLine(doc.iterLines(), heading);
    if (index === -1) {
      scrollToMatch([heading]);
      return;
    }
    const line = doc.line(index + 1);
    editorView.dispatch({
      selection: { anchor: line.to },
      effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 12 }),
    });
    editorView.focus();
  }

  // Título actual según el scroll: se calcula como mucho una vez por cuadro y solo se avisa si cambia.
  let wrapperRef = $state<HTMLDivElement | null>(null);
  let flatHeadings = $derived(isMarkdown ? flattenHeadings(extractHeadingTree(content)) : []);
  let headingFrame = 0;
  let lastHeadingLine: number | null = null;

  function currentHeadingLine(): number {
    if (flatHeadings.length === 0 || !wrapperRef) return -1;
    const top = wrapperRef.getBoundingClientRect().top + 24;
    if (viewMode === 'reading') {
      const root = wrapperRef.querySelector('.reading-view, .markdown-body') ?? wrapperRef;
      let line = -1;
      let k = 0;
      for (const el of root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) {
        if (el.closest('.note-embed')) continue;
        // Dentro de una sección plegada: no está en pantalla
        const folded = el.getClientRects().length === 0;
        const text = normalizeHeadingText(el.textContent ?? '');
        let j = k;
        while (j < flatHeadings.length && normalizeHeadingText(flatHeadings[j].raw) !== text) j++;
        if (j === flatHeadings.length) continue;
        k = j + 1;
        if (folded) continue;
        if (el.getBoundingClientRect().top > top) break;
        line = flatHeadings[j].line;
      }
      return line;
    }
    if (!editorView) return -1;
    if (editorView.scrollDOM.scrollTop <= 0) return -1;
    const block = editorView.lineBlockAtHeight(top - editorView.documentTop);
    const lineNo = editorView.state.doc.lineAt(Math.min(block.from, editorView.state.doc.length)).number - 1;
    let line = -1;
    for (const h of flatHeadings) {
      if (h.line > lineNo) break;
      line = h.line;
    }
    return line;
  }

  // Primer bloque visible en lectura: al pasar a edición, el cursor va a esa línea del archivo.
  let readingAnchor: { headingLine: number; text: string; tableRow?: { table: number; row: number } } | null = null;

  /** Tablas de la nota en lectura (sin las de notas incrustadas); vacío si no casan con las del archivo. */
  function readingTables(lines: string[]): HTMLTableElement[] {
    const tables = [...(wrapperRef?.querySelectorAll<HTMLTableElement>('.markdown-body table') ?? [])].filter(
      (t) => !t.closest('.note-embed'),
    );
    return tables.length === tableLineRanges(lines).length ? tables : [];
  }

  function captureReadingAnchor() {
    readingAnchor = currentReadingAnchor() ?? readingAnchor;
  }

  function currentReadingAnchor(): typeof readingAnchor {
    const root = wrapperRef?.querySelector('.markdown-body');
    if (!root || !wrapperRef) return null;
    const top = wrapperRef.getBoundingClientRect().top + 4;
    for (const block of root.children) {
      if (block.getBoundingClientRect().bottom <= top) continue;
      const text = (block.textContent ?? '').trim().split('\n')[0].trim();
      // En una tabla larga, la primera fila visible y no el principio de la tabla
      const tables = block.matches('table') || block.querySelector('table') ? readingTables(content.split('\n')) : [];
      const table = tables.findIndex((t) => {
        const r = t.getBoundingClientRect();
        return block.contains(t) && r.top <= top && r.bottom > top;
      });
      const row = table < 0 ? -1 : [...tables[table].rows].findIndex((tr) => tr.getBoundingClientRect().bottom > top);
      return { headingLine: currentHeadingLine(), text, tableRow: row > 0 ? { table, row } : undefined };
    }
    return null;
  }

  /** Línea (base 0) del archivo de un ancla de lectura. */
  function readingAnchorLine(lines: string[], anchor: NonNullable<typeof readingAnchor>): number {
    const rowLine = anchor.tableRow ? lineOfTableRow(lines, anchor.tableRow.table, anchor.tableRow.row) : null;
    return rowLine ?? findAnchorLine(lines, anchor);
  }

  /** Línea (base 0) del archivo donde está el texto del bloque, buscando desde su título. */
  function findAnchorLine(lines: string[], anchor: { headingLine: number; text: string }): number {
    const wanted = normalizeHeadingText(anchor.text).slice(0, 40);
    const start = Math.max(0, anchor.headingLine);
    if (wanted) {
      for (let i = start; i < lines.length; i++) {
        if (normalizeHeadingText(lines[i]).includes(wanted)) return i;
      }
    }
    return start;
  }

  function placeCursorAtReadingAnchor() {
    const anchor = readingAnchor;
    if (!editorView || !anchor) return;
    const doc = editorView.state.doc;
    const lines = doc.toString().split('\n');
    const rowLine = anchor.tableRow ? lineOfTableRow(lines, anchor.tableRow.table, anchor.tableRow.row) : null;
    const index = rowLine ?? findAnchorLine(lines, anchor);
    if (index === 0 && anchor.headingLine < 0 && !anchor.text) return;
    const line = doc.line(Math.min(index + 1, doc.lines));
    editorView.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 8 }),
    });
    // En el editor visual la tabla es un solo bloque: hay que llevar arriba la fila dentro de él
    if (anchor.tableRow && rowLine !== null) scrollWidgetRow(line.from, anchor.tableRow.row);
  }

  function tableWidgets(view: EditorView): HTMLElement[] {
    return [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-table-widget-container')];
  }

  function scrollWidgetRow(rowFrom: number, row: number, attempts = 10) {
    requestAnimationFrame(() => {
      const view = editorView;
      if (!view) return;
      // La tabla del cursor: la última que empieza antes de la fila
      const widget = tableWidgets(view).filter((w) => view.posAtDOM(w) <= rowFrom).pop();
      const rowEl = widget?.querySelectorAll<HTMLElement>('tbody tr')[row - 1];
      if (rowEl) rowEl.scrollIntoView({ block: 'start' });
      else if (attempts > 0) scrollWidgetRow(rowFrom, row, attempts - 1);
    });
  }

  // Primera línea visible al editar: al volver a lectura, se lleva esa parte del documento arriba.
  let editorAnchorLine: number | null = null;

  function captureEditorAnchor() {
    if (!editorView || !wrapperRef) return;
    const top = editorView.scrollDOM.getBoundingClientRect().top + 4;
    const block = editorView.lineBlockAtHeight(top - editorView.documentTop);
    editorAnchorLine = editorView.state.doc.lineAt(Math.min(block.from, editorView.state.doc.length)).number - 1;
    // Dentro de una tabla visual, la primera fila visible y no el principio de la tabla
    const widget = tableWidgets(editorView).find((w) => editorView!.posAtDOM(w) === block.from);
    if (widget) {
      const row = [...widget.querySelectorAll('tbody tr')].findIndex((tr) => tr.getBoundingClientRect().bottom > top);
      // Cabecera y separador van antes de la primera fila
      if (row >= 0) editorAnchorLine += row + 2;
    }
  }

  /** Solo letras y números, para comparar una línea del archivo con el texto renderizado. */
  const plainText = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  function scrollReadingToEditorAnchor(lineNo = editorAnchorLine): HTMLElement | undefined {
    const root = wrapperRef?.querySelector<HTMLElement>('.markdown-body');
    if (lineNo === null || !root) return;
    if (lineNo === 0) return;
    const lines = content.split('\n');
    const tableRow = tableRowAtLine(lines, lineNo);
    const rowEl = tableRow && tableRow.row > 0 ? readingTables(lines)[tableRow.table]?.rows[tableRow.row] : undefined;
    if (rowEl) {
      readingViewRef?.reveal(rowEl);
      rowEl.scrollIntoView({ block: 'start' });
      return rowEl;
    }
    // Texto de la primera línea con contenido desde la línea visible
    let wanted = '';
    for (let i = lineNo; i < lines.length && !wanted; i++) wanted = plainText(lines[i]).slice(0, 30);
    // Título bajo el que está esa línea, para no confundir textos repetidos
    let headingIdx = -1;
    for (let j = 0; j < flatHeadings.length && flatHeadings[j].line <= lineNo; j++) headingIdx = j;

    const blocks = Array.from(root.children) as HTMLElement[];
    let start = 0;
    if (headingIdx >= 0) {
      let k = 0;
      for (let b = 0; b < blocks.length; b++) {
        const el = blocks[b];
        if (!/^H[1-6]$/.test(el.tagName)) continue;
        const text = normalizeHeadingText(el.textContent ?? '');
        while (k < flatHeadings.length && normalizeHeadingText(flatHeadings[k].raw) !== text) k++;
        if (k === flatHeadings.length) break;
        if (k === headingIdx) {
          start = b;
          break;
        }
        k++;
      }
    }
    let target: HTMLElement | undefined = blocks[start];
    if (wanted) {
      const rest = blocks.slice(start);
      target =
        rest.find((el) => plainText(el.textContent ?? '').startsWith(wanted)) ??
        rest.find((el) => plainText(el.textContent ?? '').includes(wanted)) ??
        target;
    }
    if (target) readingViewRef?.reveal(target);
    target?.scrollIntoView({ block: 'start' });
    return target;
  }

  // Volviendo de edición: la posición se recupera cuando la lectura (que se crea de nuevo) ha pintado
  // la nota, lo que tarda según sus enlaces e incrustaciones.
  let restoringReading = false;
  let releaseReadingHold: (() => void) | null = null;
  /** Tiempo sin cambios de tamaño tras el que se deja de sujetar la posición. */
  const READING_HOLD_MS = 3000;

  /** Mantiene `target` arriba mientras cargan imágenes y diagramas; cualquier acción del usuario lo suelta. */
  function holdInView(target: HTMLElement) {
    const article = target.closest('.markdown-body');
    if (!article) return;
    const inputs = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const;
    const release = () => {
      observer.disconnect();
      clearTimeout(timer);
      for (const type of inputs) window.removeEventListener(type, release, true);
      releaseReadingHold = null;
    };
    const observer = new ResizeObserver(() => {
      if (!target.isConnected) return release();
      target.scrollIntoView({ block: 'start' });
      clearTimeout(timer);
      timer = setTimeout(release, READING_HOLD_MS);
    });
    let timer = setTimeout(release, READING_HOLD_MS);
    for (const type of inputs) window.addEventListener(type, release, true);
    observer.observe(article);
    releaseReadingHold = release;
  }

  function onReadingRendered() {
    if (!restoringReading) return;
    restoringReading = false;
    // Un destino nuevo (un título o una búsqueda) manda sobre la posición que se tenía
    if (readingHeading || readingTerms.length) return;
    const target = scrollReadingToEditorAnchor();
    if (target) holdInView(target);
  }

  // Destinos de navegación ya atendidos editando: al volver a lectura no se salta otra vez a ellos
  let editedHeading = $state.raw<HeadingTarget>();
  let editedTerms = $state.raw<string[]>();
  $effect(() => {
    if (viewMode === 'reading') return;
    editedHeading = scrollToHeading;
    editedTerms = scrollToTerms;
  });
  let readingHeading = $derived(scrollToHeading === editedHeading ? undefined : scrollToHeading);
  let readingTerms = $derived(scrollToTerms === editedTerms ? [] : scrollToTerms);

  function scheduleHeadingUpdate() {
    if (headingFrame) return;
    headingFrame = requestAnimationFrame(() => {
      headingFrame = 0;
      // Hasta recuperar la posición, lo que se ve en lectura no es donde está el usuario
      if (viewMode !== 'reading') captureEditorAnchor();
      else if (!restoringReading) captureReadingAnchor();
      if (!onHeadingLineChange) return;
      const line = currentHeadingLine();
      if (line !== lastHeadingLine) {
        lastHeadingLine = line;
        onHeadingLineChange?.(line);
      }
    });
  }

  $effect(() => {
    void flatHeadings;
    void viewMode;
    lastHeadingLine = null;
    // Tras pintar el contenido o cambiar de modo
    setTimeout(scheduleHeadingUpdate, 50);
  });

  // Una sola vez por búsqueda global: abre el buscador del editor con el término cargado.
  let lastAppliedTerms: string[] | null = null;
  function loadSearchTerm(terms: string[], term: string) {
    if (!editorView || lastAppliedTerms === terms) return;
    lastAppliedTerms = terms;
    editorView.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: term })) });
    openSearchPanel(editorView as any);
  }

  export function scrollToMatch(terms: string[]) {
    if (!terms || terms.length === 0) return;
    if (viewMode === 'reading') {
      readingViewRef?.scrollToMatch(terms);
      return;
    }
    if (!editorView) return;
    const doc = editorView.state.doc.toString().toLowerCase();
    for (const term of terms) {
      const cleanTerm = term.trim().toLowerCase();
      if (!cleanTerm) continue;
      const index = doc.indexOf(cleanTerm);
      if (index !== -1) {
        editorView.dispatch({
          selection: { anchor: index, head: index + cleanTerm.length },
          scrollIntoView: true,
        });
        loadSearchTerm(terms, term.trim());
        editorView.focus();
        break;
      }
    }
  }

  $effect(() => {
    if (scrollToTerms && scrollToTerms.length > 0) {
      tick().then(() => {
        scrollToMatch(scrollToTerms);
      });
    }
  });

  $effect(() => {
    const target = scrollToHeading;
    if (target) {
      tick().then(() => {
        // Se avisa antes de mover: al editar, el cambio de cursor que sigue ya no cuenta como otro salto
        const from = getPosition();
        const i = findHeadingLine(flatHeadings.map((h) => h.raw), target.text);
        if (from && i !== -1) onJump?.(from, flatHeadings[i].line + 1);
        goToHeading(target.text);
      });
    }
  });

  function emitSelectionInfo(state: EditorState) {
    if (!onSelectionChange) return;

    const mainSel = state.selection.main;
    const hasSelection = !mainSel.empty;
    const head = mainSel.head;
    const cursorLineObj = state.doc.lineAt(head);
    const cursorLine = cursorLineObj.number;
    const cursorCol = head - cursorLineObj.from + 1;

    if (hasSelection) {
      const from = mainSel.from;
      const to = mainSel.to;
      const selectedText = state.sliceDoc(from, to);
      const fromLine = state.doc.lineAt(from);
      const toLine = state.doc.lineAt(to);
      const selectedLines = toLine.number - fromLine.number + 1;
      const selectedChars = selectedText.length;
      const selectedCols = selectedLines === 1 ? (to - from) : selectedChars;
      const trimmed = selectedText.trim();
      const selectedWords = trimmed ? trimmed.split(/\s+/).length : 0;

      onSelectionChange({
        hasSelection: true,
        selectedWords,
        selectedChars,
        selectedLines,
        selectedCols,
        cursorLine,
        cursorCol,
      });
    } else {
      onSelectionChange({
        hasSelection: false,
        selectedWords: 0,
        selectedChars: 0,
        selectedLines: 1,
        selectedCols: 0,
        cursorLine,
        cursorCol,
      });
    }
  }

  // 1. Estilos y tema para modo Vista Previa en Vivo (Live Preview interactivo estilo Obsidian)
  const livePreviewHighlightStyle = HighlightStyle.define([
    // Títulos por nivel con las variables --hN-* de los temas (las mismas que en lectura)
    { tag: tags.heading1, fontFamily: 'var(--h1-font, inherit)', fontSize: 'var(--h1-size, 1.8em)', fontWeight: 'var(--h1-weight, 700)', color: 'var(--h1-color, var(--text-primary, #1f2328))' },
    { tag: tags.heading2, fontFamily: 'var(--h2-font, inherit)', fontSize: 'var(--h2-size, 1.45em)', fontWeight: 'var(--h2-weight, 700)', color: 'var(--h2-color, var(--text-primary, #1f2328))' },
    { tag: tags.heading3, fontFamily: 'var(--h3-font, inherit)', fontSize: 'var(--h3-size, 1.25em)', fontWeight: 'var(--h3-weight, 600)', color: 'var(--h3-color, var(--text-primary, #1f2328))' },
    { tag: tags.heading4, fontFamily: 'var(--h4-font, inherit)', fontSize: 'var(--h4-size, 1em)', fontWeight: 'var(--h4-weight, 600)', color: 'var(--h4-color, var(--text-primary, #1f2328))' },
    { tag: tags.heading5, fontFamily: 'var(--h5-font, inherit)', fontSize: 'var(--h5-size, 1em)', fontWeight: 'var(--h5-weight, 600)', color: 'var(--h5-color, var(--text-primary, #1f2328))' },
    { tag: tags.heading6, fontFamily: 'var(--h6-font, inherit)', fontSize: 'var(--h6-size, 1em)', fontWeight: 'var(--h6-weight, 600)', color: 'var(--h6-color, var(--text-primary, #1f2328))' },
    { tag: tags.processingInstruction, color: 'var(--text-secondary, #8c959f)', opacity: '0.6', fontWeight: '400' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strong, fontWeight: '700', color: 'var(--text-primary, #1f2328)' },
    { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--text-secondary, #656d76)' },
    { tag: tags.link, color: 'var(--accent, #0969da)', textDecoration: 'underline' },
    { tag: tags.url, color: 'var(--accent, #0969da)' },
    { tag: tags.monospace, fontFamily: 'var(--code-font, monospace)', color: 'var(--accent, #0969da)' },
    { tag: tags.quote, color: 'var(--text-secondary, #656d76)', fontStyle: 'italic' },
    { tag: tags.keyword, color: 'var(--syntax-keyword, #cf222e)', fontWeight: '600' },
    { tag: tags.comment, color: 'var(--syntax-comment, #6e7781)', fontStyle: 'italic' },
    // Código dentro de bloques ```lang: las mismas variables --syntax-* que usa la vista de lectura
    { tag: tags.string, color: 'var(--syntax-string, #0a3069)' },
    { tag: [tags.number, tags.operator], color: 'var(--syntax-number, #0550ae)' },
    { tag: [tags.bool, tags.null, tags.atom], color: 'var(--syntax-keyword, #cf222e)' },
    { tag: [tags.variableName, tags.propertyName, tags.definition(tags.propertyName)], color: 'var(--syntax-variable, #953800)' },
    { tag: [tags.typeName, tags.className], color: 'var(--syntax-type, #116329)' },
    { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--syntax-function, #8250df)' },
    { tag: tags.content, color: 'var(--text-primary, #1f2328)' },
  ]);

  /** Posición del final de la línea que cierra el frontmatter, o `null` si no hay bloque. */
  function frontmatterEnd(doc: Text): number | null {
    if (doc.lines < 2 || doc.line(1).text.trim() !== '---') return null;
    for (let ln = 2; ln <= Math.min(doc.lines, 100); ln++) {
      const t = doc.line(ln).text.trim();
      if (t === '---' || t === '...') return doc.line(ln).to;
    }
    return null;
  }

  /** Da al margen la flecha para volver a plegar el frontmatter una vez desplegado. */
  const frontmatterFolding = foldService.of((state, lineStart) => {
    const end = lineStart === 0 ? frontmatterEnd(state.doc) : null;
    return end === null ? null : { from: state.doc.line(1).to, to: end };
  });

  const livePreviewTheme = EditorView.theme({
    '&': {
      fontFamily: 'var(--font-text, var(--main-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)) !important',
      fontSize: 'calc(15.5px * var(--content-zoom, 1)) !important',
      lineHeight: '1.75 !important',
    },
    '.cm-scroller': {
      fontFamily: 'inherit !important',
    },
    '.cm-content': {
      fontFamily: 'inherit !important',
    },
    '.cm-line': {
      fontFamily: 'var(--font-text, var(--main-font, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif)) !important',
      fontSize: 'calc(15.5px * var(--content-zoom, 1)) !important',
      lineHeight: '1.75 !important',
      padding: '0 4px',
    },
    '.cm-wikilink-widget': {
      display: 'inline-flex',
      alignItems: 'baseline',
      verticalAlign: 'baseline',
    },
    '.cm-wikilink-anchor': {
      color: 'var(--accent, #0969da) !important',
      textDecoration: 'underline !important',
      textUnderlineOffset: '3px',
      cursor: 'pointer',
      fontWeight: '500',
    },
    '.cm-wikilink-anchor:hover': {
      opacity: '0.8',
    },
  });

  const livePreviewExtensions = [
    frontmatterFolding,
    frontmatterGuard,
    inlinePreviewPlugin,
    livePreviewTheme,
    syntaxHighlighting(livePreviewHighlightStyle),
    mermaidLivePreviewField,
    boardLivePreviewField,
    imageLivePreviewField,
    youtubeLivePreviewField,
    tableRawField,
    tableLivePreviewField,
    calloutLiveExtension,
    wikilinkLivePreviewField,
    ctrlClickLinkExtension,
  ];

  // 2. Estilos y tema para modo Fuente puro (Source Mode monospaciado sin sustituciones de diagramas)
  const sourceModeHighlightStyle = HighlightStyle.define([
    { tag: tags.heading, fontWeight: 'bold', color: 'var(--accent, #0969da)' },
    { tag: tags.emphasis, fontStyle: 'italic', color: 'var(--text-primary, #1f2328)' },
    { tag: tags.strong, fontWeight: 'bold', color: 'var(--text-primary, #1f2328)' },
    { tag: tags.strikethrough, textDecoration: 'line-through' },
    { tag: tags.link, color: 'var(--accent, #0969da)', textDecoration: 'underline' },
    { tag: tags.url, color: 'var(--accent, #0969da)' },
    { tag: tags.monospace, color: 'var(--accent, #0969da)' },
    { tag: tags.quote, color: 'var(--text-secondary, #656d76)' },
    { tag: tags.keyword, color: 'var(--syntax-keyword, #cf222e)', fontWeight: 'bold' },
    { tag: tags.comment, color: 'var(--syntax-comment, #6e7781)', fontStyle: 'italic' },
    { tag: tags.content, color: 'var(--text-primary, #1f2328)' },
    { tag: tags.processingInstruction, color: 'var(--accent, #0969da)' },
  ]);

  const sourceModeTheme = EditorView.theme({
    '&': {
      fontFamily: 'var(--code-font, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace) !important',
      fontSize: 'calc(13.5px * var(--content-zoom, 1)) !important',
      lineHeight: '1.6 !important',
    },
    '.cm-scroller': {
      fontFamily: 'inherit !important',
    },
    '.cm-content': {
      fontFamily: 'inherit !important',
    },
    '.cm-line': {
      fontFamily: 'inherit !important',
      fontSize: 'calc(13.5px * var(--content-zoom, 1)) !important',
      lineHeight: '1.6 !important',
      padding: '0 4px',
    },
  });

  const sourceModeExtensions = [
    frontmatterFolding,
    sourceModeTheme,
    syntaxHighlighting(sourceModeHighlightStyle),
  ];

  const baseEditorTheme = EditorView.theme({
    '&': {
      height: '100%',
      width: '100%',
      flex: '1 1 auto',
      minHeight: '0',
      backgroundColor: 'transparent',
      color: 'var(--text-primary, #1f2328)',
    },
    '.cm-scroller': {
      overflow: 'auto',
      height: '100%',
      flex: '1 1 auto',
      minHeight: '0',
    },
    '.cm-content': {
      padding: '16px 24px',
      maxWidth: '100%',
      boxSizing: 'border-box',
      minHeight: '100%',
    },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--text-secondary, #8c959f)',
      borderRight: '1px solid var(--border-primary, #d0d7de)',
      paddingRight: '4px',
    },
    '.cm-activeLine': {
      backgroundColor: 'var(--accent-bg, rgba(9, 105, 218, 0.04))',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)',
      color: 'var(--accent, #0969da)',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--text-primary, #1f2328)',
    },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
      backgroundColor: 'color-mix(in srgb, var(--accent) 25%, transparent) !important',
    },
    '.cm-panels': {
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      color: 'var(--text-primary, #1f2328)',
    },
    '.cm-panels-bottom': {
      borderTop: '1px solid var(--border-primary, #d0d7de)',
    },
    // Búsqueda de Vim (`/`): sin esto el campo hereda el fondo claro por defecto de CodeMirror y
    // en tema oscuro el texto (blanco) no se ve.
    '.cm-vim-panel': {
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      color: 'var(--text-primary, #1f2328)',
      fontFamily: 'var(--code-font, monospace)',
      padding: '2px 10px',
    },
    '.cm-vim-panel input': {
      color: 'inherit',
      font: 'inherit',
      caretColor: 'var(--accent, #0969da)',
      flex: '1',
      minWidth: '0',
    },
    '.cm-panel.cm-search': {
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      color: 'var(--text-primary, #1f2328)',
      borderBottom: '1px solid var(--border-primary, #d0d7de)',
      padding: '6px 12px',
    },
    '.cm-textfield': {
      backgroundColor: 'var(--bg-primary, #ffffff)',
      color: 'var(--text-primary, #1f2328)',
      border: '1px solid var(--border-primary, #d0d7de)',
      borderRadius: '4px',
      padding: '3px 8px',
    },
    '.cm-button': {
      backgroundColor: 'var(--bg-primary, #ffffff)',
      color: 'var(--text-primary, #1f2328)',
      border: '1px solid var(--border-primary, #d0d7de)',
      borderRadius: '4px',
      backgroundImage: 'none',
      padding: '3px 10px',
      cursor: 'pointer',
    },
    '.cm-button:hover': {
      backgroundColor: 'var(--accent-bg, rgba(9, 105, 218, 0.1))',
      borderColor: 'var(--accent, #0969da)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    /* Miniatura de YouTube bajo la línea con el link */
    '.cm-youtube-widget-wrapper': {
      display: 'block',
      padding: '4px 0 12px 0',
    },
    '.cm-youtube-card': {
      display: 'inline-block',
      position: 'relative',
      maxWidth: '360px',
      borderRadius: '8px',
      overflow: 'hidden',
      border: '1px solid var(--border-primary, #d0d7de)',
      lineHeight: '0',
    },
    '.cm-youtube-thumb': {
      display: 'block',
      width: '100%',
    },
    '.cm-youtube-play': {
      position: 'absolute',
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      padding: '8px 14px',
      borderRadius: '10px',
      backgroundColor: 'color-mix(in srgb, var(--text-primary) 70%, transparent)',
      color: 'var(--bg-primary)',
      fontSize: 'calc(18px * var(--content-zoom, 1))',
      lineHeight: '1',
    },
    /* Estilos del widget de imagen interactivo en CodeMirror */
    '.cm-image-widget-wrapper': {
      display: 'block',
      padding: '12px 0 16px 0',
      textAlign: 'center',
    },
    '.cm-image-card': {
      display: 'inline-block',
      maxWidth: '100%',
      position: 'relative',
      borderRadius: '8px',
      overflow: 'hidden',
      border: '1px solid var(--border-primary, #d0d7de)',
      backgroundColor: 'var(--bg-primary, #ffffff)',
      boxShadow: 'var(--card-shadow, 0 2px 8px rgba(0, 0, 0, 0.04))',
      transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
    },
    '.cm-image-card:hover': {
      borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
      boxShadow: 'var(--card-shadow-hover, 0 4px 12px rgba(0, 0, 0, 0.08))',
    },
    '.cm-image-actions': {
      position: 'absolute',
      top: '8px',
      right: '8px',
      opacity: '0',
      transition: 'opacity 0.2s ease',
      zIndex: '2',
    },
    '.cm-image-card:hover .cm-image-actions': {
      opacity: '1',
    },
    '.cm-image-action-btn': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      fontSize: 'calc(11px * var(--content-zoom, 1))',
      fontWeight: '500',
      padding: '3px 8px',
      borderRadius: '4px',
      border: '1px solid var(--border-primary, #d0d7de)',
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      backdropFilter: 'blur(4px)',
      color: 'var(--text-secondary, #656d76)',
      cursor: 'pointer',
      boxShadow: 'var(--card-shadow)',
    },
    '.cm-image-action-btn:hover': {
      color: 'var(--accent, #0969da)',
      borderColor: 'var(--accent, #0969da)',
      backgroundColor: 'var(--bg-primary, #ffffff)',
    },
    '.cm-image-content': {
      position: 'relative',
      minHeight: '40px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '4px',
    },
    '.cm-image-element': {
      display: 'block',
      maxWidth: '100%',
      height: 'auto',
      borderRadius: '6px',
      cursor: 'pointer',
    },
    '.cm-image-caption': {
      padding: '6px 12px',
      fontSize: 'calc(12px * var(--content-zoom, 1))',
      fontStyle: 'italic',
      color: 'var(--text-secondary, #656d76)',
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      borderTop: '1px solid var(--border-primary, #d0d7de)',
      textAlign: 'center',
    },
    '.cm-image-loading': {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '20px 28px',
      color: 'var(--text-secondary, #656d76)',
      fontSize: 'calc(12.5px * var(--content-zoom, 1))',
    },
    '.cm-image-spinner': {
      width: '14px',
      height: '14px',
      border: '2px solid var(--border-primary, #d0d7de)',
      borderTopColor: 'var(--accent, #0969da)',
      borderRadius: '50%',
      animation: 'spin 0.6s linear infinite',
    },
    '.cm-image-error': {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '12px 18px',
      color: 'var(--error-text, #cf222e)',
      backgroundColor: 'var(--error-bg, #ffebe9)',
      border: '1px solid var(--error-border, rgba(207, 34, 46, 0.3))',
      fontSize: 'calc(12px * var(--content-zoom, 1))',
    },
    '.cm-image-error code': {
      fontFamily: 'var(--code-font, monospace)',
      fontSize: 'calc(11px * var(--content-zoom, 1))',
    },
    /* Estilos del widget de diagrama Mermaid dentro de CodeMirror */
    '.cm-mermaid-widget-wrapper': {
      margin: '14px 0 18px 0',
      border: '1px solid var(--border-primary, #d0d7de)',
      borderRadius: '8px',
      overflow: 'hidden',
      backgroundColor: 'var(--bg-primary, #ffffff)',
      boxShadow: 'var(--card-shadow, 0 2px 8px rgba(0, 0, 0, 0.04))',
      transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
    },
    '.cm-mermaid-widget-wrapper:hover': {
      borderColor: 'color-mix(in srgb, var(--accent) 40%, transparent)',
      boxShadow: 'var(--card-shadow-hover, 0 4px 14px rgba(0, 0, 0, 0.07))',
    },
    '.cm-mermaid-widget-wrapper.is-live-edit': {
      borderStyle: 'dashed',
      borderColor: 'var(--accent, #0969da)',
    },
    '.cm-mermaid-header': {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '6px 12px',
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      borderBottom: '1px solid var(--border-primary, #d0d7de)',
    },
    '.cm-mermaid-badge': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: 'calc(11px * var(--content-zoom, 1))',
      fontWeight: '600',
      color: 'var(--text-secondary, #656d76)',
    },
    '.cm-mermaid-badge svg': {
      color: 'var(--accent, #0969da)',
    },
    '.cm-mermaid-include-pill': {
      fontSize: 'calc(9.5px * var(--content-zoom, 1))',
      fontWeight: '700',
      letterSpacing: '0.03em',
      textTransform: 'uppercase',
      padding: '1px 6px',
      borderRadius: '4px',
      backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)',
      color: 'var(--accent, #0969da)',
    },
    '.cm-mermaid-actions': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
    },
    '.cm-mermaid-edit-btn': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '4px',
      fontSize: 'calc(11px * var(--content-zoom, 1))',
      fontWeight: '500',
      padding: '2px 8px',
      borderRadius: '4px',
      border: '1px solid var(--border-primary, #d0d7de)',
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      color: 'var(--text-secondary, #656d76)',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
    },
    '.cm-mermaid-edit-btn:hover': {
      color: 'var(--accent, #0969da)',
      borderColor: 'var(--accent, #0969da)',
      backgroundColor: 'var(--bg-primary, #ffffff)',
    },
    '.cm-mermaid-live-pill': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      fontSize: 'calc(10.5px * var(--content-zoom, 1))',
      fontWeight: '600',
      padding: '2px 8px',
      borderRadius: '999px',
      backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)',
      color: 'var(--accent, #0969da)',
    },
    '.cm-mermaid-live-dot': {
      width: '6px',
      height: '6px',
      borderRadius: '50%',
      backgroundColor: 'var(--accent, #0969da)',
      boxShadow: '0 0 4px var(--accent, #0969da)',
    },
    '.cm-mermaid-body': {
      padding: '16px',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: '80px',
      backgroundColor: 'var(--bg-primary, #ffffff)',
    },
    '.cm-mermaid-svg-container': {
      width: '100%',
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      overflowX: 'auto',
    },
    '.cm-mermaid-svg-container svg': {
      maxWidth: '100%',
      height: 'auto',
    },
    '.cm-mermaid-empty': {
      fontSize: 'calc(12px * var(--content-zoom, 1))',
      fontStyle: 'italic',
      color: 'var(--text-secondary, #656d76)',
    },
    '.cm-mermaid-error': {
      width: '100%',
      padding: '10px 14px',
      backgroundColor: 'var(--error-bg, #ffebe9)',
      border: '1px solid var(--error-border, rgba(207, 34, 46, 0.3))',
      borderRadius: '6px',
      color: 'var(--error-text, #cf222e)',
      fontSize: 'calc(12px * var(--content-zoom, 1))',
    },
    '.cm-mermaid-error-title': {
      fontWeight: '600',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      marginBottom: '6px',
    },
    '.cm-mermaid-error pre': {
      margin: '0',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
      fontFamily: 'var(--code-font, monospace)',
      fontSize: 'calc(11px * var(--content-zoom, 1))',
    },
    '.cm-mermaid-loading': {
      fontSize: 'calc(12px * var(--content-zoom, 1))',
      color: 'var(--text-secondary, #656d76)',
    },
    /* Estilos del widget de tabla interactiva */
    /* Los widgets de bloque no pueden llevar margen: CodeMirror no lo mide y las líneas de debajo
       se desincronizan. `flow-root` deja dentro el margen de sus hijos */
    '.cm-md-callout-widget, .cm-board-ref, .cm-mermaid-widget-block': {
      display: 'flow-root',
    },
    /* Las líneas en blanco del fuente ya separan la cita del resto: sin margen propio queda
       como en modo lectura, donde esas líneas no existen */
    '.cm-md-callout-widget .callout': {
      margin: '0.25em 0',
    },
    /* `.cm-content` usa `pre-wrap`: los saltos de línea que deja marked entre las etiquetas
       del callout se pintarían como líneas vacías arriba y abajo del texto */
    '.cm-md-callout-widget': {
      whiteSpace: 'normal',
    },
    '.cm-md-callout-widget .callout-content p': {
      margin: '0 0 1em',
      lineHeight: '1.6',
    },
    '.cm-md-callout-widget .callout-content > :last-child': {
      marginBottom: '0',
    },
    '.cm-table-widget-container': {
      display: 'flow-root',
      maxWidth: '100%',
    },
    '.cm-table-source-banner': {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '6px 12px',
      backgroundColor: 'var(--bg-secondary, #f6f8fa)',
      border: '1px solid var(--border-primary, #d0d7de)',
      borderBottom: 'none',
      borderRadius: '6px 6px 0 0',
      margin: '14px 0 0 0',
    },
    '.cm-table-banner-info': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      fontSize: 'calc(11.5px * var(--content-zoom, 1))',
      fontWeight: '600',
      color: 'var(--text-secondary, #656d76)',
    },
    '.cm-table-banner-info svg': {
      color: 'var(--accent, #0969da)',
    },
    '.cm-table-banner-btn': {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '5px',
      fontSize: 'calc(11px * var(--content-zoom, 1))',
      fontWeight: '500',
      padding: '2px 8px',
      borderRadius: '4px',
      border: '1px solid var(--border-primary, #d0d7de)',
      backgroundColor: 'var(--bg-primary, #ffffff)',
      color: 'var(--accent, #0969da)',
      cursor: 'pointer',
      transition: 'all 0.15s ease',
    },
    '.cm-table-banner-btn:hover': {
      backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)',
      borderColor: 'var(--accent, #0969da)',
    },
    /* Estilos del popup de autocompletado de wikilinks */
    '.cm-tooltip-autocomplete': {
      backgroundColor: 'var(--bg-primary, #ffffff) !important',
      border: '1px solid var(--border-primary, #d0d7de) !important',
      borderRadius: '8px !important',
      boxShadow: 'var(--popover-shadow) !important',
      padding: '6px 4px !important',
      fontFamily: 'inherit !important',
      minWidth: '340px !important',
      maxWidth: '560px !important',
      zIndex: '100 !important',
    },
    '.cm-tooltip-autocomplete > ul': {
      maxHeight: '320px !important',
      fontFamily: 'inherit !important',
    },
    '.cm-tooltip-autocomplete > ul > li': {
      padding: '6px 10px !important',
      borderRadius: '4px !important',
      fontSize: 'calc(13px * var(--content-zoom, 1)) !important',
      color: 'var(--text-primary, #1f2328) !important',
      display: 'flex !important',
      alignItems: 'center !important',
      gap: '8px !important',
      cursor: 'pointer !important',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--accent-bg, rgba(9, 105, 218, 0.1)) !important',
      color: 'var(--accent, #0969da) !important',
    },
    '.cm-completionDetail': {
      marginLeft: 'auto !important',
      fontSize: 'calc(11px * var(--content-zoom, 1)) !important',
      color: 'var(--text-muted, #8c959f) !important',
      fontStyle: 'normal !important',
      overflow: 'hidden !important',
      textOverflow: 'ellipsis !important',
      whiteSpace: 'nowrap !important',
      maxWidth: '220px !important',
    },
  });

  function getActiveExtensions(mode: MarkdownViewMode) {
    return mode === 'source' ? sourceModeExtensions : livePreviewExtensions;
  }

  function createUpdateListener() {
    return EditorView.updateListener.of((update) => {
      // Un reemplazo entero (archivo recargado) no se recoloca: las marcas siguen en su línea
      if (update.docChanged && !isInternalUpdate) remapMarks(update);
      if (update.docChanged && !isInternalUpdate) {
        const newText = update.state.doc.toString();
        lastContent = newText;
        if (onChange) onChange(newText);
      }
      refoldRestoredFrontmatter(update);
      if (update.selectionSet || update.docChanged) {
        emitSelectionInfo(update.state);
      }
    });
  }

  /** Si el bloque se rompió al editarlo y vuelve a cerrarse, se pliega cuando el cursor sale de él. */
  let pendingRefold = false;
  function refoldRestoredFrontmatter(update: ViewUpdate) {
    const end = frontmatterEnd(update.state.doc);
    if (update.docChanged && !isInternalUpdate && end !== null && frontmatterEnd(update.startState.doc) === null) {
      pendingRefold = true;
    }
    if (!pendingRefold || end === null || update.state.selection.main.head <= end) return;
    pendingRefold = false;
    // No se puede despachar desde dentro de una actualización
    queueMicrotask(() => foldInitialFrontmatter(update.view));
  }

  function initEditor() {
    if (!containerRef || editorView) return;

    const updateListener = createUpdateListener();

    try {
      const extensions = [
        filePathCompartment.of(activeFilePathFacet.of(filePath)),
        onNavigateCompartment.of(onNavigateFacet.of(onNavigate || (() => {}))),
        taskToggleExtension(),
        markKeysExtension,
        vimCompartment.of(vimMode ? vim() : []),
        readOnlyCompartment.of(EditorView.editable.of(!readOnly)),
        viewModeCompartment.of(getActiveExtensions(viewMode)),
        pluginExtensionsCompartment.of(editorExtensions || []),
        basicSetup,
        gitDiffGutter(gitBaseContent),
        undoRedoExtension(),
        commentExtension(),
        yamlFrontmatter({ content: markdown({ codeLanguages: [mermaidLanguageDescription, ...languages], extensions: [noSetextLezer, Strikethrough] }) }),
        highlightLivePreviewPlugin(),
        wikilinkAutocomplete,
        numberingCompartment.of(numberedHeadings()),
        imagePasteExtension,
        softWrapCompartment.of(softWrap ? EditorView.lineWrapping : []),
        keymap.of(searchKeymap as any),
        renameOccurrencesKeymap(),
        lineKeymap(),
        updateListener,
        baseEditorTheme,
      ];
      const state = restoreEditorState(filePath, content, extensions);

      const spanStart = performance.now();
      editorView = new EditorView({
        state,
        parent: containerRef,
      });
      foldInitialFrontmatter(editorView);
      recordSpan(`editor ${filePath ?? ''}`, spanStart);

      emitSelectionInfo(editorView.state);
      editorView.requestMeasure();
      focusEditorIfEditable();
    } catch (e) {
      console.error('Error al inicializar CodeMirror en MarkdownViewer:', e);
    }
  }

  function foldInitialFrontmatter(view: EditorView) {
    const endPos = frontmatterEnd(view.state.doc);
    if (endPos === null) return;
    if (viewMode !== 'source') {
      // En vivo no se pliega: se oculta. Si no hay línea debajo, se añade para el cursor
      if (endPos === view.state.doc.length) {
        const wasInternal = isInternalUpdate;
        isInternalUpdate = true;
        view.dispatch({ changes: { from: endPos, insert: '\n' }, annotations: frontmatterWrite.of(true) });
        isInternalUpdate = wasInternal;
      }
      if (hiddenFrontmatterEnd(view.state) !== null) {
        view.dispatch({ selection: view.state.selection });
        return;
      }
    }
    const moveSelection =
      view.state.selection.main.head <= endPos
        ? { anchor: Math.min(endPos + 1, view.state.doc.length) }
        : undefined;
    view.dispatch({
      effects: foldEffect.of({ from: view.state.doc.line(1).to, to: endPos }),
      ...(moveSelection ? { selection: moveSelection } : {}),
    });
  }

  function focusEditorIfEditable() {
    if (!editorView || !isActive || viewMode === 'reading') return;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.closest('[role="dialog"]')) return;
    tick().then(() => {
      requestAnimationFrame(() => {
        if (editorView && containerRef && containerRef.clientHeight > 0 && !editorView.hasFocus) {
          editorView.requestMeasure();
          editorView.focus();
        }
      });
    });
  }

  onMount(() => {
    if (isMarkdown && containerRef) {
      initEditor();
    }
  });

  onDestroy(() => {
    releaseReadingHold?.();
    if (editorView) {
      saveEditorHistory(filePath, editorView.state);
      editorView.destroy();
      editorView = null;
    }
  });

  // Observar redimensionamiento y transición de display:none a visible
  $effect(() => {
    if (!containerRef) return;
    const ro = new ResizeObserver(() => {
      if (editorView && containerRef && containerRef.clientHeight > 0) {
        editorView.requestMeasure();
        if (isActive && viewMode !== 'reading' && !editorView.hasFocus) {
          const activeEl = document.activeElement;
          if (!activeEl || !activeEl.closest('[role="dialog"]')) {
            editorView.focus();
          }
        }
      }
    });
    ro.observe(containerRef);
    return () => ro.disconnect();
  });

  // Reaccionar a cambios en filePath para el contexto de includes
  $effect(() => {
    const fp = filePath;
    if (editorView) {
      editorView.dispatch({
        effects: filePathCompartment.reconfigure(activeFilePathFacet.of(fp)),
      });
    }
  });

  // Reaccionar a cambios en vimMode
  $effect(() => {
    const isVim = vimMode;
    if (editorView) {
      editorView.dispatch({
        effects: vimCompartment.reconfigure(isVim ? vim() : []),
      });
    }
  });

  // La numeración de títulos solo se dibuja en el modo En vivo
  const numberedHeadings = () =>
    headingStyleMode === 'numbered' && viewMode === 'live' ? markdownNumberedHeadingsExtension() : [];

  $effect(() => {
    const extension = numberedHeadings();
    if (editorView) {
      editorView.dispatch({ effects: numberingCompartment.reconfigure(extension) });
    }
  });

  // Reaccionar a cambios en softWrap
  $effect(() => {
    const wrap = softWrap;
    if (editorView) {
      editorView.dispatch({
        effects: softWrapCompartment.reconfigure(wrap ? EditorView.lineWrapping : []),
      });
    }
  });

  // Reaccionar a cambios en readOnly
  $effect(() => {
    const ro = readOnly;
    if (editorView) {
      editorView.dispatch({
        effects: readOnlyCompartment.reconfigure(EditorView.editable.of(!ro)),
      });
    }
  });

  // Reaccionar a cambios en el contenido base de Git (HEAD)
  $effect(() => {
    const base = gitBaseContent;
    if (editorView) {
      editorView.dispatch({
        effects: setGitBaseContent.of(base),
      });
    }
  });

  // Reaccionar a cambios en onNavigate
  $effect(() => {
    const nav = onNavigate;
    if (editorView) {
      editorView.dispatch({
        effects: onNavigateCompartment.reconfigure(onNavigateFacet.of(nav || (() => {}))),
      });
    }
  });

  // Reaccionar a cambios en extensiones registradas por plugins comunitarios
  $effect(() => {
    const exts = editorExtensions;
    if (editorView) {
      try {
        editorView.dispatch({
          effects: pluginExtensionsCompartment.reconfigure(exts || []),
        });
      } catch (e: any) {
        console.warn('Advertencia al reconfigurar extensiones de plugins en CodeMirror:', e);
        // Si el fallo es debido a un StateField faltante inyectado dinámicamente,
        // reinicializamos el EditorState completo de forma transparente preservando documento y selección
        if (e && String(e).includes('Field is not present in this state')) {
          try {
            const currentDoc = editorView.state.doc;
            const currentSelection = editorView.state.selection;
            const newState = EditorState.create({
              doc: currentDoc,
              selection: currentSelection,
              extensions: [
                filePathCompartment.of(activeFilePathFacet.of(filePath)),
                onNavigateCompartment.of(onNavigateFacet.of(onNavigate || (() => {}))),
                taskToggleExtension(),
          markKeysExtension,
        vimCompartment.of(vimMode ? vim() : []),
                readOnlyCompartment.of(EditorView.editable.of(!readOnly)),
                viewModeCompartment.of(getActiveExtensions(viewMode)),
                pluginExtensionsCompartment.of(exts || []),
                basicSetup,
                gitDiffGutter(gitBaseContent),
                undoRedoExtension(),
          commentExtension(),
                yamlFrontmatter({ content: markdown({ codeLanguages: [mermaidLanguageDescription, ...languages], extensions: [noSetextLezer, Strikethrough] }) }),
          highlightLivePreviewPlugin(),
                wikilinkAutocomplete,
                numberingCompartment.of(numberedHeadings()),
                softWrapCompartment.of(softWrap ? EditorView.lineWrapping : []),
                keymap.of(searchKeymap as any),
                renameOccurrencesKeymap(),
                lineKeymap(),
                createUpdateListener(),
                baseEditorTheme,
              ],
            });
            editorView.setState(newState);
          } catch (resetErr) {
            console.warn('No se pudo resetear el estado con extensiones de plugins incompatibles:', resetErr);
          }
        }
      }
    }
  });

  // Reaccionar a cambios en viewMode (Modo Fuente vs Modo Vista Previa vs Modo Lectura)
  let previousViewMode: MarkdownViewMode | null = null;
  $effect(() => {
    const mode = viewMode;
    const previousMode = previousViewMode;
    const fromReading = previousMode === 'reading' && mode !== 'reading';
    previousViewMode = mode;
    releaseReadingHold?.();
    restoringReading = mode === 'reading' && previousMode !== null && previousMode !== 'reading';
    // Si se vuelve a editar antes de que se pinte, el editor se queda donde estaba
    if (restoringReading) readingAnchor = null;
    if (editorView) {
      editorView.dispatch({
        effects: viewModeCompartment.reconfigure(getActiveExtensions(mode)),
      });
      if (mode !== 'reading' && previousMode !== null) untrack(() => foldInitialFrontmatter(editorView!));
      if (mode !== 'reading') {
        tick().then(() => {
          editorView?.requestMeasure();
          // Viniendo de lectura: el cursor en la primera línea que se estaba viendo
          if (fromReading) requestAnimationFrame(() => placeCursorAtReadingAnchor());
          focusEditorIfEditable();
        });
      }
    }
    if (mode === 'reading') {
      tick().then(() => {
        requestAnimationFrame(() => readingViewRef?.focus());
      });
    }
  });

  // Reaccionar a la activación de la pestaña para otorgar el foco automáticamente
  $effect(() => {
    const active = isActive;
    const mode = viewMode;
    if (active) {
      tick().then(() => {
        requestAnimationFrame(() => {
          if (mode === 'reading') {
            readingViewRef?.focus();
          } else if (editorView) {
            focusEditorIfEditable();
          }
        });
      });
    }
  });

  let frontmatterMetadata = $derived(isMarkdown ? extractFrontmatterAndBody(content).metadata : {});

  let yamlShown = $state(false);
  // Al cambiar de modo el bloque vuelve a ocultarse
  $effect(() => {
    viewMode;
    yamlShown = false;
  });

  function toggleYaml() {
    if (!editorView) return;
    yamlShown = !yamlShown;
    const end = frontmatterEnd(editorView.state.doc);
    // Al mostrarlo se despliega, por si venía plegado del modo Fuente
    const unfold = yamlShown && end !== null ? [unfoldEffect.of({ from: editorView.state.doc.line(1).to, to: end })] : [];
    editorView.dispatch({ effects: [showFrontmatterYaml.of(yamlShown), ...unfold] });
    if (!yamlShown) editorView.dispatch({ selection: editorView.state.selection });
    editorView.focus();
  }

  function handleFrontmatterChange(nextMetadata: Record<string, any>) {
    if (!editorView) return;
    const currentDoc = editorView.state.doc.toString();
    const nextDoc = replaceFrontmatter(currentDoc, nextMetadata);
    if (nextDoc !== currentDoc) {
      editorView.dispatch({ changes: minimalChange(currentDoc, nextDoc), annotations: frontmatterWrite.of(true) });
      foldInitialFrontmatter(editorView);
    }
  }

  // Reaccionar a cambios en el contenido recibido por props
  $effect(() => {
    const c = content;
    const activeMarkdown = isMarkdown;

    if (activeMarkdown && containerRef && !editorView) {
      initEditor();
      return;
    }

    if (editorView && c !== untrack(() => lastContent)) {
      lastContent = c;
      if (c !== editorView.state.doc.toString()) {
        const wasEmpty = editorView.state.doc.length === 0;
        isInternalUpdate = true;
        editorView.dispatch({ changes: minimalChange(editorView.state.doc.toString(), c), annotations: frontmatterWrite.of(true) });
        if (wasEmpty) foldInitialFrontmatter(editorView);
        isInternalUpdate = false;
        emitSelectionInfo(editorView.state);
      }
    }
  });
</script>

<div
  class="editor-wrapper synapse-editor"
  class:index-wallpaper={!!indexWallpaper}
  style={indexWallpaper}
  bind:this={wrapperRef}
  onscrollcapture={scheduleHeadingUpdate}
>
  {#if isMarkdown && viewMode === 'reading'}
    <MarkdownReadingView bind:this={readingViewRef} {content} {filePath} scrollToTerms={readingTerms} scrollToHeading={readingHeading} onRendered={onReadingRendered} onVimKey={handleMarkKey} {onNavigate} {isActive} {vimMode} {gitStatuses} {lockedFiles} {headingStyleMode} />
  {/if}
  {#if isMarkdown && viewMode === 'live' && Object.keys(frontmatterMetadata).length > 0}
    <div class="editor-properties-bar">
      <button type="button" class="yaml-toggle" aria-pressed={yamlShown} onclick={toggleYaml}>
        {yamlShown ? t('noteProperties.hideYaml') : t('noteProperties.showYaml')}
      </button>
      <NoteProperties
        metadata={frontmatterMetadata}
        defaultMode={appSettings.propertiesViewMode === 'hidden' ? 'hidden' : 'collapsed'}
        editable={true}
        onChange={handleFrontmatterChange}
        {onNavigate}
      />
    </div>
  {/if}
  <div
    class="editor-container"
    role="presentation"
    class:hidden={!isMarkdown || viewMode === 'reading'}
    bind:this={containerRef}
    oncontextmenu={handleEditorContextMenu}
  ></div>
  {#if insertMenu && editorView}
    <InsertMenu view={editorView} x={insertMenu.x} y={insertMenu.y} onClose={() => (insertMenu = null)} noteLink onBoard={(mode) => (boardDialog = mode)} />
  {/if}
  {#if boardDialog && editorView}
    <BoardInsertDialog view={editorView} mode={boardDialog} onClose={() => { boardDialog = null; editorView?.focus(); }} />
  {/if}
  {#if !isMarkdown}
    <pre class="plain-text">{content}</pre>
  {/if}
</div>

<style>
  .editor-wrapper {
    width: 100%;
    height: 100%;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    background-color: transparent;
  }

  .editor-properties-bar {
    padding: 8px 24px 0;
    flex-shrink: 0;
  }

  .yaml-toggle {
    float: right;
    margin: 4px 0 0 8px;
    padding: 2px 8px;
    font-size: 11px;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary, #656d76);
    cursor: pointer;
  }

  .editor-properties-bar :global(.note-properties-card) {
    margin-bottom: 8px;
  }

  .editor-container {
    width: 100%;
    height: 100%;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }

  .editor-container.hidden {
    display: none;
  }

  .plain-text {
    font-family: var(--code-font, monospace);
    white-space: pre-wrap;
    color: var(--text-primary);
    padding: 16px 24px;
    overflow: auto;
    height: 100%;
  }

  /* Marca de agua de los index.md: una capa desenfocada y casi transparente bajo el texto, que no
     se desplaza con él. Un tema la ajusta con `--index-wallpaper-blur` y `--index-wallpaper-opacity`
     (docs/temas.md) */
  .editor-wrapper.index-wallpaper {
    --wallpaper: var(--wallpaper-light);
    position: relative;
    isolation: isolate;
  }

  :global([data-theme='dark']) .editor-wrapper.index-wallpaper {
    --wallpaper: var(--wallpaper-dark);
  }

  .editor-wrapper.index-wallpaper::before {
    content: '';
    position: absolute;
    /* Sobresale para que el desenfoque no aclare los bordes */
    inset: calc(-4 * var(--index-wallpaper-blur, 6px));
    z-index: -1;
    pointer-events: none;
    background: var(--wallpaper) center / cover no-repeat;
    filter: blur(var(--index-wallpaper-blur, 6px));
    opacity: var(--index-wallpaper-opacity, 0.1);
  }

  .editor-wrapper.index-wallpaper :global(.markdown-reading-wrapper) {
    background-color: transparent;
  }
</style>
