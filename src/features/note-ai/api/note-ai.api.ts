import { invokeTauri } from '@shared/api';
import type { NoteAiAction } from '../model/types';

export const noteAiApi = {
  /** Devuelve el texto propuesto por el agente; no toca la nota. */
  run: (runId: string, agentId: string, cwd: string, action: NoteAiAction, text: string) =>
    invokeTauri<string>('note_ai_run', { runId, agentId, cwd, action, text }),
  cancel: (runId: string) => invokeTauri<void>('note_ai_cancel', { runId }),
};
