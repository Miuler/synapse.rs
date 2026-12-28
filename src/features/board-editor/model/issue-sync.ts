// Sincronización de un tablero con un gestor de issues en dos acciones separadas: «Traer» y «Enviar».
// El tablero guarda, por tarea vinculada, lo último que ambos lados tenían en común (`links`): así se
// distingue qué cambió aquí y qué cambió allí, y no se repiten envíos. De qué proveedor son las
// tareas solo se sabe por lo que él declara.
import { fingerprint, version } from './activity';
import type { BoardDocument, BoardTask } from './board.svelte';

import { formatDeps, isAzureDep, mergePredecessors, parseDeps, type Dep } from './deps';

export interface IssueLink {
  /** Identificador en el proveedor. */
  id: string;
  /** Título y estado remotos de la última sincronización. */
  title: string;
  state: string;
  /** Columna en la que quedó la tarea en esa sincronización. */
  column: string;
  /** Fechas (`timestamp`) de los comentarios ya enviados. */
  sent?: string[];
  /** Ya no la devuelve la consulta del tablero: sigue en él, marcada. */
  outside?: boolean;
  /** Versión de la que se guardó la descripción y la actividad (formato de carpeta). */
  rev?: string;
  /** Cuándo cambió en el proveedor, según la última vez que se trajo (formato de carpeta). */
  updated?: string;
  /** Huella de la última descripción que ambos lados tenían. */
  description?: string;
  /** El tipo que había antes de cambiarlo aquí (formato de carpeta). */
  type?: string;
  /** Predecesoras que el proveedor tenía en la última sincronización, como ids locales. */
  predecessors?: string[];
  /** Como `type`, para el asignado; vacío, no tenía. */
  assignee?: string;
  /** Como `type`, para las fechas de inicio y de vencimiento. */
  start?: string;
  dueDate?: string;
  /** Avance que tenía el proveedor en la última sincronización (con `progress_from`). */
  progress?: number;
  /** Etiquetas que tenía el proveedor en la última sincronización. */
  tags?: string[];
}

export type Criterion = 'type' | 'state' | 'assignee' | 'iteration' | 'area' | 'tag';
/** Dentro de un criterio basta un valor; entre criterios se exigen todos. */
export type IssueFilter = Partial<Record<Criterion, string[]>>;

/** De dónde vienen las tareas de un tablero. */
export interface IssueSource {
  provider: string;
  /** Id de la conexión; vacío, la que cubra el ámbito. */
  connection: string;
  /** Proyecto o repositorio, en la forma que entienda el proveedor. */
  scope: string;
  /** Consulta propia; vacía, la que el proveedor usa por defecto. */
  query?: string;
  /** Criterios elegidos. */
  filter?: IssueFilter;
  /** La consulta que salió de ellos: si `query` ya no es esta, se editó a mano y manda ella. */
  filter_query?: string;
  /** Tipo de las tareas que se crean. */
  issue_type?: string;
  /** A quién se asignan las que se crean; vacío, a nadie. */
  assignee?: string;
  /** Etiquetas con las que nacen las tareas. */
  new_tags?: string[];
  /** Iteración (sprint) en la que nacen; `@current`, la que esté en curso al crearlas. */
  new_iteration?: string;
  /** Estados de cada columna: el primero es el que se envía, todos valen al traer. */
  states?: Record<string, string[]>;
  /**
   * De dónde sale el avance en el proveedor. `remaining_percent`: «Remaining Work» guarda el
   * porcentaje que falta (avance = 100 − Remaining Work), como en procesos que lo rotulan
   * «Task % Remaining». Sin decirlo, el avance es solo del tablero.
   */
  progress_from?: 'remaining_percent';
  links?: Record<string, IssueLink>;
  /** Cuándo se trajeron las tareas por última vez (formato de carpeta, UTC). */
  synced_at?: string;
  /** Lo leído del archivo, para devolverle lo que no se interpreta. */
  original?: Record<string, unknown>;
}

