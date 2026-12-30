// «Generar con IA» en los diálogos de commit, squash y merge, con un agente falso que guarda lo que
// recibe: solo le llega lo elegido, el mensaje entra en el cuadro sin confirmar nada, Ctrl+Z recupera
// lo escrito, se puede detener y un refresco de git con el diálogo abierto no borra el mensaje.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

let s: Session;
let base: string;
let vault: string;
let received: string;

const git = (...args: string[]) => execFileSync('git', args, { cwd: vault }).toString().trim();
const write = (file: string, text: string) => writeFileSync(join(vault, file), text);
const until = (check: () => boolean | Promise<boolean>, what: string, timeout = 20_000) =>
  s.browser.waitUntil(async () => check(), { timeout, timeoutMsg: what });
const press = async (selector: string) => {
  await s.browser.$(selector).waitForEnabled({ timeout: 10_000 });
  await s.browser.execute((sel) => (document.querySelector(sel) as HTMLElement).click(), selector);
};
/** Ejecuta `code` con el `agentStore` de la app (`st`) y las llamadas a Rust (`invoke`). */
const withStore = <T = unknown>(code: string, ...args: unknown[]) =>
  s.browser.execute(
    async (code, args) => {
      const w = window as unknown as { __synapseAgentStore: unknown; __TAURI_INTERNALS__: { invoke: unknown } };
      return new Function('st', 'invoke', 'args', `return (async () => { ${code} })()`)(w.__synapseAgentStore, w.__TAURI_INTERNALS__.invoke, args);
    },
    code,
    args,
  ) as Promise<T>;

const COMMIT = '.git-commit-dialog';
const SQUASH = '.repo-log-squash';
const MERGE = '.git-merge-dialog';
const value = (dialog: string) => s.browser.$(`${dialog} textarea`).getValue();
const state = (dialog: string) => s.browser.$(`${dialog} [data-testid="commit-ai"]`).getAttribute('data-state');

/** Pulsa el botón y devuelve lo que recibió el agente cuando el mensaje ya está en el cuadro. */
async function generate(dialog: string): Promise<string> {
  rmSync(received, { force: true });
  await press(`${dialog} [data-testid="commit-ai"]`);
  await until(async () => (await value(dialog)) === 'feat: mensaje de la IA', 'el mensaje no llegó al cuadro').catch(async (e) => {
    const shown = await s.browser.execute(() => document.querySelector('[data-testid="commit-ai-error"]')?.textContent);
    throw new Error(`${(e as Error).message}. Error mostrado: ${shown}`);
  });
  await until(async () => (await state(dialog)) === 'idle', 'el botón sigue trabajando');
  return readFileSync(received, 'utf8');
}

async function openCommit(path: string) {
  await s.browser.$(`.file-tree-item[data-path="${path}"]`).waitForExist({ timeout: 15_000 });
  await s.browser.execute((path) => {
    const el = document.querySelector(`.file-tree-item[data-path="${path}"]`)!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  }, path);
  await s.browser.$('.context-menu-item').waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => {
    ([...document.querySelectorAll('.context-menu-item')].find((i) => i.textContent?.includes('Hacer commit')) as HTMLElement).click();
  });
  await s.browser.$(`${COMMIT} .git-commit-file-item`).waitForExist({ timeout: 10_000 });
}

async function openLog() {
  await s.browser.keys(['Control', 'p']);
  const input = await s.browser.$('.synapse-command-palette input');
  await input.waitForExist({ timeout: 15_000 });
  await input.setValue('Log de todas las ramas');
  await s.browser.$('.synapse-command-palette .command-item').waitForExist({ timeout: 15_000 });
  await s.browser.keys(['Enter']);
  await s.browser.$('.git-repo-log-dialog .repo-log-row').waitForExist({ timeout: 15_000 });
}

/** Menú del commit con ese mensaje en el log, y una de sus acciones. */
async function choose(message: string, action: string) {
  await until(
    () =>
      s.browser.execute((message) => {
        const row = [...document.querySelectorAll('.git-repo-log-dialog .repo-log-row')].find(
          (r) => r.querySelector('.message-text')?.textContent?.trim() === message,
        );
        row?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 300, clientY: 200 }));
        return !!row;
      }, message) as Promise<boolean>,
    `el log no muestra «${message}»`,
  );
  await press(`.repo-log-menu [data-action="${action}"]`);
}

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-commit-ai-'));
  vault = join(base, 'vault');
  received = join(base, 'recibido.txt');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'e2e');
  git('config', 'user.email', 'e2e@local');
  git('config', 'commit.gpgsign', 'false');
  write('.gitignore', '.synapse/\n');
  write('nota.md', '# Nota\n');
  write('otra.md', '# Otra\n');
  git('add', '.');
  git('commit', '-qm', 'docs: inicio');
  git('checkout', '-q', '-b', 'rama');
  write('nota.md', '# Nota\n\nde la rama\n');
  git('commit', '-qam', 'feat: de la rama');
  git('checkout', '-q', 'main');
  for (const text of ['dos', 'tres']) {
    write('nota.md', `# Nota\n\n${text}\n`);
    git('commit', '-qam', `docs: ${text}`);
  }
  write('nota.md', '# Nota\n\ntres\n\ncambio elegido\n');
  write('otra.md', '# Otra\n\ncambio ajeno\n');
  s = await startAppOnVault(vault, { isolated: true });
  await s.browser.$('.git-branch-badge').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

