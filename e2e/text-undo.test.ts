// Ctrl+Z, Ctrl+Shift+Z y Ctrl+Y deshacen y rehacen en los cuadros de texto (<input> y <textarea>),
// incluida la entrada del agente, manteniendo sincronizado el estado reactivo de Svelte.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

let s: Session;
const FAKE_AGENT = join(import.meta.dirname, 'fixtures/fake-acp-agent.ts');

beforeAll(async () => {
  s = await startApp({ 'nota.md': '# Nota\n', 'flujo.mmd': 'graph TD\n  A --> B\n' });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.editor-header .agent-toggle').click();
  await s.browser.$('.synapse-agent-panel button[title="Ajustes de agentes"]').click();
  await s.browser.$('.agent-form').waitForExist({ timeout: 5_000 });
  await s.browser.$('input[placeholder="Identificador (mi-agente)"]').setValue('falso');
  await s.browser.$('input[placeholder="Nombre"]').setValue('Agente falso');
  await s.browser.$('input[placeholder="Comando (ruta o nombre en el PATH)"]').setValue(process.execPath);
  await s.browser.$('input[placeholder="Argumentos separados por espacios"]').setValue(FAKE_AGENT);
  await s.browser.$('.agent-form button[type="submit"]').click();
  await s.browser.waitUntil(
    () => s.browser.execute(() => [...document.querySelectorAll('.agent-row .row-label')].some((e) => e.textContent?.includes('Agente falso'))),
    { timeout: 5_000 },
  );
  await s.browser.keys('Escape');
  await s.browser.waitUntil(
    () => s.browser.execute(() => [...document.querySelectorAll('.acp-select option')].some((e) => e.textContent === 'Agente falso')),
    { timeout: 5_000 },
  );
  await s.browser.execute(() => {
    const select = document.querySelector('.acp-select') as HTMLSelectElement;
    select.value = 'falso';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await s.browser.$('.acp-opts-btn').waitForExist({ timeout: 20_000 });
}, 120_000);

afterAll(() => s?.close());

const valOf = (sel: string) =>
  s.browser.execute((q) => (document.querySelector(q) as HTMLInputElement | HTMLTextAreaElement)?.value ?? '', sel) as Promise<string>;

it('deshace y rehace con Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y en un cuadro de texto <input>', async () => {
  const sel = '.empty-search input';
  const input = s.browser.$(sel);
  await input.waitForExist({ timeout: 5_000 });
  await input.click();

  await s.browser.keys(['h', 'o', 'l', 'a']);
  await s.browser.waitUntil(async () => (await valOf(sel)) === 'hola', { timeout: 3_000 });

  // Pausa mayor a la ventana de agrupación para crear un segundo paso de deshacer
  await s.browser.pause(700);
  await s.browser.keys([' ', 'm', 'u', 'n', 'd', 'o']);
  await s.browser.waitUntil(async () => (await valOf(sel)) === 'hola mundo', { timeout: 3_000 });

  await s.browser.keys(['Control', 'z']);
  await s.browser.waitUntil(async () => (await valOf(sel)) === 'hola', { timeout: 3_000 });

  await s.browser.keys(['Control', 'z']);
  await s.browser.waitUntil(async () => (await valOf(sel)) === '', { timeout: 3_000 });

  await s.browser.keys(['Control', 'Shift', 'z']);
  await s.browser.waitUntil(async () => (await valOf(sel)) === 'hola', { timeout: 3_000 });

  await s.browser.keys(['Control', 'y']);
  await s.browser.waitUntil(async () => (await valOf(sel)) === 'hola mundo', { timeout: 3_000 });
});

it('deshace y rehace en la entrada del agente manteniendo sincronizado el botón de enviar', async () => {
  const textarea = s.browser.$('.acp-input textarea');
  await textarea.click();

  await s.browser.keys(['p', 'r', 'i', 'm', 'e', 'r', 'o']);
  await s.browser.waitUntil(async () => (await valOf('.acp-input textarea')) === 'primero', { timeout: 3_000 });

  await s.browser.pause(700);
  await s.browser.keys([' ', 's', 'e', 'g', 'u', 'n', 'd', 'o']);
  await s.browser.waitUntil(async () => (await valOf('.acp-input textarea')) === 'primero segundo', { timeout: 3_000 });

  // Ctrl+Z deshace « segundo»
  await s.browser.keys(['Control', 'z']);
  await s.browser.waitUntil(async () => (await valOf('.acp-input textarea')) === 'primero', { timeout: 3_000 });

  // Segundo Ctrl+Z deja el borrador vacío y deshabilita el botón de enviar (confirma sincronización Svelte)
  await s.browser.keys(['Control', 'z']);
  await s.browser.waitUntil(async () => (await valOf('.acp-input textarea')) === '', { timeout: 3_000 });
  expect(await s.browser.$('.acp-send').getAttribute('disabled')).not.toBeNull();

  // Ctrl+Shift+Z recupera «primero» y vuelve a habilitar el botón de enviar
  await s.browser.keys(['Control', 'Shift', 'z']);
  await s.browser.waitUntil(async () => (await valOf('.acp-input textarea')) === 'primero', { timeout: 3_000 });
  expect(await s.browser.$('.acp-send').getAttribute('disabled')).toBeNull();
});
