// En el editor, `[[#…` busca tareas por título, escribe el enlace con su tablero y lo pinta; también
// se pinta el escrito sin tablero.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

let s: Session;
beforeAll(async () => {
  s = await startApp({
    'nota.md': '# Nota\n\nPendiente: [[ado-1]] kayak\n\nFin\n',
    'Equipo.board.md': '---\ntype: board\nformat: 2\ncolumns:\n  - { id: "todo", label: "Por hacer", color: "" }\n---\n',
    'Equipo.board/ado-1.md': '# Publicar la red\n\n- status: todo\n',
  });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').click();
  const content = s.browser.$('.cm-editor .cm-content');
  await content.waitForExist({ timeout: 10_000 }).catch(() => {});
  if (!(await content.isDisplayed())) await s.browser.keys(['F2']);
  await content.waitForDisplayed({ timeout: 10_000 });
  await s.browser.execute(() => localStorage.setItem('synapse_settings', JSON.stringify({ vimMode: false })));
}, 120_000);
afterAll(async () => {
  await s?.close();
});

const text = () => s.browser.execute(() => document.querySelector('.cm-content')!.textContent ?? '') as Promise<string>;
const shown = (what: string) =>
  s.browser.waitUntil(async () => (await text()).includes(what), {
    timeout: 15_000,
    timeoutMsg: `no se vio «${what}»`,
  });

it('pinta el título de un enlace sin tablero y autocompleta buscando por título', async () => {
  await shown('Publicar la redPor hacer');
  await s.browser.execute(() => {
    const content = document.querySelector('.cm-content') as any;
    const view = content.cmView?.view ?? content.cmTile?.view;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.length } });
  });
  await s.browser.keys(['Enter']);
  // Cada corchete por separado: juntos, el controlador solo manda uno
  await s.browser.keys(['[']);
  await s.browser.keys(['[']);
  await s.browser.keys('#publ'.split(''));
  const tooltip = s.browser.$('.cm-tooltip-autocomplete');
  await tooltip.waitForExist({ timeout: 5_000 });
  expect(await tooltip.getText()).toContain('ado-1 · Publicar la red');
  await s.browser.pause(200);
  await s.browser.keys(['Enter']);
  await s.browser.keys(['Enter']);
  const note = () => readFileSync(join(s.vault, 'nota.md'), 'utf8');
  await s.browser.keys(['Control', 's']);
  await s.browser.waitUntil(() => note().includes('[[Equipo.board/ado-1]]'), { timeout: 10_000 });
  expect(note()).not.toContain(']]]');
  // Los dos enlaces quedan pintados con su título en modo En vivo
  await s.browser.waitUntil(async () => (await text()).split('Publicar la red').length === 3, { timeout: 10_000 });
});

it('dentro de un bloque board sugiere sus valores y no las palabras de la nota', async () => {
  await s.browser.execute(() => {
    const content = document.querySelector('.cm-content') as any;
    const view = content.cmView?.view ?? content.cmTile?.view;
    view.focus();
    const insert = '\n```board\nboard: Equipo.board\nview: \n```\n';
    const at = view.state.doc.length;
    view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.indexOf('view: ') + 6 } });
  });
  await s.browser.keys('ka'.split(''));
  const tooltip = s.browser.$('.cm-tooltip-autocomplete');
  await tooltip.waitForExist({ timeout: 5_000 });
  expect((await tooltip.getText()).replace(/\s+/g, ' ').trim()).toBe('kanban');
});

it('Enter tras ```board crea el bloque y ofrece los tableros', async () => {
  await s.browser.keys(['Escape']);
  await s.browser.execute(() => {
    const content = document.querySelector('.cm-content') as any;
    const view = content.cmView?.view ?? content.cmTile?.view;
    view.focus();
    const insert = '\n\n```board';
    const at = view.state.doc.length;
    view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length } });
  });
  await s.browser.keys(['Enter']);
  const tooltip = s.browser.$('.cm-tooltip-autocomplete');
  await tooltip.waitForExist({ timeout: 5_000 });
  await s.browser.waitUntil(async () => (await tooltip.getText()).includes('Equipo.board'), { timeout: 5_000 });
  await s.browser.pause(200);
  await s.browser.keys(['Enter']);
  await s.browser.keys(['Control', 's']);
  const note = () => readFileSync(join(s.vault, 'nota.md'), 'utf8');
  await s.browser.waitUntil(() => note().includes('```board\nboard: Equipo.board\n```'), { timeout: 10_000 });
});
