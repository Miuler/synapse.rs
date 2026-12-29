import { describe, expect, it } from 'bun:test';
import type { DbmlSchema } from '@shared/lib/diagrams';
import {
  buildDbmlGraph,
  colSourceHandle,
  colTargetHandle,
  extractNodePositions,
  groupNodeId,
  tableNodeId,
} from './dbml-layout';

const SAMPLE_SCHEMA: DbmlSchema = {
  project: { name: 'ecommerce', database_type: 'PostgreSQL', note: 'Main DB' },
  tables: [
    {
      id: 'auth.users',
      name: 'users',
      schema: 'auth',
      alias: 'U',
      note: 'User accounts',
      header_color: '#3498db',
      columns: [
        {
          name: 'id',
          col_type: 'integer',
          is_pk: true,
          is_unique: false,
          is_not_null: true,
          is_increment: true,
          default: null,
          note: null,
        },
        {
          name: 'email',
          col_type: 'varchar',
          is_pk: false,
          is_unique: true,
          is_not_null: true,
          is_increment: false,
          default: null,
          note: 'Login email',
        },
      ],
    },
    {
      id: 'billing.orders',
      name: 'orders',
      schema: 'billing',
      alias: null,
      note: null,
      header_color: null,
      columns: [
        {
          name: 'id',
          col_type: 'integer',
          is_pk: true,
          is_unique: false,
          is_not_null: true,
          is_increment: false,
          default: null,
          note: null,
        },
        {
          name: 'user_id',
          col_type: 'integer',
          is_pk: false,
          is_unique: false,
          is_not_null: true,
          is_increment: false,
          default: null,
          note: null,
        },
      ],
    },
  ],
  refs: [
    {
      id: 'ref-1',
      name: null,
      from_table: 'billing.orders',
      from_columns: ['user_id'],
      to_table: 'auth.users',
      to_columns: ['id'],
      relation: 'n-1',
      on_delete: 'cascade',
      on_update: null,
    },
  ],
  table_groups: [
    {
      name: 'core',
      note: 'Core tables',
      color: '#2ecc71',
      tables: ['auth.users'],
    },
  ],
  enums: [
    {
      id: 'billing.order_status',
      name: 'order_status',
      schema: 'billing',
      values: [{ name: 'paid', note: 'Payment confirmed' }],
    },
  ],
  notes: [{ id: 'note-1', text: 'Standalone remark' }],
};

