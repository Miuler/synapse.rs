// Mejoras del visor de diff de CodeMirror: navegación entre bloques, búsqueda (Ctrl+F),
// controles de revertir y edición en el árbol de trabajo con guardado a disco.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

let s: Session;
let base: string;
let vault: string;

const ORIGINAL = [
  '# Documento',
  '',
  'Línea uno original',
  'Línea 2',
  'Línea 3',
  'Línea 4',
  'Línea 5',
  'Línea 6',
  'Línea 7',
  'Línea 8',
  'Línea 9',
  'Línea diez original',
  '',
].join('\n');

const MODIFIED = [
  '# Documento',
  '',
  'Línea uno modificada',
  'Línea 2',
  'Línea 3',
  'Línea 4',
  'Línea 5',
  'Línea 6',
  'Línea 7',
  'Línea 8',
  'Línea 9',
  'Línea diez modificada',
  '',
].join('\n');

function buildLargeYaml(modified: boolean): string {
  const lines: string[] = [
    'openapi: 3.0.1',
    'info:',
    modified ? '  title: API BS Ach Operations V2' : '  title: API BS ACH Operations V2',
    '  description: Permite las Transferencias Interbancarias, la consulta, transferencia y confirmacion.',
    '  version: 2.0.0',
    'servers:',
    '  - url: /business-ach-operations/v2',
  ];
  for (let s = 0; s < 60; s++) {
    for (let k = 0; k < 8; k++) {
      lines.push(`  # Seccion ${s} linea sin cambios ${k} con texto de esquema OpenAPI realista`);
    }
    if (modified) {
      for (let c = 0; c < 7; c++) lines.push(`      newField_${s}_${c}: integer # valor nuevo ${s}-${c}`);
    } else {
      for (let c = 0; c < 6; c++) lines.push(`      oldField_${s}_${c}: string # valor antiguo ${s}-${c}`);
    }
  }
  return lines.join('\n') + '\n';
}

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), 'synapse-e2e-cmdiff-'));
  vault = join(base, 'vault');
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  writeFileSync(join(vault, 'nota.md'), ORIGINAL);
  writeFileSync(join(vault, 'api.yaml'), buildLargeYaml(false));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@local', ...args], { cwd: vault });
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'inicio');
  writeFileSync(join(vault, 'nota.md'), MODIFIED);
  writeFileSync(join(vault, 'api.yaml'), buildLargeYaml(true));
  s = await startAppOnVault(vault);
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
  rmSync(base, { recursive: true, force: true });
});

