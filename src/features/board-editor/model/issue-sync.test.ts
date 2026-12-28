import { describe, expect, it } from 'bun:test';
import { applyPull, autoChanges, buildPushPlan, runPush, usesFilter, type Issue, type IssueLink, type IssueProvider, type IssueWriter } from './issue-sync';
import { parseBoardMarkdown, type BoardDocument, type BoardTask } from './board.svelte';

const provider: IssueProvider = {
  id: 'prueba',
  name: 'Prueba',
  query_language: 'Q',
  default_query: 'todo',
  default_issue_type: 'Task',
  default_states: { todo: ['To Do'], doing: ['In Progress', 'Doing'], done: ['Done'] },
  task_prefix: 'ado',
  scope_example: '',
};

const item = (id: number, title: string, state: string, revision = 1): Issue => ({
  id: String(id),
  type: 'Task',
  title,
  state: { name: state },
  revision: String(revision),
});

const task = (id: string, title: string, status: string): BoardTask => ({
  id,
  title,
  status,
  start: '2026-01-01',
  duration: 1,
  dependsOn: '-',
  progress: 0,
  comments: [],
});

const board = (tasks: BoardTask[], links: Record<string, IssueLink> = {}): BoardDocument => ({
  ...parseBoardMarkdown(''),
  tasks,
  source: { provider: 'prueba', connection: 'prueba', scope: 'https://ejemplo.test/proyecto', links },
});

const link = (id: number, title: string, state: string, column: string): IssueLink => ({ id: String(id), title, state, column });

