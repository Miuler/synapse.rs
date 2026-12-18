// Acciones de IA de la nota: sin agente avisan y enlazan con los ajustes; con un agente falso, la
// barra de la selección muestra el resultado en vista previa sin tocar la nota, Reemplazar se
// deshace con Ctrl+Z, cancelar deja la nota igual y ninguna acción crea una conversación.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { startApp, type Session, paneReady } from './harness';

let s: Session;
/** Líneas del cuerpo sin tocar; el título se omite porque Live lo muestra distinto según dónde esté el cursor. */
let base: string[] = [];
const FAKE_AGENT = join(import.meta.dirname, 'fixtures/note-ai-agent.ts');
const NOTE = '# Nota\n\nPárrafo largo que hay que resumir.\n\nLENTO párrafo.\n';

const lines = () =>
  s.browser.execute(() => [...document.querySelectorAll('.cm-content .cm-line')].map((l) => l.textContent)) as Promise<string[]>;
const phase = () =>
  s.browser.execute(() => document.querySelector('[data-testid="note-ai-dialog"]')?.getAttribute('data-phase') ?? 'idle') as Promise<string>;
const dialog = () =>
  s.browser.execute(() => document.querySelector('[data-testid="note-ai-dialog"]')?.textContent?.trim() ?? '(sin diálogo)') as Promise<string>;
/** Espera la fase `want` del diálogo; si no llega, el error dice qué muestra. */
async function waitPhase(want: string, timeout = 20_000) {
  try {
    await s.browser.waitUntil(async () => (await phase()) === want, { timeout });
  } catch {
    throw new Error(`no llegó la fase ${want}: ${await phase()} — ${await dialog()}`);
  }
}
/** Ejecuta `fn` con el `agentStore` de la app (módulo ya cargado por Vite). */
const withStore = (fn: string) =>
  s.browser.execute(async (body) => {
    const agentStore = (window as unknown as { __synapseAgentStore?: unknown }).__synapseAgentStore;
    return new Function('st', `return (async () => { ${body} })()`)(agentStore);
  }, fn);
const conversations = () =>
  s.browser.execute(
    () => (window as unknown as { __synapseAgentStore: { conversations: unknown[] } }).__synapseAgentStore.conversations.length,
  ) as Promise<number>;

/** Selecciona la línea `index` del editor con el teclado (la barra aparece al soltar las teclas). */
async function selectLine(index: number) {
  await s.browser.execute(() => (document.querySelector('.cm-content') as HTMLElement).focus());
  await s.browser.keys(['Control', 'Home']);
  for (let i = 0; i < index; i++) await s.browser.keys(['ArrowDown']);
  await s.browser.keys(['Home']);
  await s.browser.keys(['Shift', 'End']);
  await s.browser.$('[data-testid="note-ai-toolbar"]').waitForExist({ timeout: 5_000, timeoutMsg: 'no aparece la barra de IA' });
}

const clickAction = (action: string) => s.browser.$(`[data-testid="note-ai-toolbar"] button[data-action="${action}"]`).click();

beforeAll(async () => {
  s = await startApp({ 'nota.md': NOTE }, { isolated: true });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="nota.md"]') as HTMLElement).click());
  await paneReady(s);
  await s.browser.$('.markdown-reading-wrapper').waitForExist({ timeout: 10_000 });
  await s.browser.keys(['F2']);
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => { const c = document.querySelector('.cm-content') as HTMLElement | null; return !!c && c.offsetParent !== null; })) as boolean,
    { timeout: 10_000, timeoutMsg: 'no se abrió el editor' },
  );
  base = (await lines()).slice(1);
}, 120_000);

afterAll(() => s?.close());

