// Plugins de la bóveda: no se ejecutan sin permiso, sus comandos e iconos aparecen en la app, y un
// visor de plugin abre, guarda y se actualiza en una pestaña.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

const MAIN = `
const { Plugin, TextFileView, Modal } = require('obsidian');
class SqlView extends TextFileView {
  getViewType() { return 'e2e-sql'; }
  getDisplayText() { return 'SQL'; }
  async onOpen() {
    this.area = document.createElement('textarea');
    this.area.className = 'e2e-sql';
    this.contentEl.append(this.area);
  }
  getViewData() { return this.area.value; }
  setViewData(data) { this.area.value = data; }
  clear() { this.area.value = ''; }
}
module.exports = class extends Plugin {
  onload() {
    window.__e2ePlugin = (window.__e2ePlugin || 0) + 1;
    this.registerView('e2e-sql', (leaf) => new SqlView(leaf));
    this.registerExtensions(['sql'], 'e2e-sql');
    const open = () => { const m = new Modal(this.app); m.contentEl.textContent = 'desde el plugin'; m.open(); };
    this.addCommand({ id: 'saluda', name: 'Saluda e2e', callback: open });
    this.addCommand({ id: 'oculto', name: 'Oculto e2e', checkCallback: () => false });
    this.addRibbonIcon('star', 'Icono e2e', open);
  }
};`;

let s: Session;
const loads = () => s.browser.execute(() => (window as unknown as { __e2ePlugin?: number }).__e2ePlugin ?? 0);
const openFile = async (name: string) => {
  const item = s.browser.$(`//*[contains(@class,"file-tree-item")][contains(.,"${name}")]`);
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
};

beforeAll(async () => {
  s = await startApp({
    'nota.md': '# Nota\n',
    'consulta.sql': 'select 1;',
    '.synapse/community-plugins.json': '["e2e"]',
    '.synapse/plugins/e2e/manifest.json': JSON.stringify({ id: 'e2e', name: 'Prueba', version: '1.0.0', author: 'Ana' }),
    '.synapse/plugins/e2e/main.js': MAIN,
  }, { isolated: true });
}, 170_000);

afterAll(async () => {
  await s?.close();
});

it('pregunta antes de ejecutar un plugin de la bóveda', async () => {
  const dialog = s.browser.$('.confirm-dialog');
  await dialog.waitForDisplayed({ timeout: 30_000 });
  expect(await dialog.getText()).toContain('¿Permitir el plugin «Prueba»?');
  expect(await loads()).toBe(0);
  await s.browser.$('.confirm-dialog-btn.confirm').click();
  await s.browser.waitUntil(async () => (await loads()) === 1);
  await dialog.waitForExist({ reverse: true });
}, 60_000);

it('muestra el icono en la barra lateral y el comando en la paleta', async () => {
  const b = s.browser;
  await b.$('.ribbon [aria-label="Icono e2e"]').click();
  await b.$('.modal-container .modal-content').waitForDisplayed();
  expect(await b.$('.modal-container .modal-content').getText()).toBe('desde el plugin');
  expect(await b.$('.modal-container').getCSSProperty('position').then((p) => p.value)).toBe('fixed');
  await b.$('.modal-container .modal-close-button').click();
  await b.$('.modal-container').waitForExist({ reverse: true });

  await b.$('.ribbon [aria-label*="omandos"]').click();
  await b.$('.synapse-command-palette input').setValue('e2e');
  await b.waitUntil(async () => (await b.$('.synapse-command-palette').getText()).includes('Prueba: Saluda e2e'));
  expect(await b.$('.synapse-command-palette').getText()).not.toContain('Oculto e2e');
  await b.keys('Enter');
  await b.$('.modal-container .modal-content').waitForDisplayed();
  await b.$('.modal-container .modal-close-button').click();
}, 60_000);

it('abre el archivo con el visor del plugin, sigue los cambios externos y guarda al cerrar', async () => {
  const b = s.browser;
  const file = join(s.vault, 'consulta.sql');
  await openFile('consulta.sql');
  const area = b.$('textarea.e2e-sql');
  await area.waitForDisplayed({ timeout: 15_000 });
  await b.waitUntil(async () => (await area.getValue()) === 'select 1;');

  writeFileSync(file, 'select 2;');
  await b.waitUntil(async () => (await area.getValue()) === 'select 2;', { timeout: 15_000 });

  await area.setValue('select 3;');
  await b.$('[data-path="consulta.sql"] .close-tab-btn').click();
  await area.waitForExist({ reverse: true, timeout: 10_000 });
  await b.waitUntil(() => readFileSync(file, 'utf8') === 'select 3;', { timeout: 10_000 });
}, 90_000);

it('al desactivar el plugin, el archivo vuelve al editor de Synapse con su contenido', async () => {
  const b = s.browser;
  await openFile('consulta.sql');
  await b.$('textarea.e2e-sql').waitForDisplayed({ timeout: 15_000 });
  await b.$('.ribbon [aria-label*="lugins"]').click();
  await b.$('.plugin-modal-content .tab-btn:nth-child(2)').click();
  await b.$('.installed-card .toggle-switch .slider').click();
  await b.$('textarea.e2e-sql').waitForExist({ reverse: true, timeout: 10_000 });
  await b.waitUntil(async () => (await b.$('.code-file-pane .cm-content').getText()).includes('select 3;'), { timeout: 10_000 });
  expect(await b.$('.ribbon [aria-label="Icono e2e"]').isExisting()).toBe(false);
  expect(readFileSync(join(s.vault, 'consulta.sql'), 'utf8')).toBe('select 3;');
}, 60_000);

it('«Recargar al cambiar» aplica el plugin recompilado, y sin ella un plugin cambiado vuelve a pedir permiso', async () => {
  const b = s.browser;
  const main = join(s.vault, '.synapse/plugins/e2e/main.js');
  // La lista no vuelve a cargarse sola cuando llega el catálogo de la red
  await b.$('.installed-card').waitForExist();
  await b.pause(2_000);
  expect(await b.$('.installed-card').isExisting()).toBe(true);
  // Se activa a mano: es dar permiso, no pregunta
  await b.$('.installed-card .toggle-switch .slider').click();
  await b.$('.ribbon [aria-label="Icono e2e"]').waitForExist();
  expect(await b.$('.confirm-dialog').isExisting()).toBe(false);

  await b.$('.plugin-modal-content .header-actions input[type="checkbox"]').click();
  writeFileSync(main, MAIN.replace('Icono e2e', 'Icono nuevo'));
  await b.$('.ribbon [aria-label="Icono nuevo"]').waitForExist({ timeout: 10_000 });
  expect(await b.$('.ribbon [aria-label="Icono e2e"]').isExisting()).toBe(false);

  await b.$('.plugin-modal-content .header-actions input[type="checkbox"]').click();
  writeFileSync(main, MAIN.replace('Icono e2e', 'Icono ajeno'));
  await b.refresh();
  await b.$('.confirm-dialog').waitForDisplayed({ timeout: 30_000 });
  expect(await b.$('.confirm-dialog').getText()).toContain('El plugin «Prueba» ha cambiado');
  await b.$('.confirm-dialog-btn.cancel').click();
  await b.pause(500);
  expect(await loads()).toBe(0);
  expect(await b.$('.ribbon [aria-label="Icono ajeno"]').isExisting()).toBe(false);
}, 90_000);
