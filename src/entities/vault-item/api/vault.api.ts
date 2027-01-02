import { invokeTauri } from '@shared/api';
import { t } from '@shared/lib/i18n';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { convertFileSrc } from '@tauri-apps/api/core';

import type { NoteFrontmatter, VaultGraphData, TagCountItem, NoteBacklinksReport, QuickOpenSearchResult, FolderMeta, VaultSyncState } from '../model/types';

export interface VaultNoteDto {
  relative_path: string;
  abs_path?: string;
  title: string;
  content: string;
  encoding?: string;
  view_mode?: string;
  sync_state?: VaultSyncState;
  frontmatter?: NoteFrontmatter;
}

export interface VaultFileStatDto {
  mtime_ms: number;
  size_bytes: number;
}

export interface VaultFileDto {
  path: string;
  title: string;
  stat?: VaultFileStatDto;
  last_opened_nanos?: number;
  view_mode?: string;
  sync_state?: VaultSyncState;
}

export interface VaultEntryNodeDto {
  name: string;
  relative_path: string;
  is_folder: boolean;
  title?: string;
  sync_state?: VaultSyncState;
}

export interface SaveNoteParams {
  relativePath: string;
  title: string;
  content: string;
  encoding?: string;
}

export interface SelectVaultFolderResult {
  folder_path: string;
  notes: VaultNoteDto[];
}

