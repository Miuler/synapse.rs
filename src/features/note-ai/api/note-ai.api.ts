import { invokeTauri } from '@shared/api';
import type { AgentSession } from '@entities/acp-agent';
import type { NoteAiAction } from '../model/types';

export const noteAiApi = {
  /** Sesión nueva para una acción: sin el MCP de Synapse y en modo de solo lectura si lo hay. */
  startSession: (agentId: string, cwd: string) => invokeTauri<AgentSession>('note_ai_start_session', { agentId, cwd }),
  /** Mensaje para el agente con la plantilla de la acción. */
  prompt: (action: NoteAiAction, text: string) => invokeTauri<string>('note_ai_prompt', { action, text }),
};