it('sin agente instalado lo dice y no toca el mensaje', async () => {
  // La máquina puede tener agentes de verdad: se simula que no hay ninguno
  await withStore(`
    await st.refresh();
    st.refresh = async () => {};
    st.agents = st.agents.map((a) => ({ ...a, installed: false }));
    st.lastAgentId = null;
    st.setDefaultAgent(null);
  `);
  await openCommit('nota.md');
  await press(`${COMMIT} [data-testid="commit-ai"]`);
  await s.browser.$(`${COMMIT} [data-testid="commit-ai-error"]`).waitForExist({ timeout: 10_000 });
  expect(await value(COMMIT)).toBe('');
  await withStore(
    `
    delete st.refresh;
    await invoke('agent_save_profile', { id: 'commit-ia', name: 'Agente de commits', command: args[0], args: [args[1], args[2]], env: {} });
    await st.refresh();
    st.setDefaultAgent('commit-ia');
  `,
    process.execPath,
    join(import.meta.dirname, 'fixtures/commit-ai-agent.ts'),
    received,
  );
}, 60_000);

it('commit: el agente recibe solo lo elegido, el borrador y el estilo; Ctrl+Z recupera el borrador', async () => {
  const head = git('rev-parse', 'HEAD');
  await s.browser.$(`${COMMIT} textarea`).click();
  // Sin letras repetidas seguidas: el controlador puede perder una
  await s.browser.keys('mi texto'.split(''));
  const prompt = await generate(COMMIT);
  expect(prompt).toContain('+cambio elegido');
  expect(prompt).not.toContain('cambio ajeno');
  expect(prompt).toContain('mi texto');
  expect(prompt).toContain('- docs: tres');
  expect(git('rev-parse', 'HEAD')).toBe(head);
  // La sesión es interna: no aparece entre las conversaciones ni como chat de la nota
  expect(await withStore('return [st.conversations.length, st.noteChat]')).toEqual([0, null]);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/commit-ia.png`);

  await s.browser.keys(['Control', 'z']);
  await until(async () => (await value(COMMIT)) === 'mi texto', 'Ctrl+Z no recuperó el borrador');
}, 60_000);

it('commit: un archivo nuevo aparece con el diálogo abierto sin borrar el mensaje ni la selección', async () => {
  write('nuevo.md', '# Nuevo\n');
  await until(
    () => s.browser.execute(() => !!document.querySelector('.git-commit-dialog .git-commit-file-item[title="nuevo.md"]')) as Promise<boolean>,
    'el diálogo no se enteró del archivo nuevo',
  );
  expect(await value(COMMIT)).toBe('mi texto');
  const checked = await s.browser.execute(() =>
    [...document.querySelectorAll('.git-commit-dialog .git-commit-file-item.checked')].map((e) => e.getAttribute('title')),
  );
  expect(checked).toEqual(['nota.md']);
}, 60_000);

it('commit: se puede detener, y luego confirmar con el mensaje generado', async () => {
  await s.browser.$(`${COMMIT} textarea`).setValue('LENTO');
  rmSync(received, { force: true });
  await press(`${COMMIT} [data-testid="commit-ai"]`);
  await until(() => existsSync(received), 'el agente no recibió el pedido');
  expect(await state(COMMIT)).toBe('working');
  await press(`${COMMIT} [data-testid="commit-ai"]`);
  await until(async () => (await state(COMMIT)) === 'idle', 'no se detuvo');
  expect(await value(COMMIT)).toBe('LENTO');
  expect(await s.browser.$(`${COMMIT} [data-testid="commit-ai-error"]`).isExisting()).toBe(false);

  await s.browser.$(`${COMMIT} textarea`).setValue('otra cosa');
  await generate(COMMIT);
  await press(`${COMMIT} .git-commit-btn.submit`);
  await until(() => git('log', '-1', '--format=%s') === 'feat: mensaje de la IA', 'no se hizo el commit');
  expect(git('show', '--name-only', '--format=', 'HEAD')).toBe('nota.md');
}, 60_000);

it('squash: recibe los mensajes y los cambios de los commits que une', async () => {
  await s.browser.$(COMMIT).waitForExist({ timeout: 10_000, reverse: true });
  await openLog();
  await choose('docs: tres', 'squash');
  await s.browser.$(`${SQUASH} textarea`).waitForExist({ timeout: 10_000 });
  const prompt = await generate(SQUASH);
  expect(prompt).toContain('docs: tres\n---\nfeat: mensaje de la IA');
  expect(prompt).toContain('+cambio elegido');
  expect(prompt).not.toContain('Draft written by the user');
  expect(prompt).not.toContain('cambio ajeno');
  await press(`${SQUASH} .prompt-actions button[type="button"]`);
}, 60_000);

it('merge: con los conflictos resueltos recibe los commits que trae', async () => {
  git('checkout', '-q', 'otra.md');
  await choose('feat: de la rama', 'merge');
  await press('.repo-log-prompt [data-action="confirm"]');
  await press(`${MERGE} .git-merge-row[data-path="nota.md"] [data-action="take-theirs"]`);
  await s.browser.$(`${MERGE} textarea`).waitForExist({ timeout: 15_000 });
  const prompt = await generate(MERGE);
  expect(prompt).toContain('feat: de la rama');
  expect(prompt).toContain('+de la rama');
  expect(existsSync(join(vault, '.git', 'MERGE_HEAD'))).toBe(true);
  await press(`${MERGE} [data-action="commit-merge"]`);
  await until(() => git('rev-list', '--parents', '-1', 'HEAD').split(' ').length === 3, 'no hay commit de merge');
  expect(git('log', '-1', '--format=%s')).toBe('feat: mensaje de la IA');
}, 60_000);
