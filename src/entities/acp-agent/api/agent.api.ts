import { invokeTauri } from '@shared/api';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AgentProfile,
  AgentQuota,
  AgentSession,
  AgentTranscript,
  AgentTranscriptSummary,
  CommandsEvent,
  ElicitationAction,
  ElicitationRequestEvent,
  ModeEvent,
  ConfigEvent,
  AgentConfig,
  PermissionRequestEvent,
  PlanEvent,
  PromptBlock,
  RecordIterationPayload,
  SessionInfoEvent,
  UsageEvent,
  StatusEvent,
  StreamEvent,
  ToolCallEvent,
} from '../model/types';

/** Guardados sin terminar: un borrado que se adelantara a uno dejaría que volviera a crear el archivo. */
const saving = new Set<Promise<void>>();

export const agentApi = {
  list: () => invokeTauri<AgentProfile[]>('agent_list'),
  /** Cuota de la cuenta; `null` si de ese agente no se puede saber. */
  quota: (agentId: string, maxAgeMs: number) => invokeTauri<AgentQuota | null>('agent_quota', { agentId, maxAgeMs }),
  install: (agentId: string) => invokeTauri<void>('agent_install', { agentId }),
  saveProfile: (p: { id: string; name: string; command: string; args: string[]; env: Record<string, string> }) =>
    invokeTauri<AgentProfile>('agent_save_profile', p),
  deleteProfile: (id: string) => invokeTauri<void>('agent_delete_profile', { id }),
  startSession: (agentId: string, cwd: string, feedback: boolean, resume: string | null = null, conversationId: string | null = null, fork = false) =>
    invokeTauri<AgentSession>('agent_start_session', { agentId, cwd, feedback, resume, conversationId, fork }),
  /** Sesión para tareas de texto (IA de la nota, mensajes de commit): sin el MCP de Synapse y en modo de solo lectura si lo hay. */
  startTextSession: (agentId: string, cwd: string) => invokeTauri<AgentSession>('note_ai_start_session', { agentId, cwd }),
  /** Mensaje para el agente con una plantilla de `src-tauri/prompts/note-actions.md`. */
  textPrompt: (action: string, text: string) => invokeTauri<string>('note_ai_prompt', { action, text }),
  saveTranscript: (transcript: AgentTranscript) => {
    const save = invokeTauri<void>('agent_save_transcript', { transcript }).finally(() => saving.delete(save));
    saving.add(save);
    return save;
  },
  listTranscripts: (cwd: string) => invokeTauri<AgentTranscriptSummary[]>('agent_list_transcripts', { cwd }),
  loadTranscript: (cwd: string, id: string) => invokeTauri<AgentTranscript>('agent_load_transcript', { cwd, id }),
  deleteTranscript: async (cwd: string, id: string) => {
    await Promise.allSettled(saving);
    return invokeTauri<void>('agent_delete_transcript', { cwd, id });
  },
  deleteAllTranscripts: async (cwd: string) => {
    await Promise.allSettled(saving);
    return invokeTauri<void>('agent_delete_all_transcripts', { cwd });
  },
  openTranscript: (cwd: string, id: string) => invokeTauri<void>('agent_open_transcript', { cwd, id }),
  queueEnqueue: (conversationId: string, text: string, prompt?: string | null, mentions?: unknown[] | null) =>
    invokeTauri<{ id: number; text: string; prompt?: string; mentions?: unknown[] }>('agent_queue_enqueue', {
      conversationId,
      text,
      prompt: prompt ?? null,
      mentions: mentions ?? null,
    }),
  queueUnqueue: (conversationId: string, id: number) =>
    invokeTauri<{ id: number; text: string; prompt?: string; mentions?: unknown[] } | null>('agent_queue_unqueue', {
      conversationId,
      id,
    }),
  queuePop: (conversationId: string) =>
    invokeTauri<{ id: number; text: string; prompt?: string; mentions?: unknown[] } | null>('agent_queue_pop', {
      conversationId,
    }),
  queueTake: (conversationId: string) =>
    invokeTauri<{ id: number; text: string; prompt?: string; mentions?: unknown[] }[]>('agent_queue_take', {
      conversationId,
    }),
  queueList: (conversationId: string) =>
    invokeTauri<{ id: number; text: string; prompt?: string; mentions?: unknown[] }[]>('agent_queue_list', {
      conversationId,
    }),
  buildAsidePrompt: (items: unknown[], question: string) =>
    invokeTauri<string>('agent_build_aside_prompt', { items, question }),
  setQuotaMinutes: (minutes: number) => invokeTauri<number>('agent_set_quota_minutes', { minutes }),
  getCachedQuota: (agentId: string, manualClick = false) =>
    invokeTauri<AgentQuota | null>('agent_get_cached_quota', { agentId, manualClick }),
  processEvictionCandidates: (agentId: string) =>
    invokeTauri<string[]>('agent_process_eviction_candidates', { agentId }),
  recordIteration: (payload: RecordIterationPayload) => invokeTauri<void>('agent_record_iteration', { payload }),
  sendPrompt: (sessionId: string, blocks: PromptBlock[]) => invokeTauri<string>('agent_send_prompt', { sessionId, blocks }),
  setMode: (sessionId: string, modeId: string) => invokeTauri<void>('agent_set_mode', { sessionId, modeId }),
  setModel: (sessionId: string, modelId: string) => invokeTauri<void>('agent_set_model', { sessionId, modelId }),
  /** Renombra la sesión en el agente; devuelve el nombre que quedó. */
  setTitle: (sessionId: string, title: string) => invokeTauri<string>('agent_set_title', { sessionId, title }),
  /** Nombre que el agente tiene para la sesión, si lista sus sesiones. */
  sessionTitle: (sessionId: string) => invokeTauri<string | null>('agent_session_title', { sessionId }),
  /** Cambia una opción de configuración (modelo, esfuerzo) y devuelve cómo quedó. */
  setOption: (sessionId: string, optionId: string, value: string) =>
    invokeTauri<AgentConfig>('agent_set_option', { sessionId, optionId, value }),
  cancelPrompt: (sessionId: string) => invokeTauri<void>('agent_cancel_prompt', { sessionId }),
  respondPermission: (sessionId: string, requestId: string, optionId: string | null) =>
    invokeTauri<void>('agent_respond_permission', { sessionId, requestId, optionId }),
  respondElicitation: (
    sessionId: string,
    requestId: string,
    action: ElicitationAction,
    content?: Record<string, unknown> | null,
  ) => invokeTauri<void>('agent_respond_elicitation', { sessionId, requestId, action, content: content ?? null }),
  /** Conversaciones de las otras instancias de Synapse (otras bóvedas abiertas). */
  peerList: (request: unknown) =>
    invokeTauri<{ vault: string; path: string; result: unknown; error: string | null }[]>('peer_list', { request }),
  /** Pedido a la instancia de otra bóveda (por nombre o ruta). */
  peerSend: (vault: string, request: unknown) => invokeTauri<unknown>('peer_send', { vault, request }),
  /** Extrae los mensajes peer encolados en el buzón de memoria de Rust. */
  peerInboxDrain: () => invokeTauri<unknown[]>('peer_inbox_drain'),
  /** Sincroniza conversaciones abiertas y permisos peer hacia el registro en Rust. */
  peerSyncState: (snapshot: {
    vaultName: string | null;
    vaultPath: string | null;
    defaultAgentId?: string | null;
    defaultAgentName?: string | null;
    conversations: {
      id: string;
      number: number;
      handle: string;
      agentId: string;
      agent: string;
      model?: string;
      title: string;
      status: string;
      sessionId: string | null;
      incomingFrom?: string;
    }[];
    acceptedVaults: Record<string, boolean>;
  }) => invokeTauri<void>('peer_sync_state', { snapshot }),
  /** Decisiones de permiso peer guardadas en `.synapse/vault-access.json`. */
  peerDecisions: () => invokeTauri<{ path: string; vault: string; allowed: boolean }[]>('peer_decisions'),
  /** Olvida el permiso peer de una bóveda en `.synapse/vault-access.json`. */
  peerForgetDecision: (path: string) => invokeTauri<void>('peer_forget_decision', { path }),
  /** Bóveda de esta instancia, para presentarse ante las demás. */
  peerIdentity: () => invokeTauri<{ vault: string; path: string } | null>('peer_identity'),
  setProcessLimit: (agentId: string, limit: number) => invokeTauri<void>('agent_set_process_limit', { agentId, limit }),
  feedbackAvailable: () => invokeTauri<boolean>('agent_feedback_available'),
  /** Activa o desactiva el registro de depuración de ACP; devuelve la ruta del archivo. */
  setDebugLog: (enabled: boolean) => invokeTauri<string>('agent_set_debug_log', { enabled }),
  stopSession: (sessionId: string) => invokeTauri<void>('agent_stop_session', { sessionId }),
};

