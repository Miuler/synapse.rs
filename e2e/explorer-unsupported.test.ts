// Explorador: el botón de archivos no soportados los muestra en el árbol y deja ir a cada uno.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

let s: Session;
let base: string;
let vault: string;
let calls: string;
const path = process.env.PATH;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-unsupported-'));
  vault = join(base, 'vault');
  calls = join(base, 'busctl.log');
  const bin = join(base, 'bin');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  mkdirSync(join(vault, 'media'));
  mkdirSync(bin);
  writeFileSync(join(vault, 'nota.md'), '# Nota\n');
  writeFileSync(join(vault, 'media', 'intro.mkv'), 'x');
  writeFileSync(join(vault, 'media', 'song.aiff'), 'x');
  writeFileSync(join(vault, 'datos.bin'), 'x');
  // Un busctl falso: anota lo que se le pide y evita abrir el gestor de archivos real
  writeFileSync(join(bin, 'busctl'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\n`);
  chmodSync(join(bin, 'busctl'), 0o755);
  process.env.PATH = `${bin}${delimiter}${path}`;
  s = await startAppOnVault(vault).finally(() => (process.env.PATH = path));
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const row = (file: string) => s.browser.$(`.file-tree-item[data-path="${file}"]`);
const revealed = () => (existsSync(calls) ? readFileSync(calls, 'utf8') : '');

it('el botón muestra en el árbol los archivos que la app no sabe abrir', async () => {
  // La carpeta se abre antes: al activar el botón se vuelve a cargar
  await row('media').click();
  expect(await row('datos.bin').isExisting()).toBe(false);
  await s.browser.$('.unsupported-files-btn').click();
  for (const file of ['datos.bin', 'media/intro.mkv', 'media/song.aiff']) {
    await row(file).waitForExist({ timeout: 10_000 });
    expect(await row(file).getAttribute('class')).toContain('is-unsupported');
  }
  expect(await row('nota.md').getAttribute('class')).not.toContain('is-unsupported');
});

it('los que se crean o borran fuera de la app se actualizan solos', async () => {
  writeFileSync(join(vault, 'nuevo.bin'), 'x');
  writeFileSync(join(vault, 'media', 'nuevo.mkv'), 'x');
  await row('nuevo.bin').waitForExist({ timeout: 10_000 });
  await row('media/nuevo.mkv').waitForExist({ timeout: 10_000 });
  mkdirSync(join(vault, 'salida'));
  await row('salida').waitForExist({ timeout: 10_000 });
  rmSync(join(vault, 'nuevo.bin'));
  rmSync(join(vault, 'salida'), { recursive: true });
  await row('nuevo.bin').waitForExist({ reverse: true, timeout: 10_000 });
  await row('salida').waitForExist({ reverse: true, timeout: 10_000 });
});

it('al pulsar uno se muestra en el gestor de archivos, sin abrir pestaña', async () => {
  await row('media/song.aiff').click();
  await s.browser.waitUntil(async () => revealed().includes(`file://${join(vault, 'media', 'song.aiff')}`), {
    timeout: 5_000,
    timeoutMsg: 'no se pidió mostrar el archivo',
  });
  expect(await s.browser.$('.tab-title-container[data-path="media/song.aiff"]').isExisting()).toBe(false);
});

it('al pulsar de nuevo el botón se ocultan', async () => {
  await s.browser.$('.unsupported-files-btn').click();
  await row('datos.bin').waitForExist({ reverse: true, timeout: 10_000 });
  expect(await row('media/song.aiff').isExisting()).toBe(false);
  expect(await row('nota.md').isExisting()).toBe(true);
});