describe('Traer', () => {
  it('añade lo nuevo y no lo repite', () => {
    const first = applyPull(board([]), provider, [item(1, 'Uno', 'To Do'), item(2, 'Dos', 'Doing')], ['1', '2'], '2026-02-02');
    expect(first.added).toBe(2);
    expect(first.doc.tasks.map((t) => [t.id, t.status])).toEqual([
      ['ado-1', 'todo'],
      ['ado-2', 'doing'],
    ]);
    const again = applyPull(first.doc, provider, [item(1, 'Uno', 'To Do'), item(2, 'Dos', 'Doing')], ['1', '2'], '2026-02-03');
    expect([again.added, again.updated]).toEqual([0, 0]);
  });

  it('actualiza lo que solo cambió allí y respeta lo que solo cambió aquí', () => {
    const doc = board([task('t1', 'Viejo', 'todo'), task('t2', 'Mío', 'done')], {
      t1: link(1, 'Viejo', 'To Do', 'todo'),
      t2: link(2, 'Suyo', 'To Do', 'todo'),
    });
    const result = applyPull(doc, provider, [item(1, 'Nuevo', 'Done'), item(2, 'Suyo', 'To Do')], ['1', '2'], '2026-02-02');
    expect(result.doc.tasks.map((t) => [t.title, t.status])).toEqual([
      ['Nuevo', 'done'],
      ['Mío', 'done'],
    ]);
    expect(result.updated).toBe(1);
    expect(result.conflicts).toEqual([]);
    // Lo local sigue pendiente de enviar
    expect(result.doc.source!.links!.t2).toEqual({ ...link(2, 'Suyo', 'To Do', 'todo'), tags: [] });
  });

  it('si cambió en los dos lados, conserva lo local y avisa', () => {
    const doc = board([task('t1', 'Local', 'doing')], { t1: link(1, 'Base', 'To Do', 'todo') });
    const result = applyPull(doc, provider, [item(1, 'Remoto', 'Done')], ['1'], '2026-02-02');
    expect(result.doc.tasks[0]).toMatchObject({ title: 'Local', status: 'doing' });
    expect(result.conflicts).toEqual(['t1']);
    expect(result.doc.source!.links!.t1).toEqual({ ...link(1, 'Base', 'To Do', 'todo'), tags: [] });
  });

  it('pone cada estado en la columna de su categoría aunque su nombre no se conozca', () => {
    const waiting = (id: number): Issue => ({ ...item(id, 'A', 'En espera'), state: { name: 'En espera', category: 'doing' } });
    // t1 se trajo antes de saberlo y nadie la movió; t2 sí se movió aquí; la 3 es nueva
    const doc = board([task('t1', 'A', 'todo'), task('t2', 'A', 'done')], {
      t1: link(1, 'A', 'En espera', 'todo'),
      t2: link(2, 'A', 'En espera', 'todo'),
    });
    const result = applyPull(doc, provider, [waiting(1), waiting(2), waiting(3)], ['1', '2', '3'], '2026-02-02');
    expect(result.doc.tasks.map((t) => [t.id, t.status])).toEqual([
      ['t1', 'doing'],
      ['t2', 'done'],
      ['ado-3', 'doing'],
    ]);
    expect([result.updated, result.conflicts]).toEqual([1, []]);
    expect(result.doc.source!.links!.t1.column).toBe('doing');
    // Y moverla a la columna que ya le corresponde no pide cambiar nada
    const moved = { ...doc, tasks: [task('t2', 'A', 'doing')] };
    expect(buildPushPlan(moved, provider, [waiting(2)]).changes).toEqual([]);
  });

  it('los estados configurados en el tablero mandan sobre la categoría', () => {
    const doc = board([], {});
    doc.source!.states = { done: ['En espera'] };
    const waiting: Issue = { ...item(1, 'A', 'En espera'), state: { name: 'En espera', category: 'doing' } };
    expect(applyPull(doc, provider, [waiting], ['1'], '2026-02-02').doc.tasks[0].status).toBe('done');
  });

  it('marca lo que la consulta ya no devuelve y lo desmarca si vuelve', () => {
    const doc = board([task('t1', 'A', 'todo')], { t1: link(1, 'A', 'To Do', 'todo') });
    const items = [item(1, 'A', 'To Do'), item(2, 'B', 'To Do')];
    const out = applyPull(doc, provider, items, ['2', '1'], '2026-02-02', ['2']);
    expect(out.outside).toEqual(['t1']);
    expect(out.doc.source!.links!.t1.outside).toBe(true);
    expect(out.doc.source!.links!['ado-2'].outside).toBeUndefined();
    expect(out.doc.tasks).toHaveLength(2);
    const back = applyPull(out.doc, provider, items, ['1', '2'], '2026-02-03', ['1', '2']);
    expect(back.doc.source!.links!.t1.outside).toBeUndefined();
  });

  it('lo que se termina o se cancela pasa a su columna sin marcarse como fuera del filtro', () => {
    const closed = (id: number, name: string, category: 'done' | 'cancelled'): Issue => ({ ...item(id, 'A', name), state: { name, category } });
    const doc = board([task('t1', 'A', 'todo'), task('t2', 'A', 'todo')], {
      t1: link(1, 'A', 'To Do', 'todo'),
      t2: { ...link(2, 'A', 'Removed', 'todo'), outside: true },
    });
    const result = applyPull(doc, provider, [closed(1, 'Done', 'done'), closed(2, 'Removed', 'cancelled')], ['1', '2'], '2026-02-02', []);
    expect(result.doc.tasks.map((t) => t.status)).toEqual(['done', 'todo']);
    expect(result.outside).toEqual([]);
    expect(Object.values(result.doc.source!.links!).map((l) => l.outside)).toEqual([undefined, undefined]);
  });

  it('el filtro por criterios deja de mandar si la consulta se edita a mano', () => {
    const source = { ...board([]).source!, filter: { type: ['Bug'] }, query: 'Q', filter_query: 'Q' };
    expect(usesFilter(source)).toBe(true);
    expect(usesFilter({ ...source, query: 'otra' })).toBe(false);
    expect(usesFilter({ ...source, filter: undefined })).toBe(false);
  });

  it('desvincula lo que ya no existe sin borrar la tarea, y no toca vínculos que no se pidieron', () => {
    const doc = board([task('t1', 'A', 'todo'), task('t2', 'B', 'todo')], {
      t1: link(1, 'A', 'To Do', 'todo'),
      t2: link(2, 'B', 'To Do', 'todo'),
    });
    const result = applyPull(doc, provider, [], ['1'], '2026-02-02');
    expect(result.missing).toEqual(['1']);
    expect(result.doc.tasks).toHaveLength(2);
    expect(Object.keys(result.doc.source!.links!)).toEqual(['t2']);
  });
});

