// Conversaciones entre bóvedas de Synapse (otras ventanas, por el canal `/peer`):
// Rust gestiona permisos (`.synapse/vault-access.json`), creación de sesiones `#new` en segundo
// plano, despacho de prompts y respuestas automáticas. Esta capa actúa como puente ligero de UI:
// sincroniza el snapshot, adopta eventos idempotentes del buzón y expone `decisions`/`forget`.
import { t } from '@shared/lib/i18n';
import { notificationStore } from '@shared/lib/notifications';
import { agentApi } from '../api/agent.api';
import { Conversation, MAX_AGENT_HOPS, type AgentStore, type Sender } from './agent-store.svelte';
import { load, save } from './storage';
import type { AgentSession, ConversationSummary } from './types';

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
  eventId?: number;
  uiAction?: 'attach_conversation';
  action?: 'ping' | 'list' | 'send' | 'deliver';
  from?: PeerFrom;
  to?: number | string | null;
  fresh?: boolean;
  message?: string;
  expectsReply?: boolean;
  hops?: number;
  /** `true` si Rust ya despachó el prompt en segundo plano y solo falta reflejar la burbuja en la UI. */
  handledInBackend?: boolean;
  // Campos para `uiAction: "attach_conversation"`
  convId?: string;
  number?: number;
  agentId?: string;
  session?: AgentSession;
  incoming?: { vault: string; handle: string; title: string };
}

/** Lado de esta ventana en las conversaciones con otras bóvedas. */
export class PeerLink {
  readonly #store: AgentStore;
  #identity: { vault: string; path: string } | null = null;
  #draining = false;
  #drainAgain = false;
  #seenEvents = new Set<number>();

  constructor(store: AgentStore) {
    this.#store = store;
  }

  /** Drena el buzón peer de Rust en orden FIFO con idempotencia por `eventId`. */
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
          if (typeof req?.eventId === 'number') {
            if (this.#seenEvents.has(req.eventId)) continue;
            this.#seenEvents.add(req.eventId);
            if (this.#seenEvents.size > 500) {
              const first = this.#seenEvents.values().next().value;
              if (first !== undefined) this.#seenEvents.delete(first);
            }
          }
          try {
            await this.handlePeer(req);
          } catch (e) {
            const detail = e instanceof Error ? e.message : String(e);
            console.warn('[peer-inbox] error procesando mensaje entrante:', detail);
            notificationStore.error(t('notifications.peerInboxError'), detail, 'peer');
          }
        }
      } while (this.#drainAgain);
    } finally {
      this.#draining = false;
    }
  }

  /** Bóvedas a las que esta bóveda ya respondió «Permitir» o «No permitir» (Ajustes). */
  async decisions(): Promise<{ path: string; vault: string; allowed: boolean }[]> {
    return agentApi.peerDecisions().catch(() => []);
  }

  /** Sincroniza conversaciones activas, agente por defecto y migra permisos legacy de `localStorage` a Rust. */
  async syncToBackend(): Promise<void> {
    const cwd = this.#store.cwd;
    const identity = await this.me();
    const legacyKey = cwd ? `synapse.agent.accept.${cwd}` : null;
    const legacyAccepted = legacyKey
      ? (JSON.parse(load(legacyKey) ?? '{}') as Record<string, boolean>)
      : {};
    const defaultAgentId = this.#store.incomingAgentId ?? this.#store.fallbackAgentId ?? null;
    const defaultAgentName = defaultAgentId
      ? (this.#store.agents.find((a) => a.id === defaultAgentId)?.name ?? defaultAgentId)
      : null;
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
        defaultAgentId,
        defaultAgentName,
        conversations,
        acceptedVaults: legacyAccepted,
      })
      .then(() => {
        // Una vez fusionados en `.synapse/vault-access.json`, limpiamos la clave legacy de `localStorage`
        if (legacyKey && Object.keys(legacyAccepted).length > 0) save(legacyKey, null);
      })
      .catch(() => {});
  }

  /** Olvida la decisión sobre `path` en `.synapse/vault-access.json`: la próxima vez se vuelve a preguntar. */
  async forget(path: string): Promise<void> {
    await agentApi.peerForgetDecision(path).catch(() => {});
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
    const clean = to.trim().replace(/^@+/, '');
    const m = /^(.*?)#(\d+|nueva|new)?$/i.exec(clean) ?? [clean, clean, undefined];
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
      const detail = e instanceof Error ? e.message : String(e);
      from.error(t('acp.peer.replyFailed', { vault: remote.vault, detail }));
      notificationStore.error(
        t('acp.peer.replyFailed', { vault: remote.vault, detail }),
        undefined,
        'peer',
      );
    }
  }

  /** Aplica eventos de sincronización UI del buzón peer y atiende `list`/`ping` si llegan por fallback. */
  async handlePeer(req: PeerRequest): Promise<unknown> {
    if (!req || req.action === 'ping') return [];
    if (req.action === 'list') return this.#store.localSummaries(null);

    // Conversación nueva iniciada en segundo plano por Rust: adoptarla en la UI sin relanzar sesión
    if (req.uiAction === 'attach_conversation' && req.convId && req.session && req.agentId && req.incoming) {
      const from = req.from;
      const sender: Sender = from
        ? { handle: `${from.vault}${from.handle}`, agent: from.agent, title: from.title, vault: from.vault }
        : { handle: `${req.incoming.vault}${req.incoming.handle}`, agent: 'Agent', title: req.incoming.title, vault: req.incoming.vault };
      this.#store.adoptBackgroundConversation({
        convId: req.convId,
        number: req.number ?? 1,
        agentId: req.agentId,
        session: req.session,
        incoming: req.incoming,
        from: sender,
        message: req.message ?? '',
      });
      return { status: 'attached' };
    }

    const from = req.from;
    if (!from) return null;
    if ((req.hops ?? 0) > MAX_AGENT_HOPS) throw new Error(t('acp.peer.hopLimitShort', { max: MAX_AGENT_HOPS }));
    const sender: Sender = { handle: `${from.vault}${from.handle}`, agent: from.agent, title: from.title, vault: from.vault };

    if (req.action === 'deliver') {
      const c = this.#store.byId(req.to as string);
      if (!c) return null;
      c.waitingFor = c.waitingFor.filter((h) => !h.startsWith(from.vault));
      if (req.handledInBackend) {
        c.push({ type: 'user', text: req.message ?? '', attachments: [], from: sender });
      } else {
        c.receive({ from: sender, text: req.message ?? '', hops: req.hops ?? 1, replyTo: null });
      }
      return { status: 'delivered' };
    }

    if (req.action === 'send' && req.handledInBackend) {
      const c = typeof req.to === 'number' ? this.#store.conversations.find((x) => x.number === req.to) : null;
      if (c) c.push({ type: 'user', text: req.message ?? '', attachments: [], from: sender });
      return { status: 'delivered' };
    }

    return null;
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
}
