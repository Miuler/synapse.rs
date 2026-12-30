<script lang="ts">
  // Log de todas las ramas del repositorio, al estilo de la ventana Git Log de JetBrains:
  // grafo de commits, mensaje con etiquetas de ramas y tags, autor y fecha; al elegir un commit,
  // abajo sus detalles y archivos cambiados (doble clic o Enter abre el diff del archivo).
  import { ResizableDialog } from '@shared/ui/dialog-resize';
  import {
    GitGraph, Search, Loader2, AlertCircle, Tag, GitBranch, Cloud, FileText, RefreshCw,
    GitBranchPlus, LogIn, Trash2, Copy, Crosshair, FastForward, Combine, Undo2, History, GitMerge, Pencil,
  } from 'lucide-svelte';
  import { i18n, t } from '@shared/lib/i18n';
  import { flushPendingWrites } from '@shared/lib/pending-writes';
  import {
    gitApi,
    gitDialogState,
    type GitRepoCommit,
    type GitCommitScope,
    type GitCommitDetails,
    type GitCommitFileChange,
    type GitHistoryAction,
    type GitSquashPreview,
    type GitUndoPoint,
    type GitMergeState,
  } from '@entities/git';
  import { buildRepoLogGraph, reachableFrom } from '../lib/repo-log-graph';
  import type { GraphRow } from '../lib/file-log-graph';
  import CommitMessageAi from './CommitMessageAi.svelte';
  import GitRepoSelect from './GitRepoSelect.svelte';

  interface Props {
    open?: boolean;
    /** Abre el diff de un archivo (ruta relativa a la bóveda) en un commit contra su padre. */
    onOpenFileDiff?: (filePath: string, commitHash: string) => void;
    /** Tras un checkout o un cambio de ramas: refrescar el estado de git de la app. */
    onRepoChanged?: () => void | Promise<void>;
    onToast?: (message: string) => void;
    onClose?: () => void;
  }

  let { open = $bindable(false), onOpenFileDiff, onRepoChanged, onToast, onClose }: Props = $props();


  let commits = $state<GitRepoCommit[]>([]);
  /** Commit en el que está HEAD. */
  let head = $state<string | null>(null);
  /** Rama de HEAD; `null` = HEAD separado. */
  const headBranch = $derived(
    commits.find((c) => c.commit_hash === head)?.refs.find((r) => r.is_head)?.name ?? null
  );
  let loading = $state(false);
  let error = $state<string | null>(null);
  let filterText = $state('');
  /** `''` = todas las ramas; si no, el nombre de la ref (`main`, `origin/main`, `v1`). */
  let branchFilter = $state('');
  let selectedHash = $state<string | null>(null);
  let details = $state<GitCommitDetails | null>(null);
  let detailsLoading = $state(false);
  let detailsError = $state<string | null>(null);
  let loadedRepo: string | null = null;

  const repo = $derived(gitDialogState.repo);

  type RepoLogColumnId = 'hash' | 'message' | 'author' | 'date';
  const COLUMNS_STORAGE_KEY = 'synapse.gitRepoLogDialog.columns';
  const DEFAULT_COLUMNS: RepoLogColumnId[] = ['hash', 'message', 'author', 'date'];
  const COLUMN_LABELS: Record<RepoLogColumnId, string> = {
    get hash() { return t('gitRepoLog.columns.hash'); },
    get message() { return t('gitRepoLog.columns.message'); },
    get author() { return t('gitRepoLog.columns.author'); },
    get date() { return t('gitRepoLog.columns.date'); },
  };

  function loadColumns(): RepoLogColumnId[] {
    try {
      const parsed = JSON.parse(localStorage.getItem(COLUMNS_STORAGE_KEY) ?? 'null');
      if (
        Array.isArray(parsed) &&
        parsed.length === DEFAULT_COLUMNS.length &&
        DEFAULT_COLUMNS.every((id) => parsed.includes(id))
      ) {
        return parsed as RepoLogColumnId[];
      }
    } catch {
      /* usar orden por defecto */
    }
    return [...DEFAULT_COLUMNS];
  }

  let columns = $state<RepoLogColumnId[]>(loadColumns());
  let draggedCol = $state<RepoLogColumnId | null>(null);
  let dragOverCol = $state<RepoLogColumnId | null>(null);
  let dragOverSide = $state<'before' | 'after' | null>(null);

  function saveColumns(next: RepoLogColumnId[]) {
    columns = next;
    try {
      localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* sin almacenamiento */
    }
  }

  function onColDragStart(col: RepoLogColumnId, e: DragEvent) {
    draggedCol = col;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', col);
    }
  }

  function onColDragOver(col: RepoLogColumnId, e: DragEvent) {
    if (!draggedCol || draggedCol === col) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dragOverCol = col;
    dragOverSide = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
  }

  function onColDragLeave(col: RepoLogColumnId, e: DragEvent) {
    const related = e.relatedTarget as Node | null;
    if (related && (e.currentTarget as HTMLElement).contains(related)) return;
    if (dragOverCol === col) {
      dragOverCol = null;
      dragOverSide = null;
    }
  }

  function onColDrop(col: RepoLogColumnId, e: DragEvent) {
    e.preventDefault();
    const source = draggedCol;
    const side = dragOverSide;
    draggedCol = null;
    dragOverCol = null;
    dragOverSide = null;
    if (!source || source === col) return;

    const next = columns.filter((c) => c !== source);
    const targetIdx = next.indexOf(col);
    if (targetIdx === -1) return;
    next.splice(side === 'after' ? targetIdx + 1 : targetIdx, 0, source);
    saveColumns(next);
  }

  function onColDragEnd() {
    draggedCol = null;
    dragOverCol = null;
    dragOverSide = null;
  }

  /** Merge sin terminar del repositorio (puede venir de otra sesión o de la terminal). */
  let mergeState = $state<GitMergeState | null>(null);
  async function loadMergeState(target: string) {
    const next = await gitApi.gitMergeState(target).catch(() => null);
    if (target === repo) mergeState = next;
  }

  async function loadLog() {
    loading = true;
    error = null;
    const target = repo;
    void loadMergeState(target);
    try {
      const res = await gitApi.getGitRepoLog(target);
      if (target !== repo) return;
      commits = res.commits ?? [];
      head = res.head ?? null;
      // Si se cerró mientras cargaba, al reabrir hay que volver a leer
      loadedRepo = open ? target : null;
      if (!selectedHash || !commits.some((c) => c.commit_hash === selectedHash)) {
        selectCommit(res.head ?? commits[0]?.commit_hash ?? null);
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      commits = [];
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    if (open && repo !== loadedRepo) {
      branchFilter = '';
      selectedHash = null;
      details = null;
      mergeState = null;
      void loadLog();
    }
    if (!open) loadedRepo = null;
  });

  let detailsToken = 0;
  async function selectCommit(hash: string | null) {
    selectedHash = hash;
    details = null;
    detailsError = null;
    if (!hash) return;
    const token = ++detailsToken;
    detailsLoading = true;
    try {
      const d = await gitApi.getGitCommitDetails(hash, repo);
      if (token === detailsToken) details = d;
    } catch (err) {
      if (token === detailsToken) detailsError = err instanceof Error ? err.message : String(err);
    } finally {
      if (token === detailsToken) detailsLoading = false;
    }
  }

  // Ramas y tags para el filtro
  const allRefs = $derived.by(() => {
    const out: { name: string; kind: string; tip: string }[] = [];
    for (const c of commits) for (const r of c.refs) out.push({ name: r.name, kind: r.kind, tip: c.commit_hash });
    const order = { local: 0, remote: 1, tag: 2 } as Record<string, number>;
    return out.sort((a, b) => order[a.kind] - order[b.kind] || a.name.localeCompare(b.name));
  });

  const branchCommits = $derived.by(() => {
    if (!branchFilter) return commits;
    const tip = allRefs.find((r) => r.name === branchFilter)?.tip;
    return tip ? reachableFrom(commits, tip) : commits;
  });

  const visibleCommits = $derived.by(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return branchCommits;
    return branchCommits.filter(
      (c) =>
        c.message.toLowerCase().includes(q) ||
        c.author_name.toLowerCase().includes(q) ||
        c.commit_hash.startsWith(q) ||
        c.refs.some((r) => r.name.toLowerCase().includes(q))
    );
  });

  /** Commits que están en la historia de HEAD: solo esos se pueden revertir. */
  const inHead = $derived(new Set(head ? reachableFrom(commits, head).map((c) => c.commit_hash) : []));

  // El merge confirmado desde su diálogo se anuncia aquí, con la opción de deshacerlo
  $effect(() => {
    const done = gitDialogState.finishedMerge;
    if (!open || !done || done.repo !== repo) return;
    undo = done;
    notice = { text: t('gitMerge.merged'), error: false };
    gitDialogState.finishedMerge = null;
  });

  // El grafo solo tiene sentido sin filtro de texto (con el de rama el conjunto sigue cerrado)
  const LANE = 14;
  const COLORS = ['#378add', '#ba7517', '#1d9e75', '#d4537e', '#7f77dd', '#d85a30', '#3b9fa0', '#9a8a20'];
  const color = (i: number) => COLORS[i % COLORS.length];
  const showGraph = $derived(!filterText.trim());
  const graph = $derived.by(() => {
    const rows = buildRepoLogGraph(branchCommits);
    return new Map<string, GraphRow>(branchCommits.map((c, i) => [c.commit_hash, rows[i]]));
  });
  const graphWidth = $derived(Math.max(1, ...[...graph.values()].map((r) => r.width)) * LANE);
  const laneX = (j: number) => j * LANE + LANE / 2;

  // ── Menú contextual de un commit ──────────────────────────────────────────
  let menu = $state<{ x: number; y: number; commit: GitRepoCommit } | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);
  /** ¿Se puede avanzar la rama actual hasta el commit del menú? `null` = no aplica (o aún no se sabe). */
  let ffCheck = $state<{ hash: string; ok: boolean; reason?: string } | null>(null);
  /** Pide un nombre (rama, tag o renombre de rama) antes de ejecutar la acción. */
  let prompt = $state<{
    kind: 'branch' | 'tag' | 'rename-branch';
    commit: GitRepoCommit;
    oldName?: string;
    name: string;
    message: string;
    checkout: boolean;
  } | null>(null);
  /** Confirmación de una acción destructiva. */
  let confirmAction = $state<{ text: string; run: () => Promise<string> } | null>(null);
  let busy = $state(false);
  let notice = $state<{ text: string; error: boolean } | null>(null);
  /** Extremo de una selección de rango con Shift+clic. */
  let rangeEndHash = $state<string | null>(null);
  const selectedRange = $derived.by(() => {
    if (!selectedHash || !rangeEndHash || selectedHash === rangeEndHash) return null;
    const i1 = visibleCommits.findIndex((c) => c.commit_hash === selectedHash);
    const i2 = visibleCommits.findIndex((c) => c.commit_hash === rangeEndHash);
    if (i1 < 0 || i2 < 0) return null;
    const [lo, hi] = i1 < i2 ? [i1, i2] : [i2, i1];
    const hashes = new Set<string>();
    for (let i = lo; i <= hi; i++) hashes.add(visibleCommits[i].commit_hash);
    return {
      hashes,
      from: visibleCommits[hi].commit_hash,
      to: visibleCommits[lo].commit_hash,
    };
  });

  function onRowClick(e: MouseEvent, hash: string) {
    if (e.shiftKey && selectedHash && selectedHash !== hash) {
      e.preventDefault();
      rangeEndHash = hash;
      return;
    }
    rangeEndHash = null;
    void selectCommit(hash);
  }

  /** ¿Se pueden unir los commits desde el del menú (o el rango seleccionado)? `null` = no aplica. */
  let squashCheck = $state<{ hash: string; from: string; to?: string; preview?: GitSquashPreview; reason?: string } | null>(null);
  /** Mensaje del commit que resultará del squash. */
  let squash = $state<{ from: string; to?: string; preview: GitSquashPreview; message: string } | null>(null);
  /** Último squash, revert o reset, mientras se pueda deshacer. */
  let undo = $state<{ repo: string; point: GitUndoPoint } | null>(null);

  function openMenu(e: MouseEvent, c: GitRepoCommit) {
    e.preventDefault();
    const inRange = selectedRange?.hashes.has(c.commit_hash) ?? false;
    if (!inRange) {
      rangeEndHash = null;
      void selectCommit(c.commit_hash);
    }
    menu = { x: e.clientX, y: e.clientY, commit: c };
    ffCheck = null;
    squashCheck = null;
    const branch = headBranch;
    const hash = c.commit_hash;
    const truncated = commits.length >= 1000;
    if (branch && !mergeState) {
      if (inRange && selectedRange) {
        const { from, to } = selectedRange;
        if (truncated || (inHead.has(from) && inHead.has(to))) {
          gitApi
            .gitSquashPreview(from, repo, to)
            .then((preview) => {
              if (menu?.commit.commit_hash === hash) squashCheck = { hash, from, to, preview };
            })
            .catch((err) => {
              const reason = err instanceof Error ? err.message : String(err);
              if (menu?.commit.commit_hash === hash && (reason.includes('fusiones') || reason.includes('merge'))) {
                squashCheck = { hash, from, to, reason };
              }
            });
        }
      } else if (hash !== head && (truncated || inHead.has(hash))) {
        gitApi
          .gitSquashPreview(hash, repo)
          .then((preview) => {
            if (menu?.commit.commit_hash === hash) squashCheck = { hash, from: hash, preview };
          })
          .catch((err) => {
            const reason = err instanceof Error ? err.message : String(err);
            // Solo se ofrece (desactivado) si lo impiden las fusiones; en otras ramas no aplica
            if (menu?.commit.commit_hash === hash && (reason.includes('fusiones') || reason.includes('merge'))) {
              squashCheck = { hash, from: hash, reason };
            }
          });
      }
    }
    if (branch && hash !== head && (truncated || !inHead.has(hash))) {
      gitApi
        .gitFastForward(branch, hash, repo, true)
        .then(() => {
          if (menu?.commit.commit_hash === hash) ffCheck = { hash, ok: true };
        })
        .catch((err) => {
          const reason = err instanceof Error ? err.message : String(err);
          // Solo se ofrece (desactivado) si las ramas divergieron; en commits anteriores no aplica
          if (
            menu?.commit.commit_hash === hash &&
            (reason.startsWith('No es un avance rápido') || reason.startsWith('Not a fast-forward'))
          ) {
            ffCheck = { hash, ok: false, reason };
          }
        });
    }
  }

  // El diálogo puede tener `transform` (arrastre/redimensión) y entonces `position: fixed` se mide
  // desde él, no desde la ventana: se corrige con lo que de verdad ocupa el menú y se mete en pantalla.
  // En el mismo efecto, antes de pintar: en el siguiente fotograma el menú saltaba bajo el puntero y
  // un clic inmediato caía en otra opción.
  $effect(() => {
    if (!menu || !menuEl) return;
    void ffCheck;
    void squashCheck;
    const { x, y } = menu;
    const el = menuEl;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const r = el.getBoundingClientRect();
    const overRight = Math.max(0, x + r.width - (window.innerWidth - 4));
    const overBottom = Math.max(0, y + r.height - (window.innerHeight - 4));
    el.style.left = `${2 * x - r.left - overRight}px`;
    el.style.top = `${2 * y - r.top - overBottom}px`;
  });

  $effect(() => {
    if (!menu) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.repo-log-menu')) menu = null;
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  });

  /** Ejecuta una acción de git, muestra el resultado y recarga el log. */
  async function run(action: () => Promise<string>, changesWorktree = false) {
    menu = null;
    busy = true;
    notice = null;
    undo = null;
    try {
      const msg = await action();
      notice = { text: msg, error: false };
      onToast?.(msg);
      if (changesWorktree) await onRepoChanged?.();
      // La acción puede haber cerrado el log (un merge con conflictos abre su diálogo)
      if (open) await loadLog();
    } catch (err) {
      notice = { text: err instanceof Error ? err.message : String(err), error: true };
    } finally {
      busy = false;
    }
  }

  function askName(kind: 'branch' | 'tag', commit: GitRepoCommit) {
    menu = null;
    prompt = { kind, commit, name: '', message: '', checkout: kind === 'branch' };
    queueMicrotask(() => (document.querySelector('.repo-log-prompt input') as HTMLInputElement | null)?.focus());
  }

  function askRenameBranch(oldName: string, commit: GitRepoCommit) {
    menu = null;
    prompt = { kind: 'rename-branch', commit, oldName, name: oldName, message: '', checkout: false };
    queueMicrotask(() => {
      const input = document.querySelector('.repo-log-prompt input') as HTMLInputElement | null;
      input?.focus();
      input?.select();
    });
  }

  async function submitPrompt() {
    if (!prompt || !prompt.name.trim()) return;
    const p = prompt;
    if (p.kind === 'rename-branch' && p.name.trim() === p.oldName) {
      prompt = null;
      return;
    }
    prompt = null;
    if (p.kind === 'tag') {
      await run(() => gitApi.gitCreateTag({ name: p.name.trim(), commit: p.commit.commit_hash, message: p.message, repo }));
    } else if (p.kind === 'rename-branch' && p.oldName) {
      await run(
        () => gitApi.gitRenameBranch(p.oldName!, p.name.trim(), repo),
        p.oldName === headBranch
      );
    } else {
      await run(
        () => gitApi.gitCreateBranch({ newBranch: p.name.trim(), baseBranch: p.commit.commit_hash, checkout: p.checkout, repo }),
        p.checkout
      );
    }
  }

  function askConfirm(text: string, action: () => Promise<string>) {
    menu = null;
    confirmAction = { text, run: action };
  }

  /** Cambia la historia de la rama y, si se puede, deja a mano el deshacer. */
  async function changeHistory(action: GitHistoryAction, done: string): Promise<string> {
    const target = repo;
    const point = await gitApi.gitChangeHistory(action, target);
    if (point) undo = { repo: target, point };
    return done;
  }

  // Reciben los datos al pulsar: el menú (y el botón de deshacer) ya no existen cuando git responde
  function askRevert({ commit_hash, short_hash }: GitRepoCommit, branch: string) {
    askConfirm(t('gitLog.revertConfirm', { commit: short_hash, branch }), () =>
      changeHistory({ kind: 'revert', commit: commit_hash }, t('gitLog.reverted', { commit: short_hash }))
    );
  }

  function askReset({ commit_hash, short_hash }: GitRepoCommit, branch: string, hard: boolean) {
    const question = !hard ? 'gitLog.resetSoftConfirm' : commit_hash === head ? 'gitLog.discardConfirm' : 'gitLog.resetHardConfirm';
    askConfirm(t(question, { commit: short_hash, branch }), () =>
      changeHistory({ kind: 'reset', commit: commit_hash, hard }, t('gitLog.resetDone', { commit: short_hash, branch }))
    );
  }

  function undoLast(point: GitUndoPoint) {
    void run(() => changeHistory({ kind: 'undo', point }, t('gitLog.undone')), true);
  }

  function askSquash(from: string, preview: GitSquashPreview, to?: string) {
    menu = null;
    squash = { from, to, preview, message: preview.message };
    queueMicrotask(() => (document.querySelector('.repo-log-prompt textarea') as HTMLTextAreaElement | null)?.focus());
  }

  let squashTextarea = $state<HTMLTextAreaElement | null>(null);
  const squashScope = (): GitCommitScope => ({ kind: 'range', from: squash!.from, to: squash!.to });

  function submitSquash() {
    if (!squash || !squash.message.trim()) return;
    const { from, to, preview, message } = squash;
    squash = null;
    rangeEndHash = null;
    void run(
      () => changeHistory({ kind: 'squash', from, to, message }, t('gitLog.squashed', { count: preview.commits, branch: preview.branch })),
      true
    );
  }

  function askMerge(target: string, source: string, branch: string) {
    askConfirm(t('gitMerge.confirm', { source, branch }), async () => {
      const where = repo;
      // Lo que esté sin guardar cuenta como cambio local: git no debe pisarlo
      await flushPendingWrites();
      let outcome;
      try {
        outcome = await gitApi.gitMerge({ kind: 'start', target }, where);
      } catch (err) {
        await loadMergeState(where);
        throw err;
      }
      if (outcome.kind === 'conflicts') {
        gitDialogState.openMerge(where);
        return t('gitMerge.hasConflicts');
      }
      if (outcome.kind !== 'merged') return t('gitMerge.upToDate');
      undo = { repo: where, point: outcome.undo };
      return t('gitMerge.merged');
    });
  }

  function askAbortMerge() {
    askConfirm(t('gitMerge.abortConfirm'), async () => {
      await gitApi.gitMerge({ kind: 'abort' }, repo);
      return t('gitMerge.aborted');
    });
  }

  async function copyHash(hash: string) {
    menu = null;
    try {
      await navigator.clipboard.writeText(hash);
      notice = { text: t('gitRepoLog.hashCopied', { hash: hash.slice(0, 7) }), error: false };
    } catch {
      notice = { text: t('gitRepoLog.hashCopyFailed'), error: true };
    }
  }

  function formatDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(i18n.locale === 'es' ? 'es' : 'en', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /** Ruta del archivo relativa a la bóveda (el log puede ser de un repositorio en una subcarpeta). */
  const vaultPath = (p: string) => (repo ? `${repo}/${p}` : p);

  function openFile(f: GitCommitFileChange) {
    if (!details) return;
    open = false;
    onOpenFileDiff?.(vaultPath(f.path), details.commit_hash);
  }

  const changeLabel: Record<string, string> = {
    get A() { return t('gitUi.status.added'); },
    get M() { return t('gitUi.status.modified'); },
    get D() { return t('gitUi.status.deleted'); },
    get R() { return t('gitUi.status.renamed'); },
    get C() { return t('gitUi.status.copied'); },
    get T() { return t('gitUi.status.typeChange'); },
  };

  function handleClose() {
    open = false;
    onClose?.();
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (menu) menu = null;
      else if (prompt) prompt = null;
      else if (confirmAction) confirmAction = null;
      else handleClose();
      return;
    }
    if (prompt || confirmAction) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, select')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const i = visibleCommits.findIndex((c) => c.commit_hash === selectedHash);
      const next = visibleCommits[Math.max(0, Math.min(visibleCommits.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next && next.commit_hash !== selectedHash) {
        void selectCommit(next.commit_hash);
        queueMicrotask(() =>
          document.querySelector(`.repo-log-row[data-hash="${next.commit_hash}"]`)?.scrollIntoView({ block: 'nearest' })
        );
      }
    }
  }
</script>

<ResizableDialog
  {open}
  onClose={handleClose}
  title={t('gitRepoLog.title')}
  description={t('gitRepoLog.description')}
  sizeKey="synapse.gitRepoLogDialog.size"
  defaultSize={{ w: 1200, h: 760 }}
  minSize={{ w: 640, h: 400 }}
  class="git-repo-log-dialog"
  bodyPadding="0"
  onkeydown={handleKeyDown}
>
  {#snippet icon()}<GitGraph size={20} />{/snippet}
  {#snippet footer()}
    {#if busy}
      <span class="repo-log-notice"><Loader2 size={12} class="spin" /> {t('gitRepoLog.busy')}</span>
    {:else if notice}
      <span class="repo-log-notice" class:error={notice.error} aria-live="polite">{notice.text}</span>
    {/if}
    {#if undo && undo.repo === repo && !busy}
      {@const point = undo.point}
      <button
        type="button"
        class="repo-log-undo"
        data-action="undo-history"
        title={t('gitLog.undoHint', { commit: point.before.slice(0, 7), branch: point.branch })}
        onclick={() => undoLast(point)}
      >
        <Undo2 size={12} /> {t('gitLog.undo')}
      </button>
    {/if}
    <span class="repo-log-count">
      {visibleCommits.length} {visibleCommits.length === 1 ? t('gitRepoLog.commitOne') : t('gitRepoLog.commitMany')}
      {#if visibleCommits.length !== commits.length}{t('gitRepoLog.ofTotal', { total: commits.length })}{/if}
    </span>
    <button type="button" class="close-btn" onclick={handleClose}>{t('common.close')}</button>
  {/snippet}

  <div class="repo-log">
    <div class="repo-log-toolbar">
      <GitRepoSelect disabled={loading} />
      <label class="repo-log-search">
        <Search size={13} />
        <input
          type="text"
          placeholder={t('gitRepoLog.searchPlaceholder')}
          bind:value={filterText}
          aria-label={t('gitRepoLog.searchAria')}
        />
      </label>
      <select class="repo-log-branch" bind:value={branchFilter} aria-label={t('gitRepoLog.branchAria')}>
        <option value="">{t('gitRepoLog.allBranches')}</option>
        {#each allRefs as r (r.kind + r.name)}
          <option value={r.name}>{r.kind === 'tag' ? t('gitRepoLog.tagPrefix') : r.kind === 'remote' ? t('gitRepoLog.remotePrefix') : ''}{r.name}</option>
        {/each}
      </select>
      <button type="button" class="repo-log-refresh" onclick={loadLog} title={t('gitRepoLog.reload')} aria-label={t('gitRepoLog.reload')} disabled={loading}>
        <RefreshCw size={13} />
      </button>
      {#if mergeState}
        <div class="repo-log-merging" role="status">
          <GitMerge size={14} />
          <span>{t('gitMerge.inProgress', { theirs: mergeState.theirs, ours: mergeState.ours })}</span>
          <button type="button" data-action="resolve-merge" onclick={() => gitDialogState.openMerge(repo)}>{t('gitMerge.resolveButton')}</button>
          <button type="button" data-action="abort-merge" onclick={askAbortMerge}>{t('gitMerge.abort')}…</button>
        </div>
      {/if}
    </div>

    <div class="repo-log-list">
      {#if loading && commits.length === 0}
        <div class="repo-log-state"><Loader2 size={18} class="spin" /> {t('gitRepoLog.loadingLog')}</div>
      {:else if error}
        <div class="repo-log-state error"><AlertCircle size={18} /> {error}</div>
      {:else if visibleCommits.length === 0}
        <div class="repo-log-state">{commits.length ? t('gitRepoLog.noFilterMatches') : t('gitRepoLog.noCommits')}</div>
      {:else}
        <table class="repo-log-table">
          <thead>
            <tr>
              {#each columns as col (col)}
                <th
                  class="col-{col}"
                  class:dragging={draggedCol === col}
                  class:drag-over-before={dragOverCol === col && dragOverSide === 'before'}
                  class:drag-over-after={dragOverCol === col && dragOverSide === 'after'}
                  data-col={col}
                  draggable="true"
                  title={t('gitRepoLog.dragColumnsTitle')}
                  ondragstart={(e) => onColDragStart(col, e)}
                  ondragover={(e) => onColDragOver(col, e)}
                  ondragleave={(e) => onColDragLeave(col, e)}
                  ondrop={(e) => onColDrop(col, e)}
                  ondragend={onColDragEnd}
                >
                  {COLUMN_LABELS[col]}
                </th>
              {/each}
            </tr>
          </thead>
          <tbody>
            {#each visibleCommits as c (c.commit_hash)}
              {@const g = graph.get(c.commit_hash)}
              <tr
                class="repo-log-row"
                class:selected={c.commit_hash === selectedHash}
                class:in-range={selectedRange?.hashes.has(c.commit_hash)}
                class:merge={c.parents.length > 1}
                class:head={c.commit_hash === head}
                data-hash={c.commit_hash}
                onclick={(e) => onRowClick(e, c.commit_hash)}
                oncontextmenu={(e) => openMenu(e, c)}
              >
                {#each columns as col (col)}
                  {#if col === 'message'}
                    <td class="col-message">
                      <div class="message-cell" style="padding-left: {showGraph && g ? graphWidth + 4 : 0}px">
                        {#if showGraph && g}
                          <span class="graph" style="width: {graphWidth}px">
                            <svg viewBox="0 0 {graphWidth} 100" preserveAspectRatio="none" aria-hidden="true">
                              {#each g.segments as seg, k (k)}
                                <line
                                  x1={laneX(seg.from)}
                                  y1={seg.half === 'top' ? 0 : 50}
                                  x2={laneX(seg.to)}
                                  y2={seg.half === 'top' ? 50 : 100}
                                  stroke={color(seg.color)}
                                  stroke-width="2"
                                  vector-effect="non-scaling-stroke"
                                />
                              {/each}
                            </svg>
                            <span
                              class="graph-dot"
                              class:head={c.commit_hash === head}
                              style="left: {laneX(g.col)}px; --dot: {color(g.color)}"
                            ></span>
                          </span>
                        {/if}
                        {#if c.commit_hash === head}
                          <span
                            class="head-label"
                            title={headBranch ? t('gitRepoLog.headHereBranch', { branch: headBranch }) : t('gitRepoLog.headHereDetached')}
                          >
                            HEAD{headBranch ? '' : t('gitRepoLog.detached')}
                          </span>
                        {/if}
                        {#each c.refs as r (r.kind + r.name)}
                          <span class="ref-label {r.kind}" class:head={r.is_head} title={r.is_head ? `HEAD → ${r.name}` : r.name}>
                            {#if r.kind === 'tag'}<Tag size={10} />{:else if r.kind === 'remote'}<Cloud size={10} />{:else}<GitBranch size={10} />{/if}
                            {r.name}
                          </span>
                        {/each}
                        <span class="message-text" title={c.message}>{c.message}</span>
                      </div>
                    </td>
                  {:else if col === 'author'}
                    <td class="col-author" title={c.author_email}>{c.author_name}</td>
                  {:else if col === 'date'}
                    <td class="col-date">{formatDate(c.date)}</td>
                  {:else}
                    <td class="col-hash">{c.short_hash}</td>
                  {/if}
                {/each}
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </div>

    <div class="repo-log-details" aria-live="polite">
      {#if detailsLoading}
        <div class="repo-log-state"><Loader2 size={16} class="spin" /> {t('gitRepoLog.loadingCommit')}</div>
      {:else if detailsError}
        <div class="repo-log-state error"><AlertCircle size={16} /> {detailsError}</div>
      {:else if details}
        <div class="details-files">
          <div class="details-title">{t('gitRepoLog.changedFiles', { count: details.files.length })}</div>
          <ul>
            {#each details.files as f (f.path)}
              <li>
                <button
                  type="button"
                  class="details-file"
                  data-path={f.path}
                  title={t('gitRepoLog.openDiffFileTitle', { path: f.path })}
                  ondblclick={() => openFile(f)}
                  onkeydown={(e) => e.key === 'Enter' && openFile(f)}
                >
                  <span class="change-badge c-{f.change}" title={changeLabel[f.change] ?? f.change}>{f.change}</span>
                  <FileText size={12} />
                  <span class="file-name">{f.path.split('/').pop()}</span>
                  <span class="file-dir">{f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''}</span>
                  {#if f.previous_path}<span class="file-dir">← {f.previous_path}</span>{/if}
                </button>
              </li>
            {/each}
          </ul>
        </div>
        <div class="details-commit">
          <pre class="details-message">{details.message}</pre>
          <div class="details-meta">
            <span class="hash">{details.commit_hash}</span>
            <span>{details.author_name} &lt;{details.author_email}&gt;</span>
            <span>{formatDate(details.date)}</span>
            {#if details.committer_name && details.committer_name !== details.author_name}
              <span>{t('gitRepoLog.committedBy', { name: details.committer_name })}</span>
            {/if}
            {#if details.parents.length > 1}<span>{t('gitRepoLog.mergeOf', { parents: details.parents.map((p) => p.slice(0, 7)).join(', ') })}</span>{/if}
          </div>
        </div>
      {:else}
        <div class="repo-log-state">{t('gitRepoLog.selectCommitHint')}</div>
      {/if}
    </div>
  </div>

  {#if menu}
    {@const c = menu.commit}
    {@const locals = c.refs.filter((r) => r.kind === 'local')}
    {@const tags = c.refs.filter((r) => r.kind === 'tag')}
    <div class="repo-log-menu" role="menu" bind:this={menuEl} style="left: {menu.x}px; top: {menu.y}px">
      <div class="menu-title">{c.short_hash} · {c.message}</div>
      {#each locals.filter((r) => r.name !== headBranch) as r (r.name)}
        <button type="button" role="menuitem" onclick={() => run(() => gitApi.gitCheckout(r.name, repo), true)}>
          <LogIn size={13} /> {t('gitRepoLog.checkoutBranch', { branch: r.name })}
        </button>
      {/each}
      {#if c.commit_hash !== head || headBranch}
        <button
          type="button"
          role="menuitem"
          data-action="checkout-commit"
          onclick={() => {
            const hash = c.commit_hash; // `c` sale de `menu`, que se cierra antes de confirmar
            askConfirm(
              t('gitRepoLog.checkoutCommitConfirm', { hash: c.short_hash }),
              () => gitApi.gitCheckout(hash, repo)
            );
          }}
        >
          <Crosshair size={13} /> {t('gitRepoLog.checkoutCommit')}
        </button>
      {/if}
      {#if headBranch && ffCheck?.hash === c.commit_hash}
        <button
          type="button"
          role="menuitem"
          data-action="fast-forward"
          disabled={!ffCheck.ok}
          title={ffCheck.ok ? t('gitRepoLog.ffTitle', { branch: headBranch, hash: c.short_hash }) : ffCheck.reason}
          onclick={() => {
            // `c` sale de `menu`, que `run` cierra: se copia antes
            const b = headBranch!;
            const hash = c.commit_hash;
            void run(() => gitApi.gitFastForward(b, hash, repo), true);
          }}
        >
          <FastForward size={13} /> {t('gitRepoLog.ffMenu', { branch: headBranch })}
        </button>
      {/if}
      <button type="button" role="menuitem" data-action="new-branch" onclick={() => askName('branch', c)}>
        <GitBranchPlus size={13} /> {t('gitRepoLog.newBranchHere')}
      </button>
      <button type="button" role="menuitem" data-action="new-tag" onclick={() => askName('tag', c)}>
        <Tag size={13} /> {t('gitRepoLog.newTagHere')}
      </button>
      {#if headBranch}
        {@const branch = headBranch}
        {@const hash = c.commit_hash}
        <div class="menu-sep"></div>
        {#if !mergeState && !inHead.has(hash)}
          {@const sources = c.refs.filter((r) => (r.kind === 'local' || r.kind === 'remote') && r.name !== branch)}
          {#each sources.length ? sources.map((r) => ({ target: r.name, label: r.name })) : [{ target: hash, label: c.short_hash }] as source (source.target)}
            <button type="button" role="menuitem" data-action="merge" onclick={() => askMerge(source.target, source.label, branch)}>
              <GitMerge size={13} /> {t('gitMerge.menu', { source: source.label, branch })}
            </button>
          {/each}
        {/if}
        {#if squashCheck?.hash === hash}
          {@const check = squashCheck}
          {@const preview = check.preview}
          <button
            type="button"
            role="menuitem"
            data-action="squash"
            disabled={!preview}
            title={preview ? undefined : check.reason}
            onclick={() => preview && askSquash(check.from, preview, check.to)}
          >
            <Combine size={13} /> {preview ? t(check.to ? 'gitLog.squashRange' : 'gitLog.squash', { count: preview.commits }) : t('gitLog.squashUnavailable')}
          </button>
        {/if}
        {#if inHead.has(hash)}
          <button type="button" role="menuitem" data-action="revert" onclick={() => askRevert(c, branch)}>
            <Undo2 size={13} /> {t('gitLog.revert')}
          </button>
        {/if}
        {#if hash !== head}
          <button type="button" role="menuitem" data-action="reset-soft" onclick={() => askReset(c, branch, false)}>
            <History size={13} /> {t('gitLog.resetSoft', { branch })}
          </button>
        {/if}
        <button type="button" role="menuitem" class="danger" data-action="reset-hard" onclick={() => askReset(c, branch, true)}>
          <History size={13} /> {hash === head ? t('gitLog.discard') : t('gitLog.resetHard', { branch })}
        </button>
      {/if}
      {#if tags.length || locals.length}<div class="menu-sep"></div>{/if}
      {#each locals as r (r.name)}
        <button
          type="button"
          role="menuitem"
          data-action="rename-branch"
          onclick={() => askRenameBranch(r.name, c)}
        >
          <Pencil size={13} /> {t('gitRepoLog.renameBranchMenu', { name: r.name })}
        </button>
      {/each}
      {#each tags as r (r.name)}
        <button
          type="button"
          role="menuitem"
          class="danger"
          data-action="delete-tag"
          onclick={() => askConfirm(t('gitRepoLog.deleteTagConfirm', { name: r.name }), () => gitApi.gitDeleteRef('tag', r.name, repo))}
        >
          <Trash2 size={13} /> {t('gitRepoLog.deleteTagMenu', { name: r.name })}
        </button>
      {/each}
      {#each locals.filter((r) => r.name !== headBranch) as r (r.name)}
        <button
          type="button"
          role="menuitem"
          class="danger"
          data-action="delete-branch"
          onclick={() =>
            askConfirm(t('gitRepoLog.deleteBranchConfirm', { name: r.name }), async () => {
              try {
                return await gitApi.gitDeleteRef('branch', r.name, repo);
              } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (!msg.includes('sin fusionar') && !msg.includes('unmerged')) throw err;
                // Commits sin fusionar: segunda confirmación para forzar (git branch -D)
                confirmAction = {
                  text: t('gitRepoLog.deleteBranchUnmergedConfirm', { msg }),
                  run: () => gitApi.gitDeleteRef('branch', r.name, repo, true),
                };
                return msg;
              }
            })}
        >
          <Trash2 size={13} /> {t('gitRepoLog.deleteBranchMenu', { name: r.name })}
        </button>
      {/each}
      <div class="menu-sep"></div>
      <button type="button" role="menuitem" onclick={() => copyHash(c.commit_hash)}>
        <Copy size={13} /> {t('gitRepoLog.copyHash')}
      </button>
    </div>
  {/if}

  {#if prompt}
    <div class="repo-log-overlay">
      <form
        class="repo-log-prompt"
        onsubmit={(e) => {
          e.preventDefault();
          void submitPrompt();
        }}
      >
        <div class="prompt-title">
          {#if prompt.kind === 'rename-branch'}
            {t('gitRepoLog.renameBranchTitle', { name: prompt.oldName ?? '' })}
          {:else}
            {prompt.kind === 'tag' ? t('gitRepoLog.createTagTitle') : t('gitRepoLog.newBranchTitle')} {t('gitRepoLog.atCommit', { hash: prompt.commit.short_hash })}
          {/if}
        </div>
        <input
          type="text"
          bind:value={prompt.name}
          placeholder={prompt.kind === 'tag' ? 'v1.2.0' : t('gitRepoLog.branchPlaceholder')}
          aria-label={prompt.kind === 'rename-branch' ? t('gitRepoLog.renameBranchLabel') : t('gitRepoLog.nameAria')}
        />
        {#if prompt.kind === 'tag'}
          <input type="text" bind:value={prompt.message} placeholder={t('gitRepoLog.tagMessagePlaceholder')} aria-label={t('gitRepoLog.tagMessageAria')} />
        {:else if prompt.kind === 'branch'}
          <label class="prompt-check"><input type="checkbox" bind:checked={prompt.checkout} /> {t('gitRepoLog.checkoutNewBranch')}</label>
        {/if}
        <div class="prompt-actions">
          <button type="button" onclick={() => (prompt = null)}>{t('common.cancel')}</button>
          <button
            type="submit"
            class="primary"
            disabled={!prompt.name.trim() || (prompt.kind === 'rename-branch' && prompt.name.trim() === prompt.oldName)}
          >
            {prompt.kind === 'rename-branch' ? t('gitBranches.renameSave') : t('gitRepoLog.create')}
          </button>
        </div>
      </form>
    </div>
  {/if}

  {#if squash}
    <div class="repo-log-overlay">
      <form
        class="repo-log-prompt repo-log-squash"
        onsubmit={(e) => {
          e.preventDefault();
          submitSquash();
        }}
      >
        <div class="prompt-title">{t('gitLog.squashTitle', { count: squash.preview.commits, branch: squash.preview.branch })}</div>
        <CommitMessageAi scope={squashScope} {repo} textarea={squashTextarea} proposed={squash.preview.message} />
        <textarea rows="8" bind:this={squashTextarea} bind:value={squash.message} aria-label={t('gitLog.squashMessage')}></textarea>
        <div class="prompt-text">{t('gitLog.squashNote')}</div>
        {#if squash.preview.published}<div class="prompt-text warning">{t('gitLog.squashPublished')}</div>{/if}
        <div class="prompt-actions">
          <button type="button" onclick={() => (squash = null)}>{t('common.cancel')}</button>
          <button type="submit" class="primary" data-action="confirm-squash" disabled={!squash.message.trim()}>{t('gitLog.squashConfirm')}</button>
        </div>
      </form>
    </div>
  {/if}

  {#if confirmAction}
    {@const ca = confirmAction}
    <div class="repo-log-overlay">
      <div class="repo-log-prompt" role="alertdialog">
        <div class="prompt-text">{ca.text}</div>
        <div class="prompt-actions">
          <button type="button" onclick={() => (confirmAction = null)}>{t('common.cancel')}</button>
          <button
            type="button"
            class="primary"
            data-action="confirm"
            onclick={() => {
              // Leer la acción antes de cerrar: `ca` se recalcula al vaciar `confirmAction`
              const action = ca.run;
              confirmAction = null;
              void run(action, true);
            }}
          >
            {t('gitRepoLog.accept')}
          </button>
        </div>
      </div>
    </div>
  {/if}
</ResizableDialog>

<style>
  .repo-log {
    display: grid;
    grid-template-rows: auto minmax(120px, 1fr) minmax(140px, 38%);
    height: 100%;
    min-height: 0;
  }
  .repo-log-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--border-secondary, #e1e4e8);
    flex-wrap: wrap;
  }
  .repo-log-search {
    flex: 1;
    min-width: 180px;
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-secondary);
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    padding: 4px 8px;
    background: var(--bg-secondary);
  }
  .repo-log-search input {
    flex: 1;
    border: none;
    outline: none;
    background: transparent;
    color: var(--text-primary);
    font: inherit;
    font-size: 12.5px;
  }
  .repo-log-branch,
  .repo-log-refresh {
    font-size: 12px;
    padding: 4px 6px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
  }
  .repo-log-branch {
    max-width: 220px;
  }
  .repo-log-refresh {
    display: inline-flex;
    cursor: pointer;
  }
  .repo-log-list {
    overflow: auto;
    min-height: 0;
  }
  .repo-log-table {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 12.5px;
  }
  .repo-log-table th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--bg-secondary, #f6f8fa);
    text-align: left;
    font-weight: 600;
    font-size: 11.5px;
    color: var(--text-secondary);
    padding: 5px 10px;
    border-bottom: 1px solid var(--border-secondary);
    cursor: grab;
    user-select: none;
  }
  .repo-log-table th.dragging {
    opacity: 0.45;
  }
  .repo-log-table th.drag-over-before {
    box-shadow: inset 2px 0 0 0 var(--accent, #0969da);
  }
  .repo-log-table th.drag-over-after {
    box-shadow: inset -2px 0 0 0 var(--accent, #0969da);
  }
  .repo-log-table td {
    padding: 0 10px;
    height: 24px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-secondary);
  }
  .repo-log-table td.col-message {
    position: relative;
    padding: 0 10px 0 4px;
    color: var(--text-primary);
  }
  .col-author {
    width: 150px;
  }
  .col-date {
    width: 160px;
  }
  .col-hash {
    width: 80px;
  }
  .repo-log-table td.col-hash {
    font-family: monospace;
  }
  .repo-log-row {
    cursor: default;
  }
  .repo-log-row:hover {
    background: var(--bg-hover, rgba(127, 127, 127, 0.08));
  }
  .repo-log-row.selected,
  .repo-log-row.in-range {
    background: color-mix(in srgb, var(--accent, #0969da) 18%, transparent);
  }
  .repo-log-row.merge .message-text {
    color: var(--text-secondary);
  }
  .message-cell {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 24px;
    min-width: 0;
  }
  /* El grafo ocupa toda la altura de la celda (la fila puede ser más alta que 24 px) */
  .graph {
    position: absolute;
    left: 4px;
    top: 0;
    bottom: 0;
  }
  .graph svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: calc(100% + 1px);
    overflow: visible;
  }
  .graph-dot {
    position: absolute;
    top: 50%;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--dot);
    transform: translate(-50%, -50%);
  }
  .message-text {
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .ref-label {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 11px;
    line-height: 16px;
    border: 1px solid;
  }
  .ref-label.local {
    color: #1a7f37;
    border-color: color-mix(in srgb, #1a7f37 45%, transparent);
    background: color-mix(in srgb, #1a7f37 10%, transparent);
  }
  .ref-label.remote {
    color: #8250df;
    border-color: color-mix(in srgb, #8250df 45%, transparent);
    background: color-mix(in srgb, #8250df 10%, transparent);
  }
  .ref-label.tag {
    color: #9a6700;
    border-color: color-mix(in srgb, #9a6700 45%, transparent);
    background: color-mix(in srgb, #9a6700 10%, transparent);
  }
  .ref-label.head {
    font-weight: 700;
  }
  .repo-log-details {
    display: grid;
    grid-template-columns: minmax(200px, 1fr) minmax(200px, 1fr);
    border-top: 1px solid var(--border-primary);
    min-height: 0;
    overflow: hidden;
  }
  .details-files,
  .details-commit {
    overflow: auto;
    padding: 8px 12px;
    min-height: 0;
  }
  .details-files {
    border-right: 1px solid var(--border-secondary);
  }
  .details-title {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-secondary);
    margin-bottom: 4px;
  }
  .details-files ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .details-file {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    border: none;
    background: none;
    padding: 2px 4px;
    border-radius: 4px;
    font: inherit;
    font-size: 12.5px;
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .details-file:hover,
  .details-file:focus-visible {
    background: var(--bg-hover, rgba(127, 127, 127, 0.1));
  }
  .file-dir {
    color: var(--text-secondary);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .change-badge {
    font-family: monospace;
    font-size: 10.5px;
    font-weight: 700;
    width: 14px;
    text-align: center;
  }
  .c-A {
    color: #1a7f37;
  }
  .c-M {
    color: #0969da;
  }
  .c-D {
    color: #cf222e;
  }
  .c-R,
  .c-C {
    color: #8250df;
  }
  .details-message {
    margin: 0 0 8px;
    white-space: pre-wrap;
    font-family: inherit;
    font-size: 13px;
    color: var(--text-primary);
  }
  .details-meta {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 11.5px;
    color: var(--text-secondary);
  }
  .details-meta .hash {
    font-family: monospace;
  }
  .repo-log-state {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 16px;
    color: var(--text-secondary);
    font-size: 12.5px;
    grid-column: 1 / -1;
  }
  .repo-log-state.error {
    color: var(--danger, #cf222e);
  }
  .repo-log-row.head .message-text {
    font-weight: 700;
  }
  .graph-dot.head {
    width: 12px;
    height: 12px;
    background: var(--bg-primary, #fff);
    border: 3px solid var(--dot);
    box-sizing: border-box;
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--dot) 30%, transparent);
  }
  .head-label {
    flex-shrink: 0;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 10.5px;
    font-weight: 700;
    line-height: 16px;
    color: #fff;
    background: var(--accent, #0969da);
  }
  .repo-log-merging {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1 0 100%;
    padding: 6px 10px;
    font-size: 12px;
    background: rgba(220, 38, 38, 0.1);
    border-radius: 6px;
  }
  .repo-log-merging span {
    margin-right: auto;
  }
  .repo-log-merging button {
    padding: 3px 10px;
    font-size: 12px;
    border: 1px solid var(--border-primary, #d0d7de);
    border-radius: 5px;
    background: var(--bg-primary, #fff);
    color: var(--text-primary, #1f2328);
    cursor: pointer;
  }

  .repo-log-menu {
    position: fixed;
    z-index: 1000;
    min-width: 240px;
    max-width: 420px;
    padding: 4px;
    border-radius: 8px;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary, #fff);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    font-size: 12.5px;
  }
  .repo-log-menu .menu-title {
    padding: 4px 8px 6px;
    color: var(--text-secondary);
    font-size: 11.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .repo-log-menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 8px;
    border: none;
    border-radius: 5px;
    background: none;
    color: var(--text-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .repo-log-menu button:hover {
    background: var(--bg-hover, rgba(127, 127, 127, 0.12));
  }
  .repo-log-menu button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .repo-log-menu button:disabled:hover {
    background: none;
  }
  .repo-log-menu button.danger {
    color: var(--danger, #cf222e);
  }
  .menu-sep {
    height: 1px;
    margin: 4px 0;
    background: var(--border-secondary);
  }
  .repo-log-overlay {
    position: fixed;
    inset: 0;
    z-index: 1001;
    display: grid;
    place-items: center;
    background: rgba(0, 0, 0, 0.25);
  }
  .repo-log-prompt {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(420px, calc(100vw - 32px));
    padding: 14px;
    border-radius: 10px;
    border: 1px solid var(--border-primary);
    background: var(--bg-primary, #fff);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25);
    font-size: 13px;
    color: var(--text-primary);
  }
  .prompt-title {
    font-weight: 600;
  }
  .repo-log-prompt input[type='text'] {
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
    font: inherit;
  }
  .prompt-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
  }
  .repo-log-squash {
    min-width: 320px;
    min-height: 240px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 32px);
    resize: both;
    overflow: hidden;
  }
  .repo-log-squash textarea {
    flex: 1 1 auto;
    min-height: 120px;
    font-family: var(--font-mono, monospace);
    font-size: 12px;
    padding: 6px 8px;
    border: 1px solid var(--border-primary);
    border-radius: 6px;
    background: var(--bg-secondary);
    color: var(--text-primary);
    resize: none;
  }
  .prompt-text.warning {
    color: var(--warning, #d97706);
  }
  .repo-log-undo {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid var(--accent);
    background: var(--bg-primary);
    color: var(--accent);
    cursor: pointer;
  }
  .prompt-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .prompt-actions button {
    padding: 5px 14px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
    font: inherit;
    cursor: pointer;
  }
  .prompt-actions button.primary {
    background: var(--accent, #0969da);
    border-color: var(--accent, #0969da);
    color: #fff;
  }
  .prompt-actions button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .repo-log-notice {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--text-secondary);
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .repo-log-notice.error {
    color: var(--danger, #cf222e);
  }
  .repo-log-count {
    margin-right: auto;
    font-size: 12px;
    color: var(--text-secondary);
  }
  .close-btn {
    font-size: 12.5px;
    padding: 5px 14px;
    border-radius: 6px;
    border: 1px solid var(--border-primary);
    background: var(--bg-secondary);
    color: var(--text-primary);
    cursor: pointer;
  }
  :global(.git-repo-log-dialog .spin) {
    animation: repo-log-spin 1s linear infinite;
  }
  @keyframes repo-log-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
