import { invokeTauri } from '@shared/api';

export interface ExchangeView {
  id: string;
  name: string;
  /** Carpetas que la contienen. */
  folder: string;
  /** Figuras dibujadas. */
  nodes: number;
}

export interface Details {
  name: string;
  type: string;
  documentation: string;
  properties: [string, string][];
}

/** Un modelo de Archi traducido al formato de intercambio, el que importa `archimate-js`. */
export interface ExchangeModel {
  views: ExchangeView[];
  xml: string;
  /** Elementos, relaciones y grupos, por identificador. */
  concepts: Record<string, Details>;
  /** Figura o conexión dibujada → concepto que representa. */
  drawn: Record<string, string>;
}

export const toExchange = (content: string) => invokeTauri<ExchangeModel>('archimate_to_exchange', { content });
