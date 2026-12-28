// Chat de IA de la nota: sin agente avisa y enlaza con los ajustes; con un agente falso, una acción
// hace aparecer la estrellita, el resultado se ve en el chat sin tocar la nota, Reemplazar se deshace
// con Ctrl+Z, las sugerencias siguen en la misma sesión y cada acción nueva abre otra limpia.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { startApp, type Session, paneReady } from './harness';

let s: Session;
/** Líneas del cuerpo sin tocar; el título se omite porque Live lo muestra distinto según dónde esté el cursor. */
let base: string[] = [];
const FAKE_AGENT = join(import.meta.dirname, 'fixtures/note-ai-agent.ts');
const NOTE = '# Nota\n\nPárrafo largo que hay que resumir.\n\nLENTO párrafo.\n';
/** Imagen del ancho dado, para saber cuál se cargó. */
const svg = (width: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="10"><rect width="${width}" height="10"/></svg>`;

const lines = () =>
  s.browser.execute(() => [...document.querySelectorAll('.cm-content .cm-line')].map((l) => l.textContent)) as Promise<string[]>;
const body = async () => (await lines()).slice(1);
/** Ejecuta `body` con el `agentStore` de la app. */
const withStore = <T = unknown>(fn: string) =>
  s.browser.execute(async (code) => {
    const st = (window as unknown as { __synapseAgentStore?: unknown }).__synapseAgentStore;
    return new Function('st', `return (async () => { ${code} })()`)(st);
  }, fn) as Promise<T>;
const starState = () =>
  s.browser.execute(() => document.querySelector('[data-testid="note-ai-star"]')?.getAttribute('data-state') ?? 'none') as Promise<string>;
const chatTexts = () =>
  s.browser.execute(() =>
    [...document.querySelectorAll('[data-testid="note-ai-window"] .acp-agent-wrap')].map((e) => (e.textContent ?? '').split('\n')[0].trim()),
  ) as Promise<string[]>;

async function waitFor(check: () => Promise<boolean>, what: string, timeout = 15_000) {
  try {
    await s.browser.waitUntil(check, { timeout });
  } catch {
    const items = await withStore<string>('return JSON.stringify(st.noteChat?.items.map((i) => [i.type, i.text]) ?? null)').catch(() => '?');
    throw new Error(`${what}. Chat: ${JSON.stringify(await chatTexts())} · items: ${items}`);
  }
}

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
  s = await startApp({ 'nota.md': NOTE, 'a/foto.svg': svg(11), 'b/foto.svg': svg(22), 'b/otra.md': '# Otra\n' }, { isolated: true });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="nota.md"]') as HTMLElement).click());
  await paneReady(s);
  await s.browser.$('.markdown-reading-wrapper').waitForExist({ timeout: 10_000 });
  await s.browser.keys(['F2']);
  await waitFor(
    async () => (await s.browser.execute(() => { const c = document.querySelector('.cm-content') as HTMLElement | null; return !!c && c.offsetParent !== null; })) as boolean,
    'no se abrió el editor',
    10_000,
  );
  base = await body();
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
  await s.browser.$('[data-testid="note-ai-no-agent"]').waitForExist({ timeout: 15_000, timeoutMsg: 'no aparece el aviso sin agente' });
  await s.browser.$('[data-testid="note-ai-configure"]').click();
  await s.browser.$('.agent-form').waitForExist({ timeout: 5_000, timeoutMsg: 'no se abrieron los ajustes de agentes' });
  await withStore('delete st.refresh;');

  await s.browser.$('input[placeholder="Identificador (mi-agente)"]').setValue('nota-ia');
  await s.browser.$('input[placeholder="Nombre"]').setValue('Agente de notas');
  await s.browser.$('input[placeholder="Comando (ruta o nombre en el PATH)"]').setValue(process.execPath);
  await s.browser.$('input[placeholder="Argumentos separados por espacios"]').setValue(FAKE_AGENT);
  await s.browser.$('.agent-form button[type="submit"]').click();
  await waitFor(
    async () => (await s.browser.execute(() => [...document.querySelectorAll('.agent-row .row-label')].some((e) => e.textContent?.startsWith('Agente de notas')))) as boolean,
    'el agente no aparece en Ajustes',
    5_000,
  );
  await s.browser.keys('Escape');
  // Esta máquina puede tener otro agente instalado de verdad: el falso queda como predeterminado
  await withStore("st.setDefaultAgent('nota-ia');");
  expect(await body()).toEqual(base);
  expect(await starState()).toBe('none');
}, 60_000);

it('una acción enciende la estrellita; el chat muestra el resultado y la nota no cambia hasta Reemplazar', async () => {
  await selectLine(2);
  await clickAction('summarize');
  await waitFor(async () => (await starState()) === 'unseen', 'la estrellita no avisa del resultado');
  expect(await body()).toEqual(base);
  expect(readFileSync(join(s.vault, 'nota.md'), 'utf8')).toBe(NOTE);
  // Sesión sin herramientas y fuera de las conversaciones
  expect(await withStore<string>('return st.noteChat.session.id')).toMatch(/-mcp0$/);
  expect(await withStore<number>('return st.conversations.length')).toBe(0);

  await s.browser.$('[data-testid="note-ai-star"] .star').click();
  await s.browser.$('[data-testid="note-ai-window"]').waitForExist({ timeout: 5_000 });
  expect(await starState()).toBe('none');
  await waitFor(async () => (await chatTexts()).some((t) => t.includes('Resumen breve.')), 'el chat no muestra la respuesta');
  await s.browser.$('[data-testid="note-ai-toggle-diff"]').click();
  expect(await s.browser.$('[data-testid="note-ai-diff"] .added').getText()).toContain('Resumen breve.');

  await s.browser.$('[data-testid="note-ai-replace"]').click();
  await waitFor(async () => (await lines())[2] === 'Resumen breve.', 'no se reemplazó', 5_000);
  await s.browser.keys(['Control', 'z']);
  await waitFor(async () => JSON.stringify(await body()) === JSON.stringify(base), 'Ctrl+Z no deshizo el reemplazo', 5_000);
}, 60_000);

it('una sugerencia sigue en la misma sesión; una acción nueva abre otra limpia y conserva el historial', async () => {
  const first = await withStore<string>('return st.noteChat.session.id');
  await s.browser.$('[data-testid="note-ai-result"] button[data-suggestion="shorter"]').click();
  await waitFor(async () => (await chatTexts()).includes('Corto.'), 'la sugerencia no siguió en la misma sesión');
  expect(await withStore<string>('return st.noteChat.session.id')).toBe(first);

  await selectLine(2);
  await clickAction('fix');
  await waitFor(async () => (await chatTexts()).filter((t) => t === 'Resumen breve.').length === 2, 'la acción nueva no empezó de cero');
  expect(await withStore<string>('return st.noteChat.session.id')).not.toBe(first);
  const separators = () => withStore<number>("return st.noteChat.items.filter((i) => i.type === 'info' && i.text.startsWith('✨')).length");
  expect(await separators()).toBe(2);

  await s.browser.$('[data-testid="note-ai-insert"]').click();
  await waitFor(async () => (await lines())[4] === 'Resumen breve.', 'no se insertó debajo', 5_000);
  await s.browser.keys(['Control', 'z']);
  await waitFor(async () => JSON.stringify(await body()) === JSON.stringify(base), 'Ctrl+Z no deshizo la inserción', 5_000);

  await s.browser.$('[data-testid="note-ai-clear"]').click();
  expect(await separators()).toBe(1);
  expect(await chatTexts()).toEqual(['Resumen breve.']);
}, 60_000);

it('parar durante la carga deja la nota intacta', async () => {
  await selectLine(4);
  await clickAction('summarize');
  await waitFor(async () => (await withStore<string>('return st.noteChat.status')) === 'working', 'no se ve la carga', 10_000);
  await s.browser.$('[data-testid="note-ai-window"] .acp-send').click();
  await waitFor(async () => (await withStore<string>('return st.noteChat.status')) !== 'working', 'no se paró', 10_000);
  expect(await body()).toEqual(base);
  expect(await s.browser.$('[data-testid="note-ai-result"]').isExisting()).toBe(false);
}, 60_000);

it('las imágenes con ruta relativa se cargan respecto a la nota adjunta, en el mensaje y en la respuesta', async () => {
  await withStore(`
    st.noteChat.push({ type: 'user', text: '![mía](foto.svg)', attachments: [{ kind: 'file', path: 'b/otra.md', name: 'otra.md' }] });
    st.noteChat.push({ type: 'agent', text: '![suya](foto.svg) ![otra](../a/foto.svg) ![falta](no-existe.svg)' });
  `);
  const widths = () =>
    s.browser.execute(() =>
      ['mía', 'suya', 'otra', 'falta'].map((alt) => {
        const img = document.querySelector<HTMLImageElement>(`[data-testid="note-ai-window"] img[alt="${alt}"]`);
        return img?.hasAttribute('src') ? img.naturalWidth : null;
      }),
    ) as Promise<(number | null)[]>;
  await s.browser.waitUntil(async () => JSON.stringify(await widths()) === '[22,22,11,null]', { timeout: 10_000 }).catch(() => {});
  expect(await widths()).toEqual([22, 22, 11, null]);
}, 30_000);

it('minimizar deja la estrellita y la «x» cierra el chat', async () => {
  await s.browser.$('[data-testid="note-ai-minimize"]').click();
  await waitFor(async () => (await starState()) !== 'none', 'no queda la estrellita', 5_000);
  await s.browser.$('[data-testid="note-ai-star"]').moveTo();
  await s.browser.$('[data-testid="note-ai-star"] .close').click();
  await waitFor(async () => (await starState()) === 'none', 'la estrellita no se fue', 5_000);
  expect(await withStore<boolean>('return st.noteChat === null')).toBe(true);
  expect(await body()).toEqual(base);
}, 60_000);
