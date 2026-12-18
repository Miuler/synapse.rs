import type { EditorView } from '@codemirror/view';
import { agentStore, Conversation } from '@entities/acp-agent';
import { t } from '@shared/lib/i18n';
import { noteAiApi } from '../api/note-ai.api';
import type { NoteAiAction } from './types';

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

/**
 * Chat de la IA de la nota. Cada acción abre una sesión nueva del agente (contexto limpio) y deja lo
 * anterior a la vista; lo que se escriba o las sugerencias siguen en la acción actual. La nota solo
 * cambia al confirmar, con una transacción normal del editor (se deshace con Ctrl+Z).
 */
class NoteAiController {
  /** Ventana del chat abierta; si no, queda la estrellita. */
  open = $state(false);
  /** No hay agente con que trabajar: la ventana lo explica y enlaza con los ajustes. */
  noAgent = $state(false);
  action = $state<NoteAiAction | null>(null);
  original = $state('');
  /** Primer elemento del chat que pertenece a la acción actual. */
  #start = $state(0);
  #view: EditorView | null = null;
  #from = 0;
  #to = 0;

  get chat(): Conversation | null {
    return agentStore.noteChat;
  }
  /** Hay algo que mostrar: la estrellita aparece desde la primera acción hasta cerrarla. */
  get active() {
    return !!this.chat || this.noAgent;
  }
  get working() {
    return this.chat?.status === 'working';
  }
  get unseen() {
    return !this.open && !!this.chat?.unseen;
  }
  /** Última respuesta del agente en la acción actual (la que se aplicaría a la nota). */
  get result(): string {
    const chat = this.chat;
    if (!chat || this.working) return '';
    for (let i = chat.items.length - 1; i >= this.#start; i--) {
      const item = chat.items[i];
      if (item.type === 'agent' && item.text.trim()) return item.text.trim();
    }
    return '';
  }

  /** Acción sobre la selección del editor, o sobre todo el cuerpo de la nota si no la hay. */
  async run(view: EditorView, action: NoteAiAction, cwd: string, whole = false, note = '') {
    if (this.working) return;
    const sel = view.state.selection.main;
    const doc = view.state.doc.toString();
    [this.#from, this.#to] = whole || sel.empty ? [bodyStart(doc), doc.length] : [sel.from, sel.to];
    this.#view = view;
    this.action = action;
    this.original = view.state.sliceDoc(this.#from, this.#to);
    const agentId = await configuredAgent().catch(() => null);
    if (!agentId) {
      this.noAgent = true;
      this.open = true;
      return;
    }
    this.noAgent = false;
    let chat = this.chat;
    if (chat && (chat.agentId !== agentId || chat.cwd !== cwd)) {
      await chat.stop();
      chat = null;
    }
    if (!chat) {
      chat = new Conversation(agentStore, agentId, cwd);
      chat.internal = true;
      agentStore.noteChat = chat;
    } else {
      // Contexto limpio: la acción anterior queda en pantalla, pero el agente ya no la recuerda
      await chat.stop();
    }
    const label = t(`noteAi.actions.${action}`);
    chat.push({ type: 'info', text: note ? `✨ ${label} · ${note}` : `✨ ${label}` });
    this.#start = chat.items.length;
    if (!this.open) chat.unseen = false;
    chat.connection = 'starting';
    try {
      chat.adoptSession(await noteAiApi.startSession(agentId, cwd));
      const prompt = await noteAiApi.prompt(action, this.original);
      await chat.send(`${label}:\n\n${this.original}`, { prompt });
    } catch (e) {
      chat.connection = 'error';
      chat.error(e);
    }
  }

  /** Respuesta rápida en la acción actual («Más corto», «Otra versión»…). */
  suggest(text: string) {
    void this.chat?.send(text);
  }

  show() {
    this.open = true;
    if (this.chat) this.chat.unseen = false;
  }

  minimize() {
    this.open = false;
  }

  /** Borra lo anterior a la acción actual (lo que se ve; el agente ya no lo recordaba). */
  clear() {
    const chat = this.chat;
    if (!chat) return;
    const from = Math.max(0, this.#start - 1);
    chat.items = chat.items.slice(from);
    this.#start -= from;
  }

  /** Cierra el chat: termina la sesión y la estrellita desaparece. */
  async close() {
    const chat = this.chat;
    agentStore.noteChat = null;
    this.open = false;
    this.noAgent = false;
    this.#view = null;
    this.#start = 0;
    await chat?.stop();
  }

  /** La nota cambió o se cerró desde que se pidió la acción: escribir ahí rompería otro texto. */
  #target(): EditorView | null {
    const view = this.#view;
    if (view?.dom.isConnected && view.state.sliceDoc(this.#from, this.#to) === this.original) return view;
    this.chat?.push({ type: 'info', text: t('noteAi.changed') });
    return null;
  }

  replace() {
    const view = this.#target();
    const text = this.result;
    if (!view || !text) return;
    view.dispatch({
      changes: { from: this.#from, to: this.#to, insert: text },
      selection: { anchor: this.#from, head: this.#from + text.length },
      userEvent: 'input.ai',
      scrollIntoView: true,
    });
    this.#to = this.#from + text.length;
    this.original = text;
    view.focus();
  }

  insertBelow() {
    const view = this.#target();
    const text = this.result;
    if (!view || !text) return;
    const at = view.state.doc.lineAt(this.#to).to;
    const insert = `\n\n${text}`;
    view.dispatch({
      changes: { from: at, insert },
      selection: { anchor: at + 2, head: at + insert.length },
      userEvent: 'input.ai',
      scrollIntoView: true,
    });
    view.focus();
  }

  async copy() {
    await navigator.clipboard.writeText(this.result);
  }
}

export const noteAi = new NoteAiController();
