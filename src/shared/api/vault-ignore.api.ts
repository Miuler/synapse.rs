import { invokeTauri, isTauriEnvironment } from './tauri-client';

export interface VaultIgnoreConfig {
  patterns: string[];
  respectGitignore: boolean;
}

export const vaultIgnoreApi = {
  async getConfig(): Promise<VaultIgnoreConfig> {
    if (!isTauriEnvironment()) {
      return { patterns: [], respectGitignore: false };
    }
    return invokeTauri<VaultIgnoreConfig>('get_vault_ignore_config');
  },

  async saveConfig(config: VaultIgnoreConfig): Promise<VaultIgnoreConfig> {
    if (!isTauriEnvironment()) {
      return config;
    }
    return invokeTauri<VaultIgnoreConfig>('save_vault_ignore_config', { config });
  },

  async addPattern(pattern: string): Promise<VaultIgnoreConfig> {
    if (!isTauriEnvironment()) {
      return { patterns: [pattern], respectGitignore: false };
    }
    return invokeTauri<VaultIgnoreConfig>('add_vault_ignore_pattern', { pattern });
  },
};
