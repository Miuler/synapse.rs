import { describe, expect, it } from 'bun:test';
import { isExternalUri, modelFormat, objLibraries, siblingPath } from './model-files';

describe('model-files', () => {
  it('reconoce el formato por la extensión', () => {
    expect(['a.GLB', 'a.gltf', 'b/a.STL', 'a.obj', 'a.3mf'].map(modelFormat)).toEqual(['glb', 'gltf', 'stl', 'obj', '3mf']);
  });

  it('busca los archivos vecinos en la carpeta del modelo, sin salir de la bóveda', () => {
    expect(siblingPath('3d/casa.gltf', 'casa.bin')).toBe('3d/casa.bin');
    expect(siblingPath('3d/casa.gltf', './tex/pared%20norte.png')).toBe('3d/tex/pared norte.png');
    expect(siblingPath('3d/casa.obj', '..\\comun\\madera.jpg')).toBe('comun/madera.jpg');
    expect(siblingPath('casa.gltf', '../fuera.bin')).toBeNull();
    expect(siblingPath('casa.obj', '100%.png')).toBe('100%.png');
  });

  it('una ruta absoluta se busca junto al modelo', () => {
    expect(siblingPath('3d/casa.obj', 'C:\\Users\\ana\\madera.jpg')).toBe('3d/madera.jpg');
    expect(siblingPath('/home/ana/casa.obj', '/tmp/madera.jpg')).toBe('/home/ana/madera.jpg');
    expect(siblingPath('/home/ana/casa.gltf', 'casa.bin')).toBe('/home/ana/casa.bin');
  });

  it('distingue lo que está fuera de la bóveda', () => {
    for (const uri of ['https://x.com/a.bin', 'file:///etc/passwd', '//servidor/a.png']) expect(isExternalUri(uri)).toBe(true);
    for (const uri of ['a.bin', 'C:\\a.png', '/tmp/a.png', 'tex/a.png']) expect(isExternalUri(uri)).toBe(false);
  });

  it('lee los mtllib de un .obj, con espacios y sin repetir', () => {
    expect(objLibraries('# x\r\nmtllib mi casa.mtl\r\nv 0 0 0\n mtllib b.mtl\nmtllib b.mtl\n')).toEqual(['mi casa.mtl', 'b.mtl']);
  });
});
