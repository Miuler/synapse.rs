import { afterEach, expect, it } from 'bun:test';
import { agentApi } from './agent.api';
import type { AgentTranscript } from '../model/types';

const g = globalThis as { window?: unknown };
const original = g.window;
afterEach(() => {
  g.window = original;
});

/** Anota las órdenes que llegan al backend; los guardados no terminan hasta llamar a `finish`. */
function backend() {
  const calls: string[] = [];
  const pending: { resolve: () => void; reject: (e: unknown) => void }[] = [];
  g.window = {
    __TAURI_INTERNALS__: {
      invoke: (cmd: string) => {
        calls.push(cmd);
        if (cmd !== 'agent_save_transcript') return Promise.resolve();
        return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
      },
    },
  };
  return { calls, pending };
}
const transcript = { id: 'a' } as AgentTranscript;
const tick = () => new Promise((r) => setTimeout(r, 5));

it('un borrado espera a los guardados en curso, también si fallan', async () => {
  const { calls, pending } = backend();
  const first = agentApi.saveTranscript(transcript);
  const second = agentApi.saveTranscript(transcript).catch(() => {});
  const deleted = agentApi.deleteTranscript('/boveda', 'a');
  await tick();
  // Los guardados salen sin esperarse entre sí; el borrado, todavía no
  expect(calls).toEqual(['agent_save_transcript', 'agent_save_transcript']);
  pending[0].resolve();
  pending[1].reject('disco lleno');
  await Promise.all([first, second, deleted]);
  expect(calls.at(-1)).toBe('agent_delete_transcript');
});

it('sin guardados en curso borra enseguida', async () => {
  const { calls } = backend();
  await agentApi.deleteAllTranscripts('/boveda');
  expect(calls).toEqual(['agent_delete_all_transcripts']);
});
