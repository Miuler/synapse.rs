// Arrastrar hasta el explorador: el archivo desde el breadcrumb, y la lista que se desplaza sola al
// acercarse a sus bordes. Con el ratón real: un evento simulado no pasa por el soltado nativo.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, type Session } from './harness';
import { canDrag, drag, releaseMouse, xd } from './real-drag';

const dragIt = canDrag ? it : it.skip;
const CRUMB = '.tab-pane:not(.hidden) .breadcrumb-file-trigger';
let s: Session;

beforeAll(async () => {
  if (!canDrag) return;
  const files: Record<string, string> = { 'aaa/x.md': 'x', 'bbb/nota.md': '# Nota\n' };
  for (let i = 0; i < 90; i++) files[`lista-${String(i).padStart(2, '0')}/x.md`] = 'x';
  s = await startApp(files, { isolated: true });
  await s.browser.$('.file-tree-item[data-path="bbb"]').waitForExist({ timeout: 30_000 });
}, 120_000);
afterAll(async () => {
  if (canDrag) releaseMouse();
  await s?.close();
});

const center = async (selector: string) =>
  (await s.browser.execute((q: string) => {
    const r = document.querySelector(q)!.getBoundingClientRect();
    return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
  }, selector)) as [number, number];
/** Con un solo movimiento, GTK puede no avisar a la página hasta el siguiente. */
async function moveTo(x: number, y: number) {
  xd('mousemove', x, y);
  await Bun.sleep(80);
  xd('mousemove', x + 1, y);
}
const row = (path: string) => `.file-tree-item[data-path="${path}"]`;
const dropTarget = () =>
  s.browser.execute(() => document.querySelector('.drop-target')?.getAttribute('data-path') ?? null) as Promise<string | null>;
const until = (path: string, exists = true) =>
  s.browser.waitUntil(async () => existsSync(join(s.vault, path)) === exists, {
    timeout: 8_000,
    timeoutMsg: `${path}: no ${exists ? 'apareció' : 'desapareció'}`,
  });

dragIt('arrastrar el archivo desde el breadcrumb lo mueve y la pestaña sigue abierta', async () => {
  await s.browser.$(row('bbb')).click();
  await s.browser.$(row('bbb/nota.md')).waitForExist({ timeout: 5_000 });
  await s.browser.$(row('bbb/nota.md')).click();
  await s.browser.$(CRUMB).waitForDisplayed({ timeout: 10_000 });
  await drag(await center(CRUMB), await center(row('aaa')));
  expect(await dropTarget()).toBe('aaa');
  xd('mouseup', 1);
  await until('aaa/nota.md');
  await until('bbb/nota.md', false);
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.tab-pane:not(.hidden) .synapse-breadcrumb')?.textContent ?? '') as string).includes('aaa'),
    { timeout: 5_000, timeoutMsg: 'el breadcrumb no muestra la carpeta nueva' },
  );
  expect(await s.browser.$('.breadcrumb-rename-input').isExisting()).toBe(false);
  expect(await dropTarget()).toBeNull();
});

dragIt('con el explorador suelto (flotante), el breadcrumb también se puede arrastrar hasta él', async () => {
  await s.browser.$('.sidebar-pin-btn').click();
  // El explorador flotante tapa el breadcrumb: se corre para dejarlo a la vista
  await s.browser.execute(() => {
    document.querySelector<HTMLElement>('.tab-pane:not(.hidden) .synapse-breadcrumb')!.style.paddingLeft = '420px';
  });
  await drag(await center(CRUMB), await center(row('bbb')));
  expect(await dropTarget()).toBe('bbb');
  xd('mouseup', 1);
  await until('bbb/nota.md');
  await until('aaa/nota.md', false);
  await s.browser.$('.sidebar-pin-btn').click();
});

dragIt('arrastrar junto al borde desplaza la lista, y se suelta en la carpeta que queda bajo el cursor', async () => {
  const list = () =>
    s.browser.execute(() => {
      const el = document.querySelector('.sidebar-content')!;
      const r = el.getBoundingClientRect();
      return { scroll: el.scrollTop, max: el.scrollHeight - el.clientHeight, x: Math.round(r.x + 80), top: Math.round(r.top), bottom: Math.round(r.bottom) };
    }) as Promise<{ scroll: number; max: number; x: number; top: number; bottom: number }>;

  await s.browser.execute(() => (document.querySelector('.sidebar-content')!.scrollTop = 0));
  await s.browser.$(row('aaa')).waitForExist({ timeout: 5_000 });
  const { x, top, bottom } = await list();
  await drag(await center(row('aaa')), [x, bottom - 12]);
  await s.browser.waitUntil(async () => { const l = await list(); return l.scroll >= l.max - 2; }, { timeout: 15_000, timeoutMsg: 'no bajó hasta el final' });

  // Sin soltar, hacia arriba
  await moveTo(x, top + 12);
  await s.browser.waitUntil(async () => { const l = await list(); return l.scroll < l.max - 200; }, { timeout: 10_000, timeoutMsg: 'no subió' });

  // Lejos del borde se detiene, y se suelta en lo resaltado
  await moveTo(x, Math.round((top + bottom) / 2));
  await Bun.sleep(300);
  const still = (await list()).scroll;
  await Bun.sleep(400);
  expect((await list()).scroll).toBe(still);
  const target = await dropTarget();
  expect(target).toMatch(/^lista-/);
  xd('mouseup', 1);
  await until(`${target}/aaa/x.md`);
  await until('aaa', false);
  expect(await dropTarget()).toBeNull();
});