describe('Enviar', () => {
  it('solo propone lo que cambió aquí y los comentarios sin enviar', () => {
    const doc = board([task('t1', 'Igual', 'todo'), task('t2', 'Cambiado', 'done'), task('t3', 'Suelta', 'todo')], {
      t1: link(1, 'Igual', 'To Do', 'todo'),
      t2: link(2, 'Antes', 'To Do', 'todo'),
    });
    doc.tasks[1].comments = [{ timestamp: '2026-01-01T10:00:00', text: 'hola' }];
    const plan = buildPushPlan(doc, provider, [item(1, 'Cambiado allí', 'Done'), item(2, 'Antes', 'To Do')]);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ taskId: 't2', title: 'Cambiado', state: 'Done', conflict: false });
    expect(plan.changes[0].comments).toHaveLength(1);
    expect(plan.unlinked.map((t) => t.id)).toEqual(['t3']);
  });

  it('marca como conflicto lo que cambió en los dos lados', () => {
    const doc = board([task('t1', 'Local', 'todo')], { t1: link(1, 'Base', 'To Do', 'todo') });
    expect(buildPushPlan(doc, provider, [item(1, 'Remoto', 'To Do')]).changes[0].conflict).toBe(true);
  });

  function fake() {
    const calls: string[] = [];
    const writer: IssueWriter = {
      async update(id, revision, changes) {
        calls.push(`update ${id}@${revision} ${JSON.stringify(changes)}`);
        return item(Number(id), changes.title ?? 'Antes', changes.state ?? 'To Do', Number(revision) + 1);
      },
      async create(type, title) {
        calls.push(`create ${type} ${title}`);
        return item(99, title, 'To Do');
      },
      async comment(id, text) {
        if (text === 'falla') throw new Error('sin red');
        calls.push(`comment ${id} ${text}`);
      },
    };
    return { calls, writer };
  }

  it('no repite lo enviado aunque falle a medias, y solo crea lo marcado', async () => {
    let doc = board([task('t1', 'Antes', 'todo'), task('t2', 'Nueva', 'doing'), task('t3', 'Privada', 'todo')], {
      t1: link(1, 'Antes', 'To Do', 'todo'),
    });
    doc.tasks[0].comments = [
      { timestamp: 'a', text: 'bien' },
      { timestamp: 'b', text: 'falla' },
    ];
    const save = (taskId: string, saved: IssueLink) => {
      doc = { ...doc, source: { ...doc.source!, links: { ...doc.source!.links, [taskId]: saved } } };
    };
    const { calls, writer } = fake();
    const plan = buildPushPlan(doc, provider, [item(1, 'Antes', 'To Do')]);
    const result = await runPush(provider, writer, () => doc, save, plan.changes, ['t2']);

    expect(calls).toEqual(['comment 1 bien', 'create Task Nueva', 'update 99@1 {"state":"In Progress"}']);
    expect(result).toMatchObject({ created: 1, comments: 1 });
    expect(result.errors.map((e) => e.taskId)).toEqual(['t1']);
    expect(doc.source!.links!.t1.sent).toEqual(['a']);
    expect(doc.source!.links!.t2).toEqual({ ...link(99, 'Nueva', 'In Progress', 'doing'), tags: [] });
    expect(doc.source!.links!.t3).toBeUndefined();

    const next = buildPushPlan(doc, provider, [item(1, 'Antes', 'To Do'), item(99, 'Nueva', 'In Progress', 2)]);
    expect(next.changes.map((c) => [c.taskId, c.comments.map((x) => x.timestamp)])).toEqual([['t1', ['b']]]);
  });
});

