/** Franja junto al borde superior e inferior donde el arrastre desplaza la lista. */
const EDGE_PX = 40;
const MIN_SPEED = 80;
const MAX_SPEED = 900;

/** Velocidad (px/s, negativa hacia arriba) con el cursor en `y`: más rápida cuanto más cerca del borde. */
export function edgeScrollSpeed(y: number, top: number, bottom: number): number {
  const edge = Math.min(EDGE_PX, (bottom - top) / 4);
  const speed = (distance: number) => MIN_SPEED + (MAX_SPEED - MIN_SPEED) * (1 - Math.max(0, distance) / edge);
  if (y - top < edge) return -speed(y - top);
  if (bottom - y < edge) return speed(bottom - y);
  return 0;
}
