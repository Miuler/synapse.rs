// Índice OKF: Synapse mantiene un index.md (OKF v0.3) en cada carpeta; un index.md propio pasa a
// index.deprecado.md; al crear una nota se actualiza; en Synapse se abre en solo lectura.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';

let s: Session;
const read = (rel: string) => (existsSync(join(s.vault, rel)) ? readFileSync(join(s.vault, rel), 'utf8') : '');

beforeAll(async () => {
  process.env.SYNAPSE_OKF_INDEX = '1';
  try {
    s = await startApp({
      'nota.md': '# Nota\n',
      'proyecto/plan.md': '---\ntype: note\ndescription: El plan del trimestre\n---\n# Plan\n',
      'proyecto/Consulta, comisiones.excalidraw': JSON.stringify({
        type: 'excalidraw',
        version: 2,
        elements: [],
        appState: {},
        files: {},
      }),
      'proyecto/index.md': '# Índice escrito a mano\n',
    });
  } finally {
    delete process.env.SYNAPSE_OKF_INDEX;
  }
  await s.browser.$('.file-tree-item[data-path="nota.md"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  await s?.close();
});

it('genera index.md en la raíz y en cada carpeta, y conserva el propio como deprecado', async () => {
  await s.browser.waitUntil(async () => read('proyecto/index.md').includes('okf-index'), { timeout: 20_000, timeoutMsg: 'no se generó proyecto/index.md' });
  expect(read('proyecto/index.md')).toContain('* [plan](plan.md) - El plan del trimestre');
  expect(read('proyecto/index.deprecado.md')).toBe('# Índice escrito a mano\n');
  expect(read('index.md')).toStartWith('---\nokf_version: "0.3"\n');
  expect(read('index.md')).toContain('* [proyecto](proyecto/)');
}, 40_000);

it('al crear una nota se actualiza el índice de su carpeta', async () => {
  writeFileSync(join(s.vault, 'proyecto/nueva.md'), '# Nueva idea\n');
  await s.browser.waitUntil(async () => read('proyecto/index.md').includes('* [nueva](nueva.md)'), {
    timeout: 20_000,
    timeoutMsg: 'el índice no se actualizó al crear la nota',
  });
}, 30_000);

it('en Synapse el index.md generado se abre en solo lectura', async () => {
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="index.md"]') as HTMLElement)?.click());
  await s.browser.$('.markdown-reading-wrapper').waitForExist({ timeout: 10_000 });
  await s.browser.keys(['F2']);
  await s.browser.pause(800);
  // Sigue en lectura: no aparece el editor
  expect(
    await s.browser.execute(() => {
      const c = document.querySelector('.tab-pane:not(.hidden) .cm-content') as HTMLElement | null;
      return !!c && c.offsetParent !== null;
    }),
  ).toBe(false);
  // Sin el botón de lectura/escritura
  expect(await s.browser.execute(() => !!document.querySelector('.view-toggle-btn'))).toBe(false);
  // Un enlace a una carpeta abre el index.md de esa carpeta
  await s.browser.execute(() => {
    const a = [...document.querySelectorAll('.markdown-reading-wrapper .markdown-body a')].find((x) => x.textContent?.trim() === 'proyecto') as HTMLElement;
    a.click();
  });
  await s.browser.waitUntil(
    async () =>
      (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/index.md',
    { timeout: 10_000, timeoutMsg: 'el enlace a la carpeta no abrió su index.md' },
  );
  // La pestaña del index.md se llama como su carpeta y lleva icono de carpeta
  const tab = (await s.browser.execute(() => {
    const t = document.querySelector('.tab-title-container[data-path="proyecto/index.md"]')!;
    return { text: t.textContent?.trim(), folderIcon: !!t.querySelector('.synapse-file-folder') };
  })) as { text: string; folderIcon: boolean };
  expect(tab.text).toContain('proyecto');
  expect(tab.text).not.toContain('index');
  expect(tab.folderIcon).toBe(true);
}, 30_000);

it('clic en una carpeta abre su index.md (la flecha la despliega); con «Desplegarla» se despliega', async () => {
  const folder = () => s.browser.$('.file-tree-item.folder[data-path="proyecto"]');
  const active = () => s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path')) as Promise<string>;
  const childVisible = () => s.browser.$('.file-tree-item[data-path="proyecto/plan.md"]').isExisting();
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="nota.md"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await active()) === 'nota.md', { timeout: 10_000 });
  // Partir con la carpeta plegada
  if (await childVisible()) {
    await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"] .chevron-toggle') as HTMLElement).click());
    await s.browser.waitUntil(async () => !(await childVisible()), { timeout: 5_000 });
  }
  // Clic en la carpeta: su índice, sin desplegarla
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await active()) === 'proyecto/index.md', { timeout: 10_000, timeoutMsg: 'el clic no abrió el index.md' });
  expect(await childVisible()).toBe(false);
  // La flecha la despliega
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"] .chevron-toggle') as HTMLElement).click());
  await s.browser.waitUntil(childVisible, { timeout: 5_000, timeoutMsg: 'la flecha no desplegó la carpeta' });
  // Desplegada, su index.md no se lista dentro (la carpeta ya lo abre)
  expect(await s.browser.$('.file-tree-item[data-path="proyecto/index.md"]').isExisting()).toBe(false);
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"] .chevron-toggle') as HTMLElement).click());
  await s.browser.waitUntil(async () => !(await childVisible()), { timeout: 5_000 });
  // Ajuste «Desplegarla»: el clic despliega (como antes)
  await s.browser.execute(() => {
    const raw = JSON.parse(localStorage.getItem('synapse_settings') ?? '{}');
    localStorage.setItem('synapse_settings', JSON.stringify({ ...raw, folderClick: 'expand' }));
  });
  await s.browser.refresh();
  await folder().waitForExist({ timeout: 30_000 });
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(childVisible, { timeout: 5_000, timeoutMsg: 'con «Desplegarla» no se desplegó' });
}, 60_000);

