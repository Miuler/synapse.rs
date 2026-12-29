// Los demás formatos del visor 3D: `.gltf`, `.stl`, `.obj` (con sus archivos vecinos) y `.3mf`.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { startAppOnVault, type Session } from './harness';

/** Un tetraedro: cuatro vértices y sus caras. */
const V = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]];
const F = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]];

const stl = () => {
  const out = Buffer.alloc(84 + F.length * 50);
  out.writeUInt32LE(F.length, 80);
  F.forEach((face, i) => face.forEach((v, j) => V[v].forEach((n, k) => out.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + k * 4))));
  return out;
};
const obj = (mtl: string) => `mtllib ${mtl}\nusemtl rojo\n${V.map((v) => `v ${v.join(' ')}`).join('\n')}\nvt 0 0\nvt 1 0\nvt 0 1\n${F.map((f) => `f ${f.map((v, i) => `${v + 1}/${i + 1}`).join(' ')}`).join('\n')}\n`;

const positions = Buffer.from(new Float32Array(F.flat().flatMap((v) => V[v])).buffer);
const gltf = (uri: string) =>
  JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.02, 0.02, 1], metallicFactor: 0 }, doubleSided: true }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 12, type: 'VEC3', min: [0, 0, 0], max: [10, 10, 10] }],
    bufferViews: [{ buffer: 0, byteLength: positions.length }],
    buffers: [{ uri, byteLength: positions.length }],
  });

const threeMf = () =>
  zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(
      `<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><basematerials id="2"><base name="rojo" displaycolor="#D01010"/></basematerials><object id="1" type="model" pid="2" pindex="0"><mesh><vertices>${V.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')}</vertices><triangles>${F.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>`,
    ),
  });

/** Un PNG de 1×1 rojo, para la textura del `.obj`. */
function redPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from([0, 220, 10, 10]))), chunk('IEND', Buffer.alloc(0))]);
}

let s: Session;
let base: string;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-formats-'));
  const vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  mkdirSync(join(vault, 'tex'));
  const put = (name: string, data: string | Uint8Array) => writeFileSync(join(vault, name), data);
  put('pieza.stl', stl());
  put('pieza.3mf', threeMf());
  put('mi casa.bin', positions);
  put('casa.gltf', gltf('mi%20casa.bin'));
  put('sola.gltf', gltf('no-esta.bin'));
  put('fuera.gltf', gltf('https://example.com/a.bin'));
  put('mis colores.mtl', 'newmtl rojo\nKd 1 1 1\nmap_Kd -s 1 1 1 tex/rojo.png\n');
  put('tex/rojo.png', redPng());
  put('casa.obj', obj('mis colores.mtl'));
  put('gris.obj', obj('no-esta.mtl'));
  put('cortada.stl', stl().subarray(0, 200));
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="casa.obj"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const viewer = (file: string) => `.model-viewer[data-path="${file}"]`;
async function open(file: string, state: 'ready' | 'error') {
  await s.browser.$(`.file-tree-item[data-path="${file}"]`).click();
  await s.browser.$(`${viewer(file)}[data-state="${state}"]`).waitForExist({ timeout: 15_000 });
}
/** Píxeles distintos del fondo, y cuántos de ellos son rojos. */
async function look(file: string): Promise<{ shown: number; red: number }> {
  const png = await s.browser.takeElementScreenshot(await s.browser.$(`${viewer(file)} .model-canvas`).elementId);
  return s.browser.execute(async (data: string) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    let [shown, red] = [0, 0];
    for (let i = 0; i < px.length; i += 4) {
      if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) > 30) shown++;
      if (px[i] > px[i + 1] + 40 && px[i] > px[i + 2] + 40) red++;
    }
    return { shown, red };
  }, png) as Promise<{ shown: number; red: number }>;
}

it.each([
  ['casa.gltf', true],
  ['casa.obj', true],
  ['pieza.3mf', true],
  ['pieza.stl', false],
  ['gris.obj', false],
])('muestra %s', async (file, red) => {
  await open(file, 'ready');
  let last = { shown: 0, red: 0 };
  await s.browser
    .waitUntil(async () => ((last = await look(file)), last.shown > 1000 && (red ? last.red > 500 : last.red === 0)), { timeout: 15_000 })
    .catch(() => {
      throw new Error(`${file}: ${JSON.stringify(last)}`);
    });
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/modelo-${file}.png`);
}, 40_000);

it('dice qué archivo le falta a un .gltf, y no pide nada a Internet', async () => {
  for (const [file, missing] of [['sola.gltf', 'no-esta.bin'], ['fuera.gltf', 'https://example.com/a.bin']]) {
    await open(file, 'error');
    expect(await s.browser.$(`${viewer(file)} .model-error`).getText()).toContain(missing);
  }
}, 40_000);

it('un .stl cortado a medias muestra el error', async () => {
  await open('cortada.stl', 'error');
});
