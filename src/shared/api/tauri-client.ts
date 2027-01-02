/**
 * Cliente genérico de invocación IPC para Tauri 2.0.
 * Provee tipado estricto, manejo seguro de errores y compatibilidad de entorno.
 */

import { reasonText } from '../lib/i18n/reason';

/** Registro de llamadas IPC (en desarrollo, o en builds de medición): lo leen las pruebas e2e. */
export interface IpcLogEntry {
  cmd: string;
  /** Momento (performance.now) en que salió la llamada. */
  start: number;
  ms: number;
  args?: Record<string, unknown>;
}

/** Órdenes cuyos argumentos son secretos: se anotan sin ellos. */
const SECRET_ARGS = new Set(['set_azure_token', 'issues_save_connection']);

/** Argumentos con nombre, o un cuerpo crudo que viaja tal cual (sin pasar por JSON). */
type InvokeArgs = Record<string, unknown> | Uint8Array;
type InvokeOptions = { headers: Record<string, string> };
type Invoke<T> = (cmd: string, args?: InvokeArgs, options?: InvokeOptions) => Promise<T>;

export async function invokeTauri<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  try {
    return await invokeTimed<T>(cmd, args, options);
  } catch (error) {
    // Los motivos fijos de Rust salen en el idioma de la interfaz; cualquier otro texto, tal cual
    throw typeof error === 'string' ? reasonText(error) : error;
  }
}

async function invokeTimed<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  // En producción solo se registra si el build se hizo con VITE_SYNAPSE_IPC_LOG=1 (mediciones).
  if (!import.meta.env.DEV && import.meta.env.VITE_SYNAPSE_IPC_LOG !== '1') return invokeTauriRaw<T>(cmd, args, options);
  const start = performance.now();
  try {
    return await invokeTauriRaw<T>(cmd, args, options);
  } finally {
    const log = ((window as unknown as { __synapseIpcLog?: IpcLogEntry[] }).__synapseIpcLog ??= []);
    // Un cuerpo crudo no se guarda: el registro retendría el archivo entero
    const logged = args instanceof Uint8Array || SECRET_ARGS.has(cmd) ? undefined : args;
    log.push({ cmd, start, ms: performance.now() - start, args: logged });
  }
}

async function invokeTauriRaw<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  if (typeof window === 'undefined') {
    throw new Error('Environment is not a browser');
  }

  const w = window as unknown as {
    __TAURI_INTERNALS__?: { invoke?: Invoke<T> };
    __TAURI__?: { core?: { invoke?: Invoke<T> } };
  };

  if (w.__TAURI_INTERNALS__?.invoke) {
    return await w.__TAURI_INTERNALS__.invoke(cmd, args, options);
  }

  if (w.__TAURI__?.core?.invoke) {
    return await w.__TAURI__.core.invoke(cmd, args, options);
  }

  throw new Error('Rust backend (Tauri IPC) not detected. Open the application with `tauri dev`.');
}

export function isTauriEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return '__TAURI_INTERNALS__' in w || '__TAURI__' in w;
}

export async function toggleDevtools(): Promise<void> {
  if (isTauriEnvironment()) {
    try {
      await invokeTauri('toggle_devtools');
    } catch (e) {
      console.error('Error al alternar devtools:', e);
    }
  }
}
