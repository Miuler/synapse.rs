<!-- La cara del asignado; sin imagen, sus iniciales -->
<script lang="ts">
  import { fetchAvatar } from '../api/issues.api';
  import type { IssueSource } from '../model/issue-sync';

  interface Props {
    name: string;
    url?: string;
    source?: IssueSource;
  }

  let { name, url, source }: Props = $props();

  let image = $state<string | null>(null);
  $effect(() => {
    image = null;
    if (!url || !source) return;
    let stale = false;
    void fetchAvatar(source, url).then((found) => !stale && (image = found));
    return () => (stale = true);
  });

  let initials = $derived(
    name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0].toUpperCase()).join(''),
  );
  // El mismo color para la misma persona
  let hue = $derived([...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 360, 0));
</script>

{#if image}
  <img class="avatar" src={image} alt={name} />
{:else}
  <span class="avatar initials" style:background="hsl({hue} 55% 40%)" aria-hidden="true">{initials}</span>
{/if}

<style>
  .avatar {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    border-radius: 50%;
    object-fit: cover;
  }

  .initials {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    font-size: 10px;
    font-weight: 600;
  }
</style>
