import { describe, expect, test } from 'bun:test';
import { offeredColumns } from './table-columns';

describe('offeredColumns', () => {
  test('ofrece las comunes siempre y las del proveedor solo si hay datos', () => {
    const none = offeredColumns([], [{ title: 'a' }]);
    expect(none).toContain('updatedAt');
    expect(none).toContain('priority');
    expect(none).not.toContain('severity');
    expect(offeredColumns([], [{ severity: '2 - High' }, { closedAt: '' }])).toContain('severity');
    expect(offeredColumns([], [{ closedAt: '' }])).not.toContain('closedAt');
  });

  test('una columna que se ve se sigue ofreciendo aunque ya no haya datos', () => {
    expect(offeredColumns(['title', 'reason'], [])).toContain('reason');
  });
});
