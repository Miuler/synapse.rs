import { describe, expect, it } from 'bun:test';
import { normalizeDbmlResponse, renderDbmlSvg } from './dbml-service';

describe('dbml-service', () => {
  it('devuelve vacío sin error cuando el código está en blanco', async () => {
    const res = await renderDbmlSvg('   \n  ');
    expect(res).toEqual({ svg: null, error: null, errors: [] });
  });

  it('normaliza una respuesta válida con SVG', () => {
    const res = normalizeDbmlResponse({
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>users</text></svg>',
      error: null,
      errors: [],
    });
    expect(res.error).toBeNull();
    expect(res.svg).toContain('<svg');
    expect(res.svg).toContain('users');
    expect(res.errors).toEqual([]);
  });

  it('preserva los diagnósticos con número de línea en caso de error', () => {
    const res = normalizeDbmlResponse({
      svg: null,
      error: 'Unclosed block',
      errors: [{ line: 3, column: 1, message: 'Unclosed block', severity: 'error' }],
    });
    expect(res.svg).toBeNull();
    expect(res.error).toBe('Unclosed block');
    expect(res.errors).toEqual([{ line: 3, column: 1, message: 'Unclosed block', severity: 'error' }]);
  });

  it('crea un diagnóstico en línea 1 si el error llega sin lista de errores', () => {
    const res = normalizeDbmlResponse({
      svg: null,
      error: 'Syntax error',
      errors: [],
    });
    expect(res.svg).toBeNull();
    expect(res.errors).toEqual([{ line: 1, column: 1, message: 'Syntax error', severity: 'error' }]);
  });
});
