// Escena 3D de un `.glb` con Three.js. Solo se importa de forma diferida (desde ModelViewer), para que
// el lector y los controles no entren en el arranque. Dibuja bajo demanda: una pestaña quieta u oculta
// no gasta GPU.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assertGlb, ModelError, toModelError } from './glb';

/** Desde dónde se mira al abrir: de frente, algo a la derecha y desde arriba. */
const HOME_DIRECTION = new THREE.Vector3(0.6, 0.45, 1).normalize();
const FRAME_MARGIN = 1.1;
/** Si el modelo recargado cambia de tamaño más que esto, la cámara anterior ya no sirve. */
const MAX_KEEP_SCALE = 10;

export interface ModelScene {
  /** Lee el modelo y sustituye al anterior. Con `keepCamera`, conserva la vista que eligió el usuario. */
  load(data: ArrayBuffer, options: { keepCamera: boolean; isCurrent: () => boolean }): Promise<void>;
  resetView(): void;
  /** Vuelve a leer el color de fondo del contenedor (al cambiar de tema). */
  refreshTheme(): void;
  dispose(): void;
}

/** Cualquier color CSS a RGB: el navegador entiende formatos (`color-mix`, `oklch`) que Three.js no. */
function cssColorToRgb(color: string): THREE.Color {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  if (!ctx) return new THREE.Color(0xffffff);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((node) => {
    const { geometry, material, skeleton } = node as THREE.SkinnedMesh;
    geometry?.dispose();
    skeleton?.dispose();
    for (const mat of material ? [material].flat() : []) {
      for (const value of Object.values(mat)) {
        if (!(value instanceof THREE.Texture)) continue;
        value.dispose();
        if (typeof ImageBitmap !== 'undefined' && value.image instanceof ImageBitmap) value.image.close();
      }
      mat.dispose();
    }
  });
}

function createLoader(): GLTFLoader {
  // Un `.glb` lleva todo dentro. Si apunta a archivos de fuera (o de Internet), no se piden
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (/^(?:blob|data):/i.test(url) ? url : 'data:,'));
  return new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
}

export function createModelScene(host: HTMLElement): ModelScene {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (error) {
    throw new ModelError('webgl', error instanceof Error ? error.message : String(error));
  }
  const canvas = renderer.domElement;
  renderer.toneMapping = THREE.NeutralToneMapping;
  host.append(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1);
  const loader = createLoader();
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(2, 4, 3);
  scene.add(sun);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.15;

  let model: THREE.Object3D | null = null;
  const bounds = new THREE.Sphere();
  /** El usuario no ha movido la cámara: al cambiar el tamaño o el modelo se vuelve a encuadrar. */
  let atHome = true;
  let width = 0;
  let height = 0;
  let frame = 0;
  let disposed = false;

  // Luz de estudio: sin un entorno que reflejar, los metales y los vidrios salen negros
  let environment: THREE.WebGLRenderTarget | null = null;
  function buildEnvironment() {
    environment?.dispose();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    environment = pmrem.fromScene(room, 0.04);
    scene.environment = environment.texture;
    room.dispose();
    pmrem.dispose();
  }

  function invalidate() {
    if (!frame && !disposed && width && height) frame = requestAnimationFrame(render);
  }

  function render() {
    frame = 0;
    if (disposed || !width || !height) return;
    controls.update(); // con la inercia en marcha emite `change`, que pide el fotograma siguiente
    // Planos de corte ajustados al modelo: sirve igual para una pieza de milímetros que para un edificio
    const distance = camera.position.distanceTo(bounds.center);
    camera.near = Math.max((distance - bounds.radius) * 0.9, bounds.radius * 0.001);
    camera.far = distance + bounds.radius * 1.1;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  function frameModel() {
    atHome = true;
    if (!model || !width || !height) return;
    const vertical = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
    const distance = (bounds.radius / Math.sin(Math.min(vertical, horizontal))) * FRAME_MARGIN;
    // Una actualización sin inercia descarta el giro que quedara a medias
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    controls.minDistance = bounds.radius * 0.02;
    controls.maxDistance = distance * 10;
    controls.target.copy(bounds.center);
    camera.position.copy(bounds.center).addScaledVector(HOME_DIRECTION, distance);
    controls.update();
    invalidate();
  }

  function refreshTheme() {
    // Fondo opaco y no un lienzo transparente: los vidrios con transmisión refractan lo que hay en la escena
    scene.background = cssColorToRgb(getComputedStyle(host).backgroundColor);
    invalidate();
  }

  // Oculta, la pestaña mide 0×0: al mostrarse se ajusta y se dibuja lo que cambió mientras tanto
  const resizeObserver = new ResizeObserver(() => {
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (atHome) frameModel();
    // Cambiar el tamaño borra el lienzo: se dibuja ya, sin esperar un fotograma en blanco
    if (frame) cancelAnimationFrame(frame);
    render();
  });

  const onStart = () => (atHome = false);
  const onRestored = () => {
    buildEnvironment();
    invalidate();
  };
  controls.addEventListener('start', onStart);
  controls.addEventListener('change', invalidate);
  canvas.addEventListener('webglcontextrestored', onRestored);
  buildEnvironment();
  refreshTheme();
  resizeObserver.observe(host);

  return {
    async load(data, { keepCamera, isCurrent }) {
      let next: THREE.Object3D;
      try {
        assertGlb(data);
        next = (await loader.parseAsync(data, '')).scene;
      } catch (error) {
        throw toModelError(error);
      }
      if (disposed || !isCurrent()) return disposeObject(next);

      const box = new THREE.Box3().setFromObject(next);
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      if (box.isEmpty() || !Number.isFinite(sphere.radius)) {
        disposeObject(next);
        throw new ModelError('empty');
      }
      sphere.radius ||= 1; // un solo punto

      if (model) {
        scene.remove(model);
        disposeObject(model);
      }
      const scale = model ? sphere.radius / bounds.radius : Infinity;
      model = next;
      scene.add(next);
      bounds.copy(sphere);
      const keep = keepCamera && !atHome && scale < MAX_KEEP_SCALE && scale > 1 / MAX_KEEP_SCALE;
      if (!keep) frameModel();
      invalidate();
    },
    resetView: frameModel,
    refreshTheme,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      canvas.removeEventListener('webglcontextrestored', onRestored);
      controls.dispose();
      if (model) disposeObject(model);
      environment?.dispose();
      renderer.dispose();
      // El navegador limita los contextos WebGL vivos: se suelta ya, sin esperar al recolector
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
