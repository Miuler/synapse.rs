import { describe, expect, it } from 'bun:test';
import { assertGlb, toModelError } from './glb';

function header(magic: number, version: number, length: number, size = 12): ArrayBuffer {
  const data = new ArrayBuffer(size);
  const view = new DataView(data);
  view.setUint32(0, magic, true);
  view.setUint32(4, version, true);
  view.setUint32(8, length, true);
  return data;
}
const MAGIC = 0x46546c67;

describe('glb', () => {
  it('acepta una cabecera glTF 2 con la longitud completa', () => {
    expect(() => assertGlb(header(MAGIC, 2, 12))).not.toThrow();
    expect(() => assertGlb(header(MAGIC, 2, 12, 16))).not.toThrow();
  });

  it('rechaza lo vacío, lo que no es glTF, otras versiones y lo cortado a medias', () => {
    for (const data of [new ArrayBuffer(0), header(0x12345678, 2, 12), header(MAGIC, 1, 12), header(MAGIC, 2, 500)]) {
      expect(() => assertGlb(data)).toThrow(expect.objectContaining({ code: 'corrupt' }));
    }
  });

  it('distingue la compresión no admitida de un archivo dañado', () => {
    expect(toModelError(new Error('THREE.GLTFLoader: No DRACOLoader instance provided.')).code).toBe('compression');
    expect(toModelError(new Error('THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures')).code).toBe('compression');
    expect(toModelError(new SyntaxError('Unexpected token')).code).toBe('corrupt');
  });
});