it('navega entre bloques, abre búsqueda y revierte un bloque guardando en disco', async () => {
  // Abrir diff de trabajo desde el menú contextual
  await s.browser.execute(() => {
    const el = document.querySelector('.file-tree-item[data-path="nota.md"]')!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  });
  await s.browser.$('.context-menu-item').waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => {
    const item = [...document.querySelectorAll('.context-menu-item')].find((i) => /ver cambios|diff/i.test(i.textContent ?? ''));
    (item as HTMLElement).click();
  });

  await s.browser.$('.cm-diff-host').waitForExist({ timeout: 10_000 });
  await s.browser.$('.chunk-counter').waitForExist({ timeout: 5_000 });

  // 0. Abre en modo Lectura: el botón Lectura/Edición está visible y aún no hay controles de revertir
  await s.browser.$('.view-toggle-btn').waitForExist({ timeout: 5_000 });
  const initialToggleTitle = await s.browser.execute(() => document.querySelector('.view-toggle-btn')?.getAttribute('title'));
  expect(initialToggleTitle).toBe('Cambiar a modo Edición');
  const revertBeforeEdit = await s.browser.execute(() => document.querySelectorAll('.cm-diff-revert-btn').length);
  expect(revertBeforeEdit).toBe(0);

  // 1. Navegación entre los 2 bloques de cambio
  const initialCounter = await s.browser.execute(() => document.querySelector('.chunk-counter')?.textContent?.trim());
  expect(initialCounter).toBe('2');

  await s.browser.execute(() => (document.querySelector('button[aria-label="Siguiente cambio"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.chunk-counter')?.textContent?.trim())) === '1/2',
    { timeout: 3_000 },
  );

  await s.browser.execute(() => (document.querySelector('button[aria-label="Siguiente cambio"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.chunk-counter')?.textContent?.trim())) === '2/2',
    { timeout: 3_000 },
  );

  await s.browser.execute(() => (document.querySelector('button[aria-label="Cambio anterior"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.chunk-counter')?.textContent?.trim())) === '1/2',
    { timeout: 3_000 },
  );

  // 2. Búsqueda integrada (@codemirror/search) funciona también en Lectura
  await s.browser.execute(() => (document.querySelector('button[aria-label="Buscar en el diff"]') as HTMLElement).click());
  await s.browser.$('.cm-diff-host .cm-search').waitForExist({ timeout: 5_000 });

  // 3. Activar modo Edición con el botón Lectura/Edición -> aparecen controles de revertir
  await s.browser.execute(() => (document.querySelector('.view-toggle-btn') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.view-toggle-btn')?.getAttribute('title'))) === 'Cambiar a modo Lectura',
    { timeout: 3_000 },
  );

  // Revertir el primer bloque y comprobar que se guarda en disco
  const revertBtn = s.browser.$('.cm-diff-revert-btn');
  await revertBtn.waitForExist({ timeout: 5_000 });
  await revertBtn.click();

  await s.browser.waitUntil(
    async () => {
      const onDisk = readFileSync(join(vault, 'nota.md'), 'utf8');
      return onDisk.includes('Línea uno original') && onDisk.includes('Línea diez modificada');
    },
    { timeout: 5_000, timeoutMsg: 'El bloque revertido no se guardó en disco' },
  );

  // Al quedar solo 1 bloque de cambio, el contador se actualiza a 1
  await s.browser.waitUntil(
    async () => {
      const txt = await s.browser.execute(() => document.querySelector('.chunk-counter')?.textContent?.trim() ?? '');
      return txt === '1' || txt === '1/1';
    },
    { timeout: 3_000 },
  );

  // 4. En vista unificada aparecen los botones en español («Revertir» / «Mantener»)
  await s.browser.execute(() => {
    const btn = [...document.querySelectorAll('.toggle-btn')].find((b) => b.textContent?.trim() === 'Unificada') as HTMLElement;
    btn.click();
  });
  await s.browser.$('.cm-diff-merge-reject').waitForExist({ timeout: 5_000 });
  const rejectLabel = await s.browser.execute(() => document.querySelector('.cm-diff-merge-reject')?.textContent?.trim());
  expect(rejectLabel).toBe('Revertir');

  // 5. Volver a modo Lectura oculta los controles de revertir
  await s.browser.execute(() => (document.querySelector('.view-toggle-btn') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelectorAll('.cm-diff-merge-reject').length)) === 0,
    { timeout: 3_000 },
  );
});

it('en modo Vim, pulsar i/a en el lado editable del diff pasa a Edición; en el lado antiguo no', async () => {
  // Activar modo Vim en caliente y volver a vista dividida en Lectura
  await s.browser.execute(() => {
    localStorage.setItem('synapse_settings', JSON.stringify({ vimMode: true }));
  });
  await s.browser.refresh();
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
  await s.browser.execute(() => {
    const el = document.querySelector('.file-tree-item[data-path="nota.md"]')!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  });
  await s.browser.$('.context-menu-item').waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => {
    const item = [...document.querySelectorAll('.context-menu-item')].find((i) => /ver cambios|diff/i.test(i.textContent ?? ''));
    (item as HTMLElement).click();
  });
  await s.browser.$('.cm-diff-host').waitForExist({ timeout: 10_000 });
  await s.browser.execute(() => {
    const btn = [...document.querySelectorAll('.toggle-btn')].find((b) => b.textContent?.trim() === 'Dividida') as HTMLElement | undefined;
    btn?.click();
  });
  await s.browser.$('.cm-merge-a .cm-content .cm-line').waitForExist({ timeout: 5_000 });

  // Lado A (versión anterior): sigue siempre en solo lectura
  await s.browser.$('.cm-merge-a .cm-content .cm-line').click();
  await s.browser.keys(['i']);
  await s.browser.pause(150);
  expect(await s.browser.execute(() => document.querySelector('.view-toggle-btn')?.getAttribute('title'))).toBe('Cambiar a modo Edición');

  // Lado B (árbol de trabajo): `a` pasa a Edición e inserta en modo inserción de Vim
  const changedLines = await s.browser.$$('.cm-merge-b .cm-changedLine');
  for (const line of changedLines) {
    if ((await line.getText()).includes('Línea diez modificada')) {
      await line.click();
      break;
    }
  }
  for (const key of ['Escape', '0', 'a']) await s.browser.keys([key]);
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.view-toggle-btn')?.getAttribute('title'))) === 'Cambiar a modo Lectura',
    { timeout: 5_000 },
  );
  await s.browser.keys(['!']);
  await s.browser.waitUntil(
    async () => readFileSync(join(vault, 'nota.md'), 'utf8').includes('L!ínea diez modificada'),
    { timeout: 5_000, timeoutMsg: 'La edición desde Vim en el diff no se guardó en disco' },
  );
});

