// Menciones a otras conversaciones y bóvedas en el chat del agente: `#2` (conversación de esta
// ventana), `@Bóveda` y `@Bóveda#2` (otra bóveda de Synapse). Se insertan como texto; al enviar,
// se le explica al agente a quién apunta cada una para que use `send_to_conversation`.
import { t } from '@shared/lib/i18n';
import type { ConversationSummary, Mention } from '@entities/acp-agent';

export type VaultState = 'active' | 'busy' | 'off';

export interface VaultCandidate {
  name: string;
  path: string;
  state: VaultState;
  conversations: ConversationSummary[];
}

export const STATUS_ICON: Record<ConversationSummary['status'], string> = {
  working: '🧠',
  permission: '⚠',
  idle: '⏸',
  error: '✖',
};

export const VAULT_ICON: Record<VaultState, string> = { active: '🟢', busy: '🟡', off: '⚪' };

/** Nombre de bóveda como token sin espacios (`@Mi_Bóveda`). */
export const vaultToken = (name: string) => `@${name.replace(/\s+/g, '_')}`;

/** Referencia a un archivo de la bóveda en el texto (`@docs/nota.md`); además va adjunto. */
export const fileMention = (relPath: string): Mention => ({
  token: `@${relPath.replace(/\s+/g, '_')}`,
  to: relPath,
  title: t('acp.mentions.fileTitle', { path: relPath }),
  file: true,
});

/** Carpetas de la bóveda que contienen alguna de estas rutas, de la más corta a la más larga. */
export function foldersOf(paths: Iterable<string>): string[] {
  const folders = new Set<string>();
  for (let path of paths) {
    for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/')) {
      path = path.slice(0, cut);
      // Ya vista: sus carpetas superiores también
      if (folders.has(path)) break;
      folders.add(path);
    }
  }
  return [...folders].sort((a, b) => a.length - b.length || a.localeCompare(b));
}

/** Referencia a una carpeta (`@docs/guias/`, la barra final la distingue); además va adjunta. */
export const folderMention = (relPath: string): Mention => ({
  token: `@${relPath.replace(/\s+/g, '_')}/`,
  to: relPath,
  title: t('acp.mentions.folderTitle', { path: relPath }),
  file: true,
});

/** Si las letras de `query` aparecen en `text` en ese orden, aunque separadas. */
export function fuzzy(text: string, query: string): boolean {
  let i = 0;
  for (const c of text) if (c === query[i]) i++;
  return i === query.length;
}

/** Sin espacios, letras sueltas en orden; con espacios, cada palabra tal cual (para no casar frases). */
export function matches(text: string, query: string): boolean {
  if (!/\s/.test(query)) return fuzzy(text, query);
  return query.split(/\s+/).every((word) => text.includes(word));
}

/**
 * La mención `@…` que se está escribiendo al final de `text`. Admite espacios (`@algo con`), salvo
 * justo tras la `@`, hasta un salto de línea; una ya elegida (de `picked`) seguida de texto no cuenta.
 */
export function mentionAt(text: string, picked: Mention[]): { query: string; start: number } | null {
  const found = /(^|\s)@((?:[^\s@][^@\n]*)?)$/.exec(text);
  if (!found) return null;
  const query = found[2];
  const start = text.length - query.length - 1;
  if (picked.some((m) => text.slice(start).startsWith(`${m.token} `))) return null;
  // Las conversaciones de otra bóveda (`@Bóveda#2`) van sin espacios
  if (query.includes('#') && /\s/.test(query)) return null;
  return { query: query.toLowerCase(), start };
}

/** Qué tan bien casa una ruta (en minúsculas) con lo escrito: 0 es lo mejor. */
function matchRank(path: string, query: string): number {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (name === query || name.slice(0, name.lastIndexOf('.')) === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.includes(query)) return 2;
  return path.includes(query) ? 3 : 4;
}

/**
 * Los `limit` elementos cuya ruta mejor casa con `query` (en minúsculas): primero por su nombre,
 * luego por la ruta y al final por letras o palabras sueltas; a igualdad, la ruta más corta. Sin texto,
 * en su orden.
 */
export function bestMatches<T>(items: Iterable<T>, pathOf: (item: T) => string, query: string, limit: number): T[] {
  if (!query) return [...items].slice(0, limit);
  const found: { item: T; rank: number; length: number }[] = [];
  for (const item of items) {
    const path = pathOf(item).toLowerCase();
    if (matches(path, query)) found.push({ item, rank: matchRank(path, query.trim()), length: path.length });
  }
  return found
    .sort((a, b) => a.rank - b.rank || a.length - b.length)
    .slice(0, limit)
    .map((f) => f.item);
}

