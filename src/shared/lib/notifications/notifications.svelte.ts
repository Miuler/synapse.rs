import { listen } from '@tauri-apps/api/event';
import { isTauriEnvironment } from '@shared/repositories';

export type NotificationLevel = 'error' | 'warning' | 'info';

export interface AppNotification {
  id: number;
  level: NotificationLevel;
  title: string;
  detail?: string;
  source?: string;
  timestamp: number;
  read: boolean;
}

export interface PushNotificationInput {
  level?: NotificationLevel;
  title: string;
  detail?: string;
  source?: string;
}

const MAX_NOTIFICATIONS = 100;

class NotificationStore {
  items = $state<AppNotification[]>([]);
  #nextId = 1;

  get unreadCount(): number {
    let count = 0;
    for (const item of this.items) {
      if (!item.read) count++;
    }
    return count;
  }

  get unreadErrorCount(): number {
    let count = 0;
    for (const item of this.items) {
      if (!item.read && item.level === 'error') count++;
    }
    return count;
  }

  push(input: PushNotificationInput): AppNotification {
    const entry: AppNotification = {
      id: this.#nextId++,
      level: input.level ?? 'info',
      title: input.title,
      detail: input.detail,
      source: input.source,
      timestamp: Date.now(),
      read: false,
    };
    this.items = [entry, ...this.items].slice(0, MAX_NOTIFICATIONS);
    return entry;
  }

  error(title: string, detail?: string, source?: string): AppNotification {
    return this.push({ level: 'error', title, detail, source });
  }

  warn(title: string, detail?: string, source?: string): AppNotification {
    return this.push({ level: 'warning', title, detail, source });
  }

  info(title: string, detail?: string, source?: string): AppNotification {
    return this.push({ level: 'info', title, detail, source });
  }

  markAllRead(): void {
    if (this.unreadCount === 0) return;
    this.items = this.items.map((item) => (item.read ? item : { ...item, read: true }));
  }

  remove(id: number): void {
    this.items = this.items.filter((item) => item.id !== id);
  }

  clear(): void {
    this.items = [];
  }
}

export const notificationStore = new NotificationStore();

/**
 * Escucha eventos `app://notification` emitidos desde el backend Rust.
 * Devuelve la función de limpieza para desuscribirse.
 */
export function listenBackendNotifications(): () => void {
  if (!isTauriEnvironment()) return () => {};
  let unlisten: (() => void) | undefined;
  let disposed = false;

  listen<PushNotificationInput>('app://notification', (event) => {
    if (disposed || !event.payload?.title) return;
    notificationStore.push(event.payload);
  })
    .then((u) => {
      if (disposed) {
        u();
      } else {
        unlisten = u;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    unlisten?.();
  };
}