describe('autoChanges', () => {
  const change = (taskId: string, extra = {}) => ({ taskId, comments: [], conflict: false, ...extra });
  const plan = {
    changes: [
      change('limpia'),
      change('choca', { conflict: true }),
      change('formato', { description: { text: 'x', lossy: true } }),
      change('comentario', { edits: [{ remote: '1', timestamp: 't', text: 'x' }] }),
      change('ajena'),
    ],
  } as unknown as Parameters<typeof autoChanges>[0];

  it('envía solo lo editado que no pisa nada y retiene el resto', () => {
    const { send, held } = autoChanges(plan, ['limpia', 'choca', 'formato', 'comentario']);
    expect(send.map((c) => c.taskId)).toEqual(['limpia']);
    expect(held).toEqual(['choca', 'formato', 'comentario']);
  });
});

describe('fechas', () => {
  const linked = (extra: Partial<BoardTask>, link: Partial<IssueLink>): BoardDocument => ({
    ...parseBoardMarkdown(''),
    columns: [{ id: 'todo', label: 'Por hacer', color: '' }],
    tasks: [{ id: 'a', title: 'T', status: 'todo', start: '2026-03-01', duration: 1, dependsOn: '-', progress: 0, comments: [], ...extra }],
    source: { provider: 'prueba', connection: '', scope: 's', links: { a: { id: '1', title: 'T', state: 'To Do', column: 'todo', ...link } } },
  });

  it('envía las cambiadas aquí', () => {
    const doc = linked({ dueDate: '2026-03-09' }, { start: '', dueDate: '' });
    const [change] = buildPushPlan(doc, provider, [item(1, 'T', 'To Do')]).changes;
    expect(change).toMatchObject({ startDate: '2026-03-01', dueDate: '2026-03-09', conflict: false });
  });

  it('traer no pisa la pendiente y toma la del proveedor en las demás', () => {
    const remote = { ...item(1, 'T', 'To Do'), start_date: '2026-02-02', due_date: '2026-02-20' };
    const doc = linked({ dueDate: '2026-03-09' }, { dueDate: '' });
    const pulled = applyPull(doc, provider, [remote], ['1'], '2026-03-01');
    expect(pulled.doc.tasks[0]).toMatchObject({ start: '2026-02-02', dueDate: '2026-03-09' });
    expect(pulled.conflicts).toEqual(['a']);
  });
});

