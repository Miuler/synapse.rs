/** Nodo ya colocado por la simulación; `degree` cuenta los enlaces a la vista, en ambos sentidos. */
export interface LayoutNode {
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  /** Fijado mientras se arrastra. */
  fx?: number | null;
  degree: number;
}

type Force = ((alpha: number) => void) & { initialize?: (nodes: LayoutNode[], ...rest: unknown[]) => void };

/** Repulsión solo entre nodos con enlaces: es el cálculo más caro y a los sueltos nada los coloca. */
export function linkedCharge(charge: Force): Force {
  const force: Force = (alpha) => charge(alpha);
  force.initialize = (nodes, ...rest) => charge.initialize?.(nodes.filter((n) => n.degree > 0), ...rest);
  return force;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const RING_GAP = 40;
/** Separación entre nodos sueltos: con este valor quedan a unas 17 unidades. */
const RING_SPREAD = 100;

/** Reparte los nodos sueltos en un anillo alrededor de los enlazados, sin simularlos. */
export function orphanRing(): Force {
  let linked: LayoutNode[] = [];
  let orphans: LayoutNode[] = [];
  const force: Force = () => {
    let cx = 0;
    let cy = 0;
    for (const n of linked) {
      cx += n.x / linked.length;
      cy += n.y / linked.length;
    }
    let inner = 0;
    for (const n of linked) inner = Math.max(inner, Math.hypot(n.x - cx, n.y - cy));
    if (inner) inner += RING_GAP;
    orphans.forEach((n, i) => {
      if (n.fx != null) return;
      const r = Math.sqrt(inner * inner + RING_SPREAD * i);
      n.x = cx + r * Math.cos(i * GOLDEN_ANGLE);
      n.y = cy + r * Math.sin(i * GOLDEN_ANGLE);
      n.vx = n.vy = 0;
    });
  };
  force.initialize = (nodes) => {
    linked = nodes.filter((n) => n.degree > 0);
    orphans = nodes.filter((n) => n.degree === 0);
  };
  return force;
}

/** Con menos nodos se dibujan todos a cualquier zoom. */
const DETAIL_MIN_NODES = 1500;
/** Por debajo de este zoom ya no se oculta nada más: siempre queda la estructura de los nodos con varios enlaces. */
const DETAIL_MIN_SCALE = 0.15;

/** De lejos se ven solo los nodos más conectados; al acercar van saliendo los demás. */
export function hasDetail(degree: number, scale: number, totalNodes: number): boolean {
  return totalNodes < DETAIL_MIN_NODES || (3 + 3 * degree) * Math.max(scale, DETAIL_MIN_SCALE) >= 1;
}
