// Capturas para el video promocional, con una bóveda de demostración de más de 10 000 notas.
// No es una prueba de regresión: solo corre con E2E_SHOTS=/ruta.
import { afterAll, beforeAll, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Key } from 'webdriverio';
import { startAppOnVault, writeVault, type Session } from '../harness';

const SHOTS = process.env.E2E_SHOTS;
let s: Session;
let base: string;

beforeAll(async () => {
  if (!SHOTS) return;
  base = mkdtempSync(join(tmpdir(), 'synapse-video-'));
  const vault = join(base, 'tienda-online');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...args], { cwd: vault });
  const commit = (message: string, files: Record<string, string>) => {
    writeVault(vault, files);
    git('add', '.');
    git('commit', '-qm', message);
  };

  const topics = ['pedidos', 'pagos', 'envios', 'catalogo', 'clientes', 'inventario', 'facturacion', 'soporte'];
  const notes: Record<string, string> = {};
  for (let i = 0; i < 10_400; i++) {
    const topic = topics[i % topics.length];
    notes[`notas/${topic}/${topic}-${String(i).padStart(5, '0')}.md`] = `# Nota ${i} de ${topic}\n\nDetalle del servicio de ${topic}.\n`;
  }
  writeVault(vault, { 'README.md': '# Tienda online\n\nBóveda de demostración.\n' });
  git('init', '-q', '-b', 'main');
  commit('docs: notas iniciales del equipo', notes);
  commit('feat(arquitectura): diagrama de contenedores', {
    'arquitectura/contenedores.d2': 'web -> api: HTTPS\napi -> db: SQL\n',
  });
  commit('feat(api): contrato de pedidos', {
    'api/orderSequence.mmd': 'sequenceDiagram\n  Web->>API: POST /pedidos\n  API-->>Web: 201\n',
    'arquitectura/orderSeq-contexto.d2': 'cliente -> tienda\n',
  });
  git('tag', 'v1.0.0');
  git('checkout', '-qb', 'feature/pagos');
  commit('feat(pagos): integrar la pasarela', { 'arquitectura/pagos.d2': 'api -> pasarela: cobra\n' });
  commit('docs(pagos): registrar la decisión', { 'adr/adr-0003-pagos.md': '# ADR-0003 · Pasarela externa\n\nUsamos una pasarela externa.\n' });
  git('checkout', '-q', 'main');
  git('checkout', '-qb', 'feature/cache');
  commit('perf(api): añadir caché de catálogo', { 'arquitectura/cache.d2': 'api -> cache\n' });
  git('checkout', '-q', 'main');
  commit('docs: guía de soporte', { 'soporte/guia.md': '# Guía de soporte\n' });
  git('merge', '-q', '--no-ff', '--no-edit', 'feature/pagos');
  git('merge', '-q', '--no-ff', '--no-edit', 'feature/cache');
  git('tag', 'v1.1.0');
  commit('feat(arquitectura): broker de eventos', {
    'arquitectura/contenedores.d2': 'web -> api: HTTPS\napi -> db: SQL\napi -> broker: publica eventos\n',
  });
  writeVault(vault, {
    'soporte/pedido-demo.md': '# Pedido de demostración\n\nSeguimiento de un pedido con pago rechazado.\n',
  });
  writeFileSync(join(vault, 'soporte/contrato.docx'), readFileSync(join(import.meta.dirname, '../fixtures/informe.docx')));

  s = await startAppOnVault(vault, { isolated: true });
  await s.browser.setWindowSize(1920, 1080);
  await s.browser.execute(() => localStorage.setItem('synapse_settings', JSON.stringify({ vimMode: false, theme: 'dark' })));
  await s.browser.refresh();
  await s.browser.$('.file-tree-item.folder[data-path="arquitectura"]').waitForExist({ timeout: 90_000 });
  // tiempo para que termine el índice de búsqueda
  await s.browser.pause(20_000);
}, 400_000);

afterAll(async () => {
  await s?.close();
  if (base) rmSync(base, { recursive: true, force: true });
});

const shot = (name: string) => s.browser.saveScreenshot(`${SHOTS}/${name}.png`);

async function quickOpen(query: string, name: string) {
  await s.browser.keys([Key.Ctrl, 'o']);
  const input = s.browser.$('.quick-open-container:not(.is-inline) input');
  await input.waitForExist({ timeout: 10_000 });
  await input.setValue(query);
  await s.browser
    .waitUntil(() => s.browser.execute(() => !document.body.innerText.includes('Buscando...')) as Promise<boolean>, { timeout: 30_000 })
    .catch(() => console.log('SIGUE BUSCANDO', query));
  await s.browser.pause(800);
  await shot(name);
  await s.browser.keys(['Escape']);
  await input.waitForExist({ reverse: true, timeout: 5_000 });
}

it('árbol con miles de archivos', async () => {
  if (!SHOTS) return;
  await s.browser.$('.file-tree-item.folder[data-path="notas"]').click();
  await s.browser.$('.file-tree-item.folder[data-path="notas/catalogo"]').click();
  await s.browser.pause(1500);
  await shot('video_arbol');
});

it('quick open y búsqueda en el contenido', async () => {
  if (!SHOTS) return;
  await quickOpen('kind:word', 'video_quick_kind');
  await quickOpen('orderSeq', 'video_quick_camel');
  await s.browser.keys([Key.Ctrl, Key.Shift, 'f']);
  const input = s.browser.$('input[placeholder*="Ctrl+Shift+F"]');
  await input.waitForExist({ timeout: 5_000 });
  await input.setValue('servicio pagos');
  await s.browser.$('.fts-hit-item').waitForExist({ timeout: 60_000 });
  await s.browser.pause(1000);
  await shot('video_fulltext');
  await s.browser.keys(['Escape']);
}, 120_000);

it('git log con ramas', async () => {
  if (!SHOTS) return;
  await s.browser.execute(() => {
    const el = document.querySelector('.git-branch-badge')!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  });
  await s.browser.$('.vault-git-log').waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => (document.querySelector('.vault-git-log') as HTMLElement).click());
  await s.browser.pause(4000);
  await shot('video_git_log');
}, 60_000);
