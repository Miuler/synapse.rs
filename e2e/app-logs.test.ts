// Configuración de logs en JSONL desde Ajustes y visor de logs con grilla filtrable
// accesible tanto desde Ajustes como desde la paleta de comandos.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Key } from 'webdriverio';
import { startApp, type Session } from './harness';

let s: Session;

beforeAll(async () => {
  s = await startApp({ 'nota.md': '# Nota\n' });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

it('configura nivel y retención de logs en Ajustes y abre el visor desde ahí', async () => {
  await s.browser.$('[aria-label="Configuración"]').click();
  await s.browser.$('.settings-panel').waitForDisplayed({ timeout: 5_000 });

  const buttons = await s.browser.$$('.settings-nav-item');
  for (const b of buttons) {
    if ((await b.getText()).trim() === 'Logs') {
      await b.click();
      break;
    }
  }

  const levelSelect = s.browser.$('.log-level-select');
  await levelSelect.waitForDisplayed({ timeout: 5_000 });
  await levelSelect.selectByAttribute('value', 'warn');

  const maxSize = s.browser.$('.log-max-size-input');
  await maxSize.setValue('12');
  await s.browser.keys(Key.Tab);

  const maxFiles = s.browser.$('.log-max-files-input');
  await maxFiles.setValue('5');
  await s.browser.keys(Key.Tab);

  const cfgPath = join(s.home, '.config/synapsers/logging.json');
  await s.browser.waitUntil(
    () => {
      if (!existsSync(cfgPath)) return false;
      try {
        const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
        return parsed.level === 'warn' && parsed.maxFileSizeMb === 12 && parsed.maxFiles === 5;
      } catch {
        return false;
      }
    },
    { timeout: 5_000, timeoutMsg: 'logging.json no guardó la configuración esperada' },
  );

  // Abrir el visor de logs desde la sección de Ajustes
  await s.browser.$('.open-log-viewer-btn').click();
  await s.browser.$('.log-viewer-dialog').waitForDisplayed({ timeout: 5_000 });
  expect(await s.browser.$('.log-level-chip.level-error').isExisting()).toBe(true);
  expect(await s.browser.$('.log-level-chip.level-info').isExisting()).toBe(true);

  await s.browser.$('.log-close-btn').click();
  await s.browser.$('.log-viewer-dialog').waitForExist({ reverse: true, timeout: 5_000 });
});

it('abre el visor de logs directamente desde la paleta de comandos', async () => {
  await s.browser.keys(['Control', 'p']);
  const input = s.browser.$('.palette-container input');
  await input.waitForDisplayed({ timeout: 5_000 });
  await input.setValue('Ver logs');
  await s.browser.waitUntil(
    async () => (await s.browser.$('.command-item[data-selected] .command-name').getText()).includes('Ver logs'),
    { timeout: 5_000, timeoutMsg: 'el comando Ver logs no apareció en la paleta' },
  );
  await s.browser.keys(Key.Enter);
  await s.browser.$('.log-viewer-dialog').waitForDisplayed({ timeout: 5_000 });

  // Se abre con su tamaño y se estrecha arrastrando el borde derecho (centrado: cambia por los dos lados)
  const width = () => s.browser.execute(() => (document.querySelector('.log-viewer-dialog') as HTMLElement).offsetWidth) as Promise<number>;
  const before = await width();
  expect(before).toBeGreaterThanOrEqual(600);
  await s.browser.execute(() => {
    const edge = document.querySelector('.log-viewer-dialog .dialog-resize.e') as HTMLElement;
    const fire = (target: EventTarget, type: string, clientX: number) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY: 200 }));
    fire(edge, 'pointerdown', 800);
    fire(window, 'pointermove', 780);
    fire(window, 'pointerup', 780);
  });
  await s.browser.waitUntil(async () => (await width()) === before - 40, { timeout: 5_000, timeoutMsg: 'el visor no cambió de ancho' });

  await s.browser.$('.log-close-btn').click();
  await s.browser.$('.log-viewer-dialog').waitForExist({ reverse: true, timeout: 5_000 });
});
