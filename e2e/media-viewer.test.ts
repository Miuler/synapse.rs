// Reproductor de vídeo y audio: cada formato se carga y avanza, se refresca al cambiar en disco sin
// perder la posición, avisa si está dañado y se detiene al cerrar la pestaña.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

const FIXTURES = join(import.meta.dirname, 'fixtures/media');
const FILES = ['clip.mp4', 'clip.webm', 'voz.mp3', 'voz.ogg', 'voz.wav'];

let s: Session;
let base: string;
let vault: string;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-media-'));
  vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  for (const file of FILES) copyFileSync(join(FIXTURES, file), join(vault, file));
  writeFileSync(join(vault, 'roto.mp4'), 'esto no es un vídeo');
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="clip.mp4"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const viewer = (file: string) => `.media-viewer[data-path="${file}"]`;
const open = (file: string) => s.browser.$(`.file-tree-item[data-path="${file}"]`).click();
const state = (file: string, value: string) => s.browser.$(`${viewer(file)}[data-state="${value}"]`).waitForExist({ timeout: 20_000 });
const media = (file: string) =>
  s.browser.execute((sel: string) => {
    const m = document.querySelector<HTMLVideoElement>(`${sel} video, ${sel} audio`)!;
    return { tag: m.tagName, width: m.videoWidth ?? 0, duration: m.duration, time: m.currentTime };
  }, viewer(file));

it.each(FILES)('reproduce %s', async (file) => {
  await open(file);
  await state(file, 'ready');
  const { tag, width, duration } = await media(file);
  expect(tag).toBe(file.startsWith('clip') ? 'VIDEO' : 'AUDIO');
  if (tag === 'VIDEO') expect(width).toBe(file === 'clip.mp4' ? 64 : 96);
  expect(duration).toBeGreaterThan(3.5);
  await s.browser.execute((sel: string) => {
    const m = document.querySelector<HTMLMediaElement>(`${sel} video, ${sel} audio`)!;
    m.muted = true;
    void m.play();
  }, viewer(file));
  await s.browser.waitUntil(async () => (await media(file)).time > 0.3, { timeout: 10_000, timeoutMsg: 'no avanza' });
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/media-${file}.png`);
}, 40_000);

it('al cambiar en disco se recarga y sigue en el mismo punto', async () => {
  await open('clip.mp4');
  await s.browser.execute((sel: string) => {
    const m = document.querySelector<HTMLMediaElement>(`${sel} video`)!;
    m.pause();
    m.currentTime = 2;
  }, viewer('clip.mp4'));
  await s.browser.waitUntil(async () => (await media('clip.mp4')).time === 2, { timeout: 5_000 });
  copyFileSync(join(FIXTURES, 'clip.webm'), join(vault, 'clip.mp4'));
  await s.browser.waitUntil(async () => (await media('clip.mp4')).width === 96, { timeout: 15_000, timeoutMsg: 'siguió el vídeo anterior' });
  await s.browser.waitUntil(async () => Math.abs((await media('clip.mp4')).time - 2) < 0.3, { timeout: 5_000, timeoutMsg: 'perdió la posición' });
}, 40_000);

it('si el webview no reproduce asset://, lo carga en memoria', async () => {
  await s.browser.execute(() => {
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      ...src,
      set(url: string) {
        src.set!.call(this, url.startsWith('asset:') ? 'asset://localhost/no-existe' : url);
      },
    });
  });
  copyFileSync(join(FIXTURES, 'clip.mp4'), join(vault, 'memoria.mp4'));
  await s.browser.$('.file-tree-item[data-path="memoria.mp4"]').waitForExist({ timeout: 10_000 });
  await open('memoria.mp4');
  await state('memoria.mp4', 'ready');
  expect((await media('memoria.mp4')).width).toBe(64);
  expect(await s.browser.execute((sel: string) => document.querySelector<HTMLVideoElement>(`${sel} video`)!.currentSrc, viewer('memoria.mp4'))).toMatch(/^blob:/);
}, 40_000);

it('un archivo dañado muestra el error', async () => {
  await open('roto.mp4');
  await state('roto.mp4', 'error');
  expect(await s.browser.$(`${viewer('roto.mp4')} .media-error`).getText()).toContain('dañado');
});

it('al cerrar la pestaña deja de sonar', async () => {
  await open('voz.mp3');
  await s.browser.execute((sel: string) => {
    const m = document.querySelector<HTMLMediaElement>(`${sel} audio`)!;
    m.loop = true;
    void m.play();
    (window as unknown as { __m: unknown }).__m = m;
  }, viewer('voz.mp3'));
  await s.browser.keys(['Control', 'w']);
  await s.browser.$(viewer('voz.mp3')).waitForExist({ reverse: true, timeout: 10_000 });
  const after = await s.browser.execute(() => {
    const m = (window as unknown as { __m: HTMLMediaElement }).__m;
    return { paused: m.paused, src: m.getAttribute('src') };
  });
  expect(after).toEqual({ paused: true, src: null });
});
