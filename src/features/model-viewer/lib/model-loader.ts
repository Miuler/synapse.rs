// Lectura de cada formato 3D con su lector de Three.js. Se importa solo desde `model-scene` (diferido).
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { assertGlb, ModelError } from './glb';
import { isExternalUri, modelFormat, objLibraries, siblingPath } from './model-files';

/** Lee un archivo de la bóveda: los `.gltf` y `.obj` guardan aparte la geometría o los materiales. */
export type ReadFile = (path: string) => Promise<ArrayBuffer>;

/** Color de un modelo que no trae el suyo: en blanco no se vería sobre el tema claro. */
const PLAIN_COLOR = 0x9aa7b4;

/** Archivos vecinos del modelo, servidos como `blob:` mientras se lee. */
class Siblings {
  private readonly urls = new Map<string, Promise<string | null>>();

  constructor(
    private readonly model: string,
    private readonly read: ReadFile,
  ) {}

  /** `null` si no está, o si apunta a Internet: nunca se piden archivos de fuera. */
  url(uri: string): Promise<string | null> {
    const path = isExternalUri(uri) ? null : siblingPath(this.model, uri);
    if (!path) return Promise.resolve(null);
    let url = this.urls.get(path);
    if (!url) {
      url = this.read(path)
        .then((data) => URL.createObjectURL(new Blob([data], path.toLowerCase().endsWith('.svg') ? { type: 'image/svg+xml' } : {})))
        .catch(() => null);
      this.urls.set(path, url);
    }
    return url;
  }

  async revoke() {
    for (const url of await Promise.all(this.urls.values())) if (url) URL.revokeObjectURL(url);
  }
}

/** Solo deja pasar lo que ya está en memoria: un modelo no puede pedir nada a Internet. */
function localManager(): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (/^(?:blob|data):/i.test(url) ? url : 'data:,'));
  return manager;
}

/** Ejecuta `build` y espera a las texturas que haya empezado a cargar. */
async function withTextures<T>(manager: THREE.LoadingManager, build: () => T): Promise<T> {
  let pending = false;
  let done!: () => void;
  const loaded = new Promise<void>((resolve) => (done = resolve));
  manager.onStart = () => (pending = true);
  manager.onLoad = () => done();
  const result = build();
  if (pending) await loaded;
  return result;
}

/** Los materiales antiguos no reflejan el entorno y saldrían casi negros por detrás. */
function toStandardMaterial(material: THREE.Material): THREE.Material {
  if (!(material instanceof THREE.MeshPhongMaterial || material instanceof THREE.MeshLambertMaterial)) return material;
  const { name, color, map, alphaMap, normalMap, bumpMap, bumpScale, emissive, emissiveMap, opacity, transparent, side, vertexColors, flatShading } = material;
  const standard = new THREE.MeshStandardMaterial({
    name, color, map, alphaMap, normalMap, bumpMap, bumpScale, emissive, emissiveMap, opacity, side, vertexColors, flatShading,
    transparent: transparent || opacity < 1,
    metalness: 0,
    roughness: 0.6,
  });
  material.dispose();
  return standard;
}

function useStandardMaterials(root: THREE.Object3D): THREE.Object3D {
  const converted = new Map<THREE.Material, THREE.Material>();
  const convert = (material: THREE.Material) => {
    let standard = converted.get(material);
    if (!standard) converted.set(material, (standard = toStandardMaterial(material)));
    return standard;
  };
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.material = Array.isArray(node.material) ? node.material.map(convert) : convert(node.material);
  });
  return root;
}

/** Las piezas para imprimir usan Z hacia arriba, y la escena Y. */
function zUp(object: THREE.Object3D): THREE.Object3D {
  const group = new THREE.Group();
  group.rotation.x = -Math.PI / 2;
  group.add(object);
  return group;
}

const gltfLoader = () => new GLTFLoader(localManager()).setMeshoptDecoder(MeshoptDecoder);

