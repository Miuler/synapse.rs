// Agente ACP mínimo para el chat de IA de la nota. El primer mensaje de cada sesión recibe
// «Resumen breve.»; los siguientes de la misma sesión, «Corto.» (así se ve si una sugerencia sigue en
// la misma sesión y si una acción nueva empieza otra). Un párrafo con «LENTO» no termina hasta
// recibir session/cancel.
import { createInterface } from 'node:readline';

const send = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');
let opened = 0;
const prompts = new Map<string, number>();
let slow: unknown = null;

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } });
  } else if (msg.method === 'session/new') {
    const tools = (msg.params.mcpServers ?? []).length;
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: `nota-${++opened}-mcp${tools}` } });
  } else if (msg.method === 'session/close') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/cancel') {
    if (slow !== null) send({ jsonrpc: '2.0', id: slow, result: { stopReason: 'cancelled' } });
    slow = null;
  } else if (msg.method === 'session/prompt') {
    const sid: string = msg.params.sessionId;
    const said: string = msg.params.prompt.map((b: { text?: string }) => b.text ?? '').join('\n');
    if (said.includes('LENTO') && !said.includes('# Nota')) {
      slow = msg.id;
      continue;
    }
    const n = (prompts.get(sid) ?? 0) + 1;
    prompts.set(sid, n);
    const text = n === 1 ? 'Resumen breve.' : 'Corto.';
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  } else if (msg.id !== undefined && msg.method) {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
}