describe('avance con «Remaining Work» como % restante', () => {
  const remote = (remaining?: number, revision = 1): Issue => ({
    ...item(1, 'T', 'To Do', revision),
    ...(remaining !== undefined && { extra: { remaining_work: String(remaining) } }),
  });
  const linked = (progress: number, link: Partial<IssueLink> = {}, on = true): BoardDocument => ({
    ...parseBoardMarkdown(''),
    columns: [{ id: 'todo', label: 'Por hacer', color: '' }],
    tasks: [{ id: 'a', title: 'T', status: 'todo', start: '2026-03-01', duration: 1, dependsOn: '-', progress, comments: [] }],
    source: {
      provider: 'prueba',
      connection: '',
      scope: 's',
      ...(on && { progress_from: 'remaining_percent' as const }),
      links: { a: { id: '1', title: 'T', state: 'To Do', column: 'todo', ...link } },
    },
  });

  it('traer pone 100 − Remaining Work y lo anota en el vínculo', () => {
    const pulled = applyPull(linked(0), provider, [remote(30)], ['1'], '2026-03-01');
    expect(pulled.doc.tasks[0].progress).toBe(70);
    expect(pulled.doc.source!.links!.a.progress).toBe(70);
    expect(pulled.conflicts).toEqual([]);
  });

  it('las nuevas nacen con el avance del proveedor', () => {
    const doc = { ...linked(0), tasks: [], source: { ...linked(0).source!, links: {} } };
    const pulled = applyPull(doc, provider, [remote(25)], ['1'], '2026-03-01');
    expect(pulled.doc.tasks[0].progress).toBe(75);
    expect(Object.values(pulled.doc.source!.links!)[0].progress).toBe(75);
  });

  it('apagado, no se trae ni se envía', () => {
    const pulled = applyPull(linked(40, {}, false), provider, [remote(30)], ['1'], '2026-03-01');
    expect(pulled.doc.tasks[0].progress).toBe(40);
    expect(buildPushPlan(linked(40, {}, false), provider, [remote(30)], { editable: ['progress'] }).changes).toEqual([]);
  });

  it('traer no pisa el avance cambiado aquí; si también cambió allí, avisa', () => {
    const kept = applyPull(linked(50, { progress: 70 }), provider, [remote(30)], ['1'], '2026-03-01');
    expect(kept.doc.tasks[0].progress).toBe(50);
    expect(kept.conflicts).toEqual([]);
    const both = applyPull(linked(50, { progress: 70 }), provider, [remote(10)], ['1'], '2026-03-01');
    expect(both.doc.tasks[0].progress).toBe(50);
    expect(both.conflicts).toEqual(['a']);
  });

  it('enviar manda 100 − avance a Remaining Work y deja el vínculo al día', async () => {
    let doc = linked(80, { progress: 70 });
    const plan = buildPushPlan(doc, provider, [remote(30)], { editable: ['progress'] });
    expect(plan.changes).toMatchObject([{ taskId: 'a', progress: 80, conflict: false }]);
    const calls: string[] = [];
    const writer = {
      async update(id: string, revision: string | null, changes: object) {
        calls.push(JSON.stringify(changes));
        return remote(20, Number(revision) + 1);
      },
    } as unknown as IssueWriter;
    const save = (taskId: string, saved: IssueLink) => {
      doc = { ...doc, source: { ...doc.source!, links: { ...doc.source!.links, [taskId]: saved } } };
    };
    await runPush(provider, writer, () => doc, save, plan.changes, []);
    expect(calls).toEqual(['{"remaining_work":20}']);
    expect(doc.source!.links!.a.progress).toBe(80);
    expect(buildPushPlan(doc, provider, [remote(20, 2)], { editable: ['progress'] }).changes).toEqual([]);
  });

  it('sin valor en el proveedor, solo se envía si aquí hay avance; sin poder escribirlo, se anota', () => {
    expect(buildPushPlan(linked(0), provider, [remote()], { editable: ['progress'] }).changes).toEqual([]);
    expect(buildPushPlan(linked(30), provider, [remote()], { editable: ['progress'] }).changes).toMatchObject([{ progress: 30, conflict: false }]);
    const plan = buildPushPlan(linked(30), provider, [remote()], { editable: [] });
    expect(plan.changes).toEqual([]);
    expect(plan.unsupported).toEqual([{ taskId: 'a', field: 'progress' }]);
  });

  it('si cambió en los dos lados, el envío queda como conflicto', () => {
    const [change] = buildPushPlan(linked(80, { progress: 70 }), provider, [remote(10)], { editable: ['progress'] }).changes;
    expect(change).toMatchObject({ progress: 80, conflict: true });
  });

  it('al traer, el remanente sigue al avance local pendiente de enviar', () => {
    const doc = {
      ...parseBoardMarkdown(''),
      columns: [{ id: 'todo', label: 'Por hacer', color: '' }],
      tasks: [{ id: 'a', title: 'T', status: 'todo', start: '2026-03-01', duration: 1, dependsOn: '-', progress: 65, comments: [] }],
      source: {
        provider: 'prueba', connection: '', scope: 's', progress_from: 'remaining_percent' as const,
        links: { a: { id: '1', title: 'T', state: 'To Do', column: 'todo', progress: 70 } },
      },
    } as BoardDocument;
    const pulled = applyPull(doc, provider, [{ ...item(1, 'T', 'To Do'), extra: { remaining_work: '30' } }], ['1'], '2026-03-01');
    expect(pulled.doc.tasks[0]).toMatchObject({ progress: 65, remainingWork: '35' });
  });
});

