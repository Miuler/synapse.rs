import { agentApi } from '@entities/acp-agent';
import type { NoteAiAction } from '../model/types';

export const noteAiApi = {
  /** Sesión nueva para una acción: sin el MCP de Synapse y en modo de solo lectura si lo hay. */
  startSession: agentApi.startTextSession,
  /** Mensaje para el agente con la plantilla de la acción. */
  prompt: (action: NoteAiAction, text: string) => agentApi.textPrompt(action, text),
};
