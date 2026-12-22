<script lang="ts">
  import { AlertDialog } from 'bits-ui';
  import { t } from '@shared/lib/i18n';
  import { promptState, resolvePrompt } from '../model/prompt.svelte';

  let inputEl = $state<HTMLInputElement | null>(null);

  function focusInput() {
    requestAnimationFrame(() => {
      if (!inputEl) return;
      inputEl.focus();
      inputEl.setSelectionRange(0, promptState.selectionEnd ?? inputEl.value.length);
    });
  }

  $effect(() => {
    if (promptState.open) {
      focusInput();
    }
  });

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    resolvePrompt(inputEl?.value ?? promptState.value);
  }

  function handleCancel() {
    resolvePrompt(null);
  }
</script>

<AlertDialog.Root
  open={promptState.open}
  onOpenChange={(isOpen) => {
    if (!isOpen) handleCancel();
  }}
>
  <AlertDialog.Portal>
    <AlertDialog.Overlay class="prompt-dialog-overlay" />
    <AlertDialog.Content
      class="prompt-dialog synapse-dialog"
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        focusInput();
      }}
    >
      <form onsubmit={handleSubmit}>
        <AlertDialog.Title class="prompt-dialog-title">
          {promptState.message}
        </AlertDialog.Title>
        <input
          bind:this={inputEl}
          bind:value={promptState.value}
          type="text"
          class="prompt-dialog-input"
          autocomplete="off"
          spellcheck="false"
        />
        <div class="prompt-dialog-actions">
          <button type="button" class="prompt-dialog-btn cancel" onclick={handleCancel}>
            {t('common.cancel')}
          </button>
          <button type="submit" class="prompt-dialog-btn confirm">
            {t('common.confirm')}
          </button>
        </div>
      </form>
    </AlertDialog.Content>
  </AlertDialog.Portal>
</AlertDialog.Root>

<style>
  :global(.prompt-dialog-overlay) {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    z-index: 10000;
  }

  :global(.prompt-dialog) {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(420px, calc(100vw - 32px));
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 10px;
    padding: 18px 20px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.35);
    z-index: 10001;
    color: var(--text-primary);
  }

  :global(.prompt-dialog-title) {
    margin: 0 0 12px;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .prompt-dialog-input {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    font-size: 13px;
    color: var(--text-primary);
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    outline: none;
  }

  .prompt-dialog-input:focus {
    border-color: var(--accent);
  }

  .prompt-dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
  }

  .prompt-dialog-btn {
    padding: 6px 14px;
    font-size: 13px;
    font-weight: 500;
    border-radius: 6px;
    cursor: pointer;
    border: 1px solid var(--border-primary);
  }

  .prompt-dialog-btn.cancel {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .prompt-dialog-btn.confirm {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
</style>
