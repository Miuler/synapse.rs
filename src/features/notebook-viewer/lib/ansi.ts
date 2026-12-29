const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Texto de terminal a HTML: los colores básicos y la negrita como clases `ansi-*`; las demás secuencias
 * se quitan. Un retorno de carro reescribe la línea, como en las barras de progreso.
 */
export function ansiToHtml(text: string): string {
  const lines = text.replace(/\r+\n/g, '\n').split('\n');
  const clean = lines.map((line) => line.replace(/\r+$/, '').split('\r').pop()).join('\n');
  let color: number | null = null;
  let bold = false;
  let html = '';
  // eslint-disable-next-line no-control-regex
  for (const part of clean.split(/(\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))/)) {
    if (!part.startsWith('\x1b')) {
      const classes = [color !== null && `ansi-${color}`, bold && 'ansi-bold'].filter(Boolean).join(' ');
      if (part) html += classes ? `<span class="${classes}">${escapeHtml(part)}</span>` : escapeHtml(part);
      continue;
    }
    if (!/^\x1b\[[\d;]*m$/.test(part)) continue;
    const codes = part.slice(2, -1).split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) [color, bold] = [null, false];
      else if (code === 1) bold = true;
      else if (code === 22) bold = false;
      else if (code === 39) color = null;
      else if (code >= 30 && code <= 37) color = code - 30;
      else if (code >= 90 && code <= 97) color = code - 90;
      else if (code === 38 || code === 48) {
        // Color de 256 (`38;5;n`) o RGB (`38;2;r;g;b`): sus números no son códigos sueltos
        if (code === 38) color = codes[i + 1] === 5 && codes[i + 2] < 16 ? codes[i + 2] % 8 : null;
        i += codes[i + 1] === 5 ? 2 : 4;
      }
    }
  }
  return html;
}
