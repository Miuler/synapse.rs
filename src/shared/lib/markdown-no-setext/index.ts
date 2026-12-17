import type { MarkedExtension } from 'marked';

/**
 * Synapse no usa los títulos Setext (una línea subrayada con `=` o `-`): solo `#` crea títulos.
 */
export function noSetextMarked(): MarkedExtension {
  return {
    tokenizer: {
      // `undefined` descarta la regla; `false` volvería a la de marked
      lheading: () => undefined,
    },
  };
}

/** Lo mismo para el parser de CodeMirror: `markdown({ extensions: [noSetextLezer] })`. */
export const noSetextLezer = { remove: ['SetextHeading'] };
