// Visor de PDF: lee el archivo en bytes (no como data URL), recarga al cambiar en disco y abre
// también un PDF suelto, fuera de cualquier bóveda.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnFile, startAppOnVault, type Session } from './harness';

/** PDF mínimo de una página; el ancho cambia para distinguir una versión de otra. */
function pdf(width: number): string {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 200] >>`,
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  const entries = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  return `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

let s: Session;
let base: string;
let vault: string;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-pdf-'));
  vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  writeFileSync(join(vault, 'doc.pdf'), pdf(200));
  writeFileSync(join(base, 'suelto.pdf'), pdf(200));
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="doc.pdf"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

const calls = (session: Session, cmd: string) =>
  session.browser.execute(
    (name: string) =>
      ((window as unknown as { __synapseIpcLog?: { cmd: string }[] }).__synapseIpcLog ?? []).filter((e) => e.cmd === name).length,
    cmd,
  );
const shown = (session: Session) => session.browser.$('.synapse-pdf-container').waitForExist({ timeout: 30_000 });

it('abre un PDF de la bóveda leyéndolo en bytes', async () => {
  await s.browser.$('.file-tree-item[data-path="doc.pdf"]').click();
  await shown(s);
  expect(await calls(s, 'read_asset_bytes')).toBeGreaterThan(0);
  expect(await calls(s, 'read_asset_data_url')).toBe(0);
});

it('vuelve a leerlo cuando cambia en disco', async () => {
  const before = await calls(s, 'read_asset_bytes');
  writeFileSync(join(vault, 'doc.pdf'), pdf(300));
  await s.browser.waitUntil(async () => (await calls(s, 'read_asset_bytes')) > before, {
    timeout: 20_000,
    timeoutMsg: 'no volvió a leer el PDF',
  });
  await shown(s);
  expect(await s.browser.$('.synapse-pdf-error').isExisting()).toBe(false);
});

it('al anotar guarda en disco los mismos bytes que exporta el visor', async () => {
  const original = readFileSync(join(vault, 'doc.pdf'));
  // Se anota con la API del visor y se copia el cuerpo que sale por el IPC
  await s.browser.execute(async () => {
    const w = window as any;
    // `invoke` no se puede sustituir: se copia en la petición del protocolo `ipc:`
    const send = w.fetch;
    w.fetch = (url: string, init: RequestInit) => {
      if (String(url).includes('write_binary_file')) w.__written = Array.from(init.body as Uint8Array);
      return send(url, init);
    };
    const registry = await (document.querySelector('embedpdf-container') as any).registry;
    registry.getPlugin('annotation').provides().createAnnotation(0, {
      id: 'e2e-cuadro',
      type: 5, // cuadrado
      pageIndex: 0,
      rect: { origin: { x: 20, y: 20 }, size: { width: 60, height: 40 } },
      color: '#ff0000',
      strokeColor: '#ff0000',
      opacity: 1,
      strokeWidth: 2,
      strokeStyle: 1,
    });
  });
  await s.browser.waitUntil(() => !readFileSync(join(vault, 'doc.pdf')).equals(original), {
    timeout: 20_000,
    timeoutMsg: 'no guardó la anotación',
  });
  const written = (await s.browser.execute(() => (window as any).__written)) as number[];
  expect(readFileSync(join(vault, 'doc.pdf')).equals(Buffer.from(written))).toBe(true);
}, 60_000);

it('abre un PDF suelto fuera de la bóveda', async () => {
  await s.close();
  s = await startAppOnFile(join(base, 'suelto.pdf'));
  await shown(s);
  expect(await calls(s, 'read_asset_bytes')).toBeGreaterThan(0);
  expect(await s.browser.$('.synapse-pdf-error').isExisting()).toBe(false);
}, 60_000);
