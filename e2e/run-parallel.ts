// Ejecuta la suite E2E en paralelo compartiendo un único servidor Vite.
// Uso:
//   bun e2e/run-parallel.ts                  # todos los e2e/*.test.ts
//   E2E_WORKERS=6 bun e2e/run-parallel.ts    # fijar número de workers
import { spawn, type ChildProcess } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');
const VITE_PORT = 5173;
const WORKERS = Math.max(1, Number(process.env.E2E_WORKERS ?? Math.min(4, cpus().length)));

async function servesSynapse(port: number): Promise<boolean> {
  try {
    const html = await (await fetch(`http://localhost:${port}/`)).text();
    return html.includes('<title>synapse.rs</title>');
  } catch {
    return false;
  }
}

async function ensureSharedVite(): Promise<ChildProcess | null> {
  if (await servesSynapse(VITE_PORT)) {
    console.log(`[e2e-parallel] Reutilizando Vite en :${VITE_PORT}`);
    return null;
  }
  console.log(`[e2e-parallel] Iniciando Vite compartido en :${VITE_PORT}...`);
  const vite = spawn('bun', ['run', 'dev', '--port', String(VITE_PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
    detached: true,
  });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await servesSynapse(VITE_PORT)) return vite;
    await Bun.sleep(200);
  }
  vite.kill();
  throw new Error(`Vite no respondió en :${VITE_PORT} tras 20 s`);
}

function runTestFile(file: string): Promise<{ file: string; ok: boolean; ms: number; output: string }> {
  const start = Date.now();
  const useXvfb = !process.env.DISPLAY;
  const cmd = useXvfb ? 'xvfb-run' : 'bun';
  const args = useXvfb
    ? ['-a', 'bun', 'test', '--timeout', '60000', join('e2e', file)]
    : ['test', '--timeout', '60000', join('e2e', file)];

  return new Promise((resolveRun) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: {
        ...process.env,
        GDK_BACKEND: process.env.GDK_BACKEND ?? 'x11',
        WEBKIT_DISABLE_DMABUF_RENDERER: process.env.WEBKIT_DISABLE_DMABUF_RENDERER ?? '1',
        WEBKIT_DISABLE_COMPOSITING_MODE: process.env.WEBKIT_DISABLE_COMPOSITING_MODE ?? '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (d) => (output += d.toString()));
    child.stderr?.on('data', (d) => (output += d.toString()));
    child.on('exit', (code) => {
      resolveRun({ file, ok: code === 0, ms: Date.now() - start, output });
    });
  });
}

async function main() {
  const files = readdirSync(import.meta.dir)
    .filter((f) => f.endsWith('.test.ts'))
    .sort();

  const vite = process.env.E2E_APP ? null : await ensureSharedVite();
  const startedAt = Date.now();
  const queue = [...files];
  const results: { file: string; ok: boolean; ms: number; output: string }[] = [];

  console.log(`[e2e-parallel] Ejecutando ${files.length} suites con ${WORKERS} workers...`);

  async function worker() {
    while (queue.length > 0) {
      const file = queue.shift();
      if (!file) break;
      const res = await runTestFile(file);
      results.push(res);
      const tag = res.ok ? 'PASS' : 'FAIL';
      console.log(`[${tag}] ${res.file} (${(res.ms / 1000).toFixed(1)}s)`);
      if (!res.ok) {
        console.error(res.output.split('\n').slice(-20).join('\n'));
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: WORKERS }, () => worker()));
  } finally {
    if (vite?.pid) {
      try {
        process.kill(-vite.pid, 'SIGTERM');
      } catch {}
    }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const totalSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\n[e2e-parallel] Resumen: ${passed} pass, ${failed} fail en ${totalSec}s`);
  if (failed > 0) process.exit(1);
}

main();
