import { invokeTauri } from '@shared/repositories/tauri';

export type LogLevel = 'error' | 'warn' | 'info' | 'debug' | 'trace';

export interface LogConfig {
  level: LogLevel;
  maxFileSizeMb: number;
  maxFiles: number;
}

export interface LogEntry {
  ts: string;
  level: string;
  target: string;
  msg: string;
}

export interface LogReadResult {
  entries: LogEntry[];
  logDir: string;
  totalBytes: number;
  files: string[];
}

export const loggingApi = {
  getConfig(): Promise<LogConfig> {
    return invokeTauri<LogConfig>('get_log_config');
  },
  saveConfig(config: LogConfig): Promise<LogConfig> {
    return invokeTauri<LogConfig>('save_log_config', { config });
  },
  readLogs(limit?: number): Promise<LogReadResult> {
    return invokeTauri<LogReadResult>('read_app_logs', { limit: limit ?? null });
  },
  clearLogs(): Promise<void> {
    return invokeTauri<void>('clear_app_logs');
  },
  openLogsFolder(): Promise<void> {
    return invokeTauri<void>('open_logs_folder');
  },
};
