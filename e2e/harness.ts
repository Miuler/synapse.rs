// Arnés de pruebas de interfaz (WebDriver) para la app de escritorio real.
//
// Aísla todo en un directorio temporal: HOME propio (configuración, recientes y caché del webview)
// y una bóveda de ejemplo. Nunca toca la bóveda ni la configuración del usuario.
//
// Reutiliza una única ventana de `synapsers` + `tauri-driver` entre archivos compatibles (reseteando
// estado y navegando a `/?vault=...`) y sirve un bundle precompilado (`vite preview`) para evitar
// levantar la app y recompilar módulos en cada archivo. Usa `E2E_DEV=1` para `vite dev` o
// `E2E_NO_REUSE=1` / `{ isolated: true }` para forzar una ventana nueva por archivo.
//
// Requisitos (solo desarrollo): `cargo install tauri-driver --locked`, `WebKitWebDriver`
// (paquete webkitgtk) y `cargo build` en src-tauri (binario en modo dev, que carga Vite).
import { setDefaultTimeout } from 'bun:test';
import { spawn, spawnSync, type ChildProcess } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { createServer } from 'node:net';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { remote, type Browser } from 'webdriverio';

// Las acciones sobre la app real tardan más que el límite por defecto de bun test (5 s)
setDefaultTimeout(60_000);

const ROOT = resolve(import.meta.dir, '..');
// E2E_APP permite usar otro binario, p. ej. el de producción (target/release/synapsers), que ya
// trae el front incluido y no necesita Vite.
// Las e2e usan el mismo binario de desarrollo (`target/debug`, el de `cargo build` o `tauri dev`), que carga
// la interfaz desde el 5173: así no hace falta una segunda compilación completa. Si el 5173 ya está ocupado,
// se reutiliza solo si es el Vite de Synapse (puede ser otro proyecto).
const VITE_PORT = 5273;
const APP = process.env.E2E_APP ?? join(ROOT, 'src-tauri/target/debug/synapsers');
const E2E_DIST_REL = 'node_modules/.cache/synapse-e2e-dist';
const E2E_DIST = join(ROOT, E2E_DIST_REL);
const E2E_BUILD_META = 'VITE_SYNAPSE_IPC_LOG=1;VITE_SYNAPSE_E2E=1';

/** Lo que responde en el puerto es el Vite de este proyecto (y no el de otro). */
async function servesSynapse(port: number): Promise<boolean> {
  try {
    const html = await (await fetch(`http://localhost:${port}/`)).text();
    return html.includes('<title>synapse.rs</title>');
  } catch {
    return false;
  }
}
const NEEDS_VITE = !process.env.E2E_APP;
const USE_DEV_VITE = process.env.E2E_DEV === '1';
const CAN_REUSE = !process.env.E2E_APP && process.env.E2E_NO_REUSE !== '1';
const DRIVER = join(process.env.HOME ?? '', '.cargo/bin/tauri-driver');
// Puertos de tauri-driver y de WebKitWebDriver: si no se fija E2E_DRIVER_PORT, se asigna un par libre
// dinámicamente para evitar colisiones.
const EXPLICIT_DRIVER_PORT = process.env.E2E_DRIVER_PORT ? Number(process.env.E2E_DRIVER_PORT) : null;

const TRACKED_ENV_KEYS = [
  'PATH',
  'GDK_BACKEND',
  'E2E_LANGUAGE',
  'E2E_GDK_DPI_SCALE',
  'SYNAPSE_E2E_CONFIRM',
  'SYNAPSE_ACP_REGISTRY_URL',
  'SYNAPSE_OKF_INDEX',
  'SYNAPSE_KEYRING_FILE',
  'SYNAPSE_CONFIG_DIR',
  'SYNAPSE_OP_PATH',
  'SYNAPSE_REAL_VAULT',
  'AZURE_DEVOPS_PAT',
  'ADO_PAT',
  'GITHUB_TOKEN',
  'JIRA_TOKEN',
] as const;

const INITIAL_ENV: Record<string, string | undefined> = Object.fromEntries(
  TRACKED_ENV_KEYS.map((k) => [k, process.env[k]]),
);