it('el índice de una carpeta tiene «+ Nuevo…» y «+ Carpeta» para crear dentro de ella', async () => {
  const active = () => s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path')) as Promise<string>;
  await s.browser.execute(() => {
    const raw = JSON.parse(localStorage.getItem('synapse_settings') ?? '{}');
    localStorage.setItem('synapse_settings', JSON.stringify({ ...raw, folderClick: 'index' }));
  });
  await s.browser.refresh();
  await s.browser.$('.file-tree-item.folder[data-path="proyecto"]').waitForExist({ timeout: 30_000 });
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await active()) === 'proyecto/index.md', { timeout: 10_000 });
  await s.browser.$('.folder-index-new').waitForExist({ timeout: 10_000, timeoutMsg: 'no aparecen los botones del índice' });
  // Nueva nota dentro de la carpeta
  // El mismo menú que el de una pestaña en blanco
  await s.browser.$('.tab-pane:not(.hidden) .folder-index-new').click();
  await s.browser.$('.empty-new-item[data-kind="markdown"]').waitForExist({ timeout: 5_000 });
  if (process.env.E2E_SHOTS) {
    await s.browser.pause(300);
    await s.browser.saveScreenshot(`${process.env.E2E_SHOTS}/indice-menu.png`);
  }
  await s.browser.$('.empty-new-item[data-kind="markdown"]').click();
  await s.browser.waitUntil(async () => /^proyecto\/Nuevo Archivo \d+\.md$/.test(await active()), {
    timeout: 10_000,
    timeoutMsg: 'no creó la nota dentro de la carpeta',
  });
  // Nueva subcarpeta (el nombre se pide con PromptDialog)
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(async () => (await active()) === 'proyecto/index.md', { timeout: 10_000 });
  await s.browser.$('.tab-pane:not(.hidden) .folder-index-new-folder').waitForExist({ timeout: 10_000 });
  await s.browser.execute(() => {
    (document.querySelector('.tab-pane:not(.hidden) .folder-index-new-folder') as HTMLElement).click();
  });
  const promptInput = s.browser.$('.prompt-dialog-input');
  await promptInput.waitForDisplayed({ timeout: 5_000 });
  await s.browser.execute(() => {
    const input = document.querySelector('.prompt-dialog-input') as HTMLInputElement;
    input.value = 'nueva-sub';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await s.browser.$('.prompt-dialog-btn.confirm').click();
  await s.browser.$('.prompt-dialog').waitForExist({ reverse: true, timeout: 5_000 });
  await s.browser.waitUntil(async () => existsSync(join(s.vault, 'proyecto/nueva-sub')), { timeout: 10_000, timeoutMsg: 'no creó la subcarpeta' });
}, 60_000);

it('Ctrl+Alt+1 en un index.md selecciona su carpeta sin desplegarla', async () => {
  const childVisible = () => s.browser.$('.file-tree-item[data-path="proyecto/plan.md"]').isExisting();
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/index.md',
    { timeout: 10_000 },
  );
  if (await childVisible()) {
    await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"] .chevron-toggle') as HTMLElement).click());
    await s.browser.waitUntil(async () => !(await childVisible()), { timeout: 5_000 });
  }
  // Quitar la selección y ubicar el archivo activo
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="nota.md"]') as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })));
  await s.browser.execute(() => (document.querySelector('.tab-pane:not(.hidden)') as HTMLElement)?.focus());
  await s.browser.keys(['Control', 'Alt', '1']);
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.file-tree-item.folder[data-path="proyecto"]')?.classList.contains('selected'))) as boolean,
    { timeout: 5_000, timeoutMsg: 'no seleccionó la carpeta' },
  );
  expect(await childVisible()).toBe(false);
}, 30_000);

