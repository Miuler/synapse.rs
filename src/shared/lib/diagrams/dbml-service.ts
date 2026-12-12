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

/** Limpia el SVG generado para evitar scripts o enlaces navegables dentro del webview. */
export function sanitizeDbmlSvg(svg: string): string {
  if (typeof window === 'undefined') return svg;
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

/** Renderiza código DBML a SVG en Rust puro mediante `charts-rs` (sin red externa). */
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
