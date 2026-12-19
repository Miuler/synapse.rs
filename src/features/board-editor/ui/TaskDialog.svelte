<!--
  Detalle de una tarea en un diálogo al estilo de Jira: título, descripción y actividad a la
  izquierda, y el estado y los datos a la derecha. Todo se edita aquí; cambiar el histórico se avisa
  antes, porque el proveedor conserva el original.
-->
<script lang="ts">
  import { DateField } from '@shared/ui/date-field';
  import { ExternalLink, SquareCheckBig, Send, Pencil, Copy, Check, Hash, ListOrdered, CloudUpload } from 'lucide-svelte';
  import { ResizableDialog } from '@shared/ui/dialog-resize';
  import { ConfirmDialog } from '@shared/ui/confirm-dialog';
  import { CodeEditor } from '@shared/ui/code-editor';
  import { FormatToolbar, InsertMenu } from '@shared/ui/markdown-tools';
  import { placeCursorOnBlankLine } from '@shared/lib/markdown-format';
  import { appSettings } from '@entities/settings';
  import { t } from '@shared/lib/i18n';
  import { renderMarkdownHtml } from '@shared/lib/markdown-render';
  import { copyMarkdownRich } from '@shared/lib/markdown-export';
  import { writeRichClipboard } from '@shared/lib/rich-copy';
  import { openExternalUrl } from '@shared/lib/external-link';
  import { tasksHtml, tasksText } from '../model/copy';
  import type { BoardColumn, BoardComment, BoardTask } from '../model/board.svelte';
  import { hasChanges, type IssueLink, type PushChange, type TaskPushPlan } from '../model/issue-sync';
  import ChangeLines from './ChangeLines.svelte';
  import {
    awaitsProviderDescription,
    ownDescription,
    type ActivityEntry,
    type EntryRef,
    type TaskFile,
  } from '../model/folder-board';

  interface Props {
    task: BoardTask;
    /** Todas las tareas, para nombrar de la que depende. */
    tasks: BoardTask[];
    columns: BoardColumn[];
    /** La tarea del proveedor enlazada, si la hay. */
    link?: IssueLink;
    /** Todos los vínculos del tablero, para resolver referencias locales por id remoto. */
    links?: Record<string, IssueLink>;
    /** El archivo de la tarea, en los tableros de carpeta. */
    file?: TaskFile;
    /** Tablero de carpeta: además tiene descripción, tipo, asignado e histórico. */
    folder: boolean;
    /** En modo lectura el detalle solo se mira. */
    readOnly?: boolean;
    errorText: (error: unknown) => string;
    onClose: () => void;
    onSelectTask?: (taskId: string) => void;
    onAddComment: (taskId: string, text: string) => void;
    onUpdate: (patch: Partial<BoardTask>) => void;
    /** `previous` es la descripción que se estaba editando. */
    onSaveDescription: (previous: string, text: string) => Promise<void>;
    onSaveEntry: (entry: EntryRef, text: string) => Promise<void>;
    /** Cambiar la descripción de aquí por la del proveedor en el próximo «Traer». */
    onTakeProviderDescription: (previous: string) => Promise<void>;
    /** Lo pendiente de enviar de esta tarea, leído ahora del proveedor; solo en las vinculadas. */
    onPlanPush?: () => Promise<TaskPushPlan>;
    /** Envía lo revisado; devuelve los errores, ya como texto. */
    onPush?: (change: PushChange) => Promise<string[]>;
  }

  let {
    task, tasks, columns, link, links, file, folder, errorText, onClose, onSelectTask, onAddComment, onUpdate,
    onSaveDescription, onSaveEntry, onTakeProviderDescription, readOnly = false, onPlanPush, onPush,
  }: Props = $props();

  // «Enviar cambios»: se lee la tarea del proveedor, se revisa aquí mismo y solo se envía al confirmar
  let pushPlan = $state<TaskPushPlan | null>(null);
  let pushBusy = $state(false);
  /** El resultado del último intento: lo enviado, que no había nada, o los errores. */
  let pushNotes = $state<{ text: string; warning?: boolean }[]>([]);
  let pushWithDescription = $state(false);
  let pushWithEdits = $state(false);

  async function planPush() {
    if (!onPlanPush) return;
    pushBusy = true;
    pushNotes = [];
    pushPlan = null;
    try {
      const plan = await onPlanPush();
      const notes = plan.notes.map((text) => ({ text, warning: true }));
      if (plan.change) {
        pushWithDescription = false;
        pushWithEdits = false;
        pushPlan = plan;
        pushNotes = notes;
      } else {
        pushNotes = [...notes, { text: t('issues.nothingToSend') }];
      }
    } catch (error) {
      pushNotes = [{ text: errorText(error), warning: true }];
    } finally {
      pushBusy = false;
    }
  }

  /** Lo que sale: lo que puede perder formato solo si se marcó. */
  let pushOutgoing = $derived.by(() => {
    const change = pushPlan?.change;
    if (!change) return null;
    const next = { ...change };
    if (next.description?.lossy && !pushWithDescription) delete next.description;
    if (!pushWithEdits) delete next.edits;
    return hasChanges(next) ? next : null;
  });

  async function confirmPush() {
    const plan = pushPlan;
    const change = pushOutgoing;
    if (!onPush || !plan || !change) return;
    pushBusy = true;
    try {
      const errors = await onPush($state.snapshot(change) as PushChange);
      pushPlan = null;
      pushNotes = errors.length
        ? errors.map((text) => ({ text, warning: true }))
        : [{ text: t('board.detail.pushSent', { provider: plan.provider }) }];
    } finally {
      pushBusy = false;
    }
  }
  const formatHandle = (name?: string) => (name ? (name.startsWith('@') ? name : `@${name}`) : undefined);
  const formatDateTime = (iso?: string) => (iso ? iso.replace('T', ' ').replace(/Z$/, '').slice(0, 19) : undefined);

  const ISSUE_REF_RE = /(?:AB)?#(\d+)\b/g;

  function findLinkedTask(ref: string): BoardTask | undefined {
    const clean = ref.trim();
    const low = clean.toLowerCase();
    const num = clean.replace(/^(?:AB)?#/i, '');
    return (
      tasks.find((item) => item.id.toLowerCase() === low) ??
      tasks.find((item) => item.key?.toLowerCase() === low || item.id === num || links?.[item.id]?.id === num)
    );
  }

  function splitIssueRefs(text: string): { text: string; target?: BoardTask }[] {
    const parts: { text: string; target?: BoardTask }[] = [];
    let last = 0;
    for (const match of text.matchAll(ISSUE_REF_RE)) {
      const start = match.index!;
      if (start > last) parts.push({ text: text.slice(last, start) });
      const target = findLinkedTask(match[0]);
      parts.push(target && target.id !== task.id ? { text: match[0], target } : { text: match[0] });
      last = start + match[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last) });
    return parts;
  }

  /** De la más reciente a la más antigua, como los comentarios. */
  let history = $derived(
    (file?.activity.filter((entry) => entry.kind === 'history') ?? []).sort((a, b) => b.at.localeCompare(a.at)),
  );
  let comments = $derived([...task.comments].reverse());
  let assigneeHandle = $derived(formatHandle(task.assignee));
  let creatorHandle = $derived(formatHandle(task.createdBy));
  let column = $derived(columns.find((c) => c.id === task.status));
  let childTasks = $derived(tasks.filter((other) => other.id !== task.id && other.parent && findLinkedTask(other.parent)?.id === task.id));
  let completedChildren = $derived(childTasks.filter((c) => c.status === 'done' || c.progress === 100 || Boolean(c.closedAt || c.resolvedAt)).length);
  let childrenProgress = $derived(childTasks.length ? Math.round((completedChildren / childTasks.length) * 100) : 0);

  const SIDE_WIDTH_KEY = 'synapse.boardTaskDialog.sideWidth';
  const DEFAULT_SIDE_WIDTH = 340;
  const MIN_SIDE_WIDTH = 240;
  const MIN_MAIN_WIDTH = 260;

  function readSideWidth(): number {
    try {
      const saved = Number(localStorage.getItem(SIDE_WIDTH_KEY));
      if (Number.isFinite(saved) && saved >= MIN_SIDE_WIDTH) return saved;
    } catch { /* sin acceso a localStorage */ }
    return DEFAULT_SIDE_WIDTH;
  }

  let sideWidth = $state(readSideWidth());
  let columnsEl = $state<HTMLDivElement | null>(null);
  let resizingSide = $state(false);
  let dragStart: { x: number; width: number } | null = null;

  function onSideResizeStart(e: PointerEvent) {
    e.preventDefault();
    resizingSide = true;
    dragStart = { x: e.clientX, width: sideWidth };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onSideResizeMove(e: PointerEvent) {
    if (!resizingSide || !dragStart) return;
    const maxWidth = Math.max(MIN_SIDE_WIDTH, (columnsEl?.clientWidth ?? 960) - MIN_MAIN_WIDTH);
    sideWidth = Math.round(Math.min(maxWidth, Math.max(MIN_SIDE_WIDTH, dragStart.width + (dragStart.x - e.clientX))));
  }

  function onSideResizeEnd(e: PointerEvent) {
    if (!resizingSide) return;
    resizingSide = false;
    dragStart = null;
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    try {
      localStorage.setItem(SIDE_WIDTH_KEY, String(sideWidth));
    } catch { /* sin acceso a localStorage */ }
  }

  function resetSideWidth() {
    sideWidth = DEFAULT_SIDE_WIDTH;
    try {
      localStorage.removeItem(SIDE_WIDTH_KEY);
    } catch { /* sin acceso a localStorage */ }
  }
  let dateDetails = $derived(
    (
      [
        // En los tableros de carpeta se edita arriba
        ['dueDate', folder ? undefined : task.dueDate],
        ['createdAt', formatDateTime(task.createdAt)],
        ['updatedAt', formatDateTime(link?.updated)],
        ['stateChangedAt', formatDateTime(task.stateChangedAt)],
        ['activatedAt', formatDateTime(task.activatedAt)],
        ['resolvedAt', formatDateTime(task.resolvedAt)],
        ['closedAt', formatDateTime(task.closedAt)],
      ] as const
    ).filter(([, value]) => Boolean(value)),
  );
  let remoteDetails = $derived(
    (
      [
        ['priority', task.priority],
        ['severity', task.severity],
        ['estimate', task.estimate],
        ['iteration', task.iteration],
        ['area', task.area],
        ['parent', task.parent],
        ['reason', task.reason],
        ['boardColumn', task.boardColumn],
        ['boardLane', task.boardLane],
        ['originalEstimate', task.originalEstimate],
        ['remainingWork', task.remainingWork],
        ['completedWork', task.completedWork],
      ] as const
    ).filter(([, value]) => Boolean(value)),
  );
  /** Los valores que ya usa el tablero, como sugerencias. */
  const used = (key: 'type' | 'assignee') => [...new Set(tasks.flatMap((other) => other[key] ?? []))].sort();
  let activityTab = $state<'comments' | 'history'>('comments');
  let rawBlocks = $state<Record<string, boolean>>({});
  let copiedKey = $state<string | null>(null);
  let editorMode = $state<'live' | 'source'>('live');
  let editorVimMode = $state(appSettings.vimMode);
  let editorSoftWrap = $state(appSettings.softWrap);
  let editorGutter = $state(true);
  let editorNumberedHeadings = $state(true);
  let draft = $state('');
  /** El editor de la descripción o del comentario que se está editando, para su barra de formato y su menú «Insertar». */
  let cmEditor: CodeEditor | undefined = $state();
  let insertAt = $state<{ x: number; y: number } | null>(null);
  let commentEditor: CodeEditor | undefined = $state();
  let commentInsertAt = $state<{ x: number; y: number } | null>(null);
  let tagDraft = $state('');
  let allTags = $derived(
    [...new Set(tasks.flatMap((other) => other.tags ?? []).map((tag) => tag.trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b),
    ),
  );
  let availableTags = $derived(allTags.filter((tag) => !(task.tags ?? []).includes(tag)));

  function addTag(raw: string) {
    const value = raw.trim();
    if (!value) return;
    const current = task.tags ?? [];
    if (!current.includes(value)) onUpdate({ tags: [...current, value] });
    tagDraft = '';
  }

  function removeTag(tag: string) {
    onUpdate({ tags: (task.tags ?? []).filter((item) => item !== tag) });
  }

  /** La tarea como la copia la tarjeta del kanban: una línea con tipo, estado, referencia (enlazada) y título. */
  let taskCopied = $state(false);
  async function copyTask() {
    await writeRichClipboard({ html: tasksHtml([task]), text: tasksText([task]) });
    taskCopied = true;
    setTimeout(() => (taskCopied = false), 1200);
  }

  async function copyBlock(key: string, text: string) {
    if (await copyMarkdownRich(text, { numberedHeadings: editorNumberedHeadings })) {
      copiedKey = key;
      setTimeout(() => {
        if (copiedKey === key) copiedKey = null;
      }, 1500);
    }
  }

  /** Lo que se está editando: un texto a la vez. */
  let editing = $state<{ key: string; original: string; text: string; save: (text: string) => Promise<void> } | null>(null);
  let saving = $state(false);
  let failed = $state('');
  /** La entrada del histórico a la espera de que se acepte el aviso. */
  let warned = $state.raw<ActivityEntry | null>(null);
  /** Qué se va a descartar, a la espera de confirmarlo. */
  let discarding = $state<'dialog' | 'editor' | null>(null);
  /** La descripción de aquí que se va a cambiar por la del proveedor. */
  let reverting = $state<string | null>(null);
  let unsaved = $derived((!!editing && editing.text !== editing.original) || !!draft.trim());

  function edit(key: string, original: string, save: (text: string) => Promise<void>) {
    failed = '';
    editing = { key, original, text: original, save };
  }

  const commentRef = (c: BoardComment): EntryRef => ({ kind: 'comment', id: c.remote ?? null, at: c.timestamp, text: c.text });
  const commentKey = (c: BoardComment) => `comment ${c.remote ?? ''} ${c.timestamp}`;
  // Enviado sin saber su id: hasta traerlo no se reconoce en el proveedor y cambiarlo lo duplicaría
  const unknownSent = (c: BoardComment) => folder && !c.remote && !!link?.sent?.includes(c.timestamp);

  async function saveEditing() {
    const current = editing;
    if (!current || saving) return;
    const text = current.key === 'description' ? current.text.replace(/\s+$/, '') : current.text.trim();
    // Un comentario no se queda vacío
    if (text === current.original || (!text && current.key !== 'description')) {
      editing = null;
      return;
    }
    saving = true;
    failed = '';
    try {
      await current.save(text);
      editing = null;
    } catch (error) {
      failed = errorText(error);
    } finally {
      saving = false;
    }
  }

  /** Un fotograma después: al abrirse, el botón que lo pidió o el aviso aún se quedan el foco. */
  function grabFocus(node: HTMLTextAreaElement) {
    const fit = () => {
      node.style.height = 'auto';
      node.style.height = `${node.scrollHeight}px`;
    };
    fit();
    node.addEventListener('input', fit);
    requestAnimationFrame(() => node.focus());
    return {
      destroy: () => node.removeEventListener('input', fit),
    };
  }

  function editorKeys(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (editing && editing.text !== editing.original) discarding = 'editor';
      else editing = null;
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void saveEditing();
    }
  }

  /** Un campo se guarda al salir de él o con Enter; Escape lo devuelve a como estaba. */
  function fieldKeys(e: KeyboardEvent & { currentTarget: HTMLInputElement }, saved: string) {
    if (e.key === 'Enter') e.currentTarget.blur();
    else if (e.key === 'Escape' && e.currentTarget.value !== saved) {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.value = saved;
    }
  }

  /** El número escrito dentro de sus límites; si no es un número, el campo vuelve a como estaba. */
  function numberField(input: HTMLInputElement, key: 'duration' | 'progress', min: number, max: number) {
    const value = Math.round(input.valueAsNumber);
    if (Number.isNaN(value)) {
      input.value = String(task[key]);
      return;
    }
    const next = Math.min(max, Math.max(min, value));
    input.value = String(next);
    if (next !== task[key]) onUpdate({ [key]: next });
  }

  function textField(input: HTMLInputElement, key: 'type' | 'assignee') {
    const value = input.value.trim();
    if (value !== (task[key] ?? '')) onUpdate({ [key]: value || undefined });
  }

  /** Enter envía el comentario; Mayús+Enter baja de línea. Con sugerencias abiertas, Enter las acepta. */
  function commentKeys(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (document.querySelector('.cm-tooltip-autocomplete')) return;
    e.preventDefault();
    e.stopPropagation();
    submit(e);
  }

  function submit(e: Event) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onAddComment(task.id, text);
    draft = '';
  }
