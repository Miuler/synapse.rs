import { renderMermaidJsSvg } from './mermaid-service';
import { renderMermaidSvg, ensureMerman, isMermanInitialized } from './merman-service';
import { renderD2Svg } from './d2-service';
import { renderDbmlSvg } from './dbml-service';
import { recordSpan } from '../perf-probe';
import { t } from '@shared/lib/i18n';

export type DiagramRendererType = 'mermaid' | 'mermaidjs' | 'merman' | 'd2' | 'dbml';

/**
 * Renderiza código de diagrama (Mermaid, D2 o DBML) a SVG utilizando el motor correspondiente.
 */
export async function renderUnifiedDiagramSvg(
  code: string,
  idPrefix = 'cm-diagram',
  renderer: DiagramRendererType = 'mermaid'
): Promise<{ svg: string | null; error: string | null; errors?: any[] }> {
  const start = performance.now();
  try {
    return await renderDiagramSvg(code, idPrefix, renderer);
  } finally {
    recordSpan(`diagrama ${renderer}`, start);
  }
}

async function renderDiagramSvg(
  code: string,
  idPrefix: string,
  renderer: DiagramRendererType
): Promise<{ svg: string | null; error: string | null; errors?: any[] }> {
  if (!code || !code.trim()) {
    return { svg: null, error: null, errors: [] };
  }

  if (renderer === 'd2') {
    return await renderD2Svg(code);
  }

  if (renderer === 'dbml') {
    return await renderDbmlSvg(code);
  }

  if (renderer === 'merman') {
    if (!isMermanInitialized()) {
      try {
        await ensureMerman();
      } catch (err) {
        return { svg: null, error: t('diagramsCatalog.mermanInitError', { detail: String(err) }), errors: [] };
      }
    }
    return renderMermaidSvg(code);
  } else {
    return await renderMermaidJsSvg(code, idPrefix);
  }
}
