// Renombrar ramas locales desde el diálogo de ramas (edición en línea) y desde el menú contextual del Git Log.
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startAppOnVault, type Session } from './harness';

let s: Session;
let vault: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=e2e', '-c', 'user.email=e2e@local', '-c', 'commit.gpgsign=false', ...args], { cwd })
    .toString()
    .trim();

beforeAll(async () => {
  vault = mkdtempSync(join(tmpdir(), 'synapse-e2e-branch-rename-'));
  mkdirSync(join(vault, '.synapse'), { recursive: true });
  git(vault, 'init', '-q', '-b', 'main');
  writeFileSync(join(vault, '.gitignore'), '.synapse/\n');
  writeFileSync(join(vault, 'nota.md'), '# Nota\n');
  git(vault, 'add', '.');
  git(vault, 'commit', '-qm', 'inicio');
  git(vault, 'branch', 'dev');

  s = await startAppOnVault(vault);
  await s.browser.$('.git-branch-badge').waitForExist({ timeout: 30_000 });
}, 120_000);

afterAll(async () => {
  await s?.close();
  rmSync(vault, { recursive: true, force: true });
});

it('renombra una rama local desde el diálogo de ramas', async () => {
  await s.browser.execute(() => (document.querySelector('.git-branch-badge') as HTMLElement).click());
  await s.browser.$('.git-branch-dialog .git-branch-row').waitForExist({ timeout: 10_000 });

  // Pulsar «Renombrar» en la fila de `dev`
  await s.browser.execute(() => {
    const row = [...document.querySelectorAll('.git-branch-dialog .git-branch-row')].find(
      (r) => r.querySelector('.branch-name')?.textContent?.trim() === 'dev',
    ) as HTMLElement;
    const btn = [...row.querySelectorAll('.git-branch-actions button')].find((b) =>
      /rename|renombrar/i.test(b.textContent ?? ''),
    ) as HTMLElement;
    btn.click();
  });

  const input = await s.browser.$('.git-branch-dialog .git-rename-input');
  await input.waitForExist({ timeout: 5_000 });
  await input.setValue('feature/renombrada');
  await s.browser.keys(['Enter']);

  await s.browser.waitUntil(
    async () => git(vault, 'branch', '--list', 'feature/renombrada').includes('feature/renombrada'),
    { timeout: 10_000, timeoutMsg: 'la rama dev no se renombró a feature/renombrada' },
  );
  expect(git(vault, 'branch', '--list', 'dev')).toBe('');

  await s.browser.keys(['Escape']);
}, 60_000);

it('renombra la rama actual desde el menú contextual del Git Log', async () => {
  await s.browser.keys(['Control', 'p']);
  const palette = await s.browser.$('.synapse-command-palette input');
  await palette.waitForExist({ timeout: 15_000 });
  await palette.setValue('Log de todas las ramas');
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => !!document.querySelector('.synapse-command-palette .command-item'))) as boolean,
    { timeout: 15_000 },
  );
  await s.browser.keys(['Enter']);
  await s.browser.$('.git-repo-log-dialog .repo-log-row').waitForExist({ timeout: 15_000 });

  await s.browser.execute(() => {
    const row = document.querySelector('.git-repo-log-dialog .repo-log-row') as HTMLElement;
    const { x, y } = row.getBoundingClientRect();
    row.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: Math.round(x + 60), clientY: Math.round(y + 8) }),
    );
  });

  const renameBtn = await s.browser.$('.repo-log-menu [data-action="rename-branch"]');
  await renameBtn.waitForExist({ timeout: 10_000 });
  await s.browser.execute(() => {
    const btn = [...document.querySelectorAll('.repo-log-menu [data-action="rename-branch"]')].find((b) =>
      b.textContent?.includes('main'),
    ) as HTMLElement;
    btn.click();
  });

  const input = await s.browser.$('.repo-log-prompt input');
  await input.waitForExist({ timeout: 5_000 });
  await input.setValue('trunk');
  await s.browser.keys(['Enter']);

  await s.browser.waitUntil(
    async () => git(vault, 'rev-parse', '--abbrev-ref', 'HEAD') === 'trunk',
    { timeout: 10_000, timeoutMsg: 'HEAD no pasó a trunk' },
  );
  await s.browser.keys(['Escape']);
  await s.browser.waitUntil(
    async () => (await s.browser.execute(() => document.querySelector('.git-branch-badge')?.textContent?.includes('trunk') ?? false)) as boolean,
    { timeout: 10_000, timeoutMsg: 'el badge de rama no actualizó a trunk' },
  );
}, 60_000);
