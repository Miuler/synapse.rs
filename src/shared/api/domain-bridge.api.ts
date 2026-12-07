import { invokeTauri } from './tauri-client';

export interface FieldConflict {
  field: string;
  base?: unknown;
  local?: unknown;
  remote?: unknown;
}

export interface BoardFilter {
  field: string;
  op: string;
  value: unknown;
}

export interface CommunityPluginManifest {
  id: string;
  name: string;
  version: string;
  minAppVersion?: string | null;
  description?: string | null;
}

/** Puente IPC hacia los módulos de dominio en Rust (tableros, plugins, atajos, OKF). */
export const domainBridgeApi = {
  boardDetectFieldConflicts: (
    base: Record<string, unknown>,
    local: Record<string, unknown>,
    remote: Record<string, unknown>,
    fields: string[],
  ) => invokeTauri<FieldConflict[]>('board_detect_field_conflicts', { base, local, remote, fields }),

  boardMatchesFilters: (row: Record<string, unknown>, filters: BoardFilter[]) =>
    invokeTauri<boolean>('board_matches_filters', { row, filters }),

  pluginValidateManifest: (manifest: CommunityPluginManifest) =>
    invokeTauri<void>('plugin_validate_manifest', { manifest }),

  shortcutsNormalize: (raw: string) => invokeTauri<string>('shortcuts_normalize', { raw }),

  shortcutsFindConflicts: (bindings: Record<string, string>) =>
    invokeTauri<Record<string, string[]>>('shortcuts_find_conflicts', { bindings }),

  okfUpsertIndexEntry: (content: string, entryLine: string) =>
    invokeTauri<string>('okf_upsert_index_entry', { content, entryLine }),

  okfRemoveIndexEntry: (content: string, entryLine: string) =>
    invokeTauri<string>('okf_remove_index_entry', { content, entryLine }),
};
