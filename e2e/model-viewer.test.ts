// Visor de modelos 3D: un `.glb` generado aquí se abre, se mueve con el ratón, se refresca al cambiar
// en disco sin perder la cámara, avisa si está dañado y suelta WebGL al cerrar la pestaña.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';
import { canDrag, releaseMouse, xd } from './real-drag';

type Rgba = [number, number, number, number];

/** Un `.glb` con un cubo por color, uno al lado del otro; los que tienen alfa van como vidrio (`BLEND`). */
function glb(colors: Rgba[]): Buffer {
  const positions: number[] = [];
  const normals: number[] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [-1, 1]) {
      // Antihorario visto desde fuera de la cara
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
      for (const [u, v] of corners) {
        const p = [0, 0, 0];
        p[axis] = side;
        p[(axis + 1) % 3] = u * side;
        p[(axis + 2) % 3] = v;
        positions.push(...p);
        normals.push(...[0, 1, 2].map((i) => (i === axis ? side : 0)));
      }
    }
  }
  const bin = Buffer.from(new Float32Array([...positions, ...normals]).buffer);
  const half = bin.length / 2;
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: colors.map((_, i) => i) }],
      nodes: colors.map((_, i) => ({ mesh: i, translation: [i * 2.5, 0, 0] })),
      meshes: colors.map((_, i) => ({ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: i }] })),
      materials: colors.map((c) => ({
        pbrMetallicRoughness: { baseColorFactor: c, metallicFactor: 0, roughnessFactor: 0.8 },
        alphaMode: c[3] < 1 ? 'BLEND' : 'OPAQUE',
      })),
      accessors: [
        { bufferView: 0, componentType: 5126, count: 36, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] },
        { bufferView: 1, componentType: 5126, count: 36, type: 'VEC3' },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: half },
        { buffer: 0, byteOffset: half, byteLength: half },
      ],
      buffers: [{ byteLength: bin.length }],
    }),
  );
  const jsonChunk = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, ' ')]);
  const u32 = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    u32(0x46546c67, 2, 12 + 8 + jsonChunk.length + 8 + bin.length),
    u32(jsonChunk.length, 0x4e4f534a),
    jsonChunk,
    u32(bin.length, 0x004e4942),
    bin,
  ]);
}

const RED: Rgba = [0.8, 0.02, 0.02, 1];
const GREEN: Rgba = [0.02, 0.6, 0.02, 1];
const GLASS: Rgba = [0.05, 0.1, 0.9, 0.4];

let s: Session;
let base: string;
let file: string;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-model-'));
  const vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  file = join(vault, 'pieza.glb');
  writeFileSync(file, glb([RED, GLASS]));
  writeFileSync(join(vault, 'nota.md'), '# Nota\n');
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="pieza.glb"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

interface Shot {
  red: number;
  green: number;
  blue: number;
  /** Rectángulo que ocupa el modelo, en fracciones del lienzo. */
  box: { left: number; top: number; right: number; bottom: number };
  background: number[];
}

/** Lo que se ve en el visor: se analiza la captura (el lienzo de WebGL no se puede leer después de dibujar). */
async function look(): Promise<Shot> {
  const png = await s.browser.takeElementScreenshot(await s.browser.$('.model-viewer .model-canvas').elementId);
  return (await s.browser.execute(async (data: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const out = { red: 0, green: 0, blue: 0, box: { left: 1, top: 1, right: 0, bottom: 0 }, background: [...px.slice(0, 3)] };
    for (let i = 0; i < px.length; i += 4) {
      const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      const color = r > g + 40 && r > b + 40 ? 'red' : g > r + 40 && g > b + 40 ? 'green' : b > r + 25 && b > g + 10 ? 'blue' : null;
      if (!color) continue;
      out[color]++;
      const x = ((i / 4) % c.width) / c.width;
      const y = Math.floor(i / 4 / c.width) / c.height;
      out.box = { left: Math.min(out.box.left, x), top: Math.min(out.box.top, y), right: Math.max(out.box.right, x), bottom: Math.max(out.box.bottom, y) };
    }
    return out;
  }, png)) as Shot;
}

/** Espera a que la vista cumpla algo (la inercia de la cámara tarda unos fotogramas). */
async function until(check: (shot: Shot) => boolean, timeoutMsg: string): Promise<Shot> {
  let last!: Shot;
  await s.browser
    .waitUntil(async () => check((last = await look())), { timeout: 15_000, interval: 200 })
    .catch((e: Error) => {
      throw new Error(`${timeoutMsg}: ${JSON.stringify(last)} (${e.message})`);
    });
  return last;
}
/** La vista cuando ya no se mueve. */
async function settled(): Promise<Shot> {
  let before = '';
  return until((shot) => before === (before = JSON.stringify(shot)), 'la vista no se detuvo');
}
const near = (a: Shot, b: Shot) =>
  (['left', 'top', 'right', 'bottom'] as const).every((k) => Math.abs(a.box[k] - b.box[k]) < 0.02);
