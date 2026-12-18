import {
  autocompletion,
  startCompletion,
  type CompletionContext,
  type CompletionResult,
  type Completion,
} from '@codemirror/autocomplete';
import { keymap, type EditorView } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import { highlightCompletionSource } from './highlight-extension';
import { vaultApi } from '@entities/vault-item';
import { referencedBoards } from '@entities/board';
import { activeFilePathFacet } from './mermaid-extension';
import { blockPosition, blockSkeleton, blockSuggestions, type BoardValues } from './board-block-completion';
import { wikilinkInsertion } from './wikilink-insertion';
import { boardNames, taskOptions, type LinkedBoard } from './task-completion';
import { documentWordsCompletion } from '@shared/ui/code-editor';

function applyTarget(view: EditorView, label: string, from: number, to: number) {
  const { insert, replaced } = wikilinkInsertion(label, view.state.sliceDoc(to, view.state.doc.lineAt(to).to));
  view.dispatch({
    changes: { from, to: to + replaced, insert },
    selection: { anchor: from + insert.length },
  });
}

/** Los tableros de la bóveda, cada uno con el nombre más corto que lleva a él. */
export async function linkedBoards(notePath: string | null): Promise<LinkedBoard[]> {
  // La lista completa: la búsqueda recorta a 50 y los archivos de tarea también casan con `.board.md`
  const paths = (await vaultApi.getVaultFiles()).map((f) => f.path).filter((p) => p.endsWith('.board.md'));
  const boards = await Promise.all(
    paths.map(async (path) => {
      try {
        const { board, tasks } = await referencedBoards.read(path);
        const columns = board.columns.map((c) => c.label);
        for (const ref of boardNames(path)) {
          const link = await vaultApi.resolveVaultLinkDetailed(`${ref}.md`, notePath);
          if (link.status === 'resolved' && link.path === path) return { ref, tasks, columns };
        }
        return { ref: path.replace(/\.md$/i, ''), tasks, columns };
      } catch {
        return null; // un tablero de tabla no tiene tareas que enlazar
      }
    }),
  );
  return boards.filter((board) => board !== null);
}

async function taskCompletions(context: CompletionContext, start: number, query: string): Promise<Completion[]> {
  const boards = await linkedBoards(context.state.facet(activeFilePathFacet));
  return taskOptions(boards, query).map((option) => ({
    label: option.label,
    detail: option.detail,
    type: 'text',
    apply: (view, _completion, _from, to) => applyTarget(view, option.target, start + 2, to),
  }));
}

/**
 * Función de autocompletado para Wikilinks `[[...]]`.
 * Se activa automáticamente al escribir `[[` o cualquier texto dentro de corchetes dobles.
 */
