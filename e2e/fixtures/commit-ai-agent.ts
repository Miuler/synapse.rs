// Agente ACP mínimo para los mensajes de commit: responde con un asunto que delata qué datos recibió
// y guarda el último pedido en el archivo de su primer argumento. Con «LENTO» no termina.
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const send = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');
let opened = 0;

for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } } });
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: `commit-${++opened}` } });
  } else if (msg.method === 'session/prompt') {
    const said: string = msg.params.prompt.map((b: { text?: string }) => b.text ?? '').join('\n');
    writeFileSync(process.argv[2], said);
    if (said.includes('LENTO')) continue;
    const text = '```\nfeat: mensaje de la IA\n```';
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  } else if (msg.id !== undefined && msg.method) {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
}
