// Arrastres con el ratón real (xdotool) para las e2e. Necesita X11 (Xephyr o xvfb), xdotool y PyGObject.
import { execFileSync, spawnSync } from 'node:child_process';

const GTK = "import gi;gi.require_version('Gdk','3.0');gi.require_version('Gtk','3.0');from gi.repository import Gtk";
// Nunca en el escritorio real: movería el ratón de la persona
export const canDrag =
  process.env.GDK_BACKEND === 'x11' &&
  !process.env.WAYLAND_DISPLAY &&
  !!Bun.which('xdotool') &&
  spawnSync('python3', ['-c', GTK]).status === 0;

export const xd = (...args: (string | number)[]) => execFileSync('xdotool', args.map(String), { encoding: 'utf8' });

/** Lleva algo de un punto a otro, sin soltarlo. */
export async function drag([x1, y1]: [number, number], [x2, y2]: [number, number]) {
  xd('mousemove', x1, y1);
  await Bun.sleep(200);
  xd('mousedown', 1);
  for (let i = 1; i <= 20; i++) {
    await Bun.sleep(30);
    xd('mousemove', Math.round(x1 + ((x2 - x1) * i) / 20), Math.round(y1 + ((y2 - y1) * i) / 20));
  }
  await Bun.sleep(400);
  xd('mousemove', x2 + 1, y2);
  await Bun.sleep(400);
}

export function releaseMouse() {
  xd('mouseup', 1);
  // El puntero real sobre la ventana interfiere con las pruebas siguientes
  xd('mousemove', ...xd('getdisplaygeometry').trim().split(' ').map((n) => Number(n) - 1));
}