async function parseGltf(data: ArrayBuffer, siblings: Siblings): Promise<THREE.Object3D> {
  const json = JSON.parse(new TextDecoder().decode(data)) as {
    asset?: unknown;
    buffers?: { uri?: string }[];
    images?: { uri?: string }[];
  };
  if (!json?.asset) throw new ModelError('corrupt', 'not a glTF');
  const link = async (item: { uri?: string }, required: boolean) => {
    if (!item.uri || /^data:/i.test(item.uri)) return;
    const url = await siblings.url(item.uri);
    if (!url && required) throw new ModelError('missing', item.uri);
    item.uri = url ?? 'data:,'; // sin una textura, el modelo se ve igual
  };
  await Promise.all([...(json.buffers ?? []).map((b) => link(b, true)), ...(json.images ?? []).map((i) => link(i, false))]);
  return (await gltfLoader().parseAsync(JSON.stringify(json), '')).scene;
}

async function parseObj(data: ArrayBuffer, siblings: Siblings, read: ReadFile, path: string): Promise<THREE.Object3D> {
  const text = new TextDecoder().decode(data);
  const manager = localManager();
  const loader = new OBJLoader(manager);

  // Los materiales van en otro archivo; si no está, el modelo se ve sin colores
  const libraries = await Promise.all(
    objLibraries(text).map(async (uri) => {
      const file = isExternalUri(uri) ? null : siblingPath(path, uri);
      return file ? read(file).then((mtl) => ({ file, mtl: new TextDecoder().decode(mtl) }), () => null) : null;
    }),
  );
  const mtl = libraries.filter((l) => l !== null).map((l) => l.mtl).join('\n');
  if (mtl) {
    const creator = new MTLLoader(manager).parse(mtl, '');
    const info = creator.materialsInfo as Record<string, Record<string, unknown>>;
    for (const material of Object.values(info)) {
      for (const [key, value] of Object.entries(material)) {
        if (typeof value !== 'string' || !/^(?:map_|bump$|norm$|disp$)/i.test(key)) continue;
        const { url: uri } = creator.getTextureParams(value, {} as never) as unknown as { url: string };
        const url = await siblings.url(uri);
        if (url) material[key] = url;
        else delete material[key];
      }
    }
    await withTextures(manager, () => creator.preload());
    loader.setMaterials(creator);
  }
  const object = useStandardMaterials(loader.parse(text));
  if (!mtl) {
    object.traverse((node) => {
      if (node instanceof THREE.Mesh) for (const m of [node.material].flat()) if (!m.vertexColors) m.color.set(PLAIN_COLOR);
    });
  }
  return object;
}

function parseStl(data: ArrayBuffer): THREE.Object3D {
  const geometry = new STLLoader().parse(data) as THREE.BufferGeometry & { hasColors?: boolean; alpha?: number };
  // Hay programas que dejan las normales a cero, y la pieza saldría sin sombras
  geometry.computeVertexNormals();
  const colored = !!geometry.hasColors;
  const opacity = colored ? (geometry.alpha ?? 1) : 1;
  const material = new THREE.MeshStandardMaterial({
    color: colored ? 0xffffff : PLAIN_COLOR,
    vertexColors: colored,
    opacity,
    transparent: opacity < 1,
    roughness: 0.6,
    metalness: 0,
    side: THREE.DoubleSide, // muchas piezas traen caras del revés
  });
  return zUp(new THREE.Mesh(geometry, material));
}

async function parse3mf(data: ArrayBuffer): Promise<THREE.Object3D> {
  const manager = localManager();
  return zUp(useStandardMaterials(await withTextures(manager, () => new ThreeMFLoader(manager).parse(data))));
}

export async function parseModel(path: string, data: ArrayBuffer, read: ReadFile): Promise<THREE.Object3D> {
  if (!data.byteLength) throw new ModelError('corrupt', '0 bytes');
  const siblings = new Siblings(path, read);
  try {
    switch (modelFormat(path)) {
      case 'gltf':
        return await parseGltf(data, siblings);
      case 'obj':
        return await parseObj(data, siblings, read, path);
      case 'stl':
        return parseStl(data);
      case '3mf':
        return await parse3mf(data);
      default:
        assertGlb(data);
        return (await gltfLoader().parseAsync(data, '')).scene;
    }
  } finally {
    void siblings.revoke();
  }
}