export const vaultApi = {
  /** Los elementos de `paths` según el índice; los que ya no existen no vuelven. */
  async getVaultEntries(paths: string[]): Promise<VaultNoteDto[]> {
    return await invokeTauri<VaultNoteDto[]>('get_vault_entries', { paths });
  },

  async getNotes(): Promise<VaultNoteDto[]> {
    return await invokeTauri<VaultNoteDto[]>('get_vault_notes');
  },

  async getVaultFiles(): Promise<VaultFileDto[]> {
    return await invokeTauri<VaultFileDto[]>('get_vault_files');
  },

  async getNoteMeta(relativePath: string): Promise<VaultFileDto | null> {
    return await invokeTauri<VaultFileDto | null>('get_note_meta', { relativePath });
  },

  /** `includeUnsupported`: también los archivos que la app no sabe abrir. */
  async getDirectoryChildren(parentPath?: string, includeUnsupported = false): Promise<VaultEntryNodeDto[]> {
    return await invokeTauri<VaultEntryNodeDto[]>('get_vault_directory_children', { parentPath, includeUnsupported });
  },

  async getVaultFilesCount(): Promise<number> {
    return await invokeTauri<number>('get_vault_files_count');
  },

  async getRecentNotes(limit = 15): Promise<string[]> {
    return await invokeTauri<string[]>('get_recent_notes_command', { limit });
  },

  async readNote(relativePath: string): Promise<VaultNoteDto | null> {
    return await invokeTauri<VaultNoteDto>('read_note_content', { relativePath });
  },

  async saveNote(params: SaveNoteParams): Promise<void> {
    await invokeTauri('save_note_content', {
      relativePath: params.relativePath,
      title: params.title,
      content: params.content,
      encoding: params.encoding,
    });
  },

  async recordNoteOpened(relativePath: string): Promise<void> {
    await invokeTauri('record_note_opened', { relativePath });
  },

  async setNoteViewMode(relativePath: string, viewMode: string): Promise<void> {
    await invokeTauri('set_note_view_mode', { relativePath, viewMode });
  },

  async deleteItem(relativePath: string): Promise<void> {
    await invokeTauri('delete_vault_item', { relativePath });
  },

  /** Reescribe los enlaces a lo renombrado o movido. Devuelve las notas modificadas. */
  async updateLinks(moves: [string, string][], excluded: string[]): Promise<string[]> {
    return await invokeTauri<string[]>('update_links_after_rename', { moves, excluded });
  },

  async renameItem(relativePath: string, newName: string): Promise<string> {
    return await invokeTauri<string>('rename_vault_item', { relativePath, newName });
  },

  async copyItems(paths: string[], destDir: string): Promise<string[]> {
    return await invokeTauri<string[]>('copy_vault_items', { paths, destDir });
  },

  /** Pega en `destDir` archivos o carpetas de fuera de la bóveda (rutas absolutas). */
  async importExternalItems(paths: string[], destDir: string): Promise<string[]> {
    return await invokeTauri<string[]>('import_external_items', { paths, destDir });
  },

  /** Pone archivos (rutas absolutas) en el portapapeles del sistema, como un explorador de archivos. */
  async copyFilesToSystemClipboard(paths: string[]): Promise<void> {
    await invokeTauri('copy_files_to_system_clipboard', { paths });
  },

  /** Archivos (rutas absolutas) del portapapeles del sistema; vacío si no hay. */
  async readSystemClipboardFiles(): Promise<string[]> {
    return await invokeTauri<string[]>('read_system_clipboard_files').catch(() => []);
  },

  async moveItems(paths: string[], destDir: string): Promise<{ from: string; to: string }[]> {
    return await invokeTauri<{ from: string; to: string }[]>('move_vault_items', { paths, destDir });
  },

  async reloadVaultItems(paths: string[]): Promise<string[]> {
    return await invokeTauri<string[]>('reload_vault_items', { paths });
  },

  async createFolder(relativePath: string): Promise<void> {
    await invokeTauri('create_vault_folder', { relativePath });
  },

  async resolveAssetFilePath(src: string, baseFile?: string | null): Promise<string | null> {
    return await invokeTauri<string | null>('resolve_asset_file_path', { src, baseFile });
  },

  async readAssetDataUrl(src: string, baseFile?: string | null): Promise<string | null> {
    return await invokeTauri<string | null>('read_asset_data_url', { src, baseFile });
  },

  async saveBinaryAsset(relativePath: string, base64Data: string): Promise<void> {
    await invokeTauri('save_binary_asset', { relativePath, base64Data });
  },

  async readBinary(relativePath: string): Promise<ArrayBuffer> {
    return await invokeTauri<ArrayBuffer>('read_binary_file', { relativePath });
  },

  async writeBinary(relativePath: string, data: ArrayBuffer | Uint8Array): Promise<void> {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    await invokeTauri('write_binary_file', bytes, { headers: { 'x-relative-path': encodeURIComponent(relativePath) } });
  },

  /** Como `resolveVaultLink`, distinguiendo «no existe» de «varios archivos con ese nombre» */
  async resolveVaultLinkDetailed(
    link: string,
    baseFile?: string | null,
  ): Promise<{ status: 'resolved'; path: string } | { status: 'ambiguous'; candidates: string[] } | { status: 'missing' }> {
    return await invokeTauri('resolve_vault_link_detailed', { link, baseFile });
  },

  async resolveVaultLink(link: string, baseFile?: string | null): Promise<string | null> {
    return await invokeTauri<string | null>('resolve_vault_link', { link, baseFile });
  },

  async resolveVaultLinks(links: string[], baseFile?: string | null): Promise<Record<string, string>> {
    return await invokeTauri<Record<string, string>>('resolve_vault_links', { links, baseFile });
  },

  async renderMarkdownWikilinks(content: string, baseFile?: string | null): Promise<string> {
    return await invokeTauri<string>('render_markdown_wikilinks', { content, baseFile });
  },

  async onFilesChanged(callback: (payload: { paths: string[]; deleted: string[] }) => void): Promise<UnlistenFn> {
    return await listen<{ paths: string[]; deleted: string[] }>('vault:files-changed', (event) => {
      callback(event.payload);
    });
  },

  async getVaultGraph(focusPath?: string | null, depth?: number | null): Promise<VaultGraphData> {
    return await invokeTauri<VaultGraphData>('get_vault_graph', { focusPath, depth });
  },

  async getVaultTags(): Promise<TagCountItem[]> {
    return await invokeTauri<TagCountItem[]>('get_vault_tags');
  },

  async getNotesByTag(tag: string): Promise<string[]> {
    return await invokeTauri<string[]>('get_notes_by_tag', { tag });
  },

  async getNoteBacklinksAndRelations(targetPath: string): Promise<NoteBacklinksReport> {
    return await invokeTauri<NoteBacklinksReport>('get_note_backlinks_and_relations', { targetPath });
  },

  async searchNotes(query: string): Promise<QuickOpenSearchResult> {
    return await invokeTauri<QuickOpenSearchResult>('search_notes_command', { query });
  },

  async searchFolders(query: string, limit?: number, offset?: number): Promise<FolderMeta[]> {
    return await invokeTauri<FolderMeta[]>('search_folders_command', {
      query,
      limit: limit ?? null,
      offset: offset ?? null,
    });
  },

  async checkVaultPathExists(relativePath: string): Promise<boolean> {
    try {
      return await invokeTauri<boolean>('check_vault_path_exists', { relativePath });
    } catch {
      return false;
    }
  },

  async getActiveVaultPath(): Promise<string | null> {
    return await invokeTauri<string | null>('get_active_vault_path');
  },

  async setActiveVaultPath(path: string): Promise<void> {
    await invokeTauri<void>('set_active_vault_path', { newPath: path });
  },

  async selectVaultFolder(startingDirectory?: string): Promise<SelectVaultFolderResult | null> {
    return await invokeTauri<SelectVaultFolderResult | null>('select_vault_folder', {
      startingDirectory: startingDirectory ?? null,
      starting_directory: startingDirectory ?? null,
      title: t('common.selectVaultFolderTitle'),
    });
  },

  resolveAssetUrl(path: string): string {
    return convertFileSrc(path, 'asset');
  },
};
