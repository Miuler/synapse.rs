// Visor de Word: un .docx se abre en una pestaña (no en la aplicación del sistema) con su texto,
// la negrita y la tabla, y con el botón «Abrir en la aplicación». El .doc antiguo no se abre aquí.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

let s: Session;
let base: string;

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-docx-'));
  mkdirSync(join(base, '.synapse'), { recursive: true });
  writeFileSync(join(base, 'nota.md'), '# Nota\n');
  // Generado con LibreOffice desde HTML (negrita, párrafo y una tabla de 2×2)
  copyFileSync(join(import.meta.dirname, 'fixtures/informe.docx'), join(base, 'informe.docx'));
  s = await startAppOnVault(base);
  await s.browser.$('.file-tree-item[data-path="informe.docx"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

it('abre el .docx en una pestaña con su texto, la negrita y la tabla', async () => {
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="informe.docx"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.docx-viewer section.docx')?.textContent ?? '')).includes('Informe trimestral'),
    { timeout: 20_000, timeoutMsg: 'no se pintó el documento' },
  );
  const info = (await s.browser.execute(() => {
    const v = document.querySelector('.docx-viewer')!;
    const bold = [...v.querySelectorAll('section.docx span')].find((e) => e.textContent === 'Informe trimestral') as HTMLElement;
    return {
      bold: bold ? Number(getComputedStyle(bold).fontWeight) >= 700 : false,
      cells: [...v.querySelectorAll('section.docx td')].map((td) => td.textContent?.trim()),
      status: v.querySelector('.docx-status')?.textContent?.trim(),
      button: !!v.querySelector('.open-external'),
    };
  })) as { bold: boolean; cells: string[]; status: string; button: boolean };
  expect(info.bold).toBe(true);
  expect(info.cells).toEqual(['Producto', 'Monto', 'Café', '10']);
  expect(info.status).toBe('Solo lectura');
  expect(info.button).toBe(true);
}, 60_000);

it('zoom: Ctrl++ y el control agrandan la página entera; «Ajustar al ancho» la ajusta', async () => {
  const pageWidth = () =>
    s.browser.execute(() => document.querySelector('.docx-viewer section.docx')!.getBoundingClientRect().width) as Promise<number>;
  const w100 = await pageWidth();
  await s.browser.execute(() => (document.querySelector('.docx-viewer .docx-scroll') as HTMLElement).focus());
  await s.browser.keys(['Control', '=']);
  await s.browser.waitUntil(async () => Math.abs((await pageWidth()) / w100 - 1.1) < 0.02, { timeout: 5_000, timeoutMsg: 'Ctrl+= no amplió la página' });
  expect(await s.browser.execute(() => document.querySelector('.docx-viewer .zoom-value')?.textContent?.trim())).toBe('110 %');
  await s.browser.execute(() => (document.querySelector('.docx-viewer .zoom-in') as HTMLElement).click());
  await s.browser.waitUntil(async () => Math.abs((await pageWidth()) / w100 - 1.2) < 0.02, { timeout: 5_000 });
  await s.browser.execute(() => (document.querySelector('.docx-viewer .zoom-fit') as HTMLElement).click());
  await s.browser.waitUntil(
    async () =>
      (await s.browser.execute(() => {
        const sc = document.querySelector('.docx-viewer .docx-scroll') as HTMLElement;
        const w = document.querySelector('.docx-viewer section.docx')!.getBoundingClientRect().width;
        return w > sc.clientWidth * 0.85 && w <= sc.clientWidth;
      })) as boolean,
    { timeout: 5_000, timeoutMsg: 'no se ajustó al ancho' },
  );
  if (process.env.E2E_SHOTS) await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/docx-fit.png`);
  // Con mucho zoom la página no se corta por la izquierda: se llega a su borde desplazando
  for (let i = 0; i < 12; i++) await s.browser.execute(() => (document.querySelector('.docx-viewer .zoom-in') as HTMLElement).click());
  await s.browser.pause(300);
  const edge = (await s.browser.execute(() => {
    const sc = document.querySelector('.docx-viewer .docx-scroll') as HTMLElement;
    sc.scrollLeft = 0;
    return document.querySelector('.docx-viewer section.docx')!.getBoundingClientRect().left - sc.getBoundingClientRect().left;
  })) as number;
  expect(edge).toBeGreaterThanOrEqual(0);
  await s.browser.execute(() => (document.querySelector('.docx-viewer .zoom-value') as HTMLElement).click());
  await s.browser.waitUntil(async () => Math.abs((await pageWidth()) - w100) < 2, { timeout: 5_000 });
}, 60_000);

it('Ctrl+F busca en el documento, también con zoom', async () => {
  await s.browser.execute(() => (document.querySelector('.docx-viewer .docx-scroll') as HTMLElement).focus());
  await s.browser.keys(['Control', 'f']);
  const input = s.browser.$('.docx-viewer .find-input');
  await input.waitForExist({ timeout: 5_000, timeoutMsg: 'Ctrl+F no abrió la búsqueda' });
  await s.browser.waitUntil(() => input.isFocused(), { timeout: 5_000 });
  await s.browser.keys('cafe');
  const count = () => s.browser.execute(() => document.querySelector('.docx-viewer .find-count')?.textContent?.trim()) as Promise<string>;
  await s.browser.waitUntil(async () => (await count()) === '1/1', { timeout: 5_000, timeoutMsg: 'no encontró «Café»' });
  expect(
    await s.browser.execute(() => {
      const [r] = [...CSS.highlights.get('synapse-search-active')!] as Range[];
      const a = r.getBoundingClientRect();
      const b = document.querySelector('.docx-viewer .docx-scroll')!.getBoundingClientRect();
      return [r.toString(), a.top >= b.top && a.bottom <= b.bottom];
    }),
  ).toEqual(['Café', true]);
  await s.browser.keys('Escape');
  await input.waitForExist({ reverse: true, timeout: 5_000 });
  expect(await s.browser.execute(() => CSS.highlights.has('synapse-search-active'))).toBe(false);
}, 30_000);