/** La parte del modelo común que el tablero usa. */
export interface Issue {
  id: string;
  type: string;
  title: string;
  /** `category` es la que declara el proveedor para ese estado. */
  state: { name: string; category?: 'todo' | 'doing' | 'done' | 'cancelled' };
  /** Versión leída: una escritura solo se admite sobre ella. */
  revision: string | null;
  assignee?: { name: string; id: string } | null;
  key?: string;
  url?: string | null;
  labels?: string[];
  /** Markdown. */
  description?: string | null;
  updated_at?: string | null;
  priority?: string | null;
  severity?: string | null;
  iteration?: string | null;
  area?: string | null;
  parent?: string | null;
  /** Predecesoras de fin a inicio sin retraso, como referencias (`AB#12`); solo las trae Azure DevOps. */
  predecessors?: string[];
  estimate?: string | null;
  due_date?: string | null;
  start_date?: string | null;
  created_at?: string | null;
  created_by?: { name: string; id: string } | null;
  changed_by?: { name: string; id: string } | null;
  reason?: string | null;
  acceptance_criteria?: string | null;
  /** Lo que no cabe en el modelo común. */
  extra?: Record<string, string>;
}

/** Lo que un proveedor declara de sí mismo. */
export interface IssueProvider {
  id: string;
  name: string;
  query_language: string;
  default_query: string;
  default_issue_type: string;
  default_states: Record<string, string[]>;
  /** Prefijo del identificador de las tareas que se traen (`prefijo-id`). */
  task_prefix: string;
  scope_example: string;
  filter_criteria?: Criterion[];
  capabilities?: { state_change: 'field' | 'open_closed' | 'transition' };
}

function statesOf(source: IssueSource, provider: IssueProvider, column: string): string[] {
  return source.states?.[column] ?? provider.default_states[column] ?? [];
}

/**
 * La columna de un estado remoto: la que lo tenga configurado en el tablero; si no, la de la categoría
 * que declara el proveedor; y, como respaldo, la que lo tenga entre sus nombres habituales.
 */
export function columnOf(doc: BoardDocument, provider: IssueProvider, state: Issue['state']): string | undefined {
  const wanted = state.name.toLowerCase();
  const listing = (states: (column: string) => string[] | undefined) =>
    doc.columns.find((c) => states(c.id)?.some((s) => s.toLowerCase() === wanted))?.id;
  return (
    listing((column) => doc.source!.states?.[column]) ??
    doc.columns.find((c) => c.id === state.category)?.id ??
    listing((column) => statesOf(doc.source!, provider, column))
  );
}

const NATIVE_STATES = ['open', 'closed'];

/** Las etiquetas que hacen de columna donde el proveedor solo sabe de abierta o cerrada (GitHub). */
function stateLabels(doc: BoardDocument, provider: IssueProvider): string[] {
  if (provider.capabilities?.state_change !== 'open_closed') return [];
  return doc.columns
    .flatMap((c) => statesOf(doc.source!, provider, c.id))
    .filter((name) => !NATIVE_STATES.includes(name.toLowerCase()));
}

/** La tarea tal como la entiende el tablero: la etiqueta de columna es su estado, no una etiqueta más. */
export function asColumnState(doc: BoardDocument, provider: IssueProvider, item: Issue): Issue {
  const names = stateLabels(doc, provider).map((n) => n.toLowerCase());
  if (names.length === 0) return item;
  const isState = (label: string) => names.includes(label.toLowerCase());
  const label = item.labels?.find(isState);
  const labels = (item.labels ?? []).filter((l) => !isState(l));
  if (!label || item.state.name !== 'open') return { ...item, labels };
  const column = columnOf(doc, provider, { name: label, category: '' as Issue['state']['category'] });
  return { ...item, labels, state: { name: label, category: (column ?? 'todo') as Issue['state']['category'] } };
}

/** Donde el estado es abierta o cerrada, la columna viaja como etiqueta junto a las demás. */
function withStateLabel(doc: BoardDocument, provider: IssueProvider, fields: IssueFields, state: string, labels: string[]): IssueFields {
  if (!stateLabels(doc, provider).length) return fields;
  const native = NATIVE_STATES.includes(state.toLowerCase());
  return { ...fields, state: native ? state : 'open', tags: [...labels, ...(native ? [] : [state])] };
}

const REMOTE_OPTIONAL = [
  'type',
  'assignee',
  'assigneeAvatar',
  'key',
  'url',
  'tags',
  'priority',
  'severity',
  'iteration',
  'area',
  'parent',
  'estimate',
  'dueDate',
  'reason',
  'createdBy',
  'createdAt',
  'changedBy',
  'originalEstimate',
  'remainingWork',
  'completedWork',
  'boardColumn',
  'boardLane',
  'stateChangedAt',
  'activatedAt',
  'resolvedAt',
  'closedAt',
] as const;

