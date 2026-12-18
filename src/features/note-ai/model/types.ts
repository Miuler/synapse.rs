/** Acciones de IA de la nota. Los id coinciden con las secciones de `src-tauri/prompts/note-actions.md`. */
export type NoteAiAction = 'summarize' | 'simplify' | 'formalize' | 'fix' | 'summarize_note' | 'extract_actions';

/** Acciones sobre el texto seleccionado (barra flotante). */
export const SELECTION_ACTIONS: NoteAiAction[] = ['summarize', 'simplify', 'formalize', 'fix'];

/** Acciones sobre la nota entera (botón ✨ y paleta de comandos). */
export const NOTE_ACTIONS: NoteAiAction[] = ['summarize_note', 'extract_actions'];

/** Respuestas rápidas tras un resultado; siguen en la misma acción. */
export const SUGGESTIONS = ['shorter', 'formal', 'another'] as const;