</script>

{#snippet editor(label: string, rows: number)}
  {#if editing}
    <div class="editor">
      <div class="editor-toolbar">
        <button
          type="button"
          class="editor-tool-btn"
          class:active={editorMode === 'live'}
          onclick={() => (editorMode = 'live')}
        >
          {t('statusBar.modes.live')}
        </button>
        <button
          type="button"
          class="editor-tool-btn"
          class:active={editorMode === 'source'}
          onclick={() => (editorMode = 'source')}
        >
          {t('statusBar.modes.source')}
        </button>
        <button
          type="button"
          class="editor-tool-btn"
          class:active={editorSoftWrap}
          onclick={() => (editorSoftWrap = !editorSoftWrap)}
        >
          {t('statusBar.softWrap')}
        </button>
        <button
          type="button"
          class="editor-tool-btn"
          class:active={editorVimMode}
          onclick={() => (editorVimMode = !editorVimMode)}
        >
          VIM
        </button>
        <button
          type="button"
          class="editor-tool-btn editor-tool-icon"
          class:active={editorGutter}
          aria-label={t('codeEditor.gutter')}
          title={t('codeEditor.gutter')}
          onclick={() => (editorGutter = !editorGutter)}
        >
          <Hash size={12} />
        </button>
        <button
          type="button"
          class="editor-tool-btn editor-tool-icon"
          class:active={editorNumberedHeadings}
          aria-label={t('codeEditor.numberedHeadings')}
          title={t('codeEditor.numberedHeadings')}
          onclick={() => (editorNumberedHeadings = !editorNumberedHeadings)}
        >
          <ListOrdered size={12} />
        </button>
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="editor-cm"
        role="presentation"
        aria-label={label}
        style="--min-rows: {rows}"
        onkeydown={editorKeys}
        oncontextmenu={(e) => {
          const view = cmEditor?.getView();
          if (view && placeCursorOnBlankLine(view, e)) insertAt = { x: e.clientX, y: e.clientY };
        }}
      >
        <CodeEditor
          bind:this={cmEditor}
          content={editing.text}
          mode="markdown"
          livePreview={editorMode === 'live'}
          showGutter={editorGutter}
          numberedHeadings={editorNumberedHeadings}
          softWrap={editorSoftWrap}
          vimMode={editorVimMode}
          readOnly={saving}
          isActive={true}
          onChange={(value) => {
            if (editing) editing.text = value;
          }}
          onRun={saveEditing}
        />
      </div>
      <FormatToolbar getView={() => cmEditor?.getView()} />
      {#if insertAt && cmEditor?.getView()}
        <InsertMenu view={cmEditor.getView()!} x={insertAt.x} y={insertAt.y} onClose={() => (insertAt = null)} />
      {/if}
      {#if failed}<p class="editor-error" role="alert">{failed}</p>{/if}
      <div class="editor-actions">
        <button type="button" class="editor-cancel" onclick={() => (editing = null)}>{t('common.cancel')}</button>
        <button type="button" class="editor-save" disabled={saving} onclick={saveEditing}>{t('common.save')}</button>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet pencil(label: string, onclick: () => void, disabledHint?: string)}
  {#if !readOnly}
  <button type="button" class="pencil" aria-label={label} title={disabledHint ?? label} disabled={!!editing || !!disabledHint} {onclick}>
    <Pencil size={12} />
  </button>
  {/if}
{/snippet}

{#snippet blockActions(key: string, text: string)}
  {#if text && editing?.key !== key}
    <button
      type="button"
      class="editor-tool-btn editor-tool-icon"
      class:active={editorNumberedHeadings}
      aria-label={t('codeEditor.numberedHeadings')}
      title={t('codeEditor.numberedHeadings')}
      onclick={() => (editorNumberedHeadings = !editorNumberedHeadings)}
    >
      <ListOrdered size={12} />
    </button>
    <button
      type="button"
      class="editor-tool-btn"
      class:active={!!rawBlocks[key]}
      onclick={() => (rawBlocks = { ...rawBlocks, [key]: !rawBlocks[key] })}
    >
      {t('board.views.raw')}
    </button>
    <button
      type="button"
      class="pencil copy-block"
      aria-label={t('common.copy')}
      title={t('copy.hint')}
      onclick={() => copyBlock(key, text)}
    >
      {#if copiedKey === key}<Check size={12} />{:else}<Copy size={12} />{/if}
    </button>
  {/if}
{/snippet}

<ResizableDialog
  open
  onClose={() => (unsaved ? (discarding = 'dialog') : onClose())}
  holdClose={unsaved}
  title={task.title}
  sizeKey="synapse.boardTaskDialog.size"
  defaultSize={{ w: 960, h: 560 }}
  minSize={{ w: 520, h: 340 }}
  class="task-dialog"
  bodyPadding="0"
>
  {#snippet icon()}<SquareCheckBig size={20} />{/snippet}
  {#snippet badge()}
    <span class="task-id-group">
      <button
        type="button"
        class="task-id"
        title={taskCopied ? t('board.copy.done') : t('board.copy.card')}
        onclick={copyTask}
      >{task.id}</button>
      <button
        type="button"
        class="task-id-action task-id-copy"
        title={taskCopied ? t('board.copy.done') : t('board.copy.card')}
        aria-label={t('board.copy.card')}
        onclick={copyTask}
      >
        {#if taskCopied}<Check size={13} />{:else}<Copy size={13} />{/if}
      </button>
      {#if task.url}
        <button
          type="button"
          class="task-id-action task-id-open"
          title={t('board.openInProvider')}
          aria-label={t('board.openInProvider')}
          onclick={() => openExternalUrl(task.url!)}
        >
          <ExternalLink size={13} />
        </button>
      {/if}
    </span>
  {/snippet}
  {#snippet subtitle()}
    {#if assigneeHandle || creatorHandle}
      <div class="task-people">
        {#if assigneeHandle}
          <span class="task-person is-assignee" title={t('board.assignee')}>{assigneeHandle}</span>
        {/if}
        {#if creatorHandle}
          <span class="task-person is-creator" title={t('board.createdBy')}>{t('board.createdBy')}: {creatorHandle}</span>
        {/if}
      </div>
    {/if}
  {/snippet}

  {#snippet linkedText(text: string)}
    {#each splitIssueRefs(text) as part, i (i)}
      {#if part.target && onSelectTask}
        <button
          type="button"
          class="issue-ref-link"
          title={part.target.title}
          onclick={() => onSelectTask(part.target!.id)}
        >
          {part.text}
        </button>
      {:else}
        {part.text}
      {/if}
    {/each}
  {/snippet}

  <div class="task-columns" class:is-resizing-side={resizingSide} bind:this={columnsEl}>
    <section class="task-main">
      <input
        class="detail-title"
        disabled={readOnly}
        type="text"
        aria-label={t('board.detail.title')}
        value={task.title}
        onkeydown={(e) => fieldKeys(e, task.title)}
        onchange={(e) => {
          const title = e.currentTarget.value.trim();
          if (title) onUpdate({ title });
          else e.currentTarget.value = task.title;
        }}
      />

      {#if folder && file}
        <div class="section-title">
          <h3>{t('board.detail.description')}</h3>
          <div class="section-actions">
            {@render blockActions('description', file.description)}
            {@render pencil(t('board.detail.editDescription'), () => {
              const previous = file.description;
              edit('description', previous, (text) => onSaveDescription(previous, text));
            })}
          </div>
        </div>
        {#if editing?.key === 'description'}
          {@render editor(t('board.detail.description'), 8)}
        {:else if file.description}
          {#if rawBlocks.description}
            <div class="description is-plain">{@render linkedText(file.description)}</div>
          {:else}
            <div
              class="description markdown-body"
              class:heading-numbered={editorNumberedHeadings}
              class:heading-has-h1={/^#\s/m.test(file.description)}
            >
              {@html renderMarkdownHtml(file.description)}
            </div>
          {/if}
        {:else}
          <p class="empty">{t('board.detail.noDescription')}</p>
        {/if}
        {#if link && !editing}
          {#if awaitsProviderDescription(file)}
            <p class="detail-note take-pending">{t('board.detail.takeProviderPending')}</p>
          {:else if !readOnly && ownDescription(file)}
            <button type="button" class="take-provider" onclick={() => (reverting = file!.description)}>
              {t('board.detail.takeProvider')}
            </button>
          {/if}
        {/if}
        {#if file.acceptanceCriteria}
          <div class="section-title">
            <h3>{t('board.detail.acceptanceCriteria')}</h3>
            <div class="section-actions">
              {@render blockActions('acceptance', file.acceptanceCriteria)}
            </div>
          </div>
          {#if rawBlocks.acceptance}
            <div class="description is-plain">{@render linkedText(file.acceptanceCriteria)}</div>
          {:else}
            <div
              class="description markdown-body"
              class:heading-numbered={editorNumberedHeadings}
              class:heading-has-h1={/^#\s/m.test(file.acceptanceCriteria)}
            >
              {@html renderMarkdownHtml(file.acceptanceCriteria)}
            </div>
          {/if}
        {/if}
      {/if}
      {#if failed && !editing}<p class="editor-error" role="alert">{failed}</p>{/if}

      <div class="activity-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activityTab === 'comments'}
          class="activity-tab"
          class:active={activityTab === 'comments'}
          onclick={() => (activityTab = 'comments')}
        >
          {t('board.detail.comments')}
          {#if comments.length > 0}<span class="activity-count">{comments.length}</span>{/if}
        </button>
        {#if history.length > 0}
          <button
            type="button"
            role="tab"
            aria-selected={activityTab === 'history'}
            class="activity-tab"
            class:active={activityTab === 'history'}
            onclick={() => (activityTab = 'history')}
          >
            {t('board.detail.history')}
            <span class="activity-count">{history.length}</span>
          </button>
        {/if}
      </div>

      {#if activityTab === 'comments'}
      {#if !readOnly}
      <form class="comment-form" onsubmit={submit}>
        <!-- Enter envía y Mayús+Enter baja de línea; con algo escrito, Escape no cierra el diálogo: se perdería -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="comment-input"
          role="presentation"
          onkeydowncapture={commentKeys}
          onkeydown={(e) => e.key === 'Escape' && draft && e.stopPropagation()}
          oncontextmenu={(e) => {
            const view = commentEditor?.getView();
            if (view && placeCursorOnBlankLine(view, e)) commentInsertAt = { x: e.clientX, y: e.clientY };
          }}
        >
          {#if !draft}<span class="comment-placeholder">{t('board.detail.commentPlaceholder')}</span>{/if}
          <CodeEditor
            bind:this={commentEditor}
            content={draft}
            mode="markdown"
            livePreview={true}
            showGutter={false}
            softWrap={true}
            isActive={false}
            onChange={(value) => (draft = value)}
            onRun={() => submit(new Event('submit'))}
          />
        </div>
        <button type="submit" aria-label={t('board.detail.send')}>
          <Send size={14} />
        </button>
      </form>
      <FormatToolbar getView={() => commentEditor?.getView()} />
      {#if commentInsertAt && commentEditor?.getView()}
        <InsertMenu view={commentEditor.getView()!} x={commentInsertAt.x} y={commentInsertAt.y} onClose={() => (commentInsertAt = null)} />
      {/if}
      {/if}
      <div class="comments-list">
        {#if comments.length === 0}
          <p class="empty">{t('board.detail.noComments')}</p>
        {:else}
          {#each comments as comment, i (task.comments.length - 1 - i)}
            <div class="comment-item">
              <div class="comment-ts">
                <span>
                  {comment.timestamp.replace('T', ' ').slice(0, 19)}{comment.author ? ` · ${comment.author}` : ''}
                  {#if comment.edited}<em class="edited">{t('board.detail.edited')}</em>{/if}
                </span>
                <div class="section-actions">
                  {@render blockActions(commentKey(comment), comment.text)}
                  {@render pencil(
                    t('board.detail.editComment'),
                    () => {
                      const ref = commentRef(comment);
                      edit(commentKey(comment), comment.text, (text) => onSaveEntry(ref, text));
                    },
                    unknownSent(comment) ? t('board.detail.pullToEdit') : undefined,
                  )}
                </div>
              </div>
              {#if editing?.key === commentKey(comment)}
                {@render editor(t('board.detail.editComment'), 3)}
              {:else if rawBlocks[commentKey(comment)]}
                <div class="comment-text is-plain">{@render linkedText(comment.text)}</div>
              {:else}
                <div
                  class="comment-text markdown-body"
                  class:heading-numbered={editorNumberedHeadings}
                  class:heading-has-h1={/^#\s/m.test(comment.text)}
                >
                  {@html renderMarkdownHtml(comment.text)}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      </div>
      {:else if history.length}
        <ul class="history">
          {#each history as entry, i (i)}
            <li>
              <div class="comment-ts">
                <span>
                  {entry.at.replace('T', ' ').slice(0, 19)}{entry.author ? ` · ${entry.author}` : ''}
                  {#if entry.edited}<em class="edited">{t('board.detail.edited')}</em>{/if}
                </span>
                {@render pencil(t('board.detail.editHistory'), () => (warned = entry))}
              </div>
              {#if editing?.key === `history ${entry.id} ${entry.at}`}
                {@render editor(t('board.detail.editHistory'), 3)}
              {:else}
                <div class="history-text">{@render linkedText(entry.text)}</div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="side-resizer"
      class:active={resizingSide}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('board.detail.resizeDetails')}
      title={t('board.resizeColumnHint')}
      onpointerdown={onSideResizeStart}
      onpointermove={onSideResizeMove}
      onpointerup={onSideResizeEnd}
      onpointercancel={onSideResizeEnd}
      ondblclick={resetSideWidth}
    ></div>

    <aside class="task-side" style="width: {sideWidth}px;">
      <div class="task-side-top">
      <!-- El estado es la insignia: al elegir otro, la tarea cambia de columna -->
      <select
        class="detail-status"
        style="--status: {column?.color ?? 'var(--text-muted)'}"
        aria-label={t('board.detail.status')}
        disabled={readOnly}
        value={task.status}
        onchange={(e) => onUpdate({ status: e.currentTarget.value })}
      >
        {#each columns as option (option.id)}
          <option value={option.id}>{option.label}</option>
        {/each}
        {#if !column}<option value={task.status}>{task.status}</option>{/if}
      </select>
      {#if onPlanPush && onPush && !readOnly}
        <button type="button" class="task-push" disabled={pushBusy} title={t('board.detail.pushHint')} onclick={planPush}>
          <CloudUpload size={14} /> {t('board.detail.push')}
        </button>
      {/if}
      </div>

      {#if pushPlan?.change}
        {@const change = pushPlan.change}
        <div class="task-push-review">
          <strong>{t('board.detail.pushTitle', { provider: pushPlan.provider })}</strong>
          <ChangeLines {change} provider={pushPlan.provider} remoteProgress={pushPlan.remoteProgress} />
          {#if change.description?.lossy}
            <label class="task-push-option">
              <input type="checkbox" bind:checked={pushWithDescription} />
              <span>
                <small class="warning">{t('issues.descriptionLossy', { provider: pushPlan.provider })}</small>
                <small>{t('issues.descriptionChange', { text: change.description.text.slice(0, 200) })}</small>
              </span>
            </label>
          {/if}
          {#if change.edits}
            <label class="task-push-option">
              <input type="checkbox" bind:checked={pushWithEdits} />
              <span>
                <small class="warning">{t('issues.commentEdits', { provider: pushPlan.provider })}</small>
                {#each change.edits as edit (edit.remote)}<small>{t('issues.commentChange', { text: edit.text })}</small>{/each}
                {#if change.stale}<small class="warning">{t('issues.staleChange', { provider: pushPlan.provider })}</small>{/if}
              </span>
            </label>
          {/if}
          {#each pushNotes as note (note.text)}<small class:warning={note.warning}>{note.text}</small>{/each}
          <div class="task-push-actions">
            <button type="button" disabled={pushBusy} onclick={() => (pushPlan = null)}>{t('common.cancel')}</button>
            <button type="button" class="primary task-push-confirm" disabled={pushBusy || !pushOutgoing} onclick={confirmPush}>
              {t('board.detail.pushConfirm')}
            </button>
          </div>
        </div>
      {:else if pushNotes.length}
        <div class="task-push-result">
          {#each pushNotes as note (note.text)}<small class:warning={note.warning}>{note.text}</small>{/each}
        </div>
      {/if}

      <h3>{t('board.detail.details')}</h3>
      <dl class="details">
        {#if task.key}
          <dt>{t('board.detail.key')}</dt>
          <dd class="detail-key">
            {#if task.url}
              <a class="detail-link-ext" href={task.url} target="_blank" rel="noopener noreferrer" title={t('board.openInProvider')}>
                <span>{task.key}</span>
                <ExternalLink size={11} />
              </a>
            {:else}
              {task.key}
            {/if}
            <!-- La tarea enlazada en la sincronización es esta misma referencia: aquí va solo su estado -->
            {#if link}
              <span class="detail-note">{t('board.detail.syncedState', { state: link.state })}</span>
              {#if link.outside}<span class="detail-note detail-outside">{t('issues.outside')}</span>{/if}
            {/if}
          </dd>
        {/if}
        {#if folder}
          {#each ['type', 'assignee'] as const as key (key)}
            <dt>{t(`board.${key}`)}</dt>
            <dd class="detail-{key}">
              <input
                type="text"
                aria-label={t(`board.${key}`)}
                disabled={readOnly}
                list="task-{key}-values"
                value={task[key] ?? ''}
                onkeydown={(e) => fieldKeys(e, task[key] ?? '')}
                onchange={(e) => textField(e.currentTarget, key)}
              />
              <datalist id="task-{key}-values">
                {#each used(key) as value (value)}<option {value}></option>{/each}
              </datalist>
            </dd>
          {/each}
        {/if}
        {#if task.createdBy}
          <dt>{t('board.createdBy')}</dt>
          <dd class="detail-remote">{task.createdBy}</dd>
        {/if}
        {#if task.changedBy}
          <dt>{t('board.changedBy')}</dt>
          <dd class="detail-remote">{task.changedBy}</dd>
        {/if}
        {#if folder}
          <dt>{t('board.dueDate')}</dt>
          <dd class="detail-due">
            <DateField
              label={t('board.dueDate')}
              disabled={readOnly}
              clearable
              value={task.dueDate ?? ''}
              onChange={(value) => onUpdate({ dueDate: value || undefined })}
            />
          </dd>
        {/if}
        <dt>{t('board.detail.start')}</dt>
        <dd class="detail-start">
          <DateField
            label={t('board.detail.start')}
            disabled={readOnly}
            value={task.start}
            onChange={(start) => onUpdate({ start })}
          />
        </dd>
        <dt>{t('board.detail.durationDays')}</dt>
        <dd class="detail-duration">
          <input
            type="number"
            min="1"
            aria-label={t('board.detail.durationDays')}
            disabled={readOnly}
            value={task.duration}
            onchange={(e) => numberField(e.currentTarget, 'duration', 1, 100000)}
          />
        </dd>
        {#each dateDetails as [field, value] (field)}
          <dt>{t(`board.${field}`)}</dt>
          <dd class="detail-remote">{value}</dd>
        {/each}
        <dt>{t('board.detail.dependsOn')}</dt>
        <dd class="detail-depends">
          <select aria-label={t('board.detail.dependsOn')} disabled={readOnly} value={task.dependsOn} onchange={(e) => onUpdate({ dependsOn: e.currentTarget.value })}>
            <option value="-">{t('board.detail.none')}</option>
            {#each tasks.filter((other) => other.id !== task.id) as other (other.id)}
              <option value={other.id}>{other.id} · {other.title}</option>
            {/each}
            {#if task.dependsOn !== '-' && !tasks.some((other) => other.id === task.dependsOn)}
              <option value={task.dependsOn}>{task.dependsOn}</option>
            {/if}
          </select>
        </dd>
        <dt>{t('board.detail.progressPercent')}</dt>
        <dd class="detail-progress">
          <input
            type="number"
            min="0"
            max="100"
            aria-label={t('board.detail.progressPercent')}
            disabled={readOnly}
            value={task.progress}
            onchange={(e) => numberField(e.currentTarget, 'progress', 0, 100)}
          />
          <div class="progress-bar"><div style="width: {task.progress}%"></div></div>
        </dd>
        {#if link && !task.key}
          <dt>{t('issues.linked')}</dt>
          <dd class="detail-link">
            {#if task.url}
              <a class="detail-link-ext" href={task.url} target="_blank" rel="noopener noreferrer" title={t('board.openInProvider')}>
                <span>#{link.id}</span>
                <ExternalLink size={11} />
              </a>
            {:else}
              #{link.id}
            {/if}
            <span class="detail-note">{t('board.detail.syncedState', { state: link.state })}</span>
            {#if link.outside}<span class="detail-note detail-outside">{t('issues.outside')}</span>{/if}
          </dd>
        {/if}
        {#each remoteDetails as [field, value] (field)}
          {@const linkedTarget = field === 'parent' ? findLinkedTask(value) : undefined}
          <dt>{t(`board.${field}`)}</dt>
          <dd class="detail-remote">
            {#if linkedTarget && onSelectTask}
              <button
                type="button"
                class="issue-ref-link"
                title={linkedTarget.title}
                onclick={() => onSelectTask(linkedTarget.id)}
              >
                {value}
              </button>
            {:else}
              {value}
            {/if}
          </dd>
        {/each}
        {#if childTasks.length}
          <dt>{t('board.children')}</dt>
          <dd class="detail-children">
            <div class="detail-children-progress">
              <span class="detail-note">{completedChildren}/{childTasks.length}</span>
              <div class="progress-bar"><div style="width: {childrenProgress}%"></div></div>
            </div>
            <div class="detail-tags">
              {#each childTasks as child (child.id)}
                {@const label = child.key ?? `#${child.id}`}
                {#if onSelectTask}
                  <button
                    type="button"
                    class="issue-ref-link"
                    title={child.title}
                    onclick={() => onSelectTask(child.id)}
                  >
                    {label}
                  </button>
                {:else}
                  <span>{label}</span>
                {/if}
              {/each}
            </div>
          </dd>
        {/if}
        {#if !readOnly || task.tags?.length}
          <dt>{t('board.tags')}</dt>
          <dd class="detail-tags">
            {#each task.tags ?? [] as tag (tag)}
              <span class="detail-tag">
                {tag}
                {#if !readOnly}
                  <button type="button" class="tag-remove" aria-label={tag} onclick={() => removeTag(tag)}>×</button>
                {/if}
              </span>
            {/each}
            {#if !readOnly}
              <input
                type="text"
                class="tag-input"
                list="task-tags-list"
                placeholder="+ {t('board.tags')}"
                bind:value={tagDraft}
                onkeydown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addTag(tagDraft);
                  } else if (e.key === 'Escape' && tagDraft) {
                    e.stopPropagation();
                    tagDraft = '';
                  }
                }}
                onchange={() => {
                  if (availableTags.includes(tagDraft.trim())) addTag(tagDraft);
                }}
              />
              <datalist id="task-tags-list">
                {#each availableTags as tag (tag)}
                  <option value={tag}></option>
                {/each}
              </datalist>
            {/if}
          </dd>
        {/if}
      </dl>
    </aside>
  </div>
</ResizableDialog>

<ConfirmDialog
  open={warned !== null}
  title={t('board.detail.historyWarningTitle')}
  description={t('board.detail.historyWarning')}
  confirmText={t('board.detail.historyWarningConfirm')}
  cancelText={t('common.cancel')}
  onConfirm={() => {
    const entry = warned;
    warned = null;
    if (!entry) return;
    edit(`history ${entry.id} ${entry.at}`, entry.text, (text) => onSaveEntry(entry, text));
  }}
  onCancel={() => (warned = null)}
/>

<ConfirmDialog
  open={discarding !== null}
  title={t('board.detail.discardTitle')}
  description={t('board.detail.discardHint')}
  confirmText={t('board.detail.discard')}
  cancelText={t('common.cancel')}
  variant="danger"
  onConfirm={() => {
    const what = discarding;
    discarding = null;
    if (what === 'editor') editing = null;
    else if (what) onClose();
  }}
  onCancel={() => (discarding = null)}
/>

<ConfirmDialog
  open={reverting !== null}
  title={t('board.detail.takeProviderTitle')}
  description={t('board.detail.takeProviderHint')}
  confirmText={t('board.detail.takeProvider')}
  cancelText={t('common.cancel')}
  variant="danger"
  onConfirm={() => {
    const previous = reverting;
    reverting = null;
    if (previous === null) return;
    failed = '';
    onTakeProviderDescription(previous).catch((error) => (failed = errorText(error)));
  }}
  onCancel={() => (reverting = null)}
/>

<style>
  .task-people {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
  }

  .task-person {
    display: inline-block;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
  }

  .task-person.is-assignee {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  .task-person.is-creator {
    color: var(--text-secondary);
    background: var(--bg-tertiary);
  }

  .task-id-group {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }

  .task-id {
    font-family: var(--code-font, monospace);
    font-size: 12px;
    color: var(--text-secondary);
    background: var(--bg-tertiary);
    border: none;
    padding: 1px 6px;
    border-radius: 4px;
    cursor: pointer;
  }

  .task-id:hover {
    color: var(--text-primary);
  }

  .task-id-action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .task-id-action:hover {
    color: var(--accent);
    background: var(--bg-tertiary);
  }

  .task-columns {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .task-columns.is-resizing-side {
    user-select: none;
    cursor: col-resize;
  }

  .task-main {
    flex: 1;
    min-width: 260px;
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 20px;
    gap: 10px;
  }

  .side-resizer {
    width: 6px;
    margin-left: -3px;
    margin-right: -3px;
    flex-shrink: 0;
    cursor: col-resize;
    position: relative;
    z-index: 6;
    touch-action: none;
    background: transparent;
    transition: background 0.15s ease;
  }

  .side-resizer:hover,
  .side-resizer.active {
    background: var(--accent);
  }

  /* Lo de la columna principal se desplaza junto: nada se aplasta */
  .task-main > * {
    flex-shrink: 0;
  }

  input,
  .detail-due :global(.date-field input),
  .detail-start :global(.date-field input),
  select,
  textarea {
    width: 100%;
    box-sizing: border-box;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    padding: 4px 8px;
    color: var(--text-primary);
    font: inherit;
    font-size: 12px;
    outline: none;
  }

  input:focus,
  select:focus,
  textarea:focus {
    border-color: var(--accent);
  }

  .task-main .detail-title {
    font-size: 15px;
    font-weight: 600;
    padding: 6px 8px;
  }

  .section-title,
  .comment-ts {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .pencil {
    display: inline-flex;
    padding: 3px;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .pencil:hover:not(:disabled) {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  .pencil:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .editor {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .editor-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }

  .editor-tool-btn {
    padding: 2px 8px;
    font-size: 11px;
    border: 1px solid var(--border-primary);
    border-radius: 5px;
    background: var(--bg-primary);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .editor-tool-btn:hover {
    color: var(--text-primary);
  }

  .editor-tool-btn.active {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border-color: var(--accent);
    color: var(--text-primary);
  }

  .editor-preview {
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    padding: 10px 12px;
    background: var(--bg-primary);
    max-height: 55vh;
    overflow-y: auto;
  }

  .task-main :global(.markdown-body) {
    background: var(--bg-primary);
    padding: 8px 10px;
    border-radius: 6px;
  }

  .task-main :global(.markdown-body code) {
    font-family: var(--code-font, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace);
    font-size: 90%;
    padding: 0;
    background: transparent;
    border: none;
  }

  .task-main :global(.markdown-body.heading-numbered) {
    counter-reset: h1-c h2-c;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h1) {
    counter-increment: h1-c;
    counter-reset: h2-c h3-c h4-c h5-c h6-c;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h1::before) {
    content: counter(h1-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .task-main :global(.markdown-body.heading-numbered > h2) {
    counter-increment: h2-c;
    counter-reset: h3-c h4-c h5-c h6-c;
  }

  .task-main :global(.markdown-body.heading-numbered > h2::before) {
    content: counter(h2-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h2::before) {
    content: counter(h1-c) '.' counter(h2-c) '. ';
  }

  .task-main :global(.markdown-body.heading-numbered > h3) {
    counter-increment: h3-c;
    counter-reset: h4-c h5-c h6-c;
  }

  .task-main :global(.markdown-body.heading-numbered > h3::before) {
    content: counter(h2-c) '.' counter(h3-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h3::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '. ';
  }

  .task-main :global(.markdown-body.heading-numbered > h4) {
    counter-increment: h4-c;
    counter-reset: h5-c h6-c;
  }

  .task-main :global(.markdown-body.heading-numbered > h4::before) {
    content: counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h4::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '. ';
  }

  .task-main :global(.markdown-body.heading-numbered > h5) {
    counter-increment: h5-c;
    counter-reset: h6-c;
  }

  .task-main :global(.markdown-body.heading-numbered > h5::before) {
    content: counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h5::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '. ';
  }

  .task-main :global(.markdown-body.heading-numbered > h6) {
    counter-increment: h6-c;
  }

  .task-main :global(.markdown-body.heading-numbered > h6::before) {
    content: counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '.' counter(h6-c) '. ';
    opacity: 0.55;
    font-variant-numeric: tabular-nums;
  }

  .task-main :global(.markdown-body.heading-numbered.heading-has-h1 > h6::before) {
    content: counter(h1-c) '.' counter(h2-c) '.' counter(h3-c) '.' counter(h4-c) '.' counter(h5-c) '.' counter(h6-c) '. ';
  }

  .editor-cm {
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    overflow: hidden;
    min-height: calc(var(--min-rows, 4) * 1.5em + 16px);
    max-height: 55vh;
    display: flex;
    flex-direction: column;
  }

  .editor-cm :global(.cm-editor) {
    height: auto;
    max-height: 55vh;
  }

  .editor-cm :global(.cm-scroller) {
    overflow: auto;
    max-height: 55vh;
  }

  .editor-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .editor-actions button {
    padding: 4px 10px;
    font-size: 12px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-primary);
    color: var(--text-primary);
    cursor: pointer;
  }

  .editor-actions .editor-save {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }

  .editor-actions button:disabled {
    opacity: 0.5;
  }

  .editor-error {
    margin: 0;
    font-size: 12px;
    color: var(--danger, #d1242f);
  }

  .edited {
    margin-left: 4px;
    color: var(--warning, #d97706);
  }

  .take-provider {
    align-self: flex-start;
    padding: 3px 8px;
    font-size: 11px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-primary);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .take-pending {
    margin: 0;
    font-size: 11px;
  }



  .task-side {
    flex-shrink: 0;
    max-width: 70%;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 14px;
    overflow-y: auto;
    padding: 16px 20px;
    border-left: 1px solid var(--border-primary);
    background: var(--bg-secondary);
  }

  h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .task-side-top {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    align-self: stretch;
  }

  .task-push {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    padding: 5px 10px;
  }

  .task-push-review,
  .task-push-result {
    align-self: stretch;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px;
    border: 1px solid var(--border-color);
    border-radius: 6px;
    background: var(--bg-secondary);
    font-size: 12px;
  }

  .task-push-review small,
  .task-push-result small {
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }

  .task-push-review .warning,
  .task-push-result .warning {
    color: var(--warning, #d97706);
  }

  .task-push-option {
    display: flex;
    align-items: flex-start;
    gap: 6px;
  }

  .task-push-option span {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .task-push-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }

  .task-push-actions .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }

  .task-side .detail-status {
    width: auto;
    max-width: 100%;
    flex-shrink: 0;
    cursor: pointer;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    padding: 5px 10px;
    border-radius: 4px;
    color: var(--text-primary);
    background: color-mix(in srgb, var(--status) 18%, transparent);
    border: 1px solid var(--status);
  }

  .details {
    align-self: stretch;
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 10px 12px;
    margin: 0;
    font-size: 12px;
  }

  .details dt {
    color: var(--text-muted);
  }

  .details dd {
    margin: 0;
    color: var(--text-primary);
    overflow-wrap: anywhere;
    user-select: text;
  }

  .progress-bar {
    height: 4px;
    margin-top: 4px;
    background: var(--bg-tertiary);
    border-radius: 2px;
    overflow: hidden;
  }

  .progress-bar div {
    height: 100%;
    background: var(--accent);
  }

  .detail-note {
    display: block;
    color: var(--text-secondary);
  }

  .detail-children {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .detail-children-progress {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .detail-children-progress .progress-bar {
    flex: 1;
  }

  .issue-ref-link {
    display: inline;
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .issue-ref-link:hover {
    text-decoration: underline;
  }

  .detail-link-ext {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--accent);
    text-decoration: none;
  }

  .detail-link-ext:hover {
    text-decoration: underline;
  }

  .detail-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .detail-tag {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 11px;
    padding: 0 5px;
    border-radius: 4px;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    color: var(--text-secondary);
  }

  .tag-remove {
    border: none;
    background: transparent;
    color: var(--text-muted);
    padding: 0;
    line-height: 1;
    font-size: 12px;
    cursor: pointer;
  }

  .tag-remove:hover {
    color: var(--text-primary);
  }

  .tag-input {
    width: 100%;
    margin-top: 2px;
    padding: 2px 6px;
    font-size: 11px;
    border: 1px solid var(--border-primary);
    border-radius: 4px;
    background: var(--bg-primary);
    color: var(--text-primary);
  }

  .description.is-plain,
  .history {
    margin: 0;
    font-size: 12px;
    color: var(--text-primary);
    user-select: text;
  }

  .section-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .description {
    margin: 0;
    user-select: text;
    overflow-wrap: anywhere;
  }

  .description.is-plain,
  .comment-text.is-plain {
    white-space: pre-wrap;
  }

  .history {
    padding: 0;
    list-style: none;
  }

  .history li {
    padding: 4px 0;
  }

  .history-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .activity-tabs {
    display: flex;
    align-items: center;
    gap: 16px;
    border-bottom: 1px solid var(--border-primary);
    margin: 16px 0 12px;
  }

  .activity-tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 2px 8px;
    border: none;
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
    background: transparent;
    color: var(--text-muted);
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .activity-tab:hover {
    color: var(--text-primary);
  }

  .activity-tab.active {
    color: var(--text-primary);
    border-bottom-color: var(--accent);
  }

  .activity-count {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-tertiary);
    color: var(--text-secondary);
  }

  .comments-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .empty {
    font-size: 12px;
    color: var(--text-muted);
    margin: 0;
  }

  .comment-item {
    background: var(--bg-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    padding: 8px 10px;
    user-select: text;
  }

  .comment-ts {
    min-height: 18px;
    font-size: 10px;
    color: var(--text-muted);
    margin-bottom: 4px;
  }

  .comment-text {
    overflow-wrap: anywhere;
    user-select: text;
  }

  .comment-text.is-plain {
    font-size: 12px;
    color: var(--text-primary);
  }

  .comment-form {
    display: flex;
    gap: 6px;
  }

  .comment-input {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 34px;
    max-height: 30vh;
    overflow: auto;
    background: var(--bg-primary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    font-size: 12px;
  }

  .comment-input:focus-within {
    border-color: var(--accent);
  }

  .comment-input :global(.cm-editor) {
    height: auto;
    background: transparent;
  }

  .comment-placeholder {
    position: absolute;
    top: 8px;
    left: 10px;
    pointer-events: none;
    color: var(--text-secondary);
  }

  .comment-form button {
    background: var(--accent);
    color: white;
    border: none;
    border-radius: 6px;
    padding: 0 12px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
  }
</style>