describe('etiquetas', () => {
  const remote = (labels: string[], revision = 1): Issue => ({ ...item(1, 'T', 'To Do', revision), labels });
  const linked = (tags: string[] | undefined, previous?: string[]): BoardDocument => ({
    ...parseBoardMarkdown(''),
    columns: [{ id: 'todo', label: 'Por hacer', color: '' }],
    tasks: [{ id: 'a', title: 'T', status: 'todo', start: '2026-03-01', duration: 1, dependsOn: '-', progress: 0, comments: [], ...(tags && { tags }) }],
    source: {
      provider: 'prueba',
      connection: '',
      scope: 's',
      links: { a: { id: '1', title: 'T', state: 'To Do', column: 'todo', ...(previous && { tags: previous }) } },
    },
  });

  it('traer no devuelve la quitada aquí y toma las cambiadas solo allí', () => {
    const kept = applyPull(linked(['APP'], ['APP', 'Arquitectura']), provider, [remote(['APP', 'Arquitectura'])], ['1'], '2026-03-01');
    expect(kept.doc.tasks[0].tags).toEqual(['APP']);
    expect(kept.conflicts).toEqual([]);
    const taken = applyPull(linked(['APP'], ['APP']), provider, [remote(['APP', 'Nueva'])], ['1'], '2026-03-01');
    expect(taken.doc.tasks[0].tags).toEqual(['APP', 'Nueva']);
    expect(taken.doc.source!.links!.a.tags).toEqual(['APP', 'Nueva']);
  });

  it('quitar la última aquí tampoco se pisa', () => {
    const pulled = applyPull(linked(undefined, ['APP']), provider, [remote(['APP'])], ['1'], '2026-03-01');
    expect(pulled.doc.tasks[0].tags).toBeUndefined();
  });

  it('sin las de la última vez, iguales se anotan y distintas se conservan como conflicto', () => {
    const same = applyPull(linked(['APP']), provider, [remote(['APP'])], ['1'], '2026-03-01');
    expect(same.doc.source!.links!.a.tags).toEqual(['APP']);
    const differ = applyPull(linked(['APP']), provider, [remote(['APP', 'Otra'])], ['1'], '2026-03-01');
    expect(differ.doc.tasks[0].tags).toEqual(['APP']);
    expect(differ.conflicts).toEqual(['a']);
  });

  it('enviar manda todas las que quedan y deja el vínculo al día', async () => {
    let doc = linked(['APP'], ['APP', 'Arquitectura']);
    const plan = buildPushPlan(doc, provider, [remote(['APP', 'Arquitectura'])], { editable: ['tags'] });
    expect(plan.changes).toMatchObject([{ taskId: 'a', tags: ['APP'], conflict: false }]);
    const calls: string[] = [];
    const writer = {
      async update(_id: string, revision: string | null, changes: object) {
        calls.push(JSON.stringify(changes));
        return remote(['APP'], Number(revision) + 1);
      },
    } as unknown as IssueWriter;
    const save = (taskId: string, saved: IssueLink) => {
      doc = { ...doc, source: { ...doc.source!, links: { ...doc.source!.links, [taskId]: saved } } };
    };
    await runPush(provider, writer, () => doc, save, plan.changes, []);
    expect(calls).toEqual(['{"tags":["APP"]}']);
    expect(doc.source!.links!.a.tags).toEqual(['APP']);
    expect(buildPushPlan(doc, provider, [remote(['APP'], 2)], { editable: ['tags'] }).changes).toEqual([]);
  });

  it('si el proveedor no deja las enviadas, avisa en vez de darlas por enviadas', async () => {
    let doc = linked(['APP'], ['APP', 'Arquitectura']);
    const plan = buildPushPlan(doc, provider, [remote(['APP', 'Arquitectura'])], { editable: ['tags'] });
    const writer = { update: async () => remote(['APP', 'Arquitectura'], 2) } as unknown as IssueWriter;
    const save = (taskId: string, saved: IssueLink) => {
      doc = { ...doc, source: { ...doc.source!, links: { ...doc.source!.links, [taskId]: saved } } };
    };
    const result = await runPush(provider, writer, () => doc, save, plan.changes, []);
    expect(result.errors.map((e) => e.taskId)).toEqual(['a']);
    expect(String(result.errors[0].error)).toContain('tags not applied');
  });

  it('el orden no cuenta, y sin las de la última vez el envío se revisa', () => {
    expect(buildPushPlan(linked(['B', 'A'], ['A', 'B']), provider, [remote(['A', 'B'])], { editable: ['tags'] }).changes).toEqual([]);
    const [change] = buildPushPlan(linked(['A']), provider, [remote(['A', 'B'])], { editable: ['tags'] }).changes;
    expect(change).toMatchObject({ tags: ['A'], conflict: true });
  });
});

