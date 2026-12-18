import { expect, test } from 'bun:test';
import { formatDeps, isAzureDep, mergePredecessors, parseDeps, wouldCycle } from './deps';

test('un id solo es fin-a-inicio sin retraso; el resto se escribe con su tipo y su retraso', () => {
  expect(parseDeps('A, B:SS+2, C:FF-1')).toEqual([
    { id: 'A', type: 'FS', lag: 0 },
    { id: 'B', type: 'SS', lag: 2 },
    { id: 'C', type: 'FF', lag: -1 },
  ]);
  expect(parseDeps('t-1:SF+0')).toEqual([{ id: 't-1', type: 'SF', lag: 0 }]);
  expect(parseDeps('AB#12')).toEqual([{ id: 'AB#12', type: 'FS', lag: 0 }]);
});

test('lo vacío o que no se entiende no rompe nada', () => {
  expect(parseDeps(undefined)).toEqual([]);
  expect(parseDeps('-')).toEqual([]);
  expect(parseDeps(' , ,')).toEqual([]);
});

test('escribir y leer dependencias da lo mismo', () => {
  expect(formatDeps(parseDeps('A, B:SS+2'))).toBe('A, B:SS+2');
  expect(formatDeps([])).toBe('-');
  expect(formatDeps([{ id: 'A', type: 'FS', lag: 0 }])).toBe('A');
});

test('solo la fin-a-inicio sin retraso se envía a Azure DevOps', () => {
  expect(isAzureDep({ id: 'A', type: 'FS', lag: 0 })).toBe(true);
  expect(isAzureDep({ id: 'A', type: 'FS', lag: 1 })).toBe(false);
  expect(isAzureDep({ id: 'A', type: 'SS', lag: 0 })).toBe(false);
});

test('no se puede añadir una dependencia que cierre un ciclo', () => {
  const tasks = [
    { id: 'A', dependsOn: '-' },
    { id: 'B', dependsOn: 'A' },
  ];
  expect(wouldCycle(tasks, 'A', 'B')).toBe(true); // A dependería de B, que depende de A
  expect(wouldCycle(tasks, 'B', 'A')).toBe(false);
  expect(wouldCycle(tasks, 'A', 'A')).toBe(true);
});

test('traer dependencias: lo que el proveedor quitó sale, lo que añadió entra y lo local se queda', () => {
  const local = parseDeps('A, B:SS+1, C');
  // A la quitó el proveedor; B es local no enviable; C sigue; D la añadió el proveedor
  expect(formatDeps(mergePredecessors(local, ['A', 'C'], ['C', 'D']))).toBe('B:SS+1, C, D');
  // Una dependencia local nueva, aún no enviada, no está en la foto y se queda
  expect(formatDeps(mergePredecessors(parseDeps('E'), ['A'], ['A']))).toBe('E, A');
});