export async function wikilinkCompletionSource(
  context: CompletionContext
): Promise<CompletionResult | null> {
  // Buscar coincidencia hacia atrás desde la posición del cursor
  // Captura `[[` seguido de caracteres que no contengan `]` ni saltos de línea
  const match = context.matchBefore(/\[\[([^\]\n]*)$/);
  if (!match) return null;

  // Si el usuario escribió `[[`, match.from es donde empieza `[[`
  // match.text es ej. `[[MiNota`
  const query = match.text.slice(2).trim(); // Texto después de `[[`

  try {
    // `[[#…` y `[[Tablero.board/…` piden tareas
    if (query.startsWith('#') || /\.board\//i.test(query)) {
      const options = await taskCompletions(context, match.from, query);
      return { from: match.from + 2, options, filter: false };
    }

    const searchResp = await vaultApi.searchNotes(query);
    // Los archivos de tarea se ofrecen aparte, con su título y su tablero
    const results = (searchResp.results || []).filter((r) => !(r.note_path ?? '').includes('.board/'));

    const options: Completion[] = results.map((r) => {
      const fullPath = r.note_path || r.text;
      // Obtener únicamente el nombre del archivo (sin directorios)
      const fileName = fullPath.includes('/') ? fullPath.split('/').pop() || fullPath : fullPath;
      // Si termina en .md, removerlo para una presentación más limpia como estilo Obsidian
      const cleanName = fileName.endsWith('.md') ? fileName.slice(0, -3) : fileName;
      const title = r.text || cleanName;

      return {
        label: cleanName,
        detail: cleanName !== title ? title : undefined,
        type: 'file',
        boost: r.is_recent ? 2 : (r.score ? r.score / 100 : 0),
        apply: (view, completion, _from, to) => applyTarget(view, completion.label, match.from + 2, to),
      };
    });

    // Si el usuario escribió algo que no existe exactamente en la lista,
    // ofrecer opción de crear nota con ese nombre exacto
    if (query && !options.some((o) => o.label.toLowerCase() === query.toLowerCase())) {
      options.push({
        label: query,
        detail: '(crear nueva nota)',
        type: 'text',
        boost: -1,
        apply: (view, completion, _from, to) => applyTarget(view, completion.label, match.from + 2, to),
      });
    }

    if (query) options.push(...(await taskCompletions(context, match.from, query)));

    return {
      from: match.from + 2,
      options,
      filter: false, // El filtrado difuso lo maneja Rust (Nucleo)
    };
  } catch (err) {
    console.error('Error al autocompletar wikilinks:', err);
    return null;
  }
}

/** Claves, valores y filtros dentro de un bloque ```board. */
export async function boardBlockSource(context: CompletionContext): Promise<CompletionResult | null> {
  const line = context.state.doc.lineAt(context.pos);
  const position = blockPosition(context.state.doc.toString().split('\n'), line.number - 1, context.pos - line.from);
  if (!position) return null;
  // Una línea vacía de la raíz no abre la lista sola
  if (position.kind === 'key' && !position.typed && !context.explicit) return null;

  const notePath = context.state.facet(activeFilePathFacet);
  const values: BoardValues = { state: [], type: [], assignee: [], key: [] };
  let boards: string[] = [];
  if (position.key === 'board') boards = (await linkedBoards(notePath)).map((b) => b.ref);
  else if (position.inFilter && position.board) {
    const name = `${position.board.replace(/\.md$/i, '').replace(/\.board$/i, '')}.board.md`;
    const found = await vaultApi.resolveVaultLinkDetailed(name, notePath);
    if (found.status === 'resolved') {
      try {
        const { board, tasks } = await referencedBoards.read(found.path);
        values.state = [...board.columns.map((c) => c.label), ...tasks.map((t) => t.sync?.state ?? '')];
        values.type = tasks.map((t) => t.type ?? '');
        values.assignee = tasks.map((t) => t.assignee ?? '');
        values.key = tasks.map((t) => t.key ?? t.id);
      } catch {
        // Sin datos del tablero quedan las categorías fijas
      }
    }
  }
  const suffix = position.kind === 'key' || position.kind === 'filter-key';
  const options = blockSuggestions(position, boards, values).map((label) => ({
    label,
    type: suffix ? 'property' : 'constant',
    apply: !suffix ? label : label === 'filter' ? 'filter:\n  ' : `${label}: `,
  }));
  return options.length ? { from: context.pos - position.typed.length, options } : null;
}

/** Palabras del documento, salvo dentro de `[[...]]` y de un bloque `board`. */
function documentWordsOutsideWikilinks(context: CompletionContext): CompletionResult | null {
  if (context.matchBefore(/\[\[([^\]\n]*)$/)) return null;
  const line = context.state.doc.lineAt(context.pos);
  if (blockPosition(context.state.doc.toString().split('\n'), line.number - 1, context.pos - line.from)) return null;
  return documentWordsCompletion(context);
}

/** Enter tras ```` ```board ```` deja el bloque mínimo y ofrece los tableros. */
function completeBoardFence(view: EditorView): boolean {
  const { head, empty } = view.state.selection.main;
  if (!empty) return false;
  const line = view.state.doc.lineAt(head);
  if (!/(`|~)board\s*$/.test(line.text)) return false;
  const skeleton = blockSkeleton(view.state.doc.toString().split('\n'), line.number - 1, head - line.from);
  if (!skeleton) return false;
  view.dispatch({
    changes: { from: head, insert: skeleton.insert },
    selection: { anchor: head + skeleton.cursor },
    userEvent: 'input',
  });
  startCompletion(view);
  return true;
}

/**
 * Extensión de CodeMirror 6 para autocompletado de Wikilinks y de las palabras del documento.
 */
export const wikilinkAutocomplete = [
  // Antes que la lista de sugerencias, que también usa Enter
  Prec.highest(keymap.of([{ key: 'Enter', run: completeBoardFence }])),
  autocompletion({
  override: [highlightCompletionSource, boardBlockSource, wikilinkCompletionSource, documentWordsOutsideWikilinks],
  activateOnTyping: true,
  maxRenderedOptions: 30,
  }),
];
