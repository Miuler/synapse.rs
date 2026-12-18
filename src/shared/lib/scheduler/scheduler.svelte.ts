// Las tareas periódicas viven en Rust (cuándo toca, reintentos); aquí se ejecutan las que tienen
// un responsable registrado y se lleva la lista que muestra la barra de estado.
import { listen } from '@tauri-apps/api/event';
import { invokeTauri, isTauriEnvironment } from '@shared/api';

export type JobStatus = 'idle' | 'running' | 'error';

export interface ScheduledJob {
  id: string;
  kind: string;
  label: string;
  detail: string;
  target: string;
  interval_ms: number;
  paused: boolean;
  status: JobStatus;
  last_run: number | null;
  next_run: number;
  last_summary: string | null;
  last_error: string | null;
  failures: number;
}

export interface JobSpec {
  id: string;
  kind: string;
  label: string;
  detail?: string;
  target?: string;
  interval_ms: number;
}

/** Ejecuta la tarea y devuelve un resumen; si falla, lanza el motivo ya redactado. */
export type JobRunner = () => Promise<string>;

class SchedulerStore {
  jobs = $state<ScheduledJob[]>([]);
  #runners = new Map<string, JobRunner>();
  #started = false;

  get running(): number {
    return this.jobs.filter((j) => j.status === 'running').length;
  }

  get failing(): number {
    return this.jobs.filter((j) => j.status === 'error').length;
  }

  /** Empieza a escuchar al backend, una vez y para toda la vida de la ventana. */
  start(): void {
    if (!isTauriEnvironment() || this.#started) return;
    this.#started = true;
    void listen<ScheduledJob[]>('scheduler://changed', (e) => (this.jobs = e.payload ?? []));
    void listen<ScheduledJob>('scheduler://run', (e) => void this.#run(e.payload));
    invokeTauri<ScheduledJob[]>('scheduler_list').then((jobs) => (this.jobs = jobs)).catch(() => {});
  }

  async #run(job: ScheduledJob) {
    const runner = this.#runners.get(job.id);
    // La ejecuta la ventana que la registró; las demás ventanas también oyen el aviso
    if (!runner) return;
    let ok = true;
    let summary: string;
    try {
      summary = await runner();
    } catch (error) {
      ok = false;
      summary = error instanceof Error ? error.message : String(error);
    }
    await invokeTauri('scheduler_report', { id: job.id, ok, summary }).catch(() => {});
  }

  /** Da de alta (o actualiza) una tarea y quién la ejecuta. Devuelve con qué darla de baja. */
  register(spec: JobSpec, runner: JobRunner): () => void {
    if (!isTauriEnvironment()) return () => {};
    this.start();
    this.#runners.set(spec.id, runner);
    void invokeTauri('scheduler_register', { spec }).catch(() => {});
    return () => {
      if (this.#runners.get(spec.id) !== runner) return;
      this.#runners.delete(spec.id);
      void invokeTauri('scheduler_unregister', { id: spec.id }).catch(() => {});
    };
  }

  runNow(id: string) {
    void invokeTauri('scheduler_run_now', { id }).catch(() => {});
  }

  setPaused(id: string, paused: boolean) {
    void invokeTauri('scheduler_set_paused', { id, paused }).catch(() => {});
  }
}

export const schedulerStore = new SchedulerStore();