it('sin agente avisa y el enlace abre los ajustes de agentes', async () => {
  // La máquina puede tener agentes instalados de verdad: se simula que no hay ninguno
  await withStore(`
    await st.refresh();
    st.refresh = async () => {};
    st.agents = st.agents.map((a) => ({ ...a, installed: false }));
    st.lastAgentId = null;
    st.setDefaultAgent(null);
  `);
  await selectLine(2);
  await clickAction('summarize');
  await waitPhase('no-agent', 15_000);
  await s.browser.$('[data-testid="note-ai-configure"]').click();
  await s.browser.$('.agent-form').waitForExist({ timeout: 5_000, timeoutMsg: 'no se abrieron los ajustes de agentes' });
  await withStore('delete st.refresh;');

  // Registrar el agente falso para el resto de pruebas
  await s.browser.$('input[placeholder="Identificador (mi-agente)"]').setValue('nota-ia');
  await s.browser.$('input[placeholder="Nombre"]').setValue('Agente de notas');
  await s.browser.$('input[placeholder="Comando (ruta o nombre en el PATH)"]').setValue(process.execPath);
  await s.browser.$('input[placeholder="Argumentos separados por espacios"]').setValue(FAKE_AGENT);
  await s.browser.$('.agent-form button[type="submit"]').click();
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => [...document.querySelectorAll('.agent-row .row-label')].some((e) => e.textContent?.startsWith('Agente de notas')))) as boolean,
    { timeout: 5_000, timeoutMsg: 'el agente no aparece en Ajustes' },
  );
  await s.browser.keys('Escape');
  await withStore("st.setDefaultAgent('nota-ia');");
  expect((await lines()).slice(1)).toEqual(base);
}, 60_000);

it('Resumir muestra la vista previa sin tocar la nota; Reemplazar se deshace con Ctrl+Z', async () => {
  await selectLine(2);
  await clickAction('summarize');
  await waitPhase('preview', 20_000);
  expect(await s.browser.$('[data-testid="note-ai-diff"] .added').getText()).toContain('Resumen breve.');
  // Hasta confirmar, ni el editor ni el archivo cambian
  expect((await lines())[2]).toBe('Párrafo largo que hay que resumir.');
  expect(readFileSync(join(s.vault, 'nota.md'), 'utf8')).toBe(NOTE);

  await s.browser.$('[data-testid="note-ai-replace"]').click();
  await s.browser.waitUntil(async () => (await lines())[2] === 'Resumen breve.', { timeout: 5_000, timeoutMsg: 'no se reemplazó' });
  expect(await phase()).toBe('idle');
  await s.browser.keys(['Control', 'z']);
  await s.browser.waitUntil(async () => (await lines())[2] === 'Párrafo largo que hay que resumir.', {
    timeout: 5_000,
    timeoutMsg: 'Ctrl+Z no deshizo el reemplazo',
  });
}, 60_000);

it('Descartar e Insertar debajo', async () => {
  await selectLine(2);
  await clickAction('fix');
  await waitPhase('preview', 20_000);
  await s.browser.$('[data-testid="note-ai-discard"]').click();
  expect(await phase()).toBe('idle');
  expect((await lines()).slice(1)).toEqual(base);

  await selectLine(2);
  await clickAction('simplify');
  await waitPhase('preview', 20_000);
  await s.browser.$('[data-testid="note-ai-insert"]').click();
  await s.browser.waitUntil(async () => (await lines())[4] === 'Resumen breve.', { timeout: 5_000, timeoutMsg: 'no se insertó debajo' });
  expect((await lines())[2]).toBe('Párrafo largo que hay que resumir.');
  await s.browser.keys(['Control', 'z']);
  await s.browser.waitUntil(async () => JSON.stringify((await lines()).slice(1)) === JSON.stringify(base), { timeout: 5_000, timeoutMsg: 'Ctrl+Z no deshizo la inserción' });
}, 60_000);

it('cancelar durante la carga deja la nota intacta', async () => {
  await selectLine(4);
  await clickAction('summarize');
  await waitPhase('running', 10_000);
  await s.browser.$('[data-testid="note-ai-cancel"]').click();
  expect(await phase()).toBe('idle');
  await s.browser.pause(500);
  expect((await lines()).slice(1)).toEqual(base);
  expect(await phase()).toBe('idle');
}, 60_000);

it('el botón ✨ resume la nota entera y ninguna acción crea conversaciones', async () => {
  await s.browser.$('[data-testid="note-ai-button"]').click();
  await s.browser.$('.note-ai-menu [role="menu"] button[data-action="summarize_note"]').click();
  await waitPhase('preview', 20_000);
  await s.browser.$('[data-testid="note-ai-discard"]').click();
  expect(await conversations()).toBe(0);
  expect((await lines()).slice(1)).toEqual(base);
}, 60_000);
