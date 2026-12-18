<script lang="ts">
  // Las tareas periódicas (traer las de cada tablero, …): no se ve si no hay ninguna.
  import { Popover } from 'bits-ui';
  import { AlertCircle, ExternalLink, Pause, Play, RefreshCw, Timer } from 'lucide-svelte';
  import { t } from '@shared/lib/i18n';
  import { schedulerStore, type ScheduledJob } from '@shared/lib/scheduler';

  interface Props {
    onOpenTarget?: (target: string) => void;
  }
  let { onOpenTarget }: Props = $props();

  let open = $state(false);
  // Para que «en 7 min» avance mientras está abierto
  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    now = Date.now();
    const id = setInterval(() => (now = Date.now()), 15_000);
    return () => clearInterval(id);
  });
  schedulerStore.start();

  const jobs = $derived(schedulerStore.jobs);

  function minutes(ms: number): string {
    const m = Math.max(0, Math.round(ms / 60_000));
    return m < 1 ? t('scheduler.lessThanMinute') : t('scheduler.minutes', { count: m });
  }

  function when(job: ScheduledJob): string {
    if (job.status === 'running') return t('scheduler.running');
    if (job.paused) return t('scheduler.paused');
    const last = job.last_run ? t('scheduler.ago', { time: minutes(now - job.last_run) }) : t('scheduler.never');
    return `${last} · ${t('scheduler.next', { time: minutes(job.next_run - now) })}`;
  }
</script>

{#if jobs.length > 0}
  <div class="divider"></div>
  <Popover.Root bind:open>
    <Popover.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          class="status-item clickable scheduler-btn"
          class:has-errors={schedulerStore.failing > 0}
          class:active={open}
          title={t('scheduler.buttonTitle', { count: jobs.length })}
          {...props}
        >
          {#if schedulerStore.running > 0}
            <RefreshCw size={13} class="icon spin" />
          {:else if schedulerStore.failing > 0}
            <AlertCircle size={13} class="icon" />
          {:else}
            <Timer size={13} class="icon" />
          {/if}
          <span>{jobs.length}</span>
        </button>
      {/snippet}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content class="scheduler-popover" side="top" align="end" sideOffset={6}>
        <div class="scheduler-header">
          <Timer size={14} />
          <span>{t('scheduler.title')}</span>
        </div>
        <ul class="scheduler-list">
          {#each jobs as job (job.id)}
            <li class="scheduler-item status-{job.status}" class:paused={job.paused} data-job={job.id}>
              <div class="scheduler-body">
                <div class="scheduler-name">
                  <span class="scheduler-label">{job.label}</span>
                  {#if job.detail}<span class="scheduler-detail">{job.detail}</span>{/if}
                </div>
                <div class="scheduler-when">{when(job)}</div>
                {#if job.status === 'error' && job.last_error}
                  <div class="scheduler-error">{job.last_error}</div>
                {:else if job.last_summary}
                  <div class="scheduler-summary">{job.last_summary}</div>
                {/if}
              </div>
              <div class="scheduler-actions">
                <button type="button" title={t('scheduler.runNow')} aria-label={t('scheduler.runNow')} disabled={job.status === 'running'} onclick={() => schedulerStore.runNow(job.id)}>
                  <RefreshCw size={13} />
                </button>
                <button type="button" title={job.paused ? t('scheduler.resume') : t('scheduler.pause')} aria-label={job.paused ? t('scheduler.resume') : t('scheduler.pause')} onclick={() => schedulerStore.setPaused(job.id, !job.paused)}>
                  {#if job.paused}<Play size={13} />{:else}<Pause size={13} />{/if}
                </button>
                {#if job.target && onOpenTarget}
                  <button type="button" title={t('scheduler.open')} aria-label={t('scheduler.open')} onclick={() => { open = false; onOpenTarget(job.target); }}>
                    <ExternalLink size={13} />
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>
{/if}

<style>
  .scheduler-btn {
    gap: 4px;
  }
  .scheduler-btn.has-errors {
    color: var(--error, #d9534f);
  }
  .scheduler-btn :global(.spin) {
    animation: scheduler-spin 1s linear infinite;
  }
  @keyframes scheduler-spin {
    to {
      transform: rotate(360deg);
    }
  }
  :global(.scheduler-popover) {
    width: 360px;
    max-height: 60vh;
    overflow: auto;
    background: var(--bg-primary);
    border: 1px solid var(--border-color);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    z-index: 1000;
    font-size: 12px;
  }
  .scheduler-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    font-weight: 600;
    border-bottom: 1px solid var(--border-color);
  }
  .scheduler-list {
    list-style: none;
    margin: 0;
    padding: 4px 0;
  }
  .scheduler-item {
    display: flex;
    gap: 8px;
    padding: 6px 12px;
  }
  .scheduler-item.paused {
    opacity: 0.6;
  }
  .scheduler-body {
    flex: 1;
    min-width: 0;
  }
  .scheduler-name {
    display: flex;
    gap: 6px;
    align-items: baseline;
  }
  .scheduler-label {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .scheduler-detail,
  .scheduler-when,
  .scheduler-summary {
    color: var(--text-secondary);
  }
  .scheduler-error {
    color: var(--error, #d9534f);
  }
  .scheduler-actions {
    display: flex;
    gap: 2px;
    align-items: flex-start;
  }
  .scheduler-actions button {
    background: none;
    border: none;
    padding: 3px;
    border-radius: 4px;
    color: var(--text-secondary);
    cursor: pointer;
  }
  .scheduler-actions button:hover:not(:disabled) {
    background: var(--bg-hover, rgba(127, 127, 127, 0.15));
    color: var(--text-primary);
  }
</style>
