import { expect, test } from 'bun:test';
import { localImagePath, noteOfMessages } from './image-paths';

test('las respuestas usan la nota del último mensaje que llevaba una', () => {
  const file = (path: string) => ({ kind: 'file' as const, path, name: path.split('/').pop() || `${path}` });
  const notes = noteOfMessages([
    { id: 0, type: 'info' },
    { id: 1, type: 'user', attachments: [{ kind: 'file', path: 'x', name: 'x/' }, file('a/uno.md')] },
    { id: 2, type: 'agent' },
    { id: 3, type: 'user', attachments: [] },
    { id: 4, type: 'user', attachments: [file('b/dos.md')] },
    { id: 5, type: 'agent' },
  ]);
  expect([...notes]).toEqual([[1, 'a/uno.md'], [2, 'a/uno.md'], [3, 'a/uno.md'], [4, 'b/dos.md'], [5, 'b/dos.md']]);
});

test('solo las rutas locales se resuelven en la bóveda', () => {
  expect(localImagePath('img/foto%201.svg')).toBe('img/foto%201.svg');
  expect(localImagePath('file:///home/u/foto.png')).toBe('/home/u/foto.png');
  expect(localImagePath('file:///C:/u/foto.png')).toBe('C:/u/foto.png');
  expect(localImagePath('C:/u/foto.png')).toBe('C:/u/foto.png');
  for (const src of ['', 'https://x.com/a.png', '//x.com/a.png', 'data:image/png;base64,AA', 'asset://localhost/a.png'])
    expect(localImagePath(src)).toBeNull();
});