it('renderiza las filas de index.md al estilo del explorador sin cambiar el archivo físico OKF', async () => {
  // 1. Raíz (index.md): tiene carpeta «proyecto/» y archivo «nota.md»
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="index.md"]') as HTMLElement)?.click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'index.md',
    { timeout: 10_000 },
  );
  await s.browser.$('.tab-pane:not(.hidden) .okf-explorer-row.okf-explorer-folder .okf-explorer-icon svg').waitForExist({
    timeout: 10_000,
    timeoutMsg: 'no se renderizó la carpeta proyecto/ al estilo del explorador en index.md',
  });
  const rootFolderRows = await s.browser.execute(
    () => document.querySelectorAll('.tab-pane:not(.hidden) .okf-explorer-row.okf-explorer-folder').length,
  );
  expect(rootFolderRows).toBeGreaterThanOrEqual(1);

  // 2. Carpeta (proyecto/index.md): conceptos y archivos con icono + descripción sin modificar el OKF físico
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/index.md',
    { timeout: 10_000 },
  );
  await s.browser.$('.tab-pane:not(.hidden) .okf-explorer-row .okf-explorer-icon svg').waitForExist({
    timeout: 10_000,
    timeoutMsg: 'no se renderizaron los iconos tipo explorador en proyecto/index.md',
  });

  const rendered = (await s.browser.execute(() => {
    const pane = document.querySelector('.tab-pane:not(.hidden)')!;
    const lists = pane.querySelectorAll('ul.okf-explorer-list').length;
    const planLink = [...pane.querySelectorAll('.okf-explorer-row a')].find((a) => a.getAttribute('href') === 'plan.md');
    const planRow = planLink?.closest('.okf-explorer-row');
    return {
      lists,
      hasFileSvg: !!planRow?.querySelector('.okf-explorer-icon svg'),
      metaText: planRow?.querySelector('.okf-explorer-meta')?.textContent?.trim() ?? '',
    };
  })) as { lists: number; hasFileSvg: boolean; metaText: string };

  expect(rendered.lists).toBeGreaterThanOrEqual(2);
  expect(rendered.hasFileSvg).toBe(true);
  expect(rendered.metaText).toBe('El plan del trimestre');

  // El archivo físico en disco conserva el formato estándar OKF
  expect(read('proyecto/index.md')).toContain('* [plan](plan.md) - El plan del trimestre');
  expect(read('proyecto/index.md')).toContain('* [Consulta, comisiones.excalidraw](Consulta%2C%20comisiones.excalidraw)');
  expect(read('index.md')).toContain('* [proyecto](proyecto/)');

  // Hacer clic en un enlace con coma codificada (`%2C`) abre el archivo real de Excalidraw sin `%2C`
  await s.browser.execute(() => {
    const pane = document.querySelector('.tab-pane:not(.hidden)')!;
    const excalidrawRow = [...pane.querySelectorAll('.okf-explorer-row a')]
      .find((a) => a.getAttribute('href') === 'Consulta%2C%20comisiones.excalidraw')
      ?.closest('.okf-explorer-row') as HTMLElement | undefined;
    excalidrawRow?.click();
  });
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/Consulta, comisiones.excalidraw',
    { timeout: 10_000, timeoutMsg: 'clic en el archivo con %2C no abrió proyecto/Consulta, comisiones.excalidraw' },
  );
  const activeTabText = await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.textContent ?? '');
  expect(activeTabText).not.toContain('%2C');
  await s.browser.$('.tab-pane:not(.hidden) .excalidraw canvas.interactive').waitForExist({
    timeout: 20_000,
    timeoutMsg: 'Excalidraw no cargó al abrir desde index.md',
  });

  // Volver al índice y comprobar que hacer clic en la descripción de la fila también abre la nota
  await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/index.md',
    { timeout: 10_000 },
  );
  await s.browser.execute(() => {
    const pane = document.querySelector('.tab-pane:not(.hidden)')!;
    const planLink = [...pane.querySelectorAll('.okf-explorer-row a')].find((a) => a.getAttribute('href') === 'plan.md');
    const meta = planLink?.closest('.okf-explorer-row')?.querySelector('.okf-explorer-meta') as HTMLElement;
    meta.click();
  });
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/plan.md',
    { timeout: 10_000, timeoutMsg: 'clic en la fila no abrió plan.md' },
  );
}, 45_000);

