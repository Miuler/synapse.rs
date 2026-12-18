import { describe, expect, it } from 'bun:test';
import { readFilters, writeFilters } from './filters';

describe('filtros del tablero', () => {
  it('se recuerdan sin tocar el resto del frontmatter', () => {
    const written = writeFilters('otra: 1', { quick: 'overdue', assignee: '@me', types: ['issue', 'change'] });
    expect(written).toStartWith('otra: 1\nfilters:');
    expect(readFilters(written)).toEqual({ quick: 'overdue', assignee: '@me', types: ['issue', 'change'] });
    expect(writeFilters(written, { quick: null, assignee: '', types: [] })).toBe('otra: 1');
  });

  it('ignora lo que no entiende', () => {
    expect(readFilters('filters: { quick: nada, assignee: 3 }')).toEqual({ quick: null, assignee: '', types: [] });
    expect(readFilters('filters: [')).toEqual({ quick: null, assignee: '', types: [] });
  });
});