export interface AgentEventHandlers {
  onStream: (e: StreamEvent) => void;
  onToolCall: (e: ToolCallEvent) => void;
  onPermission: (e: PermissionRequestEvent) => void;
  onElicitation: (e: ElicitationRequestEvent) => void;
  onStatus: (e: StatusEvent) => void;
  onPlan: (e: PlanEvent) => void;
  onCommands: (e: CommandsEvent) => void;
  onUsage: (e: UsageEvent) => void;
  onMode: (e: ModeEvent) => void;
  onSessionInfo: (e: SessionInfoEvent) => void;
  onConfig: (e: ConfigEvent) => void;
}

/** Escucha los eventos de los agentes; devuelve la función para dejar de escuchar. */
export async function listenAgentEvents(h: AgentEventHandlers): Promise<UnlistenFn> {
  const offs = await Promise.all([
    listen<StreamEvent>('acp://stream', (e) => h.onStream(e.payload)),
    listen<ToolCallEvent>('acp://tool-call', (e) => h.onToolCall(e.payload)),
    listen<PermissionRequestEvent>('acp://permission-request', (e) => h.onPermission(e.payload)),
    listen<ElicitationRequestEvent>('acp://elicitation-request', (e) => h.onElicitation(e.payload)),
    listen<StatusEvent>('acp://status', (e) => h.onStatus(e.payload)),
    listen<PlanEvent>('acp://plan', (e) => h.onPlan(e.payload)),
    listen<CommandsEvent>('acp://commands', (e) => h.onCommands(e.payload)),
    listen<UsageEvent>('acp://usage', (e) => h.onUsage(e.payload)),
    listen<ModeEvent>('acp://mode', (e) => h.onMode(e.payload)),
    listen<SessionInfoEvent>('acp://session-info', (e) => h.onSessionInfo(e.payload)),
    listen<ConfigEvent>('acp://config', (e) => h.onConfig(e.payload)),
  ]);
  return () => offs.forEach((off) => off());
}

