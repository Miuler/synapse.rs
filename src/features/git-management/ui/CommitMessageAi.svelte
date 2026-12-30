<script lang="ts">
  // Botón ✨ de los mensajes de commit: Synapse calcula los cambios y el agente redacta el mensaje.
  // El texto se escribe en el cuadro como una edición más (Ctrl+Z lo deshace) y nunca confirma nada.
  import { Sparkles, Square } from 'lucide-svelte';
  import { onDestroy } from 'svelte';
  import { agentStore } from '@entities/acp-agent';
  import { gitApi, type GitCommitScope } from '@entities/git';
  import { flushPendingWrites } from '@shared/lib/pending-writes';
  import { t } from '@shared/lib/i18n';
  import { cleanCommitMessage } from '../lib/commit-message';

  interface Props {
    /** Qué se va a confirmar; se lee al pulsar. */
    scope: () => GitCommitScope;
    repo?: string;
    textarea: HTMLTextAreaElement | null;
    /** Mensaje propuesto por git: si sigue igual, no es un borrador del usuario. */
    proposed?: string;
    disabled?: boolean;
  }
  let { scope, repo = '', textarea, proposed = '', disabled = false }: Props = $props();

  let running = $state<AbortController | null>(null);
  let error = $state<string | null>(null);

  onDestroy(() => running?.abort());

  async function generate() {
    const target = textarea;
    const cwd = agentStore.cwd;
    if (!target || !cwd) return;
    const task = new AbortController();
    running = task;
    error = null;
    try {
      const agentId = await agentStore.installedAgentId();
      if (!agentId) throw new Error(t('gitCommitAi.noAgent'));
      const draft = target.value.trim() === proposed.trim() ? '' : target.value;
      const what = scope();
      // Lo que esté sin guardar también entra en el commit
      await flushPendingWrites(what.kind === 'paths' ? what.paths : undefined);
      const changes = await gitApi.gitCommitContext(what, draft, repo);
      const answer = await agentStore.runTextTask(agentId, cwd, 'commit_message', changes, t('gitCommitAi.generate'), task.signal);
      if (task.signal.aborted) return;
      const message = cleanCommitMessage(answer);
      if (!message) throw new Error(t('gitCommitAi.empty'));
      target.focus();
      target.value = message;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (err) {
      if (!task.signal.aborted) error = err instanceof Error ? err.message : String(err);
    } finally {
      if (running === task) running = null;
    }
  }

  function cancel() {
    running?.abort();
    running = null;
  }
</script>

<div class="commit-ai">
  {#if error}<span class="error" role="alert" data-testid="commit-ai-error">{error}</span>{/if}
  <button
    type="button"
    data-testid="commit-ai"
    data-state={running ? 'working' : 'idle'}
    disabled={!running && disabled}
    title={running ? t('gitCommitAi.cancel') : t('gitCommitAi.hint')}
    onclick={() => (running ? cancel() : void generate())}
  >
    {#if running}<Square size={12} /> {t('gitCommitAi.generating')}{:else}<Sparkles size={12} /> {t('gitCommitAi.generate')}{/if}
  </button>
</div>

<style>
  .commit-ai {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    min-width: 0;
  }
  .error {
    min-width: 0;
    font-size: 11.5px;
    color: var(--danger);
    overflow-wrap: anywhere;
  }
  button {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    font: inherit;
    font-size: 11.5px;
    color: var(--accent);
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 5px;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
</style>