function hasCustomEnv(): boolean {
  return TRACKED_ENV_KEYS.some((k) => process.env[k] !== INITIAL_ENV[k]);
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

export interface StartOptions {
  /** Fuerza una instancia nueva y aislada de la app y del perfil HOME para esta prueba. */
  isolated?: boolean;
}

export interface Session {
  browser: Browser;
  readonly vault: string;
  home: string;
  /** Cambia la ventana actual a una bóveda temporal nueva sin reiniciar la app. */
  switchVault(files: Record<string, string>): Promise<string>;
  /** Texto reenviado por Vite desde la consola del webview (vacío con vite preview o Vite externo). */
  consoleLog(): Promise<string>;
  close(): Promise<void>;
}

async function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    // `localhost` y no 127.0.0.1: Vite escucha solo en ::1, y con 127.0.0.1 se agotaba la espera
    // entera (30 s por archivo de pruebas) antes de comprobar localhost
    if (await isListening(port)) return;
    await Bun.sleep(200);
  }
  throw new Error(`El puerto ${port} no respondió en ${timeoutMs} ms`);
}

/** Espera a que nadie escuche en `port` (el WebDriver del archivo anterior tarda en cerrarse). */
async function waitForPortFree(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (await isListening(port)) {
    if (Date.now() > deadline) throw new Error(`El puerto ${port} sigue ocupado (¿quedó un WebDriver de otra corrida?)`);
    await Bun.sleep(100);
  }
}

async function isListening(port: number): Promise<boolean> {
  try {
    await fetch(`http://localhost:${port}`);
    return true;
  } catch {
    return false;
  }
}

function maxMtimeMs(target: string): number {
  if (!existsSync(target)) return 0;
  const st = statSync(target);
  if (!st.isDirectory()) return st.mtimeMs;
  let max = st.mtimeMs;
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    const child = join(target, entry.name);
    if (entry.isDirectory()) {
      const m = maxMtimeMs(child);
      if (m > max) max = m;
    } else if (entry.isFile()) {
      const m = statSync(child).mtimeMs;
      if (m > max) max = m;
    }
  }
  return max;
}

function isDistFresh(distIndexPath: string): boolean {
  if (!existsSync(distIndexPath)) return false;
  const metaPath = join(E2E_DIST, '.e2e-meta');
  try {
    if (!existsSync(metaPath) || Bun.spawnSync(['cat', metaPath]).stdout.toString().trim() !== E2E_BUILD_META) {
      return false;
    }
  } catch {
    return false;
  }
  const distMtime = statSync(distIndexPath).mtimeMs;
  const inputs = ['src', 'index.html', 'vite.config.ts', 'package.json', 'CHANGELOG.md', 'CHANGELOG.es.md'];
  return inputs.every((rel) => maxMtimeMs(join(ROOT, rel)) <= distMtime);
}

