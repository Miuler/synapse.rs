<script lang="ts">
  import { Table, Kanban, GanttChartSquare, FileCode, Search, Columns3 } from 'lucide-svelte';
  import { untrack } from 'svelte';
  import { remainingFor } from '../model/issue-sync';
  import { reasonText, t } from '@shared/lib/i18n';
  import { CodeEditor } from '@shared/ui/code-editor';
  import { ConfirmDialog } from '@shared/ui/confirm-dialog';
  import { vaultApi } from '@entities/vault-item';
  import { appSettings } from '@entities/settings';
  import { onBoardTaskRequest, takeBoardTask } from '@entities/board';
  import {
    newTaskId,
    parseBoardMarkdown,
    placeTask,
    serializeBoardMarkdown,
    type BoardTask,
    type BoardViewMode,
    type TaskSort,
  } from '../model/board.svelte';
  import { takeNewBoard } from '../model/new-boards';
  import { boardsApi, type BoardError } from '../api/boards.api';
  import { connectionsApi } from '../api/connections.api';
  import {
    editDescription,
    editEntry,
    isFolderBoard,
    takeProviderDescription,
    type EntryRef,
    type TaskFile,
  } from '../model/folder-board';
  import { FolderBoard } from '../model/folder-board-store.svelte';
  import { defaultColumns, type BoardDocument } from '../model/board.svelte';
  import TableView from './TableView.svelte';
  import KanbanView from './KanbanView.svelte';
  import GanttView from './GanttView.svelte';
  import TaskDialog from './TaskDialog.svelte';
  import IssueSync from './IssueSync.svelte';
  import { readFilters, writeFilters, type BoardFilters } from '../model/filters';
  import { matchesSearch } from '../model/search';
  import { offeredColumns, tableColumns, toggleColumn, type TableColumnKey } from '../model/table-columns';
  import AgingSettings from './AgingSettings.svelte';
  import { readArchiveDays } from '../model/archive';
  import { isUndated, readAging, writeAging } from '../model/urgency';
  import { readGantt, writeGantt } from '../model/gantt';
  import { cascade } from '../model/schedule';

  interface Props {
    content: string;
    /** Ruta del tablero en la bóveda. */
    path?: string;
    vimMode?: boolean;
    /** La pestaña está en lectura o el archivo bloqueado: el tablero solo se mira. */
    readOnly?: boolean;
    onChange: (nextContent: string) => void;
    /** Guarda lo pendiente y devuelve lo que quedó en disco; `null` si el archivo está bloqueado. */
    beforeConvert?: () => Promise<string | null>;
    /** Vuelve a leer la pestaña tras convertir el tablero. */
    onConverted?: () => Promise<void>;
  }

  let { content, path = '', vimMode = false, readOnly = false, onChange, beforeConvert, onConverted }: Props = $props();

  const isNew = untrack(() => takeNewBoard(path));

  // Un tablero de carpeta (`format: 2`) tiene sus tareas en archivos; los demás, en la tabla del contenido
  let folder = $derived(isFolderBoard(content));
  let store = $state.raw<FolderBoard | null>(null);
  const loading: BoardDocument = { defaultView: 'kanban', columns: defaultColumns(), tasks: [] };
  let doc = $derived(folder ? (store?.doc ?? loading) : parseBoardMarkdown(content));

  $effect(() => {
    if (!folder || !path) return;
    const opened = new FolderBoard(boardsApi, path);
    store = opened;
    void opened.load();
    const tasksFolder = `${path.slice(0, -'.md'.length)}/`;
    const mine = (changed: string) => changed === path || changed.startsWith(tasksFolder);
    const unlisten = vaultApi.onFilesChanged(({ paths, deleted }) => {
      if ([...paths, ...deleted].some(mine)) void opened.load();
    });
    return () => {
      store = null;
      void unlisten.then((stop) => stop());
    };
  });
  // El archivo del tablero cambió en la pestaña (se recargó del disco)
  $effect(() => {
    void content;
    void untrack(() => store)?.load();
  });

  function errorText(error: unknown): string {
    const e = error as Partial<BoardError>;
    if (e.kind) return t(`board.errors.${e.kind}`, { detail: reasonText(e.detail ?? '') });
    return error instanceof Error ? error.message : String(error);
  }
  let storeError = $derived(store?.error ? errorText(store.error) : '');

  // Un tablero con tabla ofrece pasar a un archivo por tarea
  let confirmingConversion = $state(false);
  let converting = $state(false);
  let conversionError = $state('');
  let fileName = $derived(path.split('/').pop() ?? '');

  async function convert() {
    confirmingConversion = false;
    if (!beforeConvert || !onConverted || converting) return;
    converting = true;
    conversionError = '';
    try {
      const saved = await beforeConvert();
      if (saved === null) conversionError = t('board.convert.unsaved');
      else {
        await boardsApi.convert(path, saved);
        selectedTaskId = null;
        await onConverted();
      }
    } catch (error) {
      conversionError = errorText(error);
    } finally {
      converting = false;
    }
  }
  // «raw» solo se mira: no se guarda como vista del tablero
  let ganttGroup = $state<'none' | 'assignee' | 'status'>('none');
  let lanesBy = $state<'none' | 'assignee' | 'type' | 'priority'>('none');
  let activeView = $state<BoardViewMode | 'raw' | null>(null);
  let currentView = $derived(activeView ?? doc.defaultView);
  // El orden de la tabla es solo para mirar: dura lo que la pestaña
  let aging = $derived(readAging(doc.extraFrontmatter));
  let archiveDays = $derived(readArchiveDays(doc.extraFrontmatter));
  // Los fines de semana ocultos del Gantt son de este tablero; los feriados son generales
  let gantt = $derived(readGantt(doc.extraFrontmatter));
  let hideWeekends = $derived(gantt.hideWeekends);
  // Por defecto, lo modificado más recientemente arriba
  let tableSort = $state<TaskSort | null>({ key: 'updatedAt', descending: true });
  // Lo elegido aquí manda sobre lo guardado: en modo lectura se filtra sin escribir
  let chosenFilters = $state<BoardFilters | null>(null);
  let filters = $derived(chosenFilters ?? readFilters(doc.extraFrontmatter));
  let quickFilter = $derived(filters.quick);
  let assigneeFilter = $derived(filters.assignee);
  let typeFilter = $derived(filters.types);
  /** Los tipos que hay en el tablero, más los elegidos aunque ya no existan. */
  let taskTypes = $derived(
    [...new Set([...doc.tasks.map((task) => task.type?.trim()), ...typeFilter].filter((type): type is string => Boolean(type)))].sort(),
  );
  let statusFilter = $derived(filters.statuses);
  function toggleStatus(id: string) {
    setFilters({ statuses: statusFilter.includes(id) ? statusFilter.filter((other) => other !== id) : [...statusFilter, id] });
  }
  function toggleType(type: string) {
    setFilters({ types: typeFilter.includes(type) ? typeFilter.filter((other) => other !== type) : [...typeFilter, type] });
  }

  function setFilters(patch: Partial<BoardFilters>) {
    chosenFilters = { ...filters, ...patch };
    write({ ...doc, extraFrontmatter: writeFilters(doc.extraFrontmatter, chosenFilters) });
  }
  let resolvedMe = $state<string | null>(null);
  let checkedSourceKey = '';
  $effect(() => {
    if (assigneeFilter !== '@me') return;
    const provider = doc.source?.provider;
    const connection = doc.source?.connection ?? '';
    if (!provider) return;
    const key = `${provider}:${connection}`;
    if (checkedSourceKey === key) return;
    checkedSourceKey = key;
    connectionsApi
      .check({ provider, id: connection, name: '', server: '', org: '', project: '', user: '' })
      .then(({ name }) => {
        if (name?.trim()) resolvedMe = name.trim();
      })
      .catch(() => {});
  });
  let assignees = $derived(
    [...new Set(doc.tasks.map((task) => task.assignee?.trim()).filter((a): a is string => Boolean(a && a !== '@me')))]
      .sort((a, b) => a.localeCompare(b)),
  );
  // La búsqueda no se guarda: es solo para mirar
  let search = $state('');
  let searching = $derived(search.trim() !== '');
  /** La descripción de cada tarea de un tablero de carpeta solo está en su archivo: se lee al buscar. */
  let descriptions = $state.raw<Record<string, string[]>>({});
  $effect(() => {
    const opened = store;
    const tasks = doc.tasks;
    if (!searching || !opened) return;
    let stale = false;
    void Promise.all(
      tasks.map(({ id }) =>
        opened.readTask(id).then(
          ({ task }) => [id, [task.description, task.acceptanceCriteria]] as const,
          () => [id, []] as const,
        ),
      ),
    ).then((found) => {
      if (!stale) descriptions = Object.fromEntries(found);
    });
    return () => (stale = true);
  });
  let visibleTasks = $derived.by(() => {
    const today = quickFilter === 'overdue' ? new Date().toISOString().slice(0, 10) : '';
    const weekAgo = quickFilter === 'recent' ? Date.now() - 7 * 86_400_000 : 0;
    const sourceAssignee = doc.source?.assignee?.trim();
    const meTarget = (sourceAssignee && sourceAssignee !== '@me' ? sourceAssignee : resolvedMe)?.toLowerCase() ?? null;
    return doc.tasks.filter((task) => {
      if (typeFilter.length && !typeFilter.includes(task.type?.trim() ?? '')) return false;
      if (statusFilter.length && !statusFilter.includes(task.status)) return false;
      if (assigneeFilter) {
        const current = task.assignee?.trim() ?? '';
        if (assigneeFilter === '@me') {
          if (current.toLowerCase() !== '@me' && (!meTarget || current.toLowerCase() !== meTarget)) return false;
        } else if (current !== assigneeFilter) {
          return false;
        }
      }
      const status = doc.columns.find((column) => column.id === task.status)?.label ?? '';
      if (!matchesSearch(task, search, [status, ...(descriptions[task.id] ?? [])])) return false;
      if (!quickFilter) return true;
      if (quickFilter === 'undated') return isUndated(task);
      if (quickFilter === 'unassigned') return !task.assignee?.trim();
      if (quickFilter === 'overdue') return Boolean(task.dueDate && task.status !== 'done' && task.dueDate < today);
      const iso = doc.source?.links?.[task.id]?.updated ?? task.stateChangedAt ?? task.createdAt;
      const ms = iso ? Date.parse(iso) : NaN;
      return !Number.isNaN(ms) && ms >= weekAgo;
    });
  });
  // La cuenta va a la vista: es lo que hay que completar
  // La modificación viene del vínculo con el proveedor; sin ella vale el último cambio de estado o la creación
  let tableTasks = $derived(
    visibleTasks.map((task) => ({
      ...task,
      updatedAt: doc.source?.links?.[task.id]?.updated ?? task.stateChangedAt ?? task.createdAt,
    })),
  );
  let undated = $derived(folder ? doc.tasks.filter(isUndated).length : 0);
  let selectedTaskId = $state<string | null>(null);
  // Una nota puede pedir abrir el tablero en una de sus tareas
  let taskRequests = $state(0);
  $effect(() => onBoardTaskRequest((requested) => requested === path && taskRequests++));
  $effect(() => {
    void taskRequests;
    const wanted = takeBoardTask(path, doc.tasks);
    if (wanted) selectedTaskId = wanted;
  });
  /** Las tareas vinculadas que la consulta del tablero ya no devuelve. */
  let outside = $derived(
    new Set(Object.entries(doc.source?.links ?? {}).flatMap(([id, link]) => (link.outside ? [id] : []))),
  );
  let selectedTask = $derived(doc.tasks.find((t) => t.id === selectedTaskId) ?? null);

  function commit(nextTasks: BoardTask[], nextDefaultView: BoardViewMode = doc.defaultView) {
    write({ ...doc, defaultView: nextDefaultView, tasks: nextTasks });
  }

  function updateTask(id: string, patch: Partial<BoardTask>) {
    updateTasks(new Map([[id, patch]]));
  }

  /** Varias tareas a la vez, con un solo guardado: la selección en lote no escribe una vez por tarea. */
  function updateTasks(edits: Map<string, Partial<BoardTask>>) {
    const tasks = doc.tasks.map((t) => {
      const patch = edits.get(t.id);
      // El avatar era del asignado anterior
      if (!patch) return t;
      // Con el avance en «Remaining Work», el remanente cambia con él
      const remaining = patch.progress === undefined ? undefined : remainingFor(doc.source, patch.progress);
      return {
        ...t,
        ...patch,
        ...('assignee' in patch ? { assigneeAvatar: undefined } : {}),
        ...(remaining !== undefined && { remainingWork: remaining }),
      };
    });
    let links = doc.source?.links ?? {};
    let linked = false;
    for (const [id, patch] of edits) {
      const task = doc.tasks.find((t) => t.id === id);
      const link = doc.source?.links?.[id];
      if (!folder || !task || !link) continue;
      // Al cambiar el tipo o el asignado de una vinculada se anota el anterior: traer no lo pisará
      const edited = (['type', 'assignee', 'start', 'dueDate'] as const).filter(
        (field) => field in patch && link[field] === undefined && (task[field] ?? '') !== (patch[field] ?? ''),
      );
      if (edited.length === 0) continue;
      // Una fecha de inicio de relleno no es un valor anterior: el proveedor no tiene ninguna
      const previous = (field: (typeof edited)[number]) =>
        field === 'start' && task.start === task.autoStart ? '' : (task[field] ?? '');
      links = { ...links, [id]: { ...link, ...Object.fromEntries(edited.map((field) => [field, previous(field)])) } };
      linked = true;
    }
    if (!linked) return commit(tasks);
    write({ ...doc, tasks, source: { ...doc.source!, links } });
  }

  /** Con lo escrito en el detalle, mejor avisar que darlo por guardado. */
  function assertEditable() {
    if (readOnly) throw new Error(t('board.readOnly'));
  }

  /** Cambia lo que de una tarea no está en el documento. */
  async function editFile(id: string, change: (file: TaskFile) => TaskFile) {
    assertEditable();
    await store!.edit(id, change);
    issues?.edited([id]);
  }

  /** Guarda un comentario o una entrada del histórico con otro texto. */
  async function saveEntry(id: string, entry: EntryRef, text: string) {
    assertEditable();
    if (folder) return editFile(id, (file) => editEntry(file, entry, text));
    // En la tabla cada comentario es una línea
    const line = text.replace(/\s*\n\s*/g, ' ');
    const task = doc.tasks.find((t) => t.id === id);
    if (!task) return;
    const at = task.comments.findIndex((c) => c.timestamp === entry.at && c.text === entry.text);
    if (at >= 0) updateTask(id, { comments: task.comments.with(at, { ...task.comments[at], text: line }) });
  }

  // Historial del Gantt: cada edición es una entrada con lo que había antes y lo que quedó
  type Links = NonNullable<BoardDocument['source']>['links'];
  type GanttSnapshot = { tasks: BoardTask[]; links: Links };
  type GanttStep = { before: GanttSnapshot; after: GanttSnapshot };
  let ganttUndo = $state<GanttStep[]>([]);
  let ganttRedo = $state<GanttStep[]>([]);
  const snapshotOf = (): GanttSnapshot => ({ tasks: doc.tasks, links: doc.source?.links });

  /** La única vía por la que el Gantt cambia tareas: aplica, empuja las sucesoras y guarda una sola vez. */
  function applyGanttEdit(edits: Map<string, Partial<BoardTask>>) {
    if (readOnly || edits.size === 0) return;
    const before = snapshotOf();
    let tasks = doc.tasks.map((task) => (edits.has(task.id) ? { ...task, ...edits.get(task.id) } : task));
    const pushed = cascade(tasks, { hideWeekends: gantt.hideWeekends, holidays: appSettings.ganttHolidays });
    tasks = tasks.map((task) => (pushed.has(task.id) ? { ...task, ...pushed.get(task.id) } : task));
    // Una fecha cambiada en una tarea vinculada guarda su valor anterior, para que traer no lo pise
    const linkMap: Record<string, NonNullable<Links>[string]> = { ...doc.source?.links };
    let linked = false;
    for (const id of new Set([...edits.keys(), ...pushed.keys()])) {
      const link = linkMap[id];
      const original = doc.tasks.find((task) => task.id === id);
      const current = tasks.find((task) => task.id === id);
      if (!link || !original || !current) continue;
      const base: Partial<Record<'start' | 'dueDate', string>> = {};
      for (const field of ['start', 'dueDate'] as const) {
        if (link[field] !== undefined || original[field] === current[field]) continue;
        base[field] = field === 'start' && original.start === original.autoStart ? '' : (original[field] ?? '');
      }
      if (Object.keys(base).length) {
        linkMap[id] = { ...link, ...base };
        linked = true;
      }
    }
    const next = { ...doc, tasks, ...(linked && doc.source ? { source: { ...doc.source, links: linkMap } } : {}) };
    ganttUndo = [...ganttUndo, { before, after: { tasks, links: next.source?.links } }];
    ganttRedo = [];
    write(next);
  }

  /** Deshacer o rehacer solo si el tablero sigue como lo dejó el Gantt; si cambió por otro lado, se olvida. */
  function stepGantt(from: GanttStep[], side: 'before' | 'after') {
    if (readOnly) return;
    const step = from.at(-1);
    if (!step) return;
    const current = JSON.stringify(snapshotOf());
    const expected = JSON.stringify(side === 'before' ? step.after : step.before);
    if (current !== expected) {
      ganttUndo = [];
      ganttRedo = [];
      return;
    }
    const target = side === 'before' ? step.before : step.after;
    if (side === 'before') {
      ganttUndo = ganttUndo.slice(0, -1);
      ganttRedo = [...ganttRedo, step];
    } else {
      ganttRedo = ganttRedo.slice(0, -1);
      ganttUndo = [...ganttUndo, step];
    }
    write({ ...doc, tasks: target.tasks, ...(doc.source ? { source: { ...doc.source, links: target.links ?? {} } } : {}) });
  }
  const undoGantt = () => stepGantt(ganttUndo, 'before');
  const redoGantt = () => stepGantt(ganttRedo, 'after');

  /** Pone `id` justo antes de `beforeId`, sin cambiar de columna. */
  function reorderTask(id: string, beforeId: string) {
    const task = doc.tasks.find((item) => item.id === id);
    if (!task) return;
    const tasks = placeTask(doc.tasks, id, task.status, beforeId);
    if (tasks !== doc.tasks) commit(tasks);
  }

  function moveTask(id: string, status: string, before: string | null) {
    const tasks = placeTask(doc.tasks, id, status, before);
    if (tasks !== doc.tasks) commit(tasks);
  }

  /** `null` devuelve la columna a su ancho normal. */
  function resizeColumn(id: string, width: number | null) {
    const { [id]: previous, ...others } = doc.columnWidths ?? {};
    if ((previous ?? null) === width) return;
    write({ ...doc, columnWidths: width === null ? others : { ...others, [id]: width } });
  }

  /** Un cambio hecho a mano: en modo lectura no hay ninguno. */
  function write(next: BoardDocument) {
    if (readOnly) return;
    // Las que cambian son objetos nuevos: esas son las que se pueden enviar solas
    const before = new Set(doc.tasks);
    const changed = next.tasks.filter((task) => !before.has(task)).map((task) => task.id);
    // Cambiar de columna es avanzar: desde ahora se cuentan sus días
    const status = new Map(doc.tasks.map((task) => [task.id, task.status]));
    const now = new Date().toISOString().slice(0, 19);
    const tasks = next.tasks.map((task) =>
      status.has(task.id) && status.get(task.id) !== task.status ? { ...task, stateChangedAt: now } : task,
    );
    save({ ...next, tasks });
    issues?.edited(changed);
  }
  let issues = $state<ReturnType<typeof IssueSync>>();

  /** Lo que se guarda también si se pasó a lectura: lo de una sincronización ya empezada. */
  function save(next: BoardDocument) {
    // Mientras se convierte, nada puede volver a escribir la tabla encima
    if (converting) return;
    if (folder) store?.write(next);
    else onChange(serializeBoardMarkdown(next));
  }

  function deleteTask(id: string) {
    deleteTasks([id]);
  }

  /** Quita varias tareas con un solo guardado. */
  function deleteTasks(ids: string[]) {
    const gone = new Set(ids);
    if (selectedTaskId && gone.has(selectedTaskId)) selectedTaskId = null;
    const tasks = doc.tasks.filter((t) => !gone.has(t.id));
    const current = doc.source?.links;
    if (!doc.source || !current || !ids.some((id) => id in current)) return commit(tasks);
    // Sin su vínculo, una tarea nueva con el mismo id no hereda la del proveedor
    const links = Object.fromEntries(Object.entries(current).filter(([id]) => !gone.has(id)));
    write({ ...doc, tasks, source: { ...doc.source, links } });
  }

  function addTask(status?: string, start?: string) {
    let id = newTaskId();
    while (doc.tasks.some((t) => t.id === id)) id = newTaskId();
    const newTask: BoardTask = {
      id,
      title: t('board.newTask'),
      status: status ?? doc.columns[0]?.id ?? 'todo',
      start: start ?? new Date().toISOString().slice(0, 10),
      duration: 2,
      dependsOn: '-',
      progress: 0,
      comments: [],
    };
    const { new_tags, new_iteration } = doc.source ?? {};
    if (new_tags?.length) newTask.tags = [...new_tags];
    // La iteración en curso se decide al crearla en el proveedor
    if (new_iteration && new_iteration !== '@current') newTask.iteration = new_iteration;
    // Que la nueva no quede oculta por lo buscado
    search = '';
    commit([...doc.tasks, newTask]);
  }

  /** Lo que solo está en el archivo de la tarea (descripción e histórico). */
  let details = $state.raw<{ id: string; task: TaskFile } | null>(null);
  $effect(() => {
    const id = selectedTaskId;
    const opened = store;
    void doc;
    if (!id || !opened) {
      details = null;
      return;
    }
    let stale = false;
    opened
      .readTask(id)
      .then(({ task }) => !stale && (details = { id, task }))
      .catch(() => !stale && (details = null));
    return () => (stale = true);
  });

  /** Qué datos del proveedor se ven en las tarjetas y en la tabla. */
  const DEFAULT_CARD_FIELDS = [
    'key',
    'type',
    'assignee',
    'priority',
    'severity',
    'tags',
    'iteration',
    'estimate',
    'dueDate',
    'parent',
  ] as const;
  let cardFields = $derived(doc.fields?.card?.length ? doc.fields.card : [...DEFAULT_CARD_FIELDS]);
  let tableFields = $derived(tableColumns(doc.fields?.table, doc.tasks));

  function toggleTableColumn(key: TableColumnKey) {
    write({ ...doc, fields: { ...doc.fields, table: toggleColumn(tableFields, key) } });
  }

  const columnLabel = (key: TableColumnKey) =>
    key === 'key'
      ? t('board.reference')
      : key === 'title'
        ? t('board.columns.task')
        : key === 'status' || key === 'start' || key === 'duration' || key === 'dependsOn' || key === 'progress'
          ? t(`board.columns.${key}`)
          : t(`board.${key}`);

  function addComment(taskId: string, text: string) {
    const timestamp = new Date().toISOString().slice(0, 19);
    commit(
      doc.tasks.map((t) =>
        t.id === taskId ? { ...t, comments: [...t.comments, { timestamp, text }] } : t
      )
    );
  }
