import { invokeTauri } from '@shared/api';

export interface ExchangeView {
  id: string;
  name: string;
  /** Carpetas que la contienen. */
  folder: string;
  /** Figuras dibujadas. */
  nodes: number;
}

/** Un modelo de Archi traducido al formato de intercambio, el que importa `archimate-js`. */
export interface ExchangeModel {
  views: ExchangeView[];
  xml: string;
}

export const toExchange = (content: string) => invokeTauri<ExchangeModel>('archimate_to_exchange', { content });
