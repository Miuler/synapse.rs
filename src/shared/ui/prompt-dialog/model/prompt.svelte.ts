interface PromptState {
  open: boolean;
  message: string;
  value: string;
  resolve: ((result: string | null) => void) | null;
}

export const promptState = $state<PromptState>({
  open: false,
  message: '',
  value: '',
  resolve: null,
});

/** Reemplazo multiplataforma de `window.prompt` (no soportado en WKWebView de macOS). */
export function openPrompt(message: string, defaultValue = ''): Promise<string | null> {
  if (promptState.resolve) {
    promptState.resolve(null);
  }
  return new Promise((resolve) => {
    promptState.message = message;
    promptState.value = defaultValue;
    promptState.resolve = resolve;
    promptState.open = true;
  });
}

export function resolvePrompt(result: string | null): void {
  const fn = promptState.resolve;
  promptState.open = false;
  promptState.resolve = null;
  fn?.(result);
}
