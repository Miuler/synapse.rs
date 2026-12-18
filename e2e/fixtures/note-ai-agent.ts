// Agente ACP mínimo para las acciones de IA de la nota: responde «Resumen breve.» a cualquier
// prompt, salvo si el texto lleva «LENTO», que no termina hasta recibir session/cancel. Anota en
// stderr las herramientas (mcpServers) con que se abre cada sesión.
import { createInterface } from 'node:readline';

const send = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');
let opened = 0;
let slow: unknown = null;

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } });
  } else if (msg.method === 'session/new') {
    process.stderr.write(`mcpServers=${(msg.params.mcpServers ?? []).length}\n`);
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: `nota-${++opened}` } });
  } else if (msg.method === 'session/close') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  } else if (msg.method === 'session/cancel') {
    if (slow !== null) send({ jsonrpc: '2.0', id: slow, result: { stopReason: 'cancelled' } });
    slow = null;
  } else if (msg.method === 'session/prompt') {
    const said: string = msg.params.prompt.map((b: { text?: string }) => b.text ?? '').join('\n');
    // Solo el párrafo lento seleccionado: la nota entera (con su título) responde normal
    if (said.includes('LENTO') && !said.includes('# Nota')) {
      slow = msg.id;
      continue;
    }
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Resumen breve.' } } },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  } else if (msg.id !== undefined && msg.method) {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
}
