// Quick Open se cierra al abrir un archivo con su ruta completa pegada, también si el archivo es un
// diagrama pesado que ocupa el hilo principal mientras el diálogo se desmonta.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from './harness';

function sequence(n: number): string {
  const lines = ['sequenceDiagram', '  autonumber', '  participant A as API', '  participant B as Scheduler', '  participant C as DB'];
  for (let i = 0; i < n; i++) {
    lines.push(`  A->>B: POST /sync/${i}`, '  alt no existe', `    B->>C: guardar ${i}`, '  else existe', '    Note over B: No se ejecuta acción', '  end');
  }
  return lines.join('\n') + '\n';
}

const DELAYS = [0, 20, 60, 150, 400, 1500];
const pathOf = (i: number) => `src/sequences/BS ACH Operations V2 - Scheduler (next day) ${i}.mmd`;
const DIALOG = '.quick-open-container:not(.is-inline)';

let s: Session;

beforeAll(async () => {
  const files: Record<string, string> = { 'Especificación v1.0.0.md': '# Especificación\n\nTexto\n' };
  DELAYS.forEach((_, i) => (files[pathOf(i)] = sequence(60)));
  s = await startApp(files);
  const item = s.browser.$('.file-tree-item[data-path="Especificación v1.0.0.md"]');
  await item.waitForExist({ timeout: 30_000 });
  await item.click();
}, 120_000);

afterAll(async () => {
  await s?.close();
});

it.each(DELAYS.map((d, i) => [d, i]))('se cierra al pulsar Enter %i ms después de pegar la ruta', async (delay, i) => {
  await s.browser.keys(['Control', 'o']);
  await s.browser.$(`${DIALOG} input`).waitForExist({ timeout: 10_000 });
  await s.browser.pause(400);
  await s.browser.execute(
    (sel: string, path: string, ms: number) => {
      const w = window as unknown as { __errs: string[] };
      w.__errs = [];
      window.addEventListener('error', (e) => w.__errs.push(`${e.message}\n${e.error?.stack ?? ''}`));
      window.addEventListener('unhandledrejection', (e) => w.__errs.push(`rej ${e.reason?.stack ?? e.reason}`));
      const input = document.querySelector<HTMLInputElement>(`${sel} input`)!;
      input.focus();
      input.select();
      document.execCommand('insertText', false, path);
      setTimeout(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })), ms);
    },
    DIALOG, pathOf(i), delay,
  );
  await s.browser.$(`.tab-title-container[data-path="${pathOf(i)}"]`).waitForExist({ timeout: 15_000 });
  await s.browser.$(DIALOG).waitForExist({ reverse: true, timeout: 5_000 }).catch(async () => {
    console.log('ATASCADO', delay, await s.browser.execute((sel: string) => {
      const d = document.querySelector(sel)!;
      return JSON.stringify({ html: d.outerHTML.slice(0, 500), anims: d.getAnimations().map((a) => [a.playState, a.pending]), errs: (window as any).__errs });
    }, DIALOG));
  });
  expect(await s.browser.$(DIALOG).isExisting()).toBe(false);
});

it('se cierra con Escape y no deja la página bloqueada', async () => {
  await s.browser.keys(['Control', 'o']);
  await s.browser.$(`${DIALOG} input`).waitForExist({ timeout: 10_000 });
  await s.browser.pause(300);
  await s.browser.keys(['Escape']);
  await s.browser.$(DIALOG).waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.pause(300);
  const body = await s.browser.execute(() => ({
    pe: getComputedStyle(document.body).pointerEvents,
    overflow: document.body.style.overflow,
    backdrop: !!document.querySelector('.quick-open-backdrop'),
  }));
  expect(body).toEqual({ pe: 'auto', overflow: '', backdrop: false });
  // Se puede volver a abrir
  await s.browser.keys(['Control', 'o']);
  await s.browser.$(`${DIALOG} input`).waitForExist({ timeout: 10_000 });
  await s.browser.keys(['Escape']);
  await s.browser.$(DIALOG).waitForExist({ reverse: true, timeout: 5_000 });
});