const state = (value: string) => s.browser.$(`.model-viewer[data-state="${value}"]`).waitForExist({ timeout: 15_000 });
const mouse = () => s.browser.action('pointer', { parameters: { pointerType: 'mouse' } });
async function dragModel(dx: number, dy: number) {
  const origin = await s.browser.$('.model-viewer .model-canvas');
  await mouse().move({ origin }).down().move({ origin, x: dx, y: dy, duration: 200 }).up().perform();
}
async function resetView() {
  await s.browser.$('.model-viewer .reset-view').click();
  await until((v) => near(v, home), 'el botón no volvió a la vista inicial');
}

let home: Shot;

it('al pulsar un .glb se abre encuadrado, con luz y con sus partes transparentes', async () => {
  const row = s.browser.$('.file-tree-item[data-path="pieza.glb"]');
  expect(await row.$('.synapse-file-model').isExisting()).toBe(true);
  await row.click();
  await state('ready');
  await until((v) => v.red > 500 && v.blue > 200, 'no se ve el modelo');
  home = await settled();
  // Entero dentro del lienzo, y ocupando buena parte de él
  const { left, top, right, bottom } = home.box;
  expect(Math.min(left, top)).toBeGreaterThan(0.01);
  expect(Math.max(right, bottom)).toBeLessThan(0.99);
  expect(Math.max(right - left, bottom - top)).toBeGreaterThan(0.4);
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/modelo.png`);
});

it('se gira y se acerca con el ratón, y el botón vuelve a la vista inicial', async () => {
  await dragModel(150, 40);
  expect(near(await settled(), home)).toBe(false);
  await resetView();

  const area = (v: Shot) => (v.box.right - v.box.left) * (v.box.bottom - v.box.top);
  await s.browser.action('wheel').scroll({ origin: await s.browser.$('.model-viewer .model-canvas'), deltaX: 0, deltaY: 600, duration: 0 }).perform();
  expect(area(await settled())).toBeLessThan(area(home) * 0.95);
  await resetView();
});

// Con el ratón real: WebKitWebDriver suelta siempre el botón izquierdo, aunque se le pida el derecho.
// En vertical, porque la pantalla de xvfb es más estrecha que la ventana.
(canDrag ? it : it.skip)('se mueve arrastrando con el botón derecho', async () => {
  xd('mousemove', 500, 250);
  await Bun.sleep(200);
  xd('mousedown', 3);
  for (let y = 255; y <= 330; y += 5) {
    await Bun.sleep(30);
    xd('mousemove', 500, y);
  }
  await Bun.sleep(200);
  xd('mouseup', 3);
  const moved = await settled();
  releaseMouse();
  expect(moved.box.top).toBeGreaterThan(home.box.top + 0.05);
  expect(Math.abs(moved.box.left - home.box.left)).toBeLessThan(0.02);
  await resetView();
});

it('el fondo sigue el tema claro u oscuro', async () => {
  const original = await s.browser.execute(() => document.documentElement.getAttribute('data-theme'));
  const sum = (v: Shot) => v.background.reduce((a, b) => a + b, 0);
  for (const [theme, ok] of [['dark', (v: Shot) => sum(v) < 250], ['light', (v: Shot) => sum(v) > 600]] as const) {
    await s.browser.execute((value) => document.documentElement.setAttribute('data-theme', value), theme);
    await until(ok, `el fondo no siguió al tema ${theme}`);
    if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/modelo-${theme}.png`);
  }
  await s.browser.execute((value) => document.documentElement.setAttribute('data-theme', value ?? 'light'), original);
});

it('al cambiar en disco se actualiza y conserva la cámara', async () => {
  await dragModel(120, 30);
  const moved = await settled();
  expect(near(moved, home)).toBe(false);
  writeFileSync(file, glb([GREEN, GLASS]));
  const updated = await until((v) => v.green > 500 && v.red === 0, 'siguió viéndose el modelo anterior');
  expect(near(updated, moved)).toBe(true);
});

it('un archivo dañado muestra el error, y al repararlo vuelve a verse', async () => {
  writeFileSync(file, glb([RED, GLASS]).subarray(0, 400));
  await state('error');
  const error = s.browser.$('.model-viewer .model-error');
  expect(await error.getText()).toContain('dañado');
  expect(await error.getText()).toContain('pieza.glb');
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/modelo-error.png`);
  writeFileSync(file, glb([RED, GLASS]));
  await state('ready');
  await until((v) => v.red > 500, 'no se recuperó del error');
});

it('al cerrar la pestaña se suelta el contexto de WebGL', async () => {
  await s.browser.execute(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.model-viewer canvas')!;
    (window as unknown as { __gl: unknown }).__gl = canvas.getContext('webgl2');
  });
  const lost = () => s.browser.execute(() => (window as unknown as { __gl: WebGL2RenderingContext }).__gl.isContextLost());
  expect(await lost()).toBe(false);
  await s.browser.keys(['Control', 'w']);
  await s.browser.$('.model-viewer').waitForExist({ reverse: true, timeout: 10_000 });
  await s.browser.waitUntil(lost, { timeout: 5_000, timeoutMsg: 'el contexto de WebGL siguió vivo' });
});
