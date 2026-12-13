// Temas y fragmentos CSS de la bóveda: se eligen en Configuración, se aplican sin reiniciar y quedan
// guardados en .synapse/appearance.json.
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

let s: Session;

beforeAll(async () => {
  s = await startApp({
    'nota.md': '# Hola\n',
    '.synapse/themes/rojo.css': ':root, html[data-theme] { --accent: rgb(255, 0, 0); }\n',
    '.synapse/snippets/titulos.css': '.markdown-body h1 { letter-spacing: 7px; }\n',
  }, { isolated: true });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(() => s?.close());

const accent = () =>
  s.browser.execute(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()) as Promise<string>;

it('elegir un tema y activar un fragmento cambia el aspecto y se guarda', async () => {
  const before = await accent();
  expect(before).not.toBe('rgb(255, 0, 0)');

  await s.browser.$('[aria-label="Configuración"]').click();
  await s.browser.$('.settings-panel').waitForDisplayed({ timeout: 5_000 });
  await s.browser.$('.custom-theme-select option[value="rojo"]').waitForExist({ timeout: 5_000 });
  await s.browser.$('.custom-theme-select').selectByAttribute('value', 'rojo');
  await s.browser.waitUntil(async () => (await accent()) === 'rgb(255, 0, 0)', {
    timeout: 5_000,
    timeoutMsg: 'el tema no cambió --accent',
  });

  await s.browser.$('.snippet-toggle[data-snippet="titulos"]').click();
  await s.browser.waitUntil(
    async () =>
      (await s.browser.execute(() => document.getElementById('synapse-custom-css')?.textContent ?? '')).includes('letter-spacing: 7px'),
    { timeout: 5_000, timeoutMsg: 'el fragmento no se inyectó' },
  );

  const config = JSON.parse(readFileSync(join(s.vault, '.synapse/appearance.json'), 'utf8'));
  expect(config).toEqual({ theme: 'rojo', snippets: ['titulos'] });

  // Volver a «Ninguno» quita el tema
  await s.browser.$('.custom-theme-select').selectByAttribute('value', '');
  await s.browser.waitUntil(async () => (await accent()) === before, { timeout: 5_000 });
});

it('un fragmento cambia títulos en lectura y edición, la fuente del texto y el ícono de carpeta', async () => {
  const svg = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="red"/></svg>');
  const css = `:root { --h1-color: rgb(0, 128, 0); --h1-size: 40px; --font-text: "Courier New"; --icon-folder: url("data:image/svg+xml,${svg}"); }\n`;
  writeFileSync(join(s.vault, '.synapse/snippets/estilo.css'), css);
  mkdirSync(join(s.vault, 'carpeta'), { recursive: true });
  writeFileSync(join(s.vault, 'carpeta/x.md'), 'x\n');
  await s.browser.$('.appearance-reload').click();
  await s.browser.$('.snippet-toggle[data-snippet="estilo"]').waitForExist({ timeout: 5_000 });
  await s.browser.$('.snippet-toggle[data-snippet="estilo"]').click();
  await s.browser.keys('Escape');

  await s.browser.$('.file-tree-item[data-path="nota.md"]').click();
  // Lectura
  await s.browser.$('.md-view-btn').click();
  await s.browser.$('.view-item.mode-reading').click();
  await s.browser.$('.markdown-body h1').waitForExist({ timeout: 10_000 });
  const reading = (await s.browser.execute(() => {
    const h = getComputedStyle(document.querySelector('.markdown-body h1')!);
    return { color: h.color, size: h.fontSize, font: getComputedStyle(document.querySelector('.markdown-body')!).fontFamily };
  })) as { color: string; size: string; font: string };
  expect(reading.color).toBe('rgb(0, 128, 0)');
  expect(reading.size).toBe('40px');
  expect(reading.font).toContain('Courier New');
  // Edición
  await s.browser.$('.md-view-btn').click();
  await s.browser.$('.view-item.mode-live').click();
  await s.browser.waitUntil(
    async () =>
      (await s.browser.execute(() => {
        // El estilo del título envuelve toda la línea («# Hola»), con la marca «#» en un span interno
        const span = [...document.querySelectorAll('.cm-line span')].find((e) => e.textContent?.trim().endsWith('Hola'));
        return span ? getComputedStyle(span).color : null;
      })) === 'rgb(0, 128, 0)',
    { timeout: 5_000, timeoutMsg: 'el título del editor no tomó --h1-color' },
  );
  // Ícono de carpeta reemplazado
  await s.browser.waitUntil(
    async () => (await s.browser.$('.file-tree-item[data-path="carpeta"] .synapse-folder-custom').isExisting()),
    { timeout: 10_000, timeoutMsg: 'el ícono de carpeta no se reemplazó' },
  );
});

it('el tema integrado «Papel» se aplica sin archivo en la bóveda y las zonas públicas existen', async () => {
  // Quitar el fragmento del caso anterior para ver el ícono del tema
  await s.browser.$('[aria-label="Configuración"]').click();
  await s.browser.$('.settings-panel').waitForDisplayed({ timeout: 5_000 });
  await s.browser.$('.snippet-toggle[data-snippet="estilo"]').click();
  await s.browser.$('.appearance-reload').click();
  await s.browser.$('.custom-theme-select option[value="papel"]').waitForExist({ timeout: 5_000 });
  await s.browser.$('.custom-theme-select').selectByAttribute('value', 'papel');
  await s.browser.waitUntil(
    async () =>
      (await s.browser.execute(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim())) ===
      ((await s.browser.execute(() => document.documentElement.dataset.theme)) === 'dark' ? '#1e1d1a' : '#f7f1e3'),
    { timeout: 5_000, timeoutMsg: 'el tema Papel no cambió --bg-primary' },
  );
  await s.browser.keys('Escape');
  const zones = (await s.browser.execute(() =>
    ['.synapse-app', '.synapse-ribbon', '.synapse-sidebar', '.synapse-explorer-item', '.synapse-header', '.synapse-tab', '.synapse-main', '.synapse-note-title', '.synapse-editor', '.synapse-statusbar'].filter(
      (sel) => !document.querySelector(sel),
    ),
  )) as string[];
  expect(zones).toEqual([]);
});

it('los temas globales de ~/.config/synapsers/themes y de carpetas agregadas aparecen al reescanear', async () => {
  const accentOf = () => accent();
  // Carpeta por defecto: la app la crea y la registra en config.jsonc al iniciar
  const defaultDir = join(s.home, '.config/synapsers/themes');
  mkdirSync(defaultDir, { recursive: true });
  writeFileSync(
    join(defaultDir, 'verde.css'),
    '/*\n * @nombre Verde Global\n */\n:root, html[data-theme] { --accent: rgb(0, 200, 0); }\n',
  );
  // Otra carpeta que el usuario agrega desde Configuración
  const extra = join(s.home, 'mis-temas');
  mkdirSync(extra, { recursive: true });
  writeFileSync(join(extra, 'azul.css'), ':root, html[data-theme] { --accent: rgb(0, 0, 210); }\n');

  await s.browser.$('[aria-label="Configuración"]').click();
  await s.browser.$('.settings-panel').waitForDisplayed({ timeout: 5_000 });
  await s.browser.$('.theme-dirs-rescan').click();
  await s.browser.$('.custom-theme-select option[value="verde"]').waitForExist({ timeout: 5_000 });
  expect(await s.browser.$('.custom-theme-select option[value="verde"]').getText()).toBe('Verde Global');
  // Las capas integradas también se combinan con los temas globales
  await s.browser.$('.custom-theme-select option[value="verde-islas"]').waitForExist({ timeout: 5_000 });

  await s.browser.$('.theme-dir-input').setValue('~/mis-temas');
  await s.browser.$('.theme-dir-add-btn').click();
  await s.browser.$('.custom-theme-select option[value="azul"]').waitForExist({ timeout: 5_000 });
  await s.browser.$('.custom-theme-select').selectByAttribute('value', 'azul');
  await s.browser.waitUntil(async () => (await accentOf()) === 'rgb(0, 0, 210)', { timeout: 5_000 });

  // La carpeta por defecto se muestra fija (sin «Quitar») y no se guarda en la lista
  expect(await s.browser.$('.theme-dir-default .theme-dir-remove').isExisting()).toBe(false);
  const config = readFileSync(join(s.home, '.config/synapsers/config.jsonc'), 'utf8');
  expect(config).not.toContain('"~/.config/synapsers/themes"');
  expect(config).toContain('"~/mis-temas"');

  // Quitar la carpeta la saca de la lista
  await s.browser.$('.theme-dir[data-dir="~/mis-temas"] .theme-dir-remove').click();
  await s.browser.waitUntil(async () => !(await s.browser.$('.custom-theme-select option[value="azul"]').isExisting()), {
    timeout: 5_000,
  });
  await s.browser.keys('Escape');
});

it('Ctrl+` abre la lista de temas y aplica el elegido', async () => {
  const selected = () =>
    s.browser.execute(() => document.querySelector('.theme-picker .command-item[data-selected]')?.getAttribute('data-theme-id'));
  const openPicker = async () => {
    // Por el código de la tecla: el acento grave es tecla muerta en algunas distribuciones
    await s.browser.execute(() =>
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Dead', code: 'Backquote', ctrlKey: true, bubbles: true, cancelable: true }),
      ),
    );
    await s.browser.$('.theme-picker').waitForDisplayed({ timeout: 5_000 });
  };
  await openPicker();
  await s.browser.keys('github'.split(''));
  await s.browser.waitUntil(async () => (await selected()) === 'github', { timeout: 5_000, timeoutMsg: 'no se resaltó GitHub' });
  await s.browser.keys('Enter');
  await s.browser.waitUntil(
    async () =>
      (await s.browser.execute(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())) ===
      ((await s.browser.execute(() => document.documentElement.dataset.theme)) === 'dark' ? '#7ee787' : '#1a7f37'),
    { timeout: 5_000, timeoutMsg: 'no se aplicó el tema GitHub' },
  );
  await s.browser.waitUntil(async () => !(await s.browser.$('.theme-picker').isExisting()), { timeout: 5_000 });
  // Búsqueda literal: «rosa» no resalta otro tema (y Neón se encuentra sin tilde)
  await openPicker();
  for (const [q, id] of [['rosa', 'rosa'], ['neon', 'neon'], ['stad', 'willemstad']]) {
    await s.browser.keys(['Control', 'a']);
    await s.browser.keys(q.split(''));
    await s.browser.waitUntil(async () => (await selected()) === id, { timeout: 5_000, timeoutMsg: `«${q}» no resaltó ${id}` });
  }
  await s.browser.keys('Escape');
  await s.browser.waitUntil(async () => !(await s.browser.$('.theme-picker').isExisting()), { timeout: 5_000 });
  // Al volver a abrirla, la fila del tema en uso está resaltada; ↓ pasa a la siguiente
  await openPicker();
  await s.browser.waitUntil(async () => (await selected()) === 'github', { timeout: 5_000, timeoutMsg: 'no se resaltó el tema en uso' });
  await s.browser.keys('ArrowDown');
  await s.browser.waitUntil(async () => (await selected()) === 'github-islas', { timeout: 5_000, timeoutMsg: '↓ no avanzó' });
  if (process.env.SHOT_DIR) await s.browser.saveScreenshot(`${process.env.SHOT_DIR}/picker.png`);
  await s.browser.keys('Escape');
  await s.browser.waitUntil(async () => !(await s.browser.$('.theme-picker').isExisting()), { timeout: 5_000 });
}, 30_000);
