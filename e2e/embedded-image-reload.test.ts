// Una imagen incrustada en una nota se refresca cuando cambia en disco, en lectura y en edición.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

let s: Session;
let base: string;
let vault: string;
const svg = (w: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20"><rect width="${w}" height="20" fill="red"/></svg>`;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-embedreload-'));
  vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  mkdirSync(join(vault, 'img'));
  writeFileSync(join(vault, 'img', 'dibujo.svg'), svg(40));
  writeFileSync(join(vault, 'img', 'otra.svg'), svg(33));
  writeFileSync(join(vault, 'nota.md'), '# Nota\n\ntexto\n\n![](img/dibujo.svg)\n\n![[otra.svg]]\n\nfin\n');
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.$('.file-tree-item[data-path="nota.md"]').click();
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const images = (selector: string) =>
  s.browser.execute(
    (sel: string) => [...document.querySelectorAll<HTMLImageElement>(sel)].map((i) => ({ width: i.naturalWidth, src: i.src })),
    selector,
  ) as Promise<{ width: number; src: string }[]>;
const waitWidths = (selector: string, widths: number[]) =>
  s.browser.waitUntil(async () => JSON.stringify((await images(selector)).map((i) => i.width)) === JSON.stringify(widths), {
    timeout: 15_000,
    timeoutMsg: `${selector} no llegó a ${widths}`,
  });

it('en lectura se actualiza sola, sin volver a pedir las demás', async () => {
  await waitWidths('.reading-image-el', [40, 33]);
  const other = (await images('.reading-image-el'))[1].src;
  writeFileSync(join(vault, 'img', 'dibujo.svg'), svg(90));
  await waitWidths('.reading-image-el', [90, 33]);
  expect((await images('.reading-image-el'))[1].src).toBe(other);
}, 60_000);

it('en edición también, y se recupera si el archivo se borra y se vuelve a crear', async () => {
  await s.browser.$('.editor-header .view-toggle-btn').click();
  await waitWidths('.cm-image-element', [90, 33]);
  writeFileSync(join(vault, 'img', 'dibujo.svg'), svg(120));
  await waitWidths('.cm-image-element', [120, 33]);
  rmSync(join(vault, 'img', 'dibujo.svg'));
  await s.browser.$('.cm-image-error').waitForExist({ timeout: 10_000 });
  writeFileSync(join(vault, 'img', 'dibujo.svg'), svg(70));
  await waitWidths('.cm-image-element', [70, 33]);
  expect(await s.browser.$('.cm-image-error').isExisting()).toBe(false);
}, 60_000);