it('las insignias de Git quedan alineadas en columna y pegadas al nombre más largo', async () => {
  writeFileSync(join(s.vault, 'proyecto/un nombre bastante más largo que los demás.d2'), 'a -> b\n');
  execFileSync('git', ['init', '-q'], { cwd: s.vault });
  await s.browser.waitUntil(async () => read('proyecto/index.md').includes('bastante'), { timeout: 20_000, timeoutMsg: 'el índice no listó el archivo nuevo' });
  await s.browser.refresh();
  await s.browser.$('.file-tree-item.folder[data-path="proyecto"]').waitForExist({ timeout: 30_000 });
  // Al recargar se restaura la pestaña anterior: un clic demasiado pronto lo pisa la restauración
  await s.browser.waitUntil(
    async () => {
      await s.browser.execute(() => (document.querySelector('.file-tree-item.folder[data-path="proyecto"]') as HTMLElement).click());
      await s.browser.pause(700);
      return (await s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path'))) === 'proyecto/index.md';
    },
    { timeout: 15_000, timeoutMsg: 'no se abrió proyecto/index.md' },
  );
  const measure = () =>
    s.browser.execute(() =>
      [...document.querySelectorAll('.tab-pane:not(.hidden) ul.okf-explorer-list')].map((ul) => ({
        width: ul.getBoundingClientRect().width,
        nameRight: Math.max(...[...ul.querySelectorAll('.okf-explorer-row > a')].map((a) => a.getBoundingClientRect().right)),
        badges: [...ul.querySelectorAll('.okf-explorer-badges')].map((b) => ({
          left: b.getBoundingClientRect().left,
          right: b.getBoundingClientRect().right,
        })),
      })),
    ) as Promise<{ width: number; nameRight: number; badges: { left: number; right: number }[] }[]>;
  await s.browser.waitUntil(async () => (await measure()).some((l) => l.badges.length >= 2), {
    timeout: 20_000,
    timeoutMsg: 'no aparecieron las insignias de Git',
  });
  if (process.env.SHOT) await s.browser.saveScreenshot(process.env.SHOT);
  for (const list of await measure()) {
    if (list.badges.length === 0) continue;
    const rights = list.badges.map((b) => b.right);
    expect(Math.max(...rights) - Math.min(...rights)).toBeLessThan(1);
    const gap = Math.min(...list.badges.map((b) => b.left)) - list.nameRight;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(20);
  }
}, 80_000);

it('lo que se abre desde un índice ocupa su pestaña, y «Atrás» vuelve a él en el mismo sitio', async () => {
  const tabs = () =>
    s.browser.execute(() => [...document.querySelectorAll('.tab-title-container[data-path]')].map((t) => t.getAttribute('data-path'))) as Promise<string[]>;
  const active = () => s.browser.execute(() => document.querySelector('.tab-title-container.active')?.getAttribute('data-path')) as Promise<string>;
  const until = (check: () => Promise<boolean>, what: string) => s.browser.waitUntil(check, { timeout: 10_000, timeoutMsg: what });
  const follow = async (href: string) => {
    await until(
      async () =>
        (await s.browser.execute((href) => {
          const a = document.querySelector(`.tab-pane:not(.hidden) .okf-explorer-row a[href="${href}"]`) as HTMLElement | null;
          a?.click();
          return !!a;
        }, href)) as boolean,
      `el índice no muestra ${href}`,
    );
  };

  // Una nota que ninguna prueba anterior dejó abierta
  writeFileSync(join(s.vault, 'otra.md'), '# Otra\n');
  await until(async () => read('index.md').includes('(otra.md)'), 'el índice raíz no listó la nota');
  await s.browser.execute(() => (document.querySelector('.file-tree-item[data-path="index.md"]') as HTMLElement).click());
  await until(async () => (await active()) === 'index.md', 'no se abrió el índice raíz');
  const before = await tabs();
  const slot = before.indexOf('index.md');
  expect(before).not.toContain('otra.md');

  // Una nota: ocupa el sitio del índice, sin pestaña nueva
  await follow('otra.md');
  await until(async () => (await active()) === 'otra.md', 'no se abrió la nota');
  expect(await tabs()).toEqual(before.with(slot, 'otra.md'));

  await s.browser.keys(['Alt', 'ArrowLeft']);
  await until(async () => (await active()) === 'index.md', '«Atrás» no volvió al índice');
  expect(await tabs()).toEqual(before);

  // Una carpeta abre su índice en la misma pestaña (si ya estaba abierto, se mueve a ella)
  await follow('proyecto/');
  await until(async () => (await active()) === 'proyecto/index.md', 'no se abrió el índice de la carpeta');
  const after = await tabs();
  expect(after).not.toContain('index.md');
  expect(after.filter((p) => p === 'proyecto/index.md')).toHaveLength(1);
  expect(after.length).toBe(before.includes('proyecto/index.md') ? before.length - 1 : before.length);
}, 60_000);
