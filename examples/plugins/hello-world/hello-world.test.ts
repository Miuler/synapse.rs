// Carga el plugin compilado (`bun build.ts`) con el cargador real de Synapse.
import { expect, it } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { VaultRepository } from '@shared/repositories';
import { createSynapseApp } from '../../../src/shared/obsidian-api';

const DIR = '.synapse/plugins/hello-world';
const onDisk = (path: string) => join(import.meta.dir, 'dist', path.slice(DIR.length));

const repository = {
  isConnected: () => true,
  getVaultFiles: async () => [],
  getOpenTabsState: async () => null,
  getNoteMeta: async () => null,
  getDirectoryChildren: async () => [],
  checkVaultPathExists: async (path: string) => path.startsWith(DIR) && existsSync(onDisk(path)),
  readNote: async (path: string) => ({ relative_path: path, content: readFileSync(onDisk(path), 'utf8') }),
  readBinary: async (path: string) => new Uint8Array(readFileSync(onDisk(path))).buffer,
} as unknown as VaultRepository;

it('se carga, registra su comando y su icono, y los quita al descargarse', async () => {
  expect(readdirSync(join(import.meta.dir, 'dist')).sort()).toEqual(['hello_backend.wasm', 'main.js', 'manifest.json', 'styles.css']);
  const app = createSynapseApp(repository);
  await app.plugins.loadPlugin('hello-world');
  expect(app.commands.findCommand('hello-world:open')).toBeDefined();
  expect(app.ribbon.icons).toHaveLength(1);

  await app.plugins.unloadPlugin('hello-world');
  expect(app.commands.findCommand('hello-world:open')).toBeUndefined();
  expect(app.ribbon.icons).toHaveLength(0);
});
