// Fluidez del grafo de la bóveda con ~8300 nodos y ~3700 enlaces, la mayoría sueltos (como una bóveda real grande).
// Separa el cálculo de posiciones del dibujo: al acomodarse, cada cuadro calcula y dibuja; con la rueda y ya quieto,
// solo dibuja. En una pantalla virtual no hay tarjeta gráfica: sirve para comparar, no como tiempo del escritorio.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp, type Session } from '../harness';

const NODES = 8300;
let s: Session;

beforeAll(async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < NODES; i++) {
    // Un índice por cada 60 notas enlaza a las 25 siguientes, y los índices entre sí
    const targets = i % 60 === 0 ? [...Array.from({ length: 25 }, (_, k) => i + k + 1), i * 7 + 60] : [];
    files[`carpeta-${i % 12}/n${i}.md`] = `# Nota ${i}\n${targets.map((n) => `[[n${n % NODES}]]`).join(' ')}\n`;
  }
  s = await startApp(files, { isolated: true });
  await s.browser.$('.file-tree-item').waitForExist({ timeout: 60_000 });
  await s.browser.$('.ribbon-btn[aria-label="Vista de gráfico"]').click();
  await s.browser.$('.graph-viewer-wrapper canvas').waitForExist({ timeout: 20_000 });
}, 300_000);
afterAll(() => s?.close());

interface Frames {
  cuadros: number;
  mediana: number;
  p95: number;
  max: number;
}

/** Trabajo (ms) de cada cuadro del grafo durante `ms`; con `wheel`, girando la rueda en cada uno. */
const frames = (ms: number, wheel = 0) =>
  s.browser.execute(
    (ms: number, wheel: number) => new Promise<Frames>((done) => {
      const canvas = document.querySelector<HTMLCanvasElement>('.graph-viewer-wrapper canvas')!;
      const box = canvas.getBoundingClientRect();
      const work: number[] = [];
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          const t0 = performance.now();
          cb(t);
          work.push(performance.now() - t0);
        });
      const start = performance.now();
      const step = () => {
        if (wheel) {
          canvas.dispatchEvent(
            new WheelEvent('wheel', {
              deltaY: wheel,
              clientX: box.left + box.width / 2,
              clientY: box.top + box.height / 2,
              bubbles: true,
              cancelable: true,
            }),
          );
        }
        if (performance.now() - start < ms) {
          raf(step);
          return;
        }
        window.requestAnimationFrame = raf;
        const busy = work.filter((w) => w >= 1).sort((a, b) => a - b);
        const at = (p: number) => Math.round(busy[Math.floor((busy.length - 1) * p)] ?? 0);
        done({ cuadros: busy.length, mediana: at(0.5), p95: at(0.95), max: at(1) });
      };
      raf(step);
    }),
    ms,
    wheel,
  ) as Promise<Frames>;

/** Puntos del lienzo con algo dibujado. */
const painted = () =>
  s.browser.execute(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.graph-viewer-wrapper canvas')!;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]) count++;
    return count;
  });
const hiddenByZoom = async () => {
  // El aviso se actualiza al terminar el gesto
  await s.browser.pause(400);
  const hint = s.browser.$('.zoom-hint');
  return (await hint.isExisting()) ? Number((await hint.getText()).match(/\d+/)![0]) : 0;
};
const shot = async (name: string) => {
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/${name}.png`);
};

it('mide el grafo al acomodarse y al alejar y acercar', async () => {
  const t0 = Date.now();
  await s.browser.$$('.mode-toggles .toggle-btn')[1].click();
  await s.browser.waitUntil(
    async () => Number((await s.browser.$('.stats-badge').getText()).match(/\d+/)?.[0]) >= NODES,
    { timeout: 60_000, interval: 50 },
  );
  console.log(`[grafo] en pantalla a los ${Date.now() - t0} ms`);
  console.log('[grafo] acomodándose (cálculo + dibujo):', JSON.stringify(await frames(4_000)));
  // `cooldownTime` de force-graph: a los 15 s el cálculo ya paró
  await s.browser.pause(16_000);
  console.log('[grafo] en reposo:', JSON.stringify(await frames(1_500)));
  await shot('grafo-inicial');
  console.log('[grafo] alejando (solo dibujo):', JSON.stringify(await frames(1_500, 30)));
  const hiddenFar = await hiddenByZoom();
  await shot('grafo-lejos');
  expect(hiddenFar).toBeGreaterThan(1000);
  expect(await painted()).toBeGreaterThan(200);
  const near = await frames(2_000, -30);
  console.log('[grafo] acercando (solo dibujo):', JSON.stringify(near));
  const hiddenNear = await hiddenByZoom();
  await shot('grafo-cerca');
  console.log(`[grafo] ocultos por el zoom: ${hiddenFar} de lejos, ${hiddenNear} de cerca`);
  expect(hiddenNear).toBe(0);
  expect(near.cuadros).toBeGreaterThan(3);
}, 240_000);