</script>

<div class="board-editor" inert={converting}>
  <header class="board-toolbar">
    {#if currentView === 'kanban'}
      <label class="board-group">
        <select aria-label={t('board.lanes.by')} title={t('board.lanes.by')} bind:value={lanesBy}>
          <option value="none">{t('board.group.none')}</option>
          <option value="assignee">{t('board.group.assignee')}</option>
          <option value="type">{t('board.group.type')}</option>
          <option value="priority">{t('board.group.priority')}</option>
        </select>
      </label>
    {:else if currentView === 'gantt'}
      <label class="board-group">
        <select aria-label={t('board.gantt.groupBy')} title={t('board.gantt.groupBy')} bind:value={ganttGroup}>
          <option value="none">{t('board.gantt.groupNone')}</option>
          <option value="assignee">{t('board.gantt.groupAssignee')}</option>
          <option value="status">{t('board.gantt.groupStatus')}</option>
        </select>
      </label>
    {/if}
    <div class="view-switcher">
      <button
        type="button"
        class:active={currentView === 'table'}
        onclick={() => (activeView = 'table')}
      >
        <Table size={14} /> {t('board.views.table')}
      </button>
      <button
        type="button"
        class:active={currentView === 'kanban'}
        onclick={() => (activeView = 'kanban')}
      >
        <Kanban size={14} /> {t('board.views.kanban')}
      </button>
      <button
        type="button"
        class:active={currentView === 'gantt'}
        onclick={() => (activeView = 'gantt')}
      >
        <GanttChartSquare size={14} /> {t('board.views.gantt')}
      </button>
      <button
        type="button"
        class="view-raw"
        class:active={currentView === 'raw'}
        title={t('board.rawHint')}
        onclick={() => (activeView = 'raw')}
      >
        <FileCode size={14} /> {t('board.views.raw')}
      </button>
    </div>

    {#if currentView !== 'raw'}
      <label class="board-search">
        <Search size={13} />
        <input
          type="search"
          placeholder={t('board.search')}
          aria-label={t('board.search')}
          bind:value={search}
          onkeydown={(e) => e.key === 'Escape' && (search = '')}
        />
      </label>
      <div class="quick-filters">
        {#each (['unassigned', 'overdue', 'recent'] as const) as key (key)}
          <button
            type="button"
            class="quick-filter"
            class:active={quickFilter === key}
            onclick={() => setFilters({ quick: quickFilter === key ? null : key })}
          >
            {t(`board.quickFilters.${key}`)}
          </button>
        {/each}
        {#if folder}
          <button
            type="button"
            class="quick-filter"
            class:active={quickFilter === 'undated'}
            onclick={() => setFilters({ quick: quickFilter === 'undated' ? null : 'undated' })}
          >
            {t('board.quickFilters.undated')} ({undated})
          </button>
        {/if}
        <select
          class="quick-filter-select"
          class:active={assigneeFilter !== ''}
          aria-label={t('board.assignee')}
          value={assigneeFilter}
          onchange={(e) => setFilters({ assignee: e.currentTarget.value })}
        >
          <option value="">{t('board.assignee')}</option>
          <option value="@me">{t('board.quickFilters.me')}</option>
          {#if assigneeFilter && assigneeFilter !== '@me' && !assignees.includes(assigneeFilter)}
            <option value={assigneeFilter}>{assigneeFilter}</option>
          {/if}
          {#each assignees as person (person)}
            <option value={person}>{person}</option>
          {/each}
        </select>
        <details class="type-filter">
          <summary class="quick-filter-select" class:active={statusFilter.length > 0}>
            {t('board.columns.status')}{statusFilter.length ? ` (${statusFilter.length})` : ''}
          </summary>
          <div class="type-list">
            {#each doc.columns as column (column.id)}
              <label>
                <input type="checkbox" checked={statusFilter.includes(column.id)} onchange={() => toggleStatus(column.id)} />
                {column.label}
              </label>
            {/each}
            {#if statusFilter.length}
              <button type="button" class="type-clear" onclick={() => setFilters({ statuses: [] })}>{t('board.typeFilter.clear')}</button>
            {/if}
          </div>
        </details>
        {#if taskTypes.length}
          <details class="type-filter">
            <summary class="quick-filter-select" class:active={typeFilter.length > 0}>
              {t('board.type')}{typeFilter.length ? ` (${typeFilter.length})` : ''}
            </summary>
            <div class="type-list">
              {#each taskTypes as type (type)}
                <label>
                  <input type="checkbox" checked={typeFilter.includes(type)} onchange={() => toggleType(type)} />
                  {type}
                </label>
              {/each}
              {#if typeFilter.length}
                <button type="button" class="type-clear" onclick={() => setFilters({ types: [] })}>{t('board.typeFilter.clear')}</button>
              {/if}
            </div>
          </details>
        {/if}
      </div>
    {/if}

    {#if currentView === 'table' && folder}
      <details
        class="column-picker"
        onfocusout={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) e.currentTarget.open = false;
        }}
      >
        <summary><Columns3 size={13} /> {t('board.chooseColumns')}</summary>
        <div class="column-list">
          {#each offeredColumns(tableFields, tableTasks) as key (key)}
            <label>
              <input
                type="checkbox"
                disabled={readOnly}
                checked={tableFields.includes(key)}
                onchange={() => toggleTableColumn(key)}
              />
              {columnLabel(key)}
            </label>
          {/each}
        </div>
      </details>
    {/if}
    {#if readOnly}<span class="board-readonly">{t('board.readOnly')}</span>{/if}
    <AgingSettings
      {aging}
      withDue={folder}
      {readOnly}
      onChange={(next) => write({ ...doc, extraFrontmatter: writeAging(doc.extraFrontmatter, next) })}
    />
    <IssueSync bind:this={issues} {path} read={() => doc} write={save} {isNew} {readOnly} readTask={folder && store ? (id) => store!.readTask(id) : undefined} />
  </header>

  {#if !folder && path && beforeConvert}
    <div class="board-convert">
      <span>{t('board.convert.banner')}</span>
      <button type="button" disabled={converting || readOnly} onclick={() => (confirmingConversion = true)}>
        {t('board.convert.action')}
      </button>
    </div>
  {/if}
  {#if conversionError}<p class="board-problem" role="alert">{conversionError}</p>{/if}
  {#if storeError}<p class="board-problem" role="alert">{storeError}</p>{/if}
  {#if folder && store?.problems.length}
    <p class="board-problem" role="status">
      {t('board.unreadable', { files: store.problems.map((p) => `${p.file} (${reasonText(p.detail)})`).join(', ') })}
    </p>
  {/if}

  <div class="board-body">
    <div class="board-main">
      {#if currentView === 'table'}
        <TableView
          withDue={folder}
          {aging}
          {readOnly}
          tasks={tableTasks}
          fields={tableFields}
          {outside}
          sort={tableSort}
          onSort={(sort) => (tableSort = sort)}
          columns={doc.columns}
          onUpdateTask={updateTask}
          onUpdateTasks={updateTasks}
          onDeleteTask={deleteTask}
          onDeleteTasks={deleteTasks}
          onAddTask={() => addTask()}
          onSelectComments={(id) => (selectedTaskId = id)}
          exportName={fileName.replace(/\.md$/, '')}
        />
      {:else if currentView === 'kanban'}
        <KanbanView
          {archiveDays}
          {lanesBy}
          source={doc.source}
          withDue={folder}
          {aging}
          {readOnly}
          tasks={visibleTasks}
          fields={cardFields}
          {outside}
          columns={doc.columns}
          widths={doc.columnWidths ?? {}}
          onResizeColumn={resizeColumn}
          onMoveTask={moveTask}
          onOpenTask={(id) => (selectedTaskId = id)}
          onAddTask={(status) => addTask(status)}
          onSelectComments={(id) => (selectedTaskId = id)}
        />
      {:else if currentView === 'raw'}
        <div class="board-raw">
          <CodeEditor {content} {vimMode} readOnly isActive />
        </div>
      {:else}
        <GanttView
          groupBy={ganttGroup}
          {archiveDays}
          {readOnly}
          withDue={folder}
          {aging}
          tasks={visibleTasks}
          columns={doc.columns.map((column) => ({ id: column.id, label: column.label }))}
          {hideWeekends}
          onHideWeekendsChange={(on) => write({ ...doc, extraFrontmatter: writeGantt(doc.extraFrontmatter, { ...gantt, hideWeekends: on }) })}
          baseline={gantt.baseline}
          onBaselineChange={(baseline) => write({ ...doc, extraFrontmatter: writeGantt(doc.extraFrontmatter, { ...gantt, baseline: baseline ?? undefined }) })}
          onEdit={applyGanttEdit}
          onOpenTask={(id) => (selectedTaskId = id)}
          onCreateAt={(start) => addTask(undefined, start)}
          onReorder={reorderTask}
          onUndo={undoGantt}
          onRedo={redoGantt}
          canUndo={ganttUndo.length > 0}
          canRedo={ganttRedo.length > 0}
        />
      {/if}
    </div>

    {#if selectedTask}
      <!-- Otra tarea, otro diálogo: el comentario a medio escribir no cambia de tarea -->
      {#key selectedTask.id}
        <TaskDialog
          task={selectedTask}
          tasks={doc.tasks}
          columns={doc.columns}
          link={doc.source?.links?.[selectedTask.id]}
          links={doc.source?.links}
          file={details?.id === selectedTask.id ? details.task : undefined}
          {folder}
          {errorText}
          onClose={() => (selectedTaskId = null)}
          onSelectTask={(id) => (selectedTaskId = id)}
          onAddComment={addComment}
          onUpdate={(patch) => updateTask(selectedTask!.id, patch)}
          {readOnly}
          onSaveDescription={(previous, text) =>
            editFile(selectedTask!.id, (file) => editDescription(file, previous, text))}
          onSaveEntry={(entry, text) => saveEntry(selectedTask!.id, entry, text)}
          onTakeProviderDescription={(previous) =>
            editFile(selectedTask!.id, (file) => takeProviderDescription(file, previous))}
          onPlanPush={issues && doc.source?.links?.[selectedTask.id] ? () => issues!.planTask(selectedTask!.id) : undefined}
          onPush={issues ? (change) => issues!.sendTask(change) : undefined}
        />
      {/key}
    {/if}
  </div>
</div>

<ConfirmDialog
  open={confirmingConversion}
  title={t('board.convert.title')}
  description={t('board.convert.hint', {
    folder: fileName.slice(0, -'.md'.length),
    backup: `${fileName}.bak`,
    count: doc.tasks.length,
  })}
  confirmText={t('board.convert.confirm')}
  cancelText={t('common.cancel')}
  onConfirm={convert}
  onCancel={() => (confirmingConversion = false)}
/>

<style>
  .board-readonly {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-muted);
  }

  .board-convert {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    padding: 6px 16px;
    font-size: 12px;
    color: var(--text-secondary);
    border-bottom: 1px solid var(--border-primary);
  }

  .board-convert button {
    padding: 4px 10px;
    font-size: 12px;
    border: 1px solid var(--accent);
    border-radius: 6px;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
  }

  .board-problem {
    margin: 0;
    padding: 6px 16px;
    font-size: 12px;
    color: var(--warning, #d97706);
    border-bottom: 1px solid var(--border-primary);
    overflow-wrap: anywhere;
    user-select: text;
  }

  .board-editor {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--bg-primary);
    color: var(--text-primary);
  }

  .board-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--border-primary);
    background: var(--bg-secondary);
  }

  .view-switcher {
    display: inline-flex;
    gap: 4px;
    background: var(--bg-primary);
    padding: 3px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
  }

  .view-switcher button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    font-size: 12px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    border-radius: 4px;
    cursor: pointer;
  }

  .view-switcher button:hover {
    color: var(--text-primary);
  }

  .view-switcher button.active {
    background: var(--accent);
    color: white;
  }

  .board-group {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .board-group select,
  .board-search {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 999px;
    color: var(--text-secondary);
  }

  .board-search:focus-within {
    border-color: var(--accent);
  }

  .board-search input {
    width: 160px;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 12px;
  }

  .column-picker {
    position: relative;
    font-size: 12px;
  }

  .column-picker summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .column-list {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 170px;
    padding: 8px 10px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-primary);
    backdrop-filter: blur(12px);
  }

  .column-list label {
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }

  .quick-filters {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
    margin-inline: auto;
  }

  .quick-filter {
    padding: 4px 10px;
    font-size: 12px;
    border: 1px solid var(--border-primary);
    border-radius: 999px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .quick-filter:hover {
    color: var(--text-primary);
    border-color: var(--border-secondary);
  }

  .quick-filter.active,
  .quick-filter-select.active {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    border-color: var(--accent);
    color: var(--text-primary);
  }

  .type-filter {
    position: relative;
  }

  .type-filter summary {
    list-style: none;
    cursor: pointer;
  }

  .type-list {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 150px;
    padding: 8px;
    border: 1px solid var(--border-primary);
    border-radius: 8px;
    background: var(--bg-secondary);
    box-shadow: 0 6px 20px rgb(0 0 0 / 18%);
    font-size: 12px;
  }

  .type-list label {
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }

  .type-clear {
    margin-top: 4px;
    background: transparent;
    border: none;
    color: var(--text-muted);
    cursor: pointer;
    text-align: left;
    padding: 0;
  }

  .quick-filter-select {
    padding: 4px 10px;
    font-size: 12px;
    border: 1px solid var(--border-primary);
    border-radius: 999px;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
    max-width: 160px;
  }

  .quick-filter-select:hover {
    color: var(--text-primary);
    border-color: var(--border-secondary);
  }

  .board-body {
    flex: 1;
    display: flex;
    min-height: 0;
  }

  .board-raw {
    height: 100%;
    overflow: hidden;
  }

  .board-main {
    flex: 1;
    min-width: 0;
    height: 100%;
  }
</style>
