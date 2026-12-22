<script lang="ts">
  import { ShieldAlert } from 'lucide-svelte';
  import { ConfirmDialog } from '@shared/ui/confirm-dialog';
  import { pluginApprovals } from '@entities/community-plugin';
  import { t } from '@shared/lib/i18n';

  const request = $derived(pluginApprovals.current);
</script>

{#if request}
  {#key request}
    <ConfirmDialog
      open
      variant="danger"
      icon={ShieldAlert}
      title={t(request.changed ? 'plugins.approval.changedTitle' : 'plugins.approval.title', { name: request.name })}
      description={t(request.changed ? 'plugins.approval.changedDescription' : 'plugins.approval.description', {
        author: request.author || t('plugins.unknownAuthor'),
      })}
      confirmText={t('plugins.approval.allow')}
      cancelText={t('plugins.approval.deny')}
      onConfirm={() => request.answer(true)}
      onCancel={() => request.answer(false)}
    />
  {/key}
{/if}
