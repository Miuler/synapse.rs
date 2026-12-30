/** Respuesta del agente como mensaje: sin la valla de código con la que algunos lo envuelven. */
export function cleanCommitMessage(answer: string): string {
  const text = answer.replace(/\r\n/g, '\n').trim();
  return (/^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text)?.[1] ?? text).trim();
}