describe('dbml-layout', () => {
  it('agrupa por namespace (schema) creando nodos padre e hijos', () => {
    const { nodes, edges } = buildDbmlGraph(SAMPLE_SCHEMA, { groupBy: 'schema' });
    const authGroup = nodes.find((n) => n.id === groupNodeId('schema', 'auth'));
    const billingGroup = nodes.find((n) => n.id === groupNodeId('schema', 'billing'));
    const usersNode = nodes.find((n) => n.id === tableNodeId('auth.users'));
    const ordersNode = nodes.find((n) => n.id === tableNodeId('billing.orders'));

    expect(authGroup).toBeDefined();
    expect(billingGroup).toBeDefined();
    expect(usersNode?.parentId).toBe(authGroup?.id);
    expect(ordersNode?.parentId).toBe(billingGroup?.id);

    expect(edges).toHaveLength(1);
    expect(edges[0].sourceHandle).toBe(colSourceHandle('user_id'));
    expect(edges[0].targetHandle).toBe(colTargetHandle('id'));
    expect(edges[0].label).toContain('N : 1');
    expect(edges[0].label).toContain('del:cascade');
  });

  it('en modo auto usa TableGroup y agrupa las tablas restantes por schema', () => {
    const { nodes } = buildDbmlGraph(SAMPLE_SCHEMA, { groupBy: 'auto' });
    const usersNode = nodes.find((n) => n.id === tableNodeId('auth.users'));
    const ordersNode = nodes.find((n) => n.id === tableNodeId('billing.orders'));

    expect(usersNode?.parentId).toBe(groupNodeId('table_group', 'core'));
    expect(ordersNode?.parentId).toBe(groupNodeId('schema', 'billing'));
  });

  it('reserva espacio para las notas largas de grupo y las recorta si las tablas guardadas no dejan hueco', () => {
    const conNota = (note: string): DbmlSchema => ({
      ...SAMPLE_SCHEMA,
      table_groups: [{ ...SAMPLE_SCHEMA.table_groups[0], note }],
    });
    const larga = 'Organization, Practitioner, Patient. Incluye tablas de apoyo de la plataforma '.repeat(2);
    const tablaY = (s: DbmlSchema) =>
      buildDbmlGraph(s, { groupBy: 'table_group' }).nodes.find((n) => n.id === tableNodeId('auth.users'))!
        .position.y;
    expect(tablaY(conNota(larga))).toBeGreaterThan(tablaY(conNota('Corta')));

    const lineas = (savedPositions = {}) =>
      buildDbmlGraph(conNota(larga), { groupBy: 'table_group', savedPositions }).nodes.find(
        (n) => n.type === 'dbmlGroup',
      )!.data.noteLines as number;
    expect(lineas()).toBeGreaterThanOrEqual(4);
    expect(lineas({ [tableNodeId('auth.users')]: { x: 28, y: 54 } })).toBe(1);
  });

  it('en modo none no genera contenedores de grupo y conserva enums y notas', () => {
    const { nodes } = buildDbmlGraph(SAMPLE_SCHEMA, { groupBy: 'none' });
    expect(nodes.some((n) => n.type === 'dbmlGroup')).toBe(false);
    expect(nodes.some((n) => n.type === 'dbmlEnum')).toBe(true);
    expect(nodes.filter((n) => n.type === 'dbmlNote')).toHaveLength(2); // project note + standalone note
  });

  it('respeta y extrae las posiciones guardadas tras arrastrar elementos', () => {
    const savedPositions = {
      [tableNodeId('auth.users')]: { x: 420, y: 180 },
    };
    const { nodes } = buildDbmlGraph(SAMPLE_SCHEMA, {
      groupBy: 'none',
      savedPositions,
    });
    const usersNode = nodes.find((n) => n.id === tableNodeId('auth.users'));
    expect(usersNode?.position).toEqual({ x: 420, y: 180 });

    const extracted = extractNodePositions(nodes);
    expect(extracted[tableNodeId('auth.users')]).toEqual({ x: 420, y: 180 });
  });

  it('en modo keys muestra solo PKs y FKs conservando los handles de columna', () => {
    const { nodes, edges } = buildDbmlGraph(SAMPLE_SCHEMA, {
      groupBy: 'none',
      detailLevel: 'keys',
    });
    const usersNode = nodes.find((n) => n.id === tableNodeId('auth.users'));
    const ordersNode = nodes.find((n) => n.id === tableNodeId('billing.orders'));

    expect((usersNode?.data as { visibleColumns: { name: string }[] }).visibleColumns.map((c) => c.name)).toEqual([
      'id',
    ]);
    expect((ordersNode?.data as { visibleColumns: { name: string }[] }).visibleColumns.map((c) => c.name)).toEqual([
      'id',
      'user_id',
    ]);
    expect(edges[0].sourceHandle).toBe(colSourceHandle('user_id'));
    expect(edges[0].targetHandle).toBe(colTargetHandle('id'));
  });

  it('en modo tables oculta todas las columnas y conecta aristas a nivel de tabla', () => {
    const { nodes, edges } = buildDbmlGraph(SAMPLE_SCHEMA, {
      groupBy: 'none',
      detailLevel: 'tables',
    });
    const usersNode = nodes.find((n) => n.id === tableNodeId('auth.users'));
    const ordersNode = nodes.find((n) => n.id === tableNodeId('billing.orders'));

    expect((usersNode?.data as { visibleColumns: unknown[] }).visibleColumns).toEqual([]);
    expect((ordersNode?.data as { visibleColumns: unknown[] }).visibleColumns).toEqual([]);
    expect(edges[0].sourceHandle).toBe('src:__table__');
    expect(edges[0].targetHandle).toBe('tgt:__table__');
  });
});
