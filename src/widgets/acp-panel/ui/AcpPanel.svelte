<script lang="ts">
  import { AgentIcon, agentStore, type Conversation } from '@entities/acp-agent';
  import { AcpChat } from '@features/acp-chat';
  import { OctopusIcon } from '@shared/ui/icons';
  import {
    Bot,
    Search,
    Settings,
    X,
    PictureInPicture2,
    PanelRight,
    Plus,
    FileJson,
    Trash2,
    History,
    ChevronDown,
    ChevronRight,
    Pin,
    PinOff,
    Ellipsis,
    Copy,
    Pencil,
  } from 'lucide-svelte';
  import { untrack } from 'svelte';
  import { i18n, t } from '@shared/lib/i18n';
  import { loadVaultFlag, saveVaultFlag } from '@shared/lib/vault-prefs';

  interface Props {
    /** Carpeta de trabajo (bóveda abierta). */
    cwd: string | null;
    /** Cerrado se oculta, sin destruirse: conserva lo dibujado y el scroll. */
    open: boolean;
    onClose: () => void;
    onOpenSettings: () => void;
    /** Abre una nota de la bóveda (ruta relativa) desde un enlace del agente. */
    onOpenNote?: (relativePath: string) => void;
    onOutsideFile?: (absolutePath: string) => void;
  }

  let { cwd, open, onClose, onOpenSettings, onOpenNote, onOutsideFile }: Props = $props();

  const WIDTH_KEY = 'synapse.agent.width';
  const POS_KEY = 'synapse.agent.float';

  function loadJson<T>(key: string, fallback: T): T {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
    } catch {
      return fallback;
    }
  }
  function saveJson(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* sin almacenamiento */
    }
  }

  let width = $state<number>(loadJson(WIDTH_KEY, 380));
  let float = $state<{ x: number; y: number; w: number; h: number }>(
    loadJson(POS_KEY, { x: Math.max(16, window.innerWidth - 440), y: 80, w: 420, h: 560 }),
  );
  let confirmDeleteAll = $state(false);
  /** Conversación con el menú ⋯ abierto. */
  let menuFor = $state<string | null>(null);
  /** Nombre nuevo de la sesión mientras se escribe en el menú; `null` = sin renombrar. */
  let newName = $state<string | null>(null);
  $effect(() => {
    if (!menuFor) newName = null;
  });
  const copy = (text: string | null) => {
    menuFor = null;
    if (text) void navigator.clipboard?.writeText(text);
  };
  $effect(() => {
    if (!menuFor) return;
    const close = () => (menuFor = null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  });

  // Al abrir el panel se restauran las conversaciones que la bóveda tenía abiertas
  $effect(() => {
    if (!open) return;
    untrack(async () => {
      await agentStore.refresh();
      await agentStore.restoreVaultState();
    });
  });
  $effect(() => {
    if (open && cwd) agentStore.loadHistory(cwd);
  });
  // Oculto no recibe el foco. Quitar `inert` recalcula el estilo de todos los mensajes: se hace
  // después de pintar, salvo que haya que enfocar la caja ya (pregunta preparada desde otra parte)
  let inert = $state(untrack(() => !open));
  $effect.pre(() => {
    if (!open || untrack(() => agentStore.pendingDraft)) {
      inert = !open;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => (timer = setTimeout(() => (inert = false))));
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
  // Al ocultarlo no quedan menús abiertos ni el foco dentro
  $effect(() => {
    if (open) return;
    menuFor = null;
    confirmDeleteAll = false;
    const focused = document.activeElement as HTMLElement | null;
    if (untrack(() => floatEl ?? dockedEl)?.contains(focused)) focused?.blur();
  });

  /** Con una conversación fijada, el panel acoplado se ensancha para la segunda columna. */
  const dockedWidth = $derived(agentStore.pinnedConversation ? width * 2 : width);

  // Fijado (ocupa su espacio a la derecha) o suelto (flota sobre el editor, como el explorador sin
  // fijar, y se oculta al hacer clic fuera o con Esc). Se recuerda por bóveda.
  const PIN_KEY = 'synapse.agent.pinned';
  let pinned = $state(loadVaultFlag(PIN_KEY, cwd, true));
  $effect(() => {
    pinned = loadVaultFlag(PIN_KEY, cwd, true);
  });
  function togglePinned() {
    pinned = !pinned;
    saveVaultFlag(PIN_KEY, cwd, pinned);
  }
  const overlay = $derived(!agentStore.floating && !pinned);
  let dockedEl = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!overlay || !open) return;
    const outside = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || dockedEl?.contains(t)) return;
      // El botón que abre el panel, menús y diálogos no lo cierran
      if (t.closest('.agent-toggle, [role="menu"], [role="dialog"], [role="alertdialog"], [data-context-menu-content], .link-chooser-backdrop')) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.shiftKey && dockedEl?.contains(document.activeElement)) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', onKey);
    };
  });

  /** Fecha y hora; de hoy, solo la hora. */
  function formatDate(ms: number) {
    const date = new Date(ms);
    const today = date.toDateString() === new Date().toDateString();
    return date.toLocaleString(i18n.locale, {
      ...(today ? {} : { day: '2-digit', month: 'short' }),
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function startWith(agentId: string) {
    if (cwd && agentId) agentStore.newConversation(cwd, agentId);
  }

  function onPickAgent(e: Event) {
    const sel = e.currentTarget as HTMLSelectElement;
    startWith(sel.value);
    sel.value = '';
  }

  function onPickHistory(e: Event) {
    const sel = e.currentTarget as HTMLSelectElement;
    if (cwd && sel.value) agentStore.openFromHistory(cwd, sel.value);
    sel.value = '';
  }

  function titleOf(c: Conversation) {
    return c.title || t('acp.store.newConversation');
  }

  // Redimensionar el panel acoplado desde su borde izquierdo
  function startResize(e: PointerEvent) {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    const factor = agentStore.pinnedConversation ? 2 : 1;
    const move = (ev: PointerEvent) => {
      width = Math.max(280, Math.min((window.innerWidth * 0.6) / factor, w0 - (ev.clientX - x0) / factor));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveJson(WIDTH_KEY, width);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // Mover el panel flotante arrastrando la cabecera
  function startDrag(e: PointerEvent) {
    if (!agentStore.floating || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, select')) return;
    e.preventDefault();
    const x0 = e.clientX - float.x;
    const y0 = e.clientY - float.y;
    const move = (ev: PointerEvent) => {
      float = {
        ...float,
        x: Math.max(0, Math.min(window.innerWidth - 120, ev.clientX - x0)),
        y: Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - y0)),
      };
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      saveJson(POS_KEY, float);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // Guardar el tamaño del panel flotante cuando el usuario lo cambia con la esquina
  let floatEl = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!floatEl) return;
    const obs = new ResizeObserver(() => {
      // Oculto mide 0: no es un tamaño elegido por el usuario
      if (!floatEl?.offsetWidth) return;
      float = { ...float, w: floatEl.offsetWidth, h: floatEl.offsetHeight };
      saveJson(POS_KEY, float);
    });
    obs.observe(floatEl);
    return () => obs.disconnect();
  });
</script>

{#snippet header()}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <header class="acp-header synapse-header" class:draggable={agentStore.floating} onpointerdown={startDrag}>
    <Bot size={15} />
    <select
      class="acp-select"
      aria-label={t('acp.panel.newConvWith')}
      title={t('acp.panel.newConvWithAgentTitle')}
      value=""
      onchange={onPickAgent}
      disabled={!cwd || agentStore.agents.length === 0}
    >
      <option value="" disabled>{t('acp.panel.newConvWith')}</option>
      {#each agentStore.agents as a (a.id)}
        <option value={a.id}>{a.name}{a.installed ? '' : t('acp.panel.willDownload')}</option>
      {/each}
    </select>
    {#if agentStore.working || agentStore.pendingPermissions}
      <span class="acp-counts" title={t('acp.panel.countsTitle')}>
        {#if agentStore.working}<span class="acp-brain">🧠</span>{agentStore.working}{/if}
        {#if agentStore.pendingPermissions}· ⚠ {agentStore.pendingPermissions}{/if}
      </span>
    {/if}
    <button
      type="button"
      class="acp-icon"
      title={t('acp.panel.newConvDefaultTitle')}
      aria-label={t('acp.panel.newConvAria')}
      disabled={!cwd || !agentStore.fallbackAgentId}
      onclick={() => agentStore.fallbackAgentId && startWith(agentStore.fallbackAgentId)}><Plus size={15} /></button
    >
    <button
      type="button"
      class="acp-icon"
      title={agentStore.floating ? t('acp.panel.dockRight') : t('acp.panel.floatingMode')}
      aria-pressed={agentStore.floating}
      onclick={() => agentStore.setFloating(!agentStore.floating)}
    >
      {#if agentStore.floating}<PanelRight size={14} />{:else}<PictureInPicture2 size={14} />{/if}
    </button>
    <button type="button" class="acp-icon" title={t('acp.panel.agentSettings')} onclick={onOpenSettings}>
      <Settings size={14} />
    </button>
    <!-- Acoplado, el panel se cierra con su botón de la barra; flotante no hay pin y conserva la X -->
    {#if !agentStore.floating}
      <button
        type="button"
        class="acp-icon acp-pin-btn"
        class:active={pinned}
        aria-pressed={pinned}
        aria-label={pinned ? t('acp.panel.unpinPanelAria') : t('acp.panel.pinPanelAria')}
        title={pinned
          ? t('acp.panel.unpinPanelTitle')
          : t('acp.panel.pinPanelTitle')}
        onclick={togglePinned}
      >
        {#if pinned}<Pin size={13} />{:else}<PinOff size={13} />{/if}
      </button>
    {:else}
      <button type="button" class="acp-icon" title={t('acp.panel.closePanel')} onclick={onClose}><X size={14} /></button>
    {/if}
  </header>
  {#if cwd}
    <div class="acp-subbar acp-history">
      <History size={13} />
      <select
        class="acp-mini-select grow"
        aria-label={t('acp.panel.historyAria')}
        title={t('acp.panel.reopenClosedTitle')}
        value=""
        onchange={onPickHistory}
      >
        <option value="" disabled>
          {agentStore.closedHistory.length ? t('acp.panel.historyCount', { count: agentStore.closedHistory.length }) : t('acp.panel.noClosedConvs')}
        </option>
        {#each agentStore.closedHistory as h (h.id)}
          <!-- Número y fecha delante: un título largo los dejaría fuera de la lista -->
          <option value={h.id}>{h.number ? `#${h.number} · ` : ''}{formatDate(h.updated_at)} · {h.title || t('acp.panel.untitled')} · {h.agent_name}</option>
        {/each}
      </select>
      {#if confirmDeleteAll}
        <button
          type="button"
          class="acp-danger"
          onclick={() => {
            confirmDeleteAll = false;
            if (cwd) agentStore.deleteAllTranscripts(cwd);
          }}>{t('acp.panel.deleteCount', { count: agentStore.closedHistory.length })}</button
        >
        <button type="button" class="acp-icon small" title={t('common.cancel')} onclick={() => (confirmDeleteAll = false)}><X size={12} /></button>
      {:else}
        <button
          type="button"
          class="acp-link"
          title={t('acp.panel.deleteAllClosedTitle')}
          disabled={!agentStore.closedHistory.length}
          onclick={() => (confirmDeleteAll = true)}>{t('acp.panel.deleteAll')}</button
        >
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet convExtras(c: Conversation)}
  {#if c.session || c.sessionId}
      {#if c.session?.tool_servers.includes('synapse_instance')}
        <span class="acp-badge" title={t('acp.panel.mcpBadgeTitle')}>MCP Synapse</span>
      {/if}
      <div class="acp-more">
        <button
          type="button"
          class="acp-icon small"
          title={t('acp.panel.moreActions')}
          aria-label={t('acp.panel.moreActions')}
          aria-haspopup="menu"
          aria-expanded={menuFor === c.id}
          onclick={(e) => {
            e.stopPropagation();
            menuFor = menuFor === c.id ? null : c.id;
          }}><Ellipsis size={14} /></button
        >
        {#if menuFor === c.id}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
          <div class="acp-menu" role="menu" onclick={(e) => e.stopPropagation()}>
            {#if c.sessionId}
              <div class="acp-session-info">
                {#if c.nativeTitle}
                  <button type="button" role="menuitem" title={t('nativeSession.copyName')} onclick={() => copy(c.nativeTitle)}>
                    <span>
                      <small>{t('nativeSession.name')}</small>
                      <span class="acp-session-name">{c.nativeTitle}</span>
                    </span>
                    <Copy size={13} />
                  </button>
                {/if}
                <button type="button" role="menuitem" title={t('nativeSession.copyId')} onclick={() => copy(c.sessionId)}>
                  <span>
                    <small>{t('nativeSession.id')}</small>
                    <span class="acp-session-id">{c.sessionId}</span>
                  </span>
                  <Copy size={13} />
                </button>
              </div>
            {/if}
            {#if c.session?.capabilities.session_title}
              {#if newName === null}
                <button type="button" role="menuitem" disabled={c.status === 'working'} onclick={() => (newName = c.nativeTitle ?? c.title)}
                  ><Pencil size={13} /> {t('nativeSession.rename')}</button
                >
              {:else}
                <form
                  class="acp-rename"
                  onsubmit={(e) => {
                    e.preventDefault();
                    const name = newName ?? '';
                    menuFor = null;
                    void c.rename(name);
                  }}
                >
                  <!-- svelte-ignore a11y_autofocus -->
                  <input
                    bind:value={newName}
                    autofocus
                    aria-label={t('nativeSession.newName')}
                    onkeydown={(e) => {
                      if (e.key !== 'Escape') return;
                      e.preventDefault();
                      e.stopPropagation();
                      newName = null;
                    }}
                  />
                  <button type="submit" disabled={!newName.trim() || c.status === 'working'}>{t('nativeSession.save')}</button>
                </form>
              {/if}
            {/if}
            <button
              type="button"
              role="menuitem"
              onclick={() => {
                menuFor = null;
                agentStore.searchIn(c.id);
              }}><Search size={13} /> {t('chatSearch.menu')}</button
            >
            <button
              type="button"
              role="menuitem"
              onclick={() => {
                menuFor = null;
                c.openRaw();
              }}><FileJson size={13} /> {t('acp.panel.openRawJson')}</button
            >
            <button
              type="button"
              role="menuitem"
              class="danger"
              onclick={() => {
                menuFor = null;
                if (cwd) agentStore.deleteTranscript(cwd, c.id);
              }}><Trash2 size={13} /> {t('acp.panel.deleteConv')}</button
            >
          </div>
        {/if}
      </div>
  {/if}
{/snippet}

{#snippet row(c: Conversation, open: boolean, pinned: boolean)}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="acp-row" class:unseen={c.unseen} data-conversation={c.id} onclick={() => !pinned && agentStore.toggle(c.id)}>
    {#if c.incoming}
      <span class="acp-octopus" data-status={c.status} title={t('acp.panel.openedByVault', { source: `${c.incoming.vault}${c.incoming.handle}` })}
        ><OctopusIcon size={14} /></span
      >
    {:else}
      <span class="acp-dot" data-status={c.status}></span>
    {/if}
    {#if !pinned}
      {#if open}<ChevronDown size={13} />{:else}<ChevronRight size={13} />{/if}
    {/if}
    <span class="acp-handle" title={t('acp.panel.handleTitle')}>{c.handle}</span>
    <span class="acp-row-title"
      >{#if c.incoming}<span class="acp-from-vault">⇠ {c.incoming.vault}{c.incoming.handle} ·</span>{/if}<AgentIcon agentId={c.agentId} /><span class="agent"
        >{c.agent?.name ?? c.agentId} ·</span
      > {titleOf(c)}</span
    >
    {#if c.status === 'working'}<span class="acp-brain" title={t('acp.panel.thinkingTitle')}>🧠</span>{/if}
    {#if c.inbox.length}<span class="acp-inbox" title={t('acp.panel.inboxTitle')}>✉ {c.inbox.length}</span>{/if}
    {#if c.waitingFor.length}<span class="acp-waiting" title={t('acp.panel.waitingTitle')}>{t('acp.panel.waitingFor', { targets: c.waitingFor.join(', ') })}</span>{/if}
    {#if c.pendingPermissions}<span class="acp-perm-badge">{t('acp.panel.permBadge')}</span>{/if}
    {@render convExtras(c)}
    <button
      type="button"
      class="acp-icon small"
      title={pinned ? t('acp.panel.returnToAccordion') : t('acp.panel.pinAside')}
      aria-label={pinned ? t('acp.panel.unpin') : t('acp.panel.pinAside')}
      onclick={(e) => {
        e.stopPropagation();
        agentStore.togglePin(c.id);
      }}
    >
      {#if pinned}<PinOff size={13} />{:else}<Pin size={13} />{/if}
    </button>
    <button
      type="button"
      class="acp-icon small"
      title={t('acp.panel.closeKeepHistoryTitle')}
      aria-label={t('acp.panel.closeConvAria')}
      onclick={(e) => {
        e.stopPropagation();
        agentStore.close(c.id);
      }}><X size={13} /></button
    >
  </div>
{/snippet}

{#snippet content()}
  {#if agentStore.agents.length === 0}
    <div class="acp-empty-panel">
      <Bot size={28} />
      <p>{t('acp.panel.noAgentsConfigured')}</p>
      {#if agentStore.listError}<p class="acp-error-text">{agentStore.listError}</p>{/if}
      <button type="button" class="acp-link" onclick={onOpenSettings}>{t('acp.panel.configureAgents')}</button>
    </div>
  {:else if !cwd}
    <div class="acp-empty-panel">
      <Bot size={28} />
      <p>{t('acp.panel.openVaultToChat')}</p>
    </div>
  {:else if agentStore.conversations.length === 0}
    <div class="acp-empty-panel">
      <Bot size={28} />
      <p>{t('acp.panel.startOrReopen')}</p>
      <div class="acp-start">
        {#each agentStore.agents as a (a.id)}
          <button type="button" onclick={() => startWith(a.id)}>{a.name}</button>
        {/each}
      </div>
    </div>
  {:else}
    <div class="acp-columns">
      {#if agentStore.pinnedConversation}
        {@const c = agentStore.pinnedConversation}
        <section class="acp-pinned" aria-label={t('acp.panel.pinnedConvAria')}>
          {@render row(c, true, true)}
          {#key c.id}<AcpChat {cwd} {onOpenSettings} {onOpenNote} {onOutsideFile} conv={c} />{/key}
        </section>
      {/if}
      <div class="acp-accordion">
        {#each agentStore.conversations.filter((x) => x.id !== agentStore.pinned) as c (c.id)}
          {@const open = agentStore.expanded.includes(c.id)}
          <section class="acp-section" class:open aria-label={t('acp.panel.convAria', { title: titleOf(c) })}>
            {@render row(c, open, false)}
            {#if open}
              <div class="acp-section-body">
                <AcpChat {cwd} {onOpenSettings} {onOpenNote} {onOutsideFile} conv={c} />
              </div>
            {/if}
          </section>
        {/each}
      </div>
    </div>
  {/if}
{/snippet}

{#if agentStore.floating}
  <section
    class="acp-panel floating synapse-agent-panel"
    class:is-hidden={!open}
    {inert}
    bind:this={floatEl}
    style="left: {float.x}px; top: {float.y}px; width: {float.w}px; height: {float.h}px;"
    aria-label={t('acp.panel.panelAria')}
  >
    {@render header()}
    {@render content()}
  </section>
{:else}
  <aside
    class="acp-panel docked synapse-agent-panel synapse-right-sidebar"
    class:is-overlay={overlay}
    class:is-hidden={!open}
    {inert}
    bind:this={dockedEl}
    style="width: {dockedWidth}px;"
    aria-label={t('acp.panel.panelAria')}
  >
    <div
      role="separator"
      tabindex="-1"
      aria-label={t('acp.panel.resizePanelAria')}
      class="acp-resizer"
      onpointerdown={startResize}
    ></div>
    {@render header()}
    {@render content()}
  </aside>
{/if}

<style>
  .acp-panel {
    display: flex;
    flex-direction: column;
    background: var(--bg-primary);
    color: var(--text-primary);
    min-height: 0;
  }
  .acp-panel.docked {
    position: relative;
    flex-shrink: 0;
    height: 100%;
    border-left: 1px solid var(--border-primary);
  }
  /* Sin fijar: encima del editor, pegado a la derecha, sin quitarle espacio */
  .acp-panel.docked.is-overlay {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 900;
    box-shadow: -6px 0 24px rgba(0, 0, 0, 0.18);
  }
  /* Cerrado: fuera de la ventana y sin ocupar sitio, pero maquetado. Con `display: none` o
     `visibility: hidden`, mostrarlo obliga a recalcular todos los mensajes (unas 4 veces más lento) */
  .acp-panel.is-hidden {
    transform: translateX(300vw);
    box-shadow: none;
  }
  .acp-panel.docked.is-hidden {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
  }
  .acp-pin-btn.active {
    color: var(--accent);
  }
  .acp-panel.floating {
    position: fixed;
    z-index: 900;
    min-width: 300px;
    min-height: 260px;
    resize: both;
    overflow: hidden;
    border: 1px solid var(--border-primary);
    border-radius: var(--island-radius, 10px);
    box-shadow: var(--modal-shadow);
  }
  .acp-resizer {
    position: absolute;
    left: -8px;
    top: 0;
    bottom: 0;
    width: 16px;
    cursor: col-resize;
    z-index: 50;
    user-select: none;
    touch-action: none;
  }
  .acp-resizer::after {
    content: '';
    position: absolute;
    top: 0;
    left: 7px;
    width: 3px;
    height: 100%;
    background-color: transparent;
    transition: background-color 0.15s ease;
  }
  .acp-resizer:hover::after,
  .acp-resizer:active::after {
    background-color: var(--accent, #0969da);
  }
  .acp-header {
    /* Misma altura que la barra de pestañas, para que sus líneas inferiores coincidan */
    box-sizing: border-box;
    height: var(--header-height, 42px);
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 8px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-primary);
    user-select: none;
  }
  .acp-header.draggable {
    cursor: move;
  }
  .acp-subbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
  }
  .acp-mini-select {
    max-width: 48%;
    font: inherit;
    font-size: 11px;
    padding: 1px 4px;
    border-radius: 5px;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .acp-badge {
    margin-left: auto;
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 999px;
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .acp-select {
    flex: 1;
    min-width: 0;
    max-width: 190px;
    margin-right: auto;
    font: inherit;
    font-size: 12px;
    padding: 3px 6px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .acp-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }
  .acp-icon:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .acp-icon.small {
    width: 22px;
    height: 22px;
  }
  .acp-history {
    flex-wrap: nowrap;
    color: var(--text-muted);
  }
  .acp-mini-select.grow {
    flex: 1;
    min-width: 0;
    max-width: none;
  }
  .acp-link,
  .acp-danger {
    font: inherit;
    font-size: 11px;
    white-space: nowrap;
    border-radius: 5px;
    cursor: pointer;
  }
  .acp-link {
    border: none;
    background: none;
    padding: 2px 4px;
    color: var(--text-secondary);
  }
  .acp-link:hover:not(:disabled) {
    color: var(--danger);
  }
  .acp-link:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .acp-danger {
    padding: 2px 8px;
    border: 1px solid var(--danger-border);
    background: var(--danger-bg);
    color: var(--danger);
  }
  .acp-icon:hover:not(:disabled) {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }
  .acp-columns {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .acp-pinned {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    border-right: 1px solid var(--border-primary);
  }
  .acp-accordion {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
  }
  .acp-section {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-bottom: 1px solid var(--border-primary);
  }
  .acp-section.open {
    flex: 1;
    min-height: 220px;
  }
  .acp-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    font-size: 12px;
    cursor: pointer;
    user-select: none;
    background: var(--bg-primary);
  }
  .acp-row:hover {
    background: var(--bg-secondary);
  }
  .acp-section.open > .acp-row {
    background: var(--bg-secondary);
  }
  .acp-row-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .acp-row-title :global(.agent-icon) {
    color: var(--text-muted);
    display: inline-block;
    margin-right: 4px;
    vertical-align: -2px;
  }
  .acp-row-title .agent {
    color: var(--text-muted);
  }
  .acp-row.unseen .acp-row-title {
    font-weight: 600;
  }
  .acp-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex: none;
    background: var(--text-muted);
  }
  .acp-dot[data-status='working'] {
    background: var(--success, #1d9e75);
  }
  .acp-dot[data-status='permission'] {
    background: var(--warning, #ba7517);
  }
  .acp-dot[data-status='error'] {
    background: var(--danger);
  }
  .acp-perm-badge {
    font-size: 10px;
    padding: 0 6px;
    border-radius: 999px;
    color: var(--warning, #9a6700);
    border: 1px solid color-mix(in srgb, var(--warning, #9a6700) 50%, transparent);
  }
  .acp-section-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .acp-counts {
    font-size: 11px;
    color: var(--text-muted);
    white-space: nowrap;
  }
  .acp-empty-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    flex: 1;
    padding: 24px 16px;
    color: var(--text-muted);
    text-align: center;
    font-size: 13px;
  }
  .acp-start {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    max-width: 260px;
  }
  .acp-start button {
    font: inherit;
    font-size: 12px;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
    cursor: pointer;
  }
  .acp-start button:hover {
    border-color: var(--accent);
  }
  .acp-brain {
    font-size: 12px;
  }
  .acp-error-text {
    color: var(--danger);
    font-size: 12px;
  }
  .acp-more {
    position: relative;
    margin-left: auto;
  }
  .acp-badge + .acp-more {
    margin-left: 0;
  }
  .acp-row .acp-badge,
  .acp-row .acp-more {
    margin-left: 0;
    flex-shrink: 0;
  }
  .acp-menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 190px;
    padding: 4px;
    border-radius: 8px;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary);
    box-shadow: var(--modal-shadow);
  }
  .acp-menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    border: none;
    border-radius: 5px;
    background: none;
    font: inherit;
    font-size: 12px;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
  }
  .acp-menu button:hover {
    background: var(--bg-tertiary);
  }
  .acp-menu button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .acp-session-info {
    display: flex;
    flex-direction: column;
    margin-bottom: 2px;
    padding-bottom: 2px;
    border-bottom: 1px solid var(--border-primary);
    max-width: 260px;
  }
  .acp-menu .acp-session-info button {
    justify-content: space-between;
    font-size: 11px;
  }
  .acp-session-info button > span {
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .acp-session-info button :global(svg) {
    flex: none;
    color: var(--text-muted);
  }
  .acp-session-info small {
    font-size: 11px;
    color: var(--text-muted);
  }
  .acp-session-id {
    font-family: var(--font-mono, monospace);
    font-size: 10.5px;
  }
  .acp-rename {
    display: flex;
    gap: 4px;
    padding: 4px;
  }
  .acp-rename input {
    flex: 1;
    min-width: 0;
    font: inherit;
    font-size: 12px;
    padding: 3px 6px;
    border: 1px solid var(--accent);
    border-radius: 5px;
    background: var(--bg-primary);
    color: var(--text-primary);
  }
  .acp-menu button.danger {
    color: var(--danger);
  }
  .acp-handle {
    font-size: 10.5px;
    font-family: var(--mono, monospace);
    color: var(--text-muted);
  }
  .acp-inbox,
  .acp-waiting {
    font-size: 10px;
    white-space: nowrap;
    padding: 0 6px;
    border-radius: 999px;
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
  }
  .acp-octopus {
    display: inline-flex;
    line-height: 1;
    flex: none;
    color: var(--accent);
  }
  .acp-octopus[data-status='working'] {
    animation: acpOctopus 1.4s ease-in-out infinite;
  }
  @keyframes acpOctopus {
    50% {
      transform: translateY(-1px) rotate(-8deg);
    }
  }
  .acp-from-vault {
    color: var(--accent);
    margin-right: 4px;
  }
</style>
