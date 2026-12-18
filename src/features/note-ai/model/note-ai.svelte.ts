import type { EditorView } from '@codemirror/view';
import { agentStore } from '@entities/acp-agent';
import { noteAiApi } from '../api/note-ai.api';
import type { NoteAiAction } from './types';

export type NoteAiPhase = 'idle' | 'running' | 'preview' | 'error' | 'no-agent';

/** Agente de las acciones: el último usado, el predeterminado o el primero instalado. Nunca uno sin
 *  instalar: la acción no debe ponerse a descargar agentes por su cuenta. */
async function configuredAgent(): Promise<string | null> {
  if (!agentStore.agents.length) await agentStore.refresh();
  const known = (id: string | null) => (id && agentStore.agents.some((a) => a.id === id) ? id : null);
  return known(agentStore.lastAgentId) ?? known(agentStore.defaultAgentId) ?? agentStore.agents.find((a) => a.installed)?.id ?? null;
}

/** Fin del frontmatter (`---` … `---`), para que las acciones de nota no lo envíen ni lo reemplacen. */
export function bodyStart(doc: string): number {
  return doc.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/)?.[0].length ?? 0;
}

/** Una acción a la vez: pide el texto al agente y lo deja en vista previa; la nota solo cambia al
 *  confirmar, con una transacción normal del editor (se deshace con Ctrl+Z). */
class NoteAiController {
  phase = $state<NoteAiPhase>('idle');
  action = $state<NoteAiAction | null>(null);
  original = $state('');
  result = $state('');
  error = $state('');
  #view: EditorView | null = null;
  #from = 0;
  #to = 0;
  #runId = '';

  /** Acción sobre la selección del editor, o sobre todo el cuerpo de la nota si no la hay. */
  async run(view: EditorView, action: NoteAiAction, cwd: string, whole = false) {
    if (this.phase === 'running') return;
    const sel = view.state.selection.main;
    const doc = view.state.doc.toString();
    [this.#from, this.#to] = whole || sel.empty ? [bodyStart(doc), doc.length] : [sel.from, sel.to];
    this.#view = view;
    this.action = action;
    this.original = view.state.sliceDoc(this.#from, this.#to);
    this.result = '';
    this.error = '';
    const runId = (this.#runId = crypto.randomUUID());
    this.phase = 'running';
    const agentId = await configuredAgent().catch(() => null);
    if (runId !== this.#runId) return;
    if (!agentId) {
      this.phase = 'no-agent';
      return;
    }
    try {
      const text = await noteAiApi.run(runId, agentId, cwd, action, this.original);
      if (runId !== this.#runId) return;
      this.result = text;
      this.phase = 'preview';
    } catch (e) {
      if (runId !== this.#runId) return;
      this.error = String(e);
      this.phase = 'error';
    }
  }

  cancel() {
    if (this.phase === 'running') void noteAiApi.cancel(this.#runId).catch(() => {});
    this.#runId = '';
    this.phase = 'idle';
    this.#view = null;
  }

  /** La nota cambió desde que se pidió la acción: escribir ahí rompería otro texto. */
  #stale(view: EditorView) {
    if (view.state.sliceDoc(this.#from, this.#to) === this.original) return false;
    this.error = 'changed';
    this.phase = 'error';
    return true;
  }

  replace() {
    const view = this.#view;
    if (!view || this.#stale(view)) return;
    view.dispatch({
      changes: { from: this.#from, to: this.#to, insert: this.result },
      selection: { anchor: this.#from, head: this.#from + this.result.length },
      userEvent: 'input.ai',
      scrollIntoView: true,
    });
    this.cancel();
    view.focus();
  }

  insertBelow() {
    const view = this.#view;
    if (!view || this.#stale(view)) return;
    const at = view.state.doc.lineAt(this.#to).to;
    const insert = `\n\n${this.result}`;
    view.dispatch({
      changes: { from: at, insert },
      selection: { anchor: at + 2, head: at + insert.length },
      userEvent: 'input.ai',
      scrollIntoView: true,
    });
    this.cancel();
    view.focus();
  }

  async copy() {
    await navigator.clipboard.writeText(this.result);
    this.cancel();
  }
}

export const noteAi = new NoteAiController();
