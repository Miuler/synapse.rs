// Conversaciones entre bóvedas de Synapse (otras ventanas, por el canal `/peer`): a quién se le
// escribe, el permiso de cada bóveda, en qué conversación entra un mensaje, cómo vuelve la
// respuesta y qué se permite solo en una conversación que abrió otra bóveda.
import { t } from '@shared/lib/i18n';
import { askConfirm } from '@shared/lib/confirm';
import { agentApi } from '../api/agent.api';
import { Conversation, MAX_AGENT_HOPS, type AgentStore, type Sender } from './agent-store.svelte';
import { load, save } from './storage';
import type { ConversationSummary } from './types';

/** Espera de un permiso no de lectura en una conversación entrante antes de rechazarlo. */
export const INCOMING_PERMISSION_TIMEOUT = 120_000;

/** Bóveda remota y conversación a la que vuelve una respuesta. */
export interface RemoteRef {
  vault: string;
  path: string;
  convId: string;
}

/** Origen de un pedido de otra instancia. */
export interface PeerFrom extends Sender {
  vault: string;
  path: string;
  convId: string;
}

/** Pedido que llega de otra instancia de Synapse por su canal `/peer`. */
export interface PeerRequest {
  action: 'ping' | 'list' | 'send' | 'deliver';
  from: PeerFrom;
  to: number | string | null;
  fresh?: boolean;
  message: string;
  expectsReply?: boolean;
  hops: number;
  /** `true` si Rust ya despachó el prompt en segundo plano y solo falta reflejar la burbuja en la UI. */
  handledInBackend?: boolean;
}

/** Lado de esta ventana en las conversaciones con otras bóvedas. */
export class PeerLink {
  readonly #store: AgentStore;
  #identity: { vault: string; path: string } | null = null;

  constructor(store: AgentStore) {
    this.#store = store;
  }

  #draining = false;
  #drainAgain = false;