/** Lo que de una tarea solo dice el proveedor. */
function remoteFields(item: Issue): Partial<BoardTask> {
  const fields: Partial<BoardTask> = {
    type: item.type || undefined,
    assignee: item.assignee?.name,
    assigneeAvatar: item.extra?.assignee_avatar,
    key: item.key,
    url: item.url ?? undefined,
    tags: item.labels?.length ? item.labels : undefined,
    priority: item.priority ?? undefined,
    severity: item.severity ?? undefined,
    iteration: item.iteration ?? undefined,
    area: item.area ?? undefined,
    parent: item.parent ?? undefined,
    estimate: item.estimate ?? undefined,
    dueDate: item.due_date ?? undefined,
    reason: item.reason ?? undefined,
    createdBy: item.created_by?.name,
    createdAt: item.created_at ?? undefined,
    changedBy: item.changed_by?.name,
    originalEstimate: item.extra?.original_estimate,
    remainingWork: item.extra?.remaining_work,
    completedWork: item.extra?.completed_work,
    boardColumn: item.extra?.board_column,
    boardLane: item.extra?.board_lane,
    stateChangedAt: item.extra?.state_changed_at,
    activatedAt: item.extra?.activated_at,
    resolvedAt: item.extra?.resolved_at,
    closedAt: item.extra?.closed_at,
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

/** El avance de una tarea según el proveedor, si el tablero lo toma de allí y la tarea lo tiene. */
export function remoteProgress(source: IssueSource, item: Issue): number | undefined {
  if (source.progress_from !== 'remaining_percent') return undefined;
  const remaining = Number.parseFloat(item.extra?.remaining_work ?? '');
  if (!Number.isFinite(remaining)) return undefined;
  return Math.min(100, Math.max(0, Math.round(100 - remaining)));
}

/** «Remaining Work» que corresponde a un avance, si el tablero lo toma de allí. */
export function remainingFor(source: IssueSource | undefined, progress: number): string | undefined {
  return source?.progress_from === 'remaining_percent' ? String(100 - progress) : undefined;
}

/** El filtro por criterios sigue valiendo mientras su consulta no se haya editado a mano. */
export function usesFilter(source: IssueSource): source is IssueSource & { filter: IssueFilter } {
  return !!source.filter && !!source.query && source.query.trim() === source.filter_query?.trim();
}

/** Un título tal como queda en una celda de la tabla. */
const cellText = (title: string) => title.replace(/\s*[\r\n]+\s*/g, ' ').trim();

export interface PullResult {
  doc: BoardDocument;
  added: number;
  updated: number;
  /** Tareas con cambios distintos en los dos lados: se conserva lo local. */
  conflicts: string[];
  /** Las que cambiaron de título o columna. */
  changed: string[];
  /** Tareas que el proveedor ya no devuelve: se desvinculan, la fila se queda. */
  missing: string[];
  /** Tareas vinculadas que la consulta ya no devuelve. */
  outside: string[];
}

/**
 * Aplica al tablero lo traído del proveedor. `items` son las tareas de la consulta y las ya
 * vinculadas; `requested`, los ids por los que se preguntó (un vínculo creado mientras tanto no se toca).
 */
export function applyPull(
  doc: BoardDocument,
  provider: IssueProvider,
  items: Issue[],
  requested: string[],
  today: string,
  /** Lo que devolvió la consulta; sin saberlo, ninguna se marca. */
  matched?: string[],
): PullResult {
  const source = doc.source!;
  items = items.map((item) => asColumnState(doc, provider, item));
  const byId = new Map(items.map((item) => [item.id, item]));
  const links: Record<string, IssueLink> = {};
  const conflicts: string[] = [];
  const missing: string[] = [];
  const outside: string[] = [];
  const changed: string[] = [];

  const tasks = doc.tasks.map((task) => {
    const link = source.links?.[task.id];
    if (!link) return task;
    const item = byId.get(link.id);
    if (!item) {
      if (requested.includes(link.id)) missing.push(link.id);
      else links[task.id] = link;
      return task;
    }
    const remote = remoteFields(item);
    const next: BoardTask = { ...task, ...remote };
    // Las dependencias del proveedor se mezclan con las de aquí: lo que quitó sale, lo que añadió entra
    const remotePredecessors = localPredecessors(item.predecessors, source);
    if (item.predecessors) next.dependsOn = formatDeps(mergePredecessors(parseDeps(task.dependsOn), link.predecessors ?? [], remotePredecessors));
    // Lo que el proveedor ya no tiene deja de figurar aquí
    for (const key of REMOTE_OPTIONAL) {
      if (remote[key] === undefined) delete next[key];
    }
    // Con fecha propia en el proveedor se usa esa; sin ella, se anota que la de aquí es de relleno
    if (item.start_date) delete next.autoStart;
    else if (link.start === undefined) next.autoStart = task.autoStart ?? task.start;
    const base: IssueLink = { ...link };
    if (item.predecessors) base.predecessors = remotePredecessors;
    let conflict = false;

    // Lo cambiado aquí, que tiene su valor anterior en el vínculo, no se pisa
    // La fecha de inicio del proveedor manda; sin ella, se queda la de aquí
    if (item.start_date) next.start = item.start_date;
    for (const field of ['type', 'assignee', 'dueDate', 'start'] as const) {
      if (link[field] === undefined) continue;
      const [local, remote] = [task[field] ?? '', (field === 'start' ? item.start_date : next[field]) ?? ''];
      if (local === remote || local === link[field]) {
        delete base[field];
        continue;
      }
      if (field === 'start') next.start = task.start;
      else if (task[field] === undefined) delete next[field];
      else next[field] = task[field];
      if (field === 'assignee') delete next.assigneeAvatar;
      if (remote !== link[field]) conflict = true;
    }

    // Las etiquetas quitadas o añadidas aquí no vuelven al traer: se envían con «Enviar»
    const [localTags, remoteTags] = [task.tags ?? [], item.labels ?? []];
    if (sameSet(localTags, remoteTags) || (link.tags !== undefined && sameSet(localTags, link.tags))) {
      base.tags = remoteTags;
    } else {
      if (task.tags?.length) next.tags = task.tags;
      else delete next.tags;
      if (link.tags === undefined || !sameSet(remoteTags, link.tags)) conflict = true;
    }

    // El avance, como los demás: lo cambiado aquí desde la última vez no se pisa
    const progress = remoteProgress(source, item);
    if (progress === undefined) delete base.progress;
    else if (task.progress === progress || task.progress === link.progress || (link.progress === undefined && task.progress === 0)) {
      next.progress = base.progress = progress;
    } else if (progress !== link.progress) conflict = true;
    // El remanente que se ve sigue al avance que queda aquí, aunque aún no se haya enviado
    const kept = next.progress ?? task.progress;
    if (progress !== undefined || kept > 0) {
      const remaining = remainingFor(source, kept);
      if (remaining !== undefined) next.remainingWork = remaining;
    }

    const title = cellText(item.title);
    if (task.title === title) base.title = title;
    else if (title !== link.title) {
      if (task.title === link.title) next.title = base.title = title;
      else conflict = true;
    }

    const column = columnOf(doc, provider, item.state);
    if (item.state.name !== link.state) {
      if (column === task.status) {
        base.state = item.state.name;
        base.column = column;
      } else if (task.status === link.column) {
        // Un estado sin columna deja la tarjeta donde está
        next.status = base.column = column ?? task.status;
        base.state = item.state.name;
      } else conflict = true;
    } else if (column && column !== task.status && task.status === link.column) {
      // El estado no cambió, pero ahora se sabe su columna y aquí nadie movió la tarjeta
      next.status = base.column = column;
    }

    if (matched) {
      // Las consultas dejan fuera lo terminado: su columna ya dice por qué no vino
      const closed = item.state.category === 'done' || item.state.category === 'cancelled';
      if (closed || matched.includes(link.id)) delete base.outside;
      else {
        base.outside = true;
        outside.push(task.id);
      }
    }
    if (conflict) conflicts.push(task.id);
    if (next.title !== task.title || next.status !== task.status) changed.push(task.id);
    links[task.id] = base;
    return next;
  });

  const linked = new Set(Object.values(links).map((l) => l.id));
  const used = new Set(tasks.map((t) => t.id));
  let added = 0;
  for (const item of items) {
    if (linked.has(item.id) || missing.includes(item.id)) continue;
    let id = provider.task_prefix ? `${provider.task_prefix}-${item.id}` : item.id;
    while (used.has(id)) id += '_';
    used.add(id);
    const title = cellText(item.title);
    const status = columnOf(doc, provider, item.state) ?? doc.columns[0]?.id ?? 'todo';
    const progress = remoteProgress(source, item);
    tasks.push({
      id,
      title,
      status,
      start: item.start_date || today,
      ...(!item.start_date && { autoStart: today }),
      duration: 1,
      dependsOn: '-',
      progress: progress ?? 0,
      comments: [],
      ...remoteFields(item),
    });
    links[id] = {
      id: item.id,
      title,
      state: item.state.name,
      column: status,
      tags: item.labels ?? [],
      ...(progress !== undefined && { progress }),
    };
    added++;
  }

  return { doc: { ...doc, tasks, source: { ...source, links } }, added, updated: changed.length, changed, conflicts, missing, outside };
}

/** Lo que «Enviar» cambiaría en una tarea ya vinculada. */
export interface PushChange {
  taskId: string;
  item: Issue;
  title?: string;
  state?: string;
  type?: string;
  /** Vacío, quitar la asignación. */
  assignee?: string;
  startDate?: string;
  /** Vacío, quitar la fecha. */
  dueDate?: string;
  /** Avance de aquí que se envía (con `progress_from`). */
  progress?: number;
  /** Todas las etiquetas que deben quedar en el proveedor; solo si cambiaron aquí. */
  tags?: string[];
  /** Predecesoras que deben quedar en el proveedor (referencias `AB#n`); solo si cambian. */
  predecessors?: string[];
  /** `lossy`: al reescribirla se pierde formato del proveedor, así que solo se envía si se marca. */
  description?: { text: string; lossy: boolean };
  /** Comentarios del proveedor editados aquí; solo se envían si se marca. */
  edits?: { remote: string; timestamp: string; text: string }[];
  /** La tarea cambió en el proveedor desde el último «Traer». */
  stale?: boolean;
  /** Columna de la tarea al preparar el envío: la que pide ese estado. */
  column: string;
  comments: { timestamp: string; text: string }[];
  /** El mismo campo cambió también en el proveedor: solo se envía si se marca. */
  conflict: boolean;
}

/** Campo de `issues.fields`, o un comentario de otra persona. */
export type UnsupportedField = 'startDate' | 'dueDate' | 'type' | 'assignee' | 'description' | 'comment' | 'progress' | 'tags' | 'foreignComment';

export interface PushPlan {
  changes: PushChange[];
  /** Tareas sin vínculo: se crean solo las que se marquen. */
  unlinked: BoardTask[];
  /** Vinculadas a una tarea que ya no se encuentra. */
  missing: { taskId: string; id: string }[];
  /** Cambiaron de columna a una que no tiene estado en el proveedor. */
  unmapped: string[];
  /** Cambios que el proveedor no admite: no se envían. */
  unsupported: { taskId: string; field: UnsupportedField }[];
}

/** Si un cambio lleva algo que enviar. */
export const hasChanges = (c: PushChange) =>
  [c.title, c.state, c.type, c.assignee, c.startDate, c.dueDate, c.progress, c.tags, c.description].some((v) => v !== undefined) ||
  c.comments.length > 0 ||
  !!c.edits?.length;

/** Lo que de cada tarea no está en el documento y lo que el proveedor admite cambiar. */
export interface PushContext {
  /** Descripción de cada tarea (formato de carpeta). */
  descriptions?: Record<string, string>;
  /** Sin decirlo, todo. */
  editable?: string[];
}

/** Referencia de una tarea enlazada: `AB#12` en Azure DevOps, `GH#12` en GitHub. */
const refOf = (source: IssueSource, link: IssueLink) => `${source.provider === 'github' ? 'GH' : 'AB'}#${link.id}`;
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Las predecesoras del proveedor como ids locales: solo las de tareas enlazadas de este tablero. */
function localPredecessors(refs: readonly string[] | undefined, source: IssueSource): string[] {
  const links = Object.entries(source.links ?? {});
  return (refs ?? []).flatMap((ref) => links.filter(([, link]) => refOf(source, link) === ref).map(([id]) => id));
}

/** Las dependencias de fin a inicio sin retraso de una tarea cuya tarea enlazada está en el tablero. */
function linkedPredecessors(task: BoardTask, source: IssueSource): string[] {
  return parseDeps(task.dependsOn).filter((dep: Dep) => isAzureDep(dep) && source.links?.[dep.id]).map((dep) => dep.id);
}

export function buildPushPlan(
  doc: BoardDocument,
  provider: IssueProvider,
  items: Issue[],
  { descriptions = {}, editable }: PushContext = {},
): PushPlan {
  const source = doc.source!;
  const byId = new Map(items.map((item) => [item.id, asColumnState(doc, provider, item)]));
  const plan: PushPlan = { changes: [], unlinked: [], missing: [], unmapped: [], unsupported: [] };

  for (const task of doc.tasks) {
    const link = source.links?.[task.id];
    if (!link) {
      plan.unlinked.push(task);
      continue;
    }
    const item = byId.get(link.id);
    if (!item) {
      plan.missing.push({ taskId: task.id, id: link.id });
      continue;
    }
    const change: PushChange = {
      taskId: task.id,
      item,
      column: task.status,
      // Lo que ya está en el proveedor tiene su id
      comments: task.comments.filter((c) => !c.remote && !link.sent?.includes(c.timestamp)),
      conflict: false,
    };

    const title = cellText(item.title);
    if (task.title !== link.title && task.title !== title) {
      change.title = task.title;
      change.conflict ||= title !== link.title;
    }

    if (task.status !== link.column) {
      const states = statesOf(source, provider, task.status);
      if (states.length === 0) plan.unmapped.push(task.id);
      // Si su estado remoto ya es de esta columna, no hay nada que cambiar
      else if (columnOf(doc, provider, item.state) !== task.status) {
        change.state = states[0];
        change.conflict ||= item.state.name !== link.state;
      }
    }

    /** Si el proveedor admite cambiar `field`; si no, queda anotado. */
    const can = (field: UnsupportedField) => {
      if (!editable || editable.includes(field)) return true;
      plan.unsupported.push({ taskId: task.id, field });
      return false;
    };
    // El tipo y el asignado cambiados aquí tienen su valor anterior en el vínculo
    if (link.type !== undefined && task.type && task.type !== link.type && task.type !== item.type && can('type')) {
      change.type = task.type;
      change.conflict ||= item.type !== link.type;
    }
    if (link.assignee !== undefined) {
      const [local, remote] = [task.assignee ?? '', item.assignee?.name ?? ''];
      if (local !== link.assignee && local !== remote && can('assignee')) {
        change.assignee = local;
        change.conflict ||= remote !== link.assignee;
      }
    }
    for (const [field, previous, remote, local] of [
      ['startDate', link.start, item.start_date ?? '', task.start],
      ['dueDate', link.dueDate, item.due_date ?? '', task.dueDate ?? ''],
    ] as const) {
      if (previous === undefined || local === previous || local === remote || !can(field)) continue;
      change[field] = local;
      change.conflict ||= remote !== previous;
    }
    {
      const [local, remote, previous] = [task.tags ?? [], item.labels ?? [], link.tags];
      // Sin las de la última vez no se sabe quién cambió: se envía, pero para revisarlo
      if (!sameSet(local, remote) && (previous === undefined || !sameSet(local, previous)) && can('tags')) {
        change.tags = local;
        change.conflict ||= previous === undefined || !sameSet(remote, previous);
      }
    }
    if (source.progress_from) {
      const [local, remote, previous] = [task.progress, remoteProgress(source, item), link.progress];
      // Sin valor anterior (nunca se trajo uno), se envía si aquí hay avance o allí otro distinto
      const changed =
        local !== remote && (previous === undefined ? local > 0 || remote !== undefined : local !== previous);
      if (changed && can('progress')) {
        change.progress = local;
        change.conflict ||= remote !== previous;
      }
    }
    // Las dependencias de fin a inicio sin retraso van al proveedor como predecesoras; las que el tablero no conoce se conservan
    if (editable?.includes('dependsOn')) {
      const current = item.predecessors ?? [];
      const linkedRefs = new Set(Object.values(source.links ?? {}).map((link) => refOf(source, link)));
      const wanted = [
        ...new Set([...linkedPredecessors(task, source).map((id) => refOf(source, source.links![id])), ...current.filter((ref) => !linkedRefs.has(ref))]),
      ];
      if (!sameSet(wanted, current)) {
        change.predecessors = wanted;
        change.conflict ||= !sameSet(localPredecessors(current, source), link.predecessors ?? []);
      }
    }
    const description = descriptions[task.id];
    if (link.description !== undefined && description !== undefined) {
      const [local, remote] = [fingerprint(description), fingerprint(item.description ?? '')];
      if (local !== link.description && local !== remote && can('description')) {
        change.description = { text: description, lossy: item.extra?.description_lossy === 'true' };
        change.conflict ||= remote !== link.description;
      }
    }
    // Solo se reescribe lo que salió de aquí: lo demás puede ser de otra persona
    const edited = task.comments.filter((c) => c.remote && c.edited);
    const edits = edited.flatMap((c) =>
      link.sent?.includes(c.timestamp) ? [{ remote: c.remote!, timestamp: c.timestamp, text: c.text }] : [],
    );
    if (edits.length < edited.length) plan.unsupported.push({ taskId: task.id, field: 'foreignComment' });
    if (edits.length && can('comment')) {
      change.edits = edits;
      if (link.rev && link.rev !== version(item)) change.stale = true;
    }

    if (hasChanges(change)) plan.changes.push(change);
  }
  return plan;
}

/**
 * Lo que de un plan puede enviarse solo, de las tareas `ids`. Lo que pisaría algo del proveedor (un
 * conflicto, o formato que se puede perder en la descripción o en un comentario editado) queda en `held`:
 * no se envía nada de esa tarea hasta que se revise.
 */
export function autoChanges(plan: PushPlan, ids: string[]): { send: PushChange[]; held: string[] } {
  const send: PushChange[] = [];
  const held: string[] = [];
  for (const change of plan.changes) {
    if (!ids.includes(change.taskId)) continue;
    if (change.conflict || change.description?.lossy || change.edits?.length) held.push(change.taskId);
    else send.push(change);
  }
  return { send, held };
}

/** Lo pendiente de una sola tarea, para revisarlo y enviarlo desde su detalle. */
export interface TaskPushPlan {
  /** `null`: nada que enviar. */
  change: PushChange | null;
  /** Avisos de esa tarea: lo que el proveedor no admite, o que ya no existe allí. */
  notes: string[];
  /** Nombre del proveedor. */
  provider: string;
  /** El avance que tiene ahora en el proveedor, como texto. */
  remoteProgress: string;
}

/** Los campos de una tarea existente que se pueden escribir. */
export interface IssueFields {
  title?: string;
  state?: string;
  type?: string;
  assignee?: string;
  start_date?: string;
  predecessors?: string[];
  due_date?: string;
  /** Markdown. */
  description?: string;
  /** Azure DevOps: `Microsoft.VSTS.Scheduling.RemainingWork`. */
  remaining_work?: number;
  /** Todas las que deben quedar; vacío, ninguna. */
  tags?: string[];
}

/** Escrituras en el proveedor. */
export interface IssueWriter {
  update(id: string, revision: string | null, changes: IssueFields): Promise<Issue>;
  create(type: string, title: string, extra?: { assignee?: string; description?: string; tags?: string[]; iteration?: string }): Promise<Issue>;
  /** Devuelve el id del comentario creado, si el proveedor lo dice. */
  comment(id: string, text: string): Promise<string | null | void>;
  editComment(id: string, comment: string, text: string): Promise<unknown>;
}

/** Un comentario del tablero que ya quedó en el proveedor. */
export interface SentComment {
  timestamp: string;
  text: string;
  remote: string;
}
export interface PushResult {
  updated: number;
  created: number;
  /** Las tareas del tablero que se crearon en el proveedor. */
  createdIds: string[];
  comments: number;
  errors: { taskId: string; error: unknown }[];
}

/**
 * Envía los cambios elegidos y crea las tareas marcadas. `save` guarda cada vínculo en cuanto la
 * escritura se confirma, para que un fallo a medias no repita lo ya hecho.
 */
export async function runPush(
  provider: IssueProvider,
  writer: IssueWriter,
  read: () => BoardDocument,
  save: (taskId: string, link: IssueLink, comment?: SentComment, description?: { text: string; over: string }) => void,
  changes: PushChange[],
  create: string[],
  descriptions: Record<string, string> = {},
): Promise<PushResult> {
  const result: PushResult = { updated: 0, created: 0, createdIds: [], comments: 0, errors: [] };

  async function sendComments(taskId: string, link: IssueLink, comments: PushChange['comments']) {
    for (const c of comments) {
      const remote = await writer.comment(link.id, c.text);
      link.sent = [...(link.sent ?? []), c.timestamp];
      save(taskId, { ...link }, remote ? { timestamp: c.timestamp, text: c.text, remote } : undefined);
      result.comments++;
    }
  }

  for (const change of changes) {
    try {
      const current = read().source?.links?.[change.taskId];
      if (!current) continue;
      const link = { ...current };
      const fields: IssueFields = Object.fromEntries(
        Object.entries({
          title: change.title,
          state: change.state,
          type: change.type,
          assignee: change.assignee,
          start_date: change.startDate,
          due_date: change.dueDate,
          predecessors: change.predecessors,
          description: change.description?.text,
          remaining_work: change.progress === undefined ? undefined : 100 - change.progress,
          tags: change.tags,
        }).filter(([, value]) => value !== undefined),
      );
      if (Object.keys(fields).length) {
        const doc = read();
        const sent =
          change.state !== undefined || change.tags !== undefined
            ? withStateLabel(doc, provider, fields, change.state ?? change.item.state.name, change.tags ?? change.item.labels ?? [])
            : fields;
        const item = asColumnState(doc, provider, await writer.update(change.item.id, change.item.revision, sent));
        if (change.title !== undefined) link.title = cellText(item.title);
        if (change.predecessors !== undefined) link.predecessors = localPredecessors(item.predecessors, read().source!);
        if (change.state !== undefined) {
          link.state = item.state.name;
          link.column = change.column;
        }
        // Ya coinciden: no queda nada pendiente de ellos
        if (change.type !== undefined) delete link.type;
        if (change.assignee !== undefined) delete link.assignee;
        if (change.startDate !== undefined) delete link.start;
        if (change.dueDate !== undefined) delete link.dueDate;
        if (change.progress !== undefined) link.progress = remoteProgress(read().source!, item) ?? change.progress;
        if (change.tags !== undefined) link.tags = item.labels ?? change.tags;
        // Aquí queda como la guardó el proveedor: si no, parecería cambiada otra vez
        let kept: { text: string; over: string } | undefined;
        if (change.description) {
          const sent = change.description.text;
          kept = { text: item.description ?? sent, over: fingerprint(sent) };
          link.description = fingerprint(kept.text);
        }
        save(change.taskId, { ...link }, undefined, kept);
        result.updated++;
        // El proveedor respondió bien pero no dejó las etiquetas pedidas: que no pase por enviado
        if (change.tags !== undefined && !sameSet(change.tags, item.labels ?? [])) {
          result.errors.push({
            taskId: change.taskId,
            error: new Error(`tags not applied: sent «${change.tags.join(', ')}», kept «${(item.labels ?? []).join(', ')}»`),
          });
        }
      }
      await sendComments(change.taskId, link, change.comments);
      for (const edit of change.edits ?? []) {
        await writer.editComment(link.id, edit.remote, edit.text);
        save(change.taskId, { ...link }, edit);
        result.comments++;
      }
    } catch (error) {
      result.errors.push({ taskId: change.taskId, error });
    }
  }

  for (const taskId of create) {
    try {
      const doc = read();
      const task = doc.tasks.find((t) => t.id === taskId);
      if (!task || doc.source?.links?.[taskId]) continue;
      const description = descriptions[taskId] || undefined;
      const created = await writer.create(
        task.type || doc.source?.issue_type?.trim() || provider.default_issue_type,
        task.title,
        {
          assignee: task.assignee,
          description,
          // Lo que diga la tarea manda sobre lo configurado en el tablero
          tags: task.tags ?? doc.source?.new_tags,
          iteration: task.iteration ?? doc.source?.new_iteration,
        },
      );
      let item = asColumnState(doc, provider, created);
      // Nace en su estado inicial; la columna de la tarea se envía después
      const initial = columnOf(doc, provider, item.state) ?? doc.columns[0]?.id ?? 'todo';
      const link: IssueLink = {
        id: item.id,
        title: cellText(item.title),
        state: item.state.name,
        column: initial,
        tags: item.labels ?? [],
        ...(description && { description: fingerprint(description) }),
      };
      save(taskId, { ...link });
      result.created++;
      result.createdIds.push(taskId);
      const state = statesOf(doc.source!, provider, task.status)[0];
      const moves = !!state && task.status !== initial;
      // El avance de aquí también va, si el tablero lo toma del proveedor
      const progress = doc.source?.progress_from && task.progress > 0 ? task.progress : undefined;
      if (moves || progress !== undefined) {
        const fields: IssueFields = {
          ...(moves && { state }),
          ...(progress !== undefined && { remaining_work: 100 - progress }),
        };
        const sent = moves ? withStateLabel(doc, provider, fields, state, item.labels ?? []) : fields;
        item = asColumnState(doc, provider, await writer.update(item.id, item.revision, sent));
        if (moves) {
          link.state = item.state.name;
          link.column = task.status;
        }
        if (progress !== undefined) link.progress = remoteProgress(doc.source!, item) ?? progress;
        save(taskId, { ...link });
      }
      // Los traídos de una tarea de antes no son comentarios por enviar
      await sendComments(taskId, link, task.comments.filter((c) => !c.remote));
    } catch (error) {
      result.errors.push({ taskId, error });
    }
  }

  return result;
}
