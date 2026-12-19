<script lang="ts">
  // Lo que un envío cambiaría en una tarea del proveedor, línea a línea: la revisión de «Enviar» y la del detalle
  import { t } from '@shared/lib/i18n';
  import type { PushChange } from '../model/issue-sync';

  interface Props {
    change: PushChange;
    /** Nombre del proveedor, para los avisos. */
    provider: string;
    /** El avance que tiene ahora la tarea en el proveedor, ya como texto. */
    remoteProgress: string;
  }

  let { change, provider, remoteProgress }: Props = $props();
</script>

{#if change.title !== undefined}<small>{t('issues.titleChange', { from: change.item.title, to: change.title })}</small>{/if}
{#if change.state !== undefined}<small>{t('issues.stateChange', { from: change.item.state.name, to: change.state })}</small>{/if}
{#if change.type !== undefined}<small>{t('issues.typeChange', { from: change.item.type, to: change.type })}</small>{/if}
{#if change.assignee !== undefined}<small>{t('issues.assigneeChange', { from: change.item.assignee?.name || '—', to: change.assignee || '—' })}</small>{/if}
{#if change.startDate !== undefined}<small>{t('issues.startChange', { from: change.item.start_date || '—', to: change.startDate })}</small>{/if}
{#if change.dueDate !== undefined}<small>{t('issues.dueChange', { from: change.item.due_date || '—', to: change.dueDate || '—' })}</small>{/if}
{#if change.tags !== undefined}<small>{t('issues.tagsChange', { from: change.item.labels?.join(', ') || '—', to: change.tags.join(', ') || '—' })}</small>{/if}
{#if change.progress !== undefined}<small>{t('issues.progressChange', { from: remoteProgress, to: `${change.progress}%` })}</small>{/if}
{#if change.description && !change.description.lossy}<small>{t('issues.descriptionChange', { text: change.description.text.slice(0, 200) })}</small>{/if}
{#each change.comments as comment (comment.timestamp)}<small>{t('issues.commentChange', { text: comment.text })}</small>{/each}
{#if change.conflict}<small class="warning">{t('issues.conflictChange', { provider })}</small>{/if}

<style>
  small {
    color: var(--text-muted);
    margin: 0;
    overflow-wrap: anywhere;
  }

  .warning {
    color: var(--warning, #d97706);
  }
</style>
