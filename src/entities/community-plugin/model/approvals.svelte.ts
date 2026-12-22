import type { PluginAuthorizer } from '@shared/obsidian-api';

/**
 * Qué plugins puede ejecutar cada bóveda. Se guarda en el equipo y no en la bóveda: así una bóveda
 * ajena (o un `git pull`) no puede activar código por su cuenta. La decisión vale para los archivos
 * exactos que se aprobaron; si cambian, se vuelve a preguntar.
 */
const STORAGE_KEY = 'synapse_plugin_approvals';
const DEV_KEY = 'synapse_plugin_dev_reload';

interface Decision {
  digest: string;
  allowed: boolean;
}
type Decisions = Record<string, Record<string, Decision>>;

export interface PluginApprovalRequest {
  id: string;
  name: string;
  author?: string;
  /** Ya se había permitido, pero sus archivos cambiaron. */
  changed: boolean;
  answer: (allowed: boolean) => void;
}

function read(): Decisions {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

class PluginApprovals {
  private queue = $state.raw<PluginApprovalRequest[]>([]);
  private _devReload = $state(typeof localStorage !== 'undefined' && localStorage.getItem(DEV_KEY) === '1');

  /** Pregunta pendiente más antigua. */
  get current(): PluginApprovalRequest | null {
    return this.queue[0] ?? null;
  }

  /** Recargar los plugins cuando cambian sus archivos, sin volver a preguntar (para desarrollarlos). */
  get devReload(): boolean {
    return this._devReload;
  }

  set devReload(on: boolean) {
    this._devReload = on;
    localStorage.setItem(DEV_KEY, on ? '1' : '0');
  }

  authorizerFor(vault: string): PluginAuthorizer {
    return async (manifest, digest, approve) => {
      const saved = read()[vault]?.[manifest.id];
      if (approve) {
        this.save(vault, manifest.id, { digest, allowed: true });
        return true;
      }
      if (saved?.digest === digest) return saved.allowed;
      const allowed = await new Promise<boolean>((resolve) => {
        const request: PluginApprovalRequest = {
          id: manifest.id,
          name: manifest.name || manifest.id,
          author: manifest.author,
          changed: saved?.allowed === true,
          answer: (value) => {
            this.queue = this.queue.filter((r) => r !== request);
            resolve(value);
          },
        };
        this.queue = [...this.queue, request];
      });
      this.save(vault, manifest.id, { digest, allowed });
      return allowed;
    };
  }

  private save(vault: string, id: string, decision: Decision) {
    const all = read();
    all[vault] = { ...all[vault], [id]: decision };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  }
}

export const pluginApprovals = new PluginApprovals();