/** «hace 3 min», «hace 2 h»… */
export function ago(ms: number | undefined, now = Date.now()): string {
  if (!ms) return '';
  const min = Math.round((now - ms) / 60_000);
  if (min < 1) return t('acp.mentions.now');
  if (min < 60) return t('acp.mentions.agoMin', { n: min });
  const h = Math.round(min / 60);
  if (h < 24) return t('acp.mentions.agoHour', { n: h });
  return t('acp.mentions.agoDay', { n: Math.round(h / 24) });
}

/** Tooltip de una conversación: su última respuesta y la última pregunta. */
export function conversationTooltip(c: ConversationSummary): string {
  const parts = [`${c.handle} · ${c.title} · ${c.agent}`];
  if (c.last_reply) parts.push(t('acp.mentions.lastReply', { text: c.last_reply }));
  if (c.last_question) parts.push(t('acp.mentions.lastQuestion', { text: c.last_question }));
  return parts.join('\n\n');
}

/** Une las bóvedas abiertas (activas u ocupadas) con las conocidas apagadas, sin la propia. */
export function mergeVaults(
  open: { vault: string; path: string; conversations: ConversationSummary[] }[],
  known: { name: string; path: string }[],
  ownPath: string | null,
): VaultCandidate[] {
  const same = (a: string, b: string | null) => !!b && a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
  const result: VaultCandidate[] = open
    .filter((v) => !same(v.path, ownPath))
    .map((v) => ({
      name: v.vault,
      path: v.path,
      state: v.conversations.some((c) => c.status === 'working' || c.status === 'permission') ? 'busy' : 'active',
      conversations: v.conversations,
    }));
  for (const k of known) {
    if (same(k.path, ownPath) || result.some((r) => same(r.path, k.path))) continue;
    result.push({ name: k.name, path: k.path, state: 'off', conversations: [] });
  }
  return result;
}

/** Nota para el agente con lo que significa cada mención que sigue en el texto. */
export function mentionsPrompt(text: string, mentions: Mention[]): { prompt: string; used: Mention[] } {
  const used = mentions.filter(
    (m, i) => mentions.findIndex((x) => x.token === m.token) === i && new RegExp(`(^|\\s)${escape(m.token)}(?=$|[\\s.,;:!?])`).test(text),
  );
  const lines = used.map((m) =>
    m.file
      ? `- ${m.token}: ${m.title} (${t('acp.mentions.promptAttachment')})`
      : `- ${m.token}: ${m.title}. ${t('acp.mentions.promptReplyInstr', { to: m.to })}`,
  );

  // Referencias pegadas con formato `@Bóveda:/ruta/archivo.md` (o entre backticks si contiene espacios)
  const seenRefs = new Set<string>();
  for (const match of text.matchAll(/(?:^|\s)(?:`(@([^\s:/`]+):\/([^`\n]*))`|(@([^\s:/`]+):\/([^\s`]*)))/g)) {
    const full = match[1] ?? match[4];
    const vault = match[2] ?? match[5];
    const relPath = match[3] ?? match[6];
    if (!full || seenRefs.has(full)) continue;
    seenRefs.add(full);
    const vaultName = vault.replace(/_/g, ' ');
    const pathDesc = relPath ? `/${relPath}` : '/';
    lines.push(`- ${full}: ${t('acp.mentions.promptSynapseRef', { path: pathDesc, vault: vaultName, to: vault })}`);
  }

  if (!lines.length) return { prompt: text, used };
  return { prompt: `${text}\n\n${t('acp.mentions.promptHeader')}\n${lines.join('\n')}`, used };
}

/** Parte un texto en trozos normales y menciones (para mostrarlas como chips). */
export function splitMentions(text: string, mentions: Mention[] | undefined): ({ text: string } | { mention: Mention })[] {
  if (!mentions?.length) return [{ text }];
  const re = new RegExp(`(${mentions.map((m) => escape(m.token)).sort((a, b) => b.length - a.length).join('|')})`, 'g');
  return text
    .split(re)
    .filter((part) => part !== '')
    .map((part) => {
      const m = mentions.find((x) => x.token === part);
      return m ? { mention: m } : { text: part };
    });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