describe('GitHub: solo abierta o cerrada', () => {
  const github: IssueProvider = {
    ...provider,
    id: 'github',
    default_states: { todo: ['open'], doing: ['in progress'], done: ['closed'] },
    capabilities: { state_change: 'open_closed' },
  };
  const open = (labels: string[]): Issue => ({
    ...item(1, 'A', 'open'),
    state: { name: 'open', category: 'todo' },
    labels,
  });
  const writer = (sent: unknown[]): IssueWriter => ({
    update: async (_id, _rev, changes) => {
      sent.push(changes);
      return open(changes.tags ?? []);
    },
    create: async () => open([]),
    comment: async () => null,
    editComment: async () => null,
  });

  it('la etiqueta de columna decide la columna y no se ve como etiqueta', () => {
    const doc = board([], {});
    doc.source!.provider = 'github';
    const out = applyPull(doc, github, [open(['in progress', 'bug'])], ['1'], '2026-02-02');
    expect(out.doc.tasks[0]).toMatchObject({ status: 'doing', tags: ['bug'] });
  });

  it('al mover a En curso se envía la etiqueta, y al volver a traer se queda', async () => {
    let doc = board([{ ...task('t1', 'A', 'doing'), tags: ['bug'] }], {
      t1: { ...link(1, 'A', 'open', 'todo'), tags: ['bug'] },
    });
    doc.source!.provider = 'github';
    const sent: unknown[] = [];
    const plan = buildPushPlan(doc, github, [open(['bug'])]);
    await runPush(github, writer(sent), () => doc, (id, l) => (doc.source!.links![id] = l), plan.changes, []);
    expect(sent[0]).toMatchObject({ state: 'open', tags: ['bug', 'in progress'] });
    doc = applyPull(doc, github, [open(['bug', 'in progress'])], ['1'], '2026-02-02').doc;
    expect(doc.tasks[0]).toMatchObject({ status: 'doing', tags: ['bug'] });
  });

  it('una tarea creada en En curso nace con su etiqueta', async () => {
    const doc = board([{ ...task('t1', 'A', 'doing'), tags: ['bug'] }]);
    doc.source!.provider = 'github';
    const sent: unknown[] = [];
    await runPush(
      github,
      { ...writer(sent), create: async () => open(['bug']) },
      () => doc,
      (id, l) => (doc.source!.links = { ...doc.source!.links, [id]: l }),
      [],
      ['t1'],
    );
    expect(sent[0]).toMatchObject({ state: 'open', tags: ['bug', 'in progress'] });
    expect(doc.source!.links!.t1).toMatchObject({ state: 'in progress', column: 'doing', tags: ['bug'] });
  });
});
