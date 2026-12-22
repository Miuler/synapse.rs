// `bun build.ts [bóveda]`: compila Rust a WASM, lo deja en `dist/` con la interfaz y, si se
// indica una bóveda, copia el plugin a su `.synapse/plugins/hello-world`.
import { $ } from 'bun';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const vault = process.argv[2] && resolve(process.argv[2]);
if (vault && !existsSync(vault)) throw new Error(`Vault not found: ${vault}`);
process.chdir(import.meta.dir);

await $`wasm-pack build backend --release --target web`;

const result = await Bun.build({
  entrypoints: ['main.ts'],
  outdir: 'dist',
  format: 'cjs', // el cargador de plugins evalúa CommonJS
  target: 'browser',
  minify: true,
  external: ['obsidian'],
  // wasm-bindgen solo lo usa si no se le pasa el .wasm, y `main.ts` se lo pasa
  define: { 'import.meta.url': '""' },
});
if (!result.success) throw new AggregateError(result.logs, 'Build failed');
await $`cp manifest.json styles.css dist/`;
await $`cp backend/pkg/hello_backend_bg.wasm dist/hello_backend.wasm`;

if (vault) {
  const target = join(vault, '.synapse/plugins/hello-world');
  await $`mkdir -p ${target} && cp -r dist/. ${target}/`;
  console.log(`Installed in ${target}`);
}