  /** Drena el buzón peer de Rust en orden FIFO; seguro ante múltiples avisos concurrentes. */
  async drainInbox(): Promise<void> {
    if (this.#draining) {
      this.#drainAgain = true;
      return;
    }
    this.#draining = true;
    try {
      do {
        this.#drainAgain = false;
        const batch = await agentApi.peerInboxDrain().catch(() => []);
        for (const raw of batch) {
          const req = raw as PeerRequest;
          try {
            await this.handlePeer(req);
          } catch (e) {
            const detail = e instanceof Error ? e.message : String(e);
            console.warn('[peer-inbox] error procesando mensaje entrante:', detail);
            // Si fue un `send` rechazado o con conversación inexistente, avisar de vuelta al emisor
            if (req?.action === 'send' && req.from?.path && req.from?.convId) {
              const me = await this.me();
              await agentApi
                .peerSend(req.from.path, {
                  action: 'deliver',
                  to: req.from.convId,
                  from: {
                    handle: `${me?.vault ?? ''}`,
                    agent: 'Synapse',
                    title: '',
                    vault: me?.vault ?? '',
                    path: me?.path ?? '',
                  },
                  message: `[Error from ${me?.vault ?? 'remote vault'}]: ${detail}`,
                  hops: (req.hops ?? 0) + 1,
                })
                .catch(() => {});
            }
          }
        }
      } while (this.#drainAgain);
    } finally {
      this.#draining = false;
    }
  }

  /** Bóvedas a las que esta bóveda ya respondió «Permitir» o «No permitir» (Ajustes). */
  decisions(): { path: string; vault: string; allowed: boolean }[] {
    const cwd = this.#store.cwd;
    if (!cwd) return [];
    const saved = JSON.parse(load(`synapse.agent.accept.${cwd}`) ?? '{}') as Record<string, boolean>;
    return Object.entries(saved)
      .map(([path, allowed]) => ({ path, vault: path.split(/[\\/]/).filter(Boolean).pop() ?? path, allowed }))
      .sort((a, b) => a.vault.localeCompare(b.vault));
  }

  /** Sincroniza conversaciones activas y permisos peer hacia el registro de Rust. */
  async syncToBackend(): Promise<void> {
    const cwd = this.#store.cwd;
    const identity = await this.me();
    const acceptedVaults = cwd
      ? (JSON.parse(load(`synapse.agent.accept.${cwd}`) ?? '{}') as Record<string, boolean>)
      : {};
    const conversations = this.#store.conversations.map((c) => ({
      id: c.id,
      number: c.number,
      handle: c.handle,
      agentId: c.agentId,
      agent: c.agent?.name ?? c.agentId,
      model: c.session?.models.find((m) => m.id === c.currentModel)?.name ?? c.currentModel ?? undefined,
      title: c.title || t('acp.store.newConversation'),
      status: c.status,
      sessionId: c.session?.id ?? null,
      incomingFrom: c.incoming ? `${c.incoming.vault}${c.incoming.handle}` : undefined,
    }));
    await agentApi
      .peerSyncState({
        vaultName: identity?.vault ?? null,
        vaultPath: identity?.path ?? cwd ?? null,
        conversations,
        acceptedVaults,
      })
      .catch(() => {});
  }

  /** Olvida la decisión sobre `path`: la próxima vez que escriba se vuelve a preguntar. */
  forget(path: string) {
    const cwd = this.#store.cwd;
    if (!cwd) return;
    const key = `synapse.agent.accept.${cwd}`;
    const saved = JSON.parse(load(key) ?? '{}') as Record<string, boolean>;
    delete saved[path];
    save(key, Object.keys(saved).length ? JSON.stringify(saved) : null);
    void this.syncToBackend();
  }

  async me() {
    this.#identity ??= await agentApi.peerIdentity().catch(() => null);
    return this.#identity;
  }
  /** Bóvedas de Synapse abiertas en otras ventanas, con sus conversaciones (menciones `@`). */
  async openVaults(): Promise<{ vault: string; path: string; conversations: ConversationSummary[] }[]> {
    const me = await this.me();
    const peers = await agentApi.peerList({ action: 'list' }).catch(() => []);
    return peers
      .filter((p) => !p.error && p.path !== me?.path)
      .map((p) => ({ vault: p.vault, path: p.path, conversations: Array.isArray(p.result) ? (p.result as ConversationSummary[]) : [] }));
  }
  /** `to` apunta a otra bóveda abierta: su nombre, con `#n` o `#nueva` opcional. */
  async remoteTarget(to: string): Promise<{ vault: string; number: number | null; fresh: boolean } | null> {
    const m = /^(.*?)#(\d+|nueva|new)?$/i.exec(to) ?? [to, to, undefined];
    const vault = (m[1] ?? '').trim();
    if (!vault) return null;
    const me = await this.me();
    if (me && vault.toLowerCase() === me.vault.toLowerCase()) return null;
    const peers = await agentApi.peerList({ action: 'ping' }).catch(() => []);
    const peer = peers.find((p) => p.vault.toLowerCase() === vault.toLowerCase() || p.path === vault);
    if (!peer) {
      // Sin «#» puede ser el título de una conversación local; con «#» es una bóveda que no está abierta
      if (to.includes('#')) throw new Error(t('acp.peer.vaultNotOpenRemote', { vault }));
      return null;
    }
    if (peer.error) throw new Error(peer.error);
    const n = m[2];
    return { vault: peer.path, number: n && /^\d+$/.test(n) ? Number(n) : null, fresh: /^(?:nueva|new)$/i.test(n ?? '') };
  }
  async sendRemote(
    caller: Conversation,
    target: { vault: string; number: number | null; fresh: boolean },
    message: string,
    expectsReply: boolean,
    hops: number,
  ) {
    const me = await this.me();
    if (!me) throw new Error(t('acp.peer.noVaultInWindow'));
    const result = (await agentApi.peerSend(target.vault, {
      action: 'send',
      from: { ...this.#store.senderOf(caller), vault: me.vault, path: me.path, convId: caller.id },
      to: target.number,
      fresh: target.fresh,
      message,
      expectsReply,
      hops,
    })) as { status: string; to: string };
    if (expectsReply && !caller.waitingFor.includes(result.to)) caller.waitingFor = [...caller.waitingFor, result.to];
    return {
      ...result,
      note:
        t('acp.peer.sentRemotePrefix', { to: result.to }) +
        (expectsReply ? t('acp.peer.replyWaitAsync') : ''),
    };
  }
  /** Devuelve la respuesta a la conversación de otra bóveda que preguntó. */
  async replyRemote(remote: RemoteRef, from: Conversation, text: string, hops: number) {
    const me = await this.me();
    try {
      await agentApi.peerSend(remote.path, {
        action: 'deliver',
        to: remote.convId,
        from: { ...this.#store.senderOf(from), vault: me?.vault ?? '', path: me?.path ?? '' },
        message: text,
        hops,
      });
    } catch (e) {
      from.error(t('acp.peer.replyFailed', { vault: remote.vault, detail: e instanceof Error ? e.message : String(e) }));
    }
  }
  /** Pedidos de otra instancia: listar, recibir un mensaje (en una conversación entrante) o una respuesta. */
  async handlePeer(req: PeerRequest): Promise<unknown> {
    if (!req || req.action === 'ping') return [];
    if (req.action === 'list') return this.#store.localSummaries(null);
    const cwd = this.#store.cwd;
    if (!cwd) throw new Error(t('acp.peer.remoteNoVault'));
    const from = req.from;
    if (req.hops > MAX_AGENT_HOPS) throw new Error(t('acp.peer.hopLimitShort', { max: MAX_AGENT_HOPS }));
    const sender: Sender = { handle: `${from.vault}${from.handle}`, agent: from.agent, title: from.title, vault: from.vault };
    if (req.action === 'deliver') {
      const c = this.#store.byId(req.to as string);
      if (!c) throw new Error(t('acp.peer.askingConvClosed'));
      c.waitingFor = c.waitingFor.filter((h) => !h.startsWith(from.vault));
      if (req.handledInBackend) {
        c.push({ type: 'user', text: req.message, attachments: [], from: sender });
      } else {
        c.receive({ from: sender, text: req.message, hops: req.hops, replyTo: null });
      }
      return { status: 'delivered' };
    }
    if (req.action !== 'send') throw new Error(t('acp.peer.unknownRequest', { action: req.action }));
    if (req.handledInBackend) {
      const c = typeof req.to === 'number' ? this.#store.conversations.find((x) => x.number === req.to) : null;
      if (c) c.push({ type: 'user', text: req.message, attachments: [], from: sender });
      return { status: 'delivered' };
    }
    if (!(await this.#acceptsFrom(cwd, from))) throw new Error(t('acp.peer.vaultDeclinedConv', { vault: (await this.me())?.vault ?? '' }));
    const c = await this.#incomingConversation(cwd, req);
    const me = await this.me();
    const status = c.receive({
      from: sender,
      text: req.message,
      hops: req.hops,
      replyTo: req.expectsReply ? { remote: { vault: from.vault, path: from.path, convId: from.convId } } : null,
    });
    return { status, to: `${me?.vault ?? ''}${c.handle}` };
  }
  /**
   * Permisos en una conversación abierta por otra bóveda, donde quizá nadie está mirando: las
   * lecturas se permiten solas; lo demás espera al usuario y, sin respuesta, se rechaza.
   */
  incomingPermission(c: Conversation, itemId: number, e: { toolCallId?: string | null; options: { id: string; kind: string }[] }) {
    const tool = c.items.find((i) => i.type === 'tool' && i.toolCallId === e.toolCallId);
    const kind = tool && tool.type === 'tool' ? (tool.kind ?? '') : '';
    const allow = e.options.find((o) => o.kind === 'allow_once') ?? e.options.find((o) => o.kind.startsWith('allow'));
    const reject = e.options.find((o) => o.kind === 'reject_once') ?? e.options.find((o) => o.kind.startsWith('reject'));
    if (['read', 'search', 'fetch', 'think'].includes(kind) && allow) {
      void c.answer(itemId, allow.id);
      return;
    }
    setTimeout(() => {
      const item = c.items.find((i) => i.id === itemId);
      if (item && item.type === 'permission' && item.answered === null) {
        c.push({ type: 'error', text: t('acp.peer.permissionTimedOut') });
        void c.answer(itemId, reject?.id ?? null);
      }
    }, INCOMING_PERMISSION_TIMEOUT);
  }
  /** Permiso de esta bóveda para conversar con `from` (se pregunta la primera vez y se recuerda). */
  async #acceptsFrom(cwd: string, from: PeerFrom): Promise<boolean> {
    const key = `synapse.agent.accept.${cwd}`;
    const saved = JSON.parse(load(key) ?? '{}') as Record<string, boolean>;
    if (from.path in saved) return saved[from.path];
    if (!this.#store.agents.length) await this.#store.refresh();
    const agentId = this.#store.incomingAgentId ?? this.#store.fallbackAgentId;
    const agent = agentId ? (this.#store.agents.find((a) => a.id === agentId)?.name ?? '') : '';
    const allowed = await askConfirm(
      t('acp.peer.incomingTitle'),
      t('acp.peer.incomingPrompt', {
        vault: from.vault,
        agentPart: agent ? t('acp.peer.incomingUsingAgent', { agent }) : '',
      }),
    );
    saved[from.path] = allowed;
    save(key, JSON.stringify(saved));
    void this.syncToBackend();
    return allowed;
  }
  /** Conversación que atiende a `from`: la pedida, la de su hilo, o una nueva y limpia. */
  async #incomingConversation(cwd: string, req: PeerRequest): Promise<Conversation> {
    const from = req.from;
    if (typeof req.to === 'number') {
      const c = this.#store.conversations.find((x) => x.number === req.to);
      if (!c) throw new Error(t('acp.peer.missingConvNumber', { num: req.to }));
      return c;
    }
    const threadsKey = `synapse.agent.threads.${cwd}`;
    const threads = JSON.parse(load(threadsKey) ?? '{}') as Record<string, string>;
    const thread = `${from.path}|${from.convId}`;
    const known = req.fresh ? null : threads[thread];
    if (known) {
      const open = this.#store.byId(known);
      if (open) return open;
      if (this.#store.history.some((h) => h.id === known)) {
        const c = await this.#store.openFromHistory(cwd, known);
        c.incoming = { vault: from.vault, handle: from.handle, title: from.title };
        return c;
      }
    }
    if (!this.#store.agents.length) await this.#store.refresh();
    const configured = this.#store.incomingAgentId && this.#store.agents.some((a) => a.id === this.#store.incomingAgentId) ? this.#store.incomingAgentId : null;
    const agentId = configured ?? this.#store.fallbackAgentId;
    if (!agentId) throw new Error(t('acp.peer.noAgentAvailable'));
    const c = new Conversation(this.#store, agentId, cwd);
    c.incoming = { vault: from.vault, handle: from.handle, title: from.title };
    this.#store.addConversation(c);
    this.#store.panelOpen = true;
    await c.connect();
    threads[thread] = c.id;
    save(threadsKey, JSON.stringify(threads));
    this.#store.loadHistory(cwd);
    return c;
  }
}