it('alinea archivos grandes por líneas sin colapsar en 1 bloque y renderiza Parche sin cajas vacías', async () => {
  await s.browser.$('.file-tree-item[data-path="api.yaml"]').waitForExist({ timeout: 10_000 });
  await s.browser.execute(() => {
    const el = document.querySelector('.file-tree-item[data-path="api.yaml"]')!;
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x + 5, clientY: y + 5 }));
  });
  await s.browser.$('.context-menu-item').waitForExist({ timeout: 5_000 });
  await s.browser.execute(() => {
    const item = [...document.querySelectorAll('.context-menu-item')].find((i) => /ver cambios|diff/i.test(i.textContent ?? ''));
    (item as HTMLElement).click();
  });

  await s.browser.waitUntil(
    async () =>
      await s.browser.execute(() => {
        const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null);
        return visible?.querySelector('.diff-file-name')?.textContent?.trim() === 'api.yaml';
      }),
    { timeout: 10_000 },
  );
  await s.browser.execute(() => {
    const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null)!;
    const btn = [...visible.querySelectorAll('.toggle-btn')].find((b) => b.textContent?.trim() === 'Dividida') as HTMLElement | undefined;
    btn?.click();
  });
  await s.browser.waitUntil(
    async () =>
      await s.browser.execute(() => {
        const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null);
        return Boolean(visible?.querySelector('.cm-merge-b .cm-content .cm-line'));
      }),
    { timeout: 10_000 },
  );

  // Debe detectar los 61 bloques reales (1 en title + 60 secciones), no colapsar en 1
  const splitCheck = await s.browser.execute(() => {
    const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null)!;
    const counter = visible.querySelector('.chunk-counter')?.textContent?.trim();
    const lines = [...visible.querySelectorAll('.cm-merge-b .cm-content .cm-line')];
    const descLine = lines.find((l) => l.textContent?.includes('description: Permite'));
    return {
      counter,
      descriptionChanged: descLine ? descLine.classList.contains('cm-changedLine') : null,
    };
  });
  expect(splitCheck.counter).toBe('61');
  expect(splitCheck.descriptionChanged).toBe(false);

  // Cambiar a vista Parche y verificar que no hay etiqueta <code> ni cajas vacías entre líneas
  await s.browser.execute(() => {
    const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null)!;
    const btn = [...visible.querySelectorAll('.toggle-btn')].find((b) => b.textContent?.trim() === 'Parche') as HTMLElement;
    btn.click();
  });
  await s.browser.waitUntil(
    async () =>
      await s.browser.execute(() => {
        const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null);
        return Boolean(visible?.querySelector('.diff-raw-pre .diff-raw-line'));
      }),
    { timeout: 5_000 },
  );

  const patchCheck = await s.browser.execute(() => {
    const visible = [...document.querySelectorAll('.diff-viewer-wrapper')].find((w) => (w as HTMLElement).offsetParent !== null)!;
    const pre = visible.querySelector('.diff-raw-pre')!;
    const lines = [...pre.querySelectorAll('.diff-raw-line')];
    const first = lines[0].getBoundingClientRect();
    const second = lines[1].getBoundingClientRect();
    return {
      hasCodeTag: pre.querySelector('code') !== null,
      lineCount: lines.length,
      gapPx: Math.round(second.top - first.bottom),
    };
  });
  expect(patchCheck.hasCodeTag).toBe(false);
  expect(patchCheck.lineCount).toBeGreaterThan(10);
  expect(patchCheck.gapPx).toBeLessThanOrEqual(2);
});


