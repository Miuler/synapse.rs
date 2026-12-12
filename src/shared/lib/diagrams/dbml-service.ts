import DOMPurify from 'dompurify';
import { invokeTauri } from '@shared/repositories/tauri';

export interface DbmlSyntaxError {
  line: number; // 1-indexed
  column: number; // 1-indexed
  message: string;
  severity?: 'error' | 'warning';
}

export interface DbmlRenderResult {
  svg: string | null;
  error: string | null;
  errors: DbmlSyntaxError[];
}

/** Respuesta del comando `render_dbml_svg`. */
export interface DbmlServerResponse {
  svg: string | null;
  error: string | null;
  errors: DbmlSyntaxError[];
}

export interface DbmlProject {
  name: string;
  database_type: string | null;
  note: string | null;
}

export interface DbmlColumn {
  name: string;
  col_type: string;
  is_pk: boolean;
  is_unique: boolean;
  is_not_null: boolean;
  is_increment: boolean;
  default: string | null;
  note: string | null;
}

export interface DbmlTable {
  id: string;
  name: string;
  schema: string | null;
  alias: string | null;
  note: string | null;
  header_color: string | null;
  columns: DbmlColumn[];
}

export type DbmlRelation = '1-1' | '1-n' | 'n-1' | 'n-n';

export interface DbmlRef {
  id: string;
  name: string | null;
  from_table: string;
  from_columns: string[];
  to_table: string;
  to_columns: string[];
  relation: DbmlRelation;
  on_delete: string | null;
  on_update: string | null;
}

export interface DbmlTableGroup {
  name: string;
  note: string | null;
  color: string | null;
  tables: string[];
}

export interface DbmlEnumValue {
  name: string;
  note: string | null;
}

export interface DbmlEnum {
  id: string;
  name: string;
  schema: string | null;
  values: DbmlEnumValue[];
}

export interface DbmlNote {
  id: string;
  text: string;
}

export interface DbmlSchema {
  project: DbmlProject | null;
  tables: DbmlTable[];
  refs: DbmlRef[];
  table_groups: DbmlTableGroup[];
  enums: DbmlEnum[];
  notes: DbmlNote[];
}

export interface DbmlParseResponse {
  schema: DbmlSchema | null;
  error: string | null;
  errors: DbmlSyntaxError[];
}

export type DbmlGroupBy = 'auto' | 'schema' | 'table_group' | 'none';

export interface DbmlNodePosition {
  x: number;
  y: number;
}

export interface DbmlLayoutState {
  positions: Record<string, DbmlNodePosition>;
  group_by?: DbmlGroupBy | null;
}

/** Limpia el SVG generado para evitar scripts o enlaces navegables dentro del webview. */
export function sanitizeDbmlSvg(svg: string): string {
  if (!DOMPurify.isSupported) return svg;
  return DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['a'] });
}

/** Convierte la respuesta del backend en el resultado normalizado para el visor y diagnósticos. */
export function normalizeDbmlResponse(response: DbmlServerResponse): DbmlRenderResult {
  if (response.error) {
    const errors = response.errors?.length
      ? response.errors
      : [{ line: 1, column: 1, message: response.error, severity: 'error' as const }];
    return { svg: null, error: response.error, errors };
  }
  return {
    svg: response.svg ? sanitizeDbmlSvg(response.svg) : '',
    error: null,
    errors: response.errors ?? [],
  };
}

/** Renderiza código DBML a SVG estático en Rust puro mediante `charts-rs` (usado para exportar SVG/PNG y MCP). */
export async function renderDbmlSvg(code: string, darkMode?: boolean): Promise<DbmlRenderResult> {
  if (!code || !code.trim()) return { svg: null, error: null, errors: [] };
  const isDark =
    darkMode ?? (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark');
  try {
    const response = await invokeTauri<DbmlServerResponse>('render_dbml_svg', {
      source: code,
      darkMode: isDark,
    });
    return normalizeDbmlResponse(response);
  } catch (e) {
    const message = String(e);
    return {
      svg: null,
      error: message,
      errors: [{ line: 1, column: 1, message, severity: 'error' }],
    };
  }
}

/** Parsea código DBML en Rust (`dbml-rs`) para alimentar el lienzo interactivo `@xyflow/svelte`. */
export async function parseDbmlSchema(code: string): Promise<DbmlParseResponse> {
  if (!code || !code.trim()) {
    return {
      schema: { project: null, tables: [], refs: [], table_groups: [], enums: [], notes: [] },
      error: null,
      errors: [],
    };
  }
  try {
    return await invokeTauri<DbmlParseResponse>('parse_dbml_schema', { source: code });
  } catch (e) {
    const message = String(e);
    return {
      schema: null,
      error: message,
      errors: [{ line: 1, column: 1, message, severity: 'error' }],
    };
  }
}

/** Lee las posiciones y modo de agrupación persistidos para un archivo `.dbml`. */
export async function getDbmlLayout(path: string): Promise<DbmlLayoutState | null> {
  try {
    return (await invokeTauri<DbmlLayoutState | null>('get_dbml_layout', { path })) ?? null;
  } catch {
    return null;
  }
}

/** Persiste las posiciones de los nodos de un archivo `.dbml` en el sidecar `.synapse/dbml-layouts.json`. */
export async function saveDbmlLayout(path: string, layout: DbmlLayoutState): Promise<void> {
  try {
    await invokeTauri('save_dbml_layout', { path, layout });
  } catch {
    // Sin backend (entorno web) el layout solo vive en memoria
  }
}