export interface ConversationRequest {
  requestId: string;
  action: string;
  caller: string | null;
  to?: string;
  message?: string;
  expectsReply?: boolean;
  /** Pedido de otra instancia (`action: "peer"`). */
  request?: unknown;
}

/** Atiende las peticiones del MCP sobre las conversaciones abiertas y devuelve el resultado al backend. */
export function listenConversationRequests(handle: (req: ConversationRequest) => unknown): Promise<UnlistenFn> {
  return listen<ConversationRequest>('mcp://conversations', async ({ payload }) => {
    let result: unknown = null;
    let error: string | null = null;
    try {
      result = await handle(payload);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    invokeTauri('mcp_conversations_reply', { requestId: payload.requestId, result, error }).catch(() => {});
  });
}

/** Avisa que llegaron mensajes al buzón peer en memoria (para drenarlos con `peerInboxDrain`). */
export function listenPeerInbox(onNotify: () => void): Promise<UnlistenFn> {
  return listen('mcp://peer-inbox', () => onNotify());
}

/** Avisa que el worker de Rust actualizó la cola de mensajes de usuario de una conversación. */
export function listenQueueChanged(
  onChanged: (payload: { conversationId: string; queue: { id: number; text: string; prompt?: string; mentions?: unknown[] }[] }) => void,
): Promise<UnlistenFn> {
  return listen<{ conversationId: string; queue: { id: number; text: string; prompt?: string; mentions?: unknown[] }[] }>(
    'agent://queue-changed',
    (e) => onChanged(e.payload),
  );
}

/** Avisa que el worker en segundo plano de Rust cambió el estado de una sesión (`busy` / `ready`). */
export function listenSessionStatus(
  onStatus: (payload: { sessionId: string; status: 'busy' | 'ready' }) => void,
): Promise<UnlistenFn> {
  return listen<{ sessionId: string; status: 'busy' | 'ready' }>(
    'agent://session-status',
    (e) => onStatus(e.payload),
  );
}
