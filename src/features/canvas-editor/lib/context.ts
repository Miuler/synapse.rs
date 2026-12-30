import { getContext, setContext } from 'svelte';

/** Lo que las tarjetas y conexiones piden al lienzo que las contiene. */
export interface CanvasContext {
  /** Ruta del lienzo, relativa a la bóveda */
  readonly path: string;
  readonly readOnly: boolean;
  /** Nodo o conexión cuyo texto se está escribiendo */
  readonly editing: string | null;
  edit(id: string | null): void;
  /** Termina de escribir y devuelve el teclado al lienzo (Esc, Enter) */
  finishEditing(): void;
  /** El campo `id` perdió el foco: se cierra sin quitárselo a quien lo tenga ahora */
  leaveEditing(id: string): void;
  setText(id: string, text: string): void;
  setGroupLabel(id: string, label: string): void;
  setEdgeLabel(id: string, label: string): void;
  resize(id: string, rect: { x: number; y: number; width: number; height: number }): void;
  /** Abre un archivo de la bóveda; `from`, la nota donde está escrito el enlace */
  open(target: string, newTab: boolean, from?: string): void;
  readFile(path: string): Promise<string | null>;
  /** Cambia cada vez que el archivo cambia en disco */
  version(path: string): number;
}

const KEY = Symbol('canvas');
export const setCanvasContext = (context: CanvasContext) => setContext(KEY, context);
export const getCanvasContext = () => getContext<CanvasContext>(KEY);