function ensurePreviewBundle(): void {
  const distIndex = join(E2E_DIST, 'index.html');
  if (isDistFresh(distIndex)) return;
  const res = spawnSync(process.execPath, ['x', 'vite', 'build', '--outDir', E2E_DIST_REL], {
    cwd: ROOT,
    env: {
      ...process.env,
      VITE_SYNAPSE_IPC_LOG: '1',
      VITE_SYNAPSE_E2E: '1',
    },
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    throw new Error(`vite build para E2E falló (código ${res.status})`);
  }
  writeFileSync(join(E2E_DIST, '.e2e-meta'), `${E2E_BUILD_META}\n`, 'utf8');
}

/** Escribe la bóveda de ejemplo: { ruta relativa: contenido }. */
export function writeVault(vault: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(vault, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  mkdirSync(join(vault, '.synapse'), { recursive: true });
}

export async function startApp(files: Record<string, string>, opts?: StartOptions): Promise<Session> {
  const base = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  const vault = join(base, 'vault');
  writeVault(vault, files);
  return launchOrReuse(base, vault, ['--vault', vault], true, opts);
}

/** Abre un archivo suelto (`synapsers --file`), sin bóveda. */
export async function startAppOnFile(file: string): Promise<Session> {
  const base = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  return launchOrReuse(base, dirname(file), ['--file', file], true, { isolated: true });
}

/**
 * Abre una bóveda existente (p. ej. la real del usuario) con un HOME temporal. No escribe archivos
 * de prueba ni borra nada de la bóveda al cerrar; la app sí actualiza su `.synapse/` como en uso
 * normal.
 */
export async function startAppOnVault(vault: string, opts?: StartOptions): Promise<Session> {
  const base = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
  return launchOrReuse(base, vault, ['--vault', vault], false, opts);
}

/** Escala de texto de GNOME del usuario (1 si no hay GNOME o no se puede leer). */
function gnomeTextScale(): number {
  try {
    const out = Bun.spawnSync(['gsettings', 'get', 'org.gnome.desktop.interface', 'text-scaling-factor']).stdout.toString();
    const n = Number.parseFloat(out);
    return Number.isFinite(n) && n > 0 ? n : 1;
  } catch {
    return 1;
  }
}

/** Errores que significan que la sesión de WebDriver ya no existe. */
const DEAD_SESSION = /ECONNREFUSED|ECONNRESET|socket hang up|invalid session id|session deleted|Failed to fetch|fetch failed/i;

/**
 * Envuelve el navegador: si la sesión murió (el WebDriver terminó o una llamada falló por conexión),
 * cualquier uso posterior falla enseguida con el motivo, sin esperar el timeout de cada prueba.
 */
function guardBrowser(
  browser: Browser,
  deadReason: () => string | null,
  markDead: (why: string) => void,
): Browser {
  return new Proxy(browser, {
    get(target, prop, receiver) {
      const why = deadReason();
      if (why && prop !== 'deleteSession' && prop !== 'then') {
        throw new Error(`Sesión de WebDriver perdida (${why}); se omiten las pruebas que quedan.`);
      }
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const out = value.apply(target, args);
        if (out && typeof (out as Promise<unknown>).catch === 'function' && prop !== '$' && prop !== '$$') {
          return (out as Promise<unknown>).catch((e: unknown) => {
            const msg = e instanceof Error ? e.message : String(e);
            if (DEAD_SESSION.test(msg)) markDead(msg.split('\n')[0]);
            throw e;
          });
        }
        return out;
      };
    },
  });
}

/** Vite arrancado por este proceso (null si ya corría o no hace falta) y a qué log escribe. */
let ownVite: ChildProcess | null = null;
let viteOut: ReturnType<ReturnType<typeof Bun.file>['writer']> | null = null;
let viteLogPath = '';
let checkedExternalVite = false;

async function ensureVite(viteLog: string): Promise<void> {
  if (!NEEDS_VITE) return;
  if ((await isListening(VITE_PORT)) && !(await servesSynapse(VITE_PORT))) {
    throw new Error(`El puerto ${VITE_PORT} lo ocupa otro proyecto, no el Vite de Synapse: ciérralo para correr las e2e.`);
  }
  // El Vite de una corrida recién terminada sigue escuchando ~1 s hasta que su vigilante lo cierra:
  // reutilizarlo dejaba la app en blanco. Comprobar una sola vez por proceso al inicio.
  if (!ownVite && !checkedExternalVite) {
    checkedExternalVite = true;
    if (await isListening(VITE_PORT)) await Bun.sleep(2_000);
  }
  if (!(await isListening(VITE_PORT))) {
    // Vite se arranca una vez por proceso y sigue vivo entre archivos (`bun test ./e2e` los corre en
    // el mismo proceso): reiniciarlo en cada uno costaba segundos. Se cierra al salir.
    // Un vigilante cierra el grupo de Vite cuando termina este proceso: bun test no emite `exit`
    // de forma fiable, y `bun x` lanza node como hijo (matar solo a `bun` dejaba Vite escuchando).
    if (USE_DEV_VITE) {
      const watch = `${JSON.stringify(process.execPath)} x vite --port ${VITE_PORT} --strictPort & while kill -0 ${process.pid} 2>/dev/null; do sleep 1; done; kill -- -$$`;
      const vite = spawn('sh', ['-c', watch], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      vite.stdout?.on('data', (d) => viteOut?.write(d));
      vite.stderr?.on('data', (d) => viteOut?.write(d));
      vite.unref();
      ownVite = vite;
    } else {
      ensurePreviewBundle();
      const watch = `${JSON.stringify(process.execPath)} x vite preview --outDir ${JSON.stringify(E2E_DIST_REL)} --port ${VITE_PORT} --strictPort & while kill -0 ${process.pid} 2>/dev/null; do sleep 1; done; kill -- -$$`;
      const vite = spawn('sh', ['-c', watch], { cwd: ROOT, stdio: 'ignore', detached: true });
      vite.unref();
      ownVite = vite;
    }
  }
  if (ownVite && USE_DEV_VITE) {
    await viteOut?.end();
    viteLogPath = viteLog;
    viteOut = Bun.file(viteLog).writer();
  }
  await waitForPort(VITE_PORT, 30_000).catch(() => {
    throw new Error('Vite no arrancó');
  });
}

function e2eLocale(): string {
  return (process.env.E2E_LANGUAGE ?? 'es').split(/[-_]/)[0];
}

async function resetAndNavigate(browser: Browser, targetVault: string): Promise<void> {
  const locale = e2eLocale();
  // Descargar la página anterior en un recurso estático del mismo origen antes de tocar
  // localStorage evita escrituras tardías (p. ej. setLastOpenedFolder) durante la descarga.
  await browser.execute(() => {
    (window as unknown as { __e2eForceUnload?: boolean }).__e2eForceUnload = true;
    (window as unknown as { __e2eStale?: boolean }).__e2eStale = true;
  });
  await browser.url(`http://localhost:${VITE_PORT}/favicon.svg`);
  await browser.execute((loc: string) => {
    try {
      localStorage.clear();
      sessionStorage.clear();
      if (loc === 'es' || loc === 'en') {
        localStorage.setItem('synapse_locale', loc);
      }
    } catch {}
  }, locale);
  await browser.url(`http://localhost:${VITE_PORT}/?vault=${encodeURIComponent(targetVault)}`);
  await browser.waitUntil(
    () =>
      browser.execute(async (expectedVault: string) => {
        if ((window as unknown as { __e2eStale?: boolean }).__e2eStale) return false;
        const params = new URLSearchParams(window.location.search);
        if (params.get('vault') !== expectedVault) return false;
        if (document.readyState !== 'complete' || !document.querySelector('#app > *')) return false;
        const tauri = (
          window as unknown as {
            __TAURI_INTERNALS__?: { invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
          }
        ).__TAURI_INTERNALS__;
        if (!tauri?.invoke) return true;
        try {
          const active = await tauri.invoke('get_active_vault_path');
          if (active !== expectedVault) return false;
          const rawSettings = localStorage.getItem('synapse_settings');
          if (!rawSettings) return false;
          try {
            if (JSON.parse(rawSettings).lastOpenedFolder !== expectedVault) return false;
          } catch {
            return false;
          }
          window.history.replaceState({}, '', '/');
          return true;
        } catch {
          return false;
        }
      }, targetVault) as Promise<boolean>,
    { timeout: 30_000, timeoutMsg: `No se recargó la bóveda ${targetVault}` },
  );
}

interface RawLaunch {
  browser: Browser;
  driver: ChildProcess;
  driverPort: number;
  base: string;
  home: string;
  initialArgs: string[];
  isDead: () => string | null;
  isDirty: () => boolean;
  reaper: ChildProcess;
  closeRaw: () => Promise<void>;
}

async function launchRaw(base: string, args: string[], withReaper: boolean): Promise<RawLaunch> {
  const home = join(base, 'home');
  mkdirSync(home, { recursive: true });
  const viteLog = join(base, 'vite.log');
  await ensureVite(viteLog);

  // Con XDG_* definidas en el entorno, cambiar HOME no basta: la app usaría el perfil real del usuario.
  const env = {
    ...process.env,
    HOME: home,
    XDG_DATA_HOME: join(home, '.local/share'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_STATE_HOME: join(home, '.local/state'),
    // Con la escala de texto de GNOME (p. ej. 1,25), WebKit agranda la página y WebKitWebDriver
    // hace clic en coordenadas sin escalar (cae en otro elemento): se compensa a escala 1.
    GDK_DPI_SCALE: process.env.E2E_GDK_DPI_SCALE ?? String(1 / gnomeTextScale()),
    // Las pruebas buscan los textos en español
    LANGUAGE: process.env.E2E_LANGUAGE ?? 'es',
    // Diálogos nativos de confirmación: WebDriver no los maneja; «yes» acepta y otro valor cancela
    SYNAPSE_E2E_CONFIRM: process.env.SYNAPSE_E2E_CONFIRM ?? 'yes',
    // El registro público de agentes ACP: sin red (o con el CDN colgado) la lista de agentes tardaba
    // hasta 30 s. Un puerto cerrado falla al instante y quedan los agentes locales y personalizados.
    SYNAPSE_ACP_REGISTRY_URL: process.env.SYNAPSE_ACP_REGISTRY_URL ?? 'http://127.0.0.1:9/registry.json',
    // Los index.md OKF por carpeta ensuciarían las bóvedas de prueba (Git, explorador): solo su prueba los activa
    SYNAPSE_OKF_INDEX: process.env.SYNAPSE_OKF_INDEX ?? '0',
  };
  const driverPort = EXPLICIT_DRIVER_PORT ?? (await getFreePort());
  const nativePort = EXPLICIT_DRIVER_PORT ? driverPort + 1 : await getFreePort();
  // Si el puerto sigue tomado por el WebDriver anterior, conectarse a él fallaría a mitad de la prueba
  await waitForPortFree(driverPort, 10_000);
  // Grupo propio: tauri-driver lanza WebKitWebDriver como hijo, y si tauri-driver muere ese hijo
  // quedaba huérfano (con el puerto nativo y la salida del proceso de pruebas abiertos)
  const driver = spawn(DRIVER, ['--port', String(driverPort), '--native-port', String(nativePort)], {
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
  });
  driver.unref();
  // Si el WebDriver se cae, las pruebas que quedan fallan al instante en vez de esperar su timeout
  let dead: string | null = null;
  driver.on('exit', (code) => (dead ??= `el WebDriver terminó (código ${code})`));
  await waitForPort(driverPort, 15_000);

  const raw = await remote({
    hostname: '127.0.0.1',
    port: driverPort,
    logLevel: 'warn',
    // WebdriverIO v9+ activa strictSelectors por defecto y falla si `$()` coincide con >1 elemento
    strictSelectors: false,
    // Sin reintentos: con la conexión rota, cada pedido reintentaba 3 veces con 2 min de espera
    connectionRetryCount: 0,
    connectionRetryTimeout: 30_000,
    capabilities: {
      // @ts-expect-error capacidad propia de tauri-driver
      'tauri:options': { application: APP, args },
    },
  });

  let driverDirty = false;
  (raw as unknown as { on?: (evt: string, fn: (ev: unknown) => void) => void }).on?.('command', (ev) => {
    const cmd = ev as { command?: string; body?: { actions?: Array<{ actions?: Array<{ button?: number }> }> } };
    if (
      cmd?.command === 'performActions' &&
      Array.isArray(cmd.body?.actions) &&
      cmd.body.actions.some((src) => Array.isArray(src?.actions) && src.actions.some((a) => a?.button === 2))
    ) {
      driverDirty = true;
    }
  });

  const browser = guardBrowser(raw, () => dead, (why) => (dead ??= why));

  const wantedLocale = e2eLocale();
  if (
    NEEDS_VITE &&
    args[0] === '--vault' &&
    (wantedLocale === 'es' || wantedLocale === 'en') &&
    (process.env.SYNAPSE_E2E_CONFIRM ?? 'yes') === 'yes'
  ) {
    await browser.waitUntil(
      () =>
        browser.execute(
          () => !!document.querySelector('#app > *') && localStorage.getItem('synapse_locale') !== null,
        ) as Promise<boolean>,
      { timeout: 15_000, timeoutMsg: 'La app no terminó de montar' },
    );
    const currentLocale = (await browser.execute(() => localStorage.getItem('synapse_locale'))) as string | null;
    if (currentLocale !== wantedLocale) {
      wipeHomeState(home);
      await resetAndNavigate(browser, args[1]);
    }
  }

  let reaper: ChildProcess | null = null;
  if (withReaper) {
    const pattern = `synapsers ${args.join(' ')}`;
    const reaperCmd = `while kill -0 ${process.pid} 2>/dev/null; do sleep 1; done; kill -TERM -${driver.pid} 2>/dev/null || true; pkill -f ${JSON.stringify(pattern)} 2>/dev/null || true; rm -rf ${JSON.stringify(base)} 2>/dev/null || true`;
    reaper = spawn('sh', ['-c', reaperCmd], { stdio: 'ignore', detached: true });
    reaper.unref();
  }

  return {
    browser,
    driver,
    driverPort,
    base,
    home,
    initialArgs: args,
    isDead: () => dead,
    isDirty: () => driverDirty,
    reaper: reaper as ChildProcess,
    async closeRaw() {
      if (reaper?.pid) {
        try {
          process.kill(-reaper.pid, 'SIGTERM');
        } catch {
          try {
            reaper.kill();
          } catch {}
        }
      }
      await browser.deleteSession().catch(() => {});
      driver.kill();
      if (driver.pid) {
        try {
          process.kill(-driver.pid, 'SIGTERM');
        } catch {}
      }
      await waitForPortFree(driverPort, 10_000).catch(() => {});
      // Si la sesión se cortó, la app puede quedar abierta: cerrar la de esta bóveda de prueba
      spawnSync('pkill', ['-f', `synapsers ${args.join(' ')}`]);
      await viteOut?.end();
      viteOut = null;
      rmSync(base, { recursive: true, force: true });
    },
  };
}

interface SharedSession {
  raw: RawLaunch;
  idleVault: string;
  pendingCleanupDirs: string[];
}

let shared: SharedSession | null = null;
let exitHookRegistered = false;

function registerExitCleanup(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  const cleanupOnExit = () => {
    if (shared) {
      const s = shared;
      shared = null;
      if (s.raw.reaper?.pid) {
        try {
          process.kill(-s.raw.reaper.pid, 'SIGKILL');
        } catch {}
      }
      if (s.raw.driver.pid) {
        try {
          process.kill(-s.raw.driver.pid, 'SIGKILL');
        } catch {}
      }
      spawnSync('pkill', ['-f', `synapsers ${s.raw.initialArgs.join(' ')}`]);
      rmSync(s.raw.base, { recursive: true, force: true });
      for (const dir of s.pendingCleanupDirs) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    if (ownVite?.pid) {
      try {
        process.kill(-ownVite.pid, 'SIGTERM');
      } catch {}
      ownVite = null;
    }
    printFinalReport();
  };
  process.on('exit', cleanupOnExit);
  process.on('SIGINT', () => {
    cleanupOnExit();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanupOnExit();
    process.exit(143);
  });
}

async function closeShared(): Promise<void> {
  if (!shared) return;
  const s = shared;
  shared = null;
  await s.raw.closeRaw();
  for (const dir of s.pendingCleanupDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function wipeHomeState(home: string): void {
  // Se conservan `.cache` (caché HTTP/disco de WebKit) y se borran preferencias/estado anteriores
  for (const rel of ['.config/synapsers', '.local/share/synapsers', '.local/state/synapsers']) {
    rmSync(join(home, rel), { recursive: true, force: true });
  }
}

function flushPendingDirs(s: SharedSession): void {
  const dirs = s.pendingCleanupDirs.splice(0);
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeBorrowedSession(s: SharedSession, base: string, vault: string, ownsBase: boolean): Session {
  let currentVault = vault;
  const ownedDirs: string[] = ownsBase ? [base] : [];

  return {
    browser: s.raw.browser,
    get vault() {
      return currentVault;
    },
    home: s.raw.home,
    async switchVault(nextFiles: Record<string, string>) {
      const nextBase = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
      const nextVault = join(nextBase, 'vault');
      writeVault(nextVault, nextFiles);
      ownedDirs.push(nextBase);
      wipeHomeState(s.raw.home);
      await resetAndNavigate(s.raw.browser, nextVault);
      // Limpia los directorios temporales de bóvedas anteriores cuando el backend ya cambió de ruta
      const prevOwned = ownedDirs.slice(0, -1);
      for (const d of prevOwned) rmSync(d, { recursive: true, force: true });
      ownedDirs.splice(0, prevOwned.length);
      currentVault = nextVault;
      return nextVault;
    },
    async consoleLog() {
      if (!viteLogPath) return '';
      const f = Bun.file(viteLogPath);
      return (await f.exists()) ? await f.text() : '';
    },
    async close() {
      if (!s.raw.isDead()) {
        await s.raw.browser.releaseActions().catch(() => {});
        try {
          const handles = await s.raw.browser.getWindowHandles();
          if (handles.length > 1) {
            const main = handles[0];
            for (const h of handles.slice(1)) {
              await s.raw.browser.switchToWindow(h).catch(() => {});
              await s.raw.browser.closeWindow().catch(() => {});
            }
            await s.raw.browser.switchToWindow(main).catch(() => {});
          }
        } catch {}
        // Si la prueba creó su propia bóveda fuera (`startAppOnVault`) y la borrará en `afterAll`,
        // apartar primero el observador/indexador de Rust hacia `idleVault` para evitar carreras al borrar.
        if (!ownsBase) {
          await s.raw.browser
            .execute(async (path: string) => {
              try {
                const tauri = (
                  window as unknown as {
                    __TAURI_INTERNALS__?: { invoke?: (c: string, a: Record<string, unknown>) => Promise<unknown> };
                  }
                ).__TAURI_INTERNALS__;
                await tauri?.invoke?.('set_active_vault_path', { newPath: path });
              } catch {}
            }, s.idleVault)
            .catch(() => {});
        }
      }
      if (ownsBase) {
        s.pendingCleanupDirs.push(...ownedDirs);
      } else {
        // Bóvedas extra creadas con switchVault sí pertenecen al arnés
        for (const d of ownedDirs) s.pendingCleanupDirs.push(d);
        rmSync(base, { recursive: true, force: true });
      }
    },
  };
}

const TOTAL_TEST_FILES = readdirSync(import.meta.dir).filter((f) => f.endsWith('.test.ts')).length;
const SUITE_START_MS = Date.now();
let completedFiles = 0;
const fileStats: { name: string; ms: number; reused: boolean }[] = [];

function callerTestFile(): string {
  const stack = new Error().stack ?? '';
  const match = stack.match(/e2e\/([^\s/:)]+\.test\.ts)/);
  return match?.[1] ?? `sesión-${completedFiles + 1}`;
}

function fmtDuration(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return `${m}m${rem.toString().padStart(2, '0')}s`;
}

function trackProgress(session: Session, reused: boolean): Session {
  const fileStartMs = Date.now();
  const name = callerTestFile();
  const origClose = session.close;
  session.close = async () => {
    try {
      await origClose();
    } finally {
      completedFiles++;
      const fileMs = Date.now() - fileStartMs;
      fileStats.push({ name, ms: fileMs, reused });
      const elapsedMs = Date.now() - SUITE_START_MS;
      const avgMs = elapsedMs / completedFiles;
      const remaining = Math.max(0, TOTAL_TEST_FILES - completedFiles);
      const eta = remaining > 0 ? ` | ETA ~${fmtDuration(avgMs * remaining)}` : '';
      const mode = reused ? 'reusada' : 'nueva';
      console.error(
        `[e2e ${completedFiles}/${TOTAL_TEST_FILES} archivos] ${name}: ${fmtDuration(fileMs)} | transcurrido ${fmtDuration(elapsedMs)}${eta} (${mode})`,
      );
    }
  };
  return session;
}

function printFinalReport(): void {
  if (fileStats.length === 0) return;
  const totalMs = Date.now() - SUITE_START_MS;
  const reusedCount = fileStats.filter((s) => s.reused).length;
  const newCount = fileStats.length - reusedCount;
  const sumMs = fileStats.reduce((acc, s) => acc + s.ms, 0);
  const avgMs = sumMs / fileStats.length;
  const sorted = [...fileStats].sort((a, b) => b.ms - a.ms);
  const fastest = sorted[sorted.length - 1];
  const slowest = sorted.slice(0, 5);

  console.error('\n--- Resumen E2E ---');
  console.error(`Archivos ejecutados : ${fileStats.length}/${TOTAL_TEST_FILES}`);
  console.error(`Sesiones            : ${reusedCount} reusadas, ${newCount} nuevas`);
  console.error(`Tiempo total        : ${fmtDuration(totalMs)} (promedio ${fmtDuration(avgMs)}/archivo, más rápido ${fastest.name} ${fmtDuration(fastest.ms)})`);
  console.error('Más lentos          :');
  for (const s of slowest) {
    console.error(`  - ${s.name}: ${fmtDuration(s.ms)} (${s.reused ? 'reusada' : 'nueva'})`);
  }
  console.error('-------------------\n');
}

async function launchOrReuse(
  base: string,
  vault: string,
  args: string[],
  ownsBase: boolean,
  opts?: StartOptions,
): Promise<Session> {
  registerExitCleanup();
  const canReuse =
    CAN_REUSE && !opts?.isolated && args[0] === '--vault' && !hasCustomEnv() && existsSync(join(vault, '.synapse'));

  if (!canReuse) {
    // Nunca mantener dos ventanas de `synapsers` abiertas a la vez (foco, portapapeles, X11)
    await closeShared();
    const raw = await launchRaw(base, args, false);
    let currentVault = vault;
    const extraDirs: string[] = [];

    return trackProgress(
      {
        browser: raw.browser,
      get vault() {
        return currentVault;
      },
      home: raw.home,
      async switchVault(nextFiles: Record<string, string>) {
        const nextBase = mkdtempSync(join(tmpdir(), 'synapse-e2e-'));
        const nextVault = join(nextBase, 'vault');
        writeVault(nextVault, nextFiles);
        extraDirs.push(nextBase);
        wipeHomeState(raw.home);
        await resetAndNavigate(raw.browser, nextVault);
        currentVault = nextVault;
        return nextVault;
      },
      async consoleLog() {
        if (!viteLogPath) return '';
        const f = Bun.file(viteLogPath);
        return (await f.exists()) ? await f.text() : '';
      },
        async close() {
          await raw.closeRaw();
          for (const d of extraDirs) rmSync(d, { recursive: true, force: true });
        },
      },
      false,
    );
  }

  if (shared) {
    if (shared.raw.isDead() || shared.raw.isDirty()) {
      await closeShared();
    } else {
      try {
        const handles = await shared.raw.browser.getWindowHandles();
        if (handles.length > 1) {
          const main = handles[0];
          for (const h of handles.slice(1)) {
            await shared.raw.browser.switchToWindow(h).catch(() => {});
            await shared.raw.browser.closeWindow().catch(() => {});
          }
          await shared.raw.browser.switchToWindow(main);
        }
        await shared.raw.browser.releaseActions().catch(() => {});
        wipeHomeState(shared.raw.home);
        const viteLog = join(shared.raw.base, 'vite.log');
        await ensureVite(viteLog);
        await resetAndNavigate(shared.raw.browser, vault);
        flushPendingDirs(shared);
        return trackProgress(makeBorrowedSession(shared, base, vault, ownsBase), true);
      } catch {
        await closeShared();
      }
    }
  }

  // Primera sesión compartida (o recuperación tras una caída)
  const sharedBase = mkdtempSync(join(tmpdir(), 'synapse-e2e-shared-'));
  const idleVault = join(sharedBase, 'idle');
  mkdirSync(join(idleVault, '.synapse'), { recursive: true });
  const raw = await launchRaw(sharedBase, args, true);
  shared = { raw, idleVault, pendingCleanupDirs: [] };
  return trackProgress(makeBorrowedSession(shared, base, vault, ownsBase), false);
}

/**
 * Espera a que la pestaña visible termine de montar su visor (editor de código, diagrama o
 * lectura): en lugar de una pausa fija antes de decidir si hace falta F2 para ver el editor.
 */
export async function paneReady(s: Session, timeout = 10_000): Promise<void> {
  await s.browser.waitUntil(
    () =>
      s.browser.execute(() => {
        const pane = document.querySelector('.tab-pane:not(.hidden)');
        return !!pane?.querySelector('.diagram-viewer-container, .cm-content, .markdown-body');
      }) as Promise<boolean>,
    { timeout, timeoutMsg: 'la pestaña no terminó de mostrar su contenido' },
  );
}
