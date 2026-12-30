import { describe, expect, it } from 'bun:test';
import { fileKindName, matchesKindFilter, parseKindFilter, type KindClassifier } from './kind-filter';

const ends = (...exts: string[]) => (path: string) => exts.some((e) => path.toLowerCase().endsWith(`.${e}`));
const types: KindClassifier = {
  isPdfFile: ends('pdf'),
  isWordFile: ends('docx'),
  isExcelFile: ends('xlsx'),
  isDrawingFile: ends('excalidraw', 'excalidraw.md'),
  isMarkdownFile: (p) => ends('md')(p) && !ends('excalidraw.md')(p),
  isD2File: ends('d2'),
  isDiagramFile: ends('mermaid', 'd2'),
  isCodeFile: ends('cbl'),
  isImageFile: ends('png'),
  isModelFile: ends('glb'),
  isVideoFile: ends('mp4'),
  isAudioFile: ends('mp3'),
  isNotebookFile: ends('ipynb'),
  isCanvasFile: ends('canvas'),
};

describe('kind-filter', () => {
  it('separa los tokens kind: del texto', () => {
    expect(parseKindFilter('plan KIND:PDF kind:word')).toEqual({ text: 'plan', kinds: ['pdf', 'word'] });
    expect(parseKindFilter('kind:')).toEqual({ text: 'kind:', kinds: [] });
    expect(parseKindFilter('solo texto')).toEqual({ text: 'solo texto', kinds: [] });
  });

  it('clasifica por ruta', () => {
    expect(fileKindName('a/Manual.PDF', types)).toBe('pdf');
    expect(fileKindName('d.excalidraw.md', types)).toBe('excalidraw');
    expect(fileKindName('nota.md', types)).toBe('markdown');
    expect(fileKindName('modelos/Casa.GLB', types)).toBe('model');
    expect(fileKindName('clase.MP4', types)).toBe('video');
    expect(fileKindName('voz.mp3', types)).toBe('audio');
    expect(fileKindName('analisis.ipynb', types)).toBe('notebook');
    expect(fileKindName('mapa.canvas', types)).toBe('canvas');
    expect(fileKindName('x.zzz', types)).toBeNull();
  });

  it('distingue D2 de Mermaid', () => {
    expect(fileKindName('a/Red.D2', types)).toBe('d2');
    expect(fileKindName('flujo.mermaid', types)).toBe('mermaid');
    expect(matchesKindFilter('red.d2', ['d2'], types)).toBe(true);
    expect(matchesKindFilter('red.d2', ['mermaid'], types)).toBe(false);
    expect(matchesKindFilter('flujo.mermaid', ['mermaid'], types)).toBe(true);
    expect(matchesKindFilter('flujo.mermaid', ['d2'], types)).toBe(false);
  });

  it('filtra por prefijo del tipo y sin filtros deja pasar todo', () => {
    expect(matchesKindFilter('a.pdf', ['pd'], types)).toBe(true);
    expect(matchesKindFilter('a.md', ['pdf'], types)).toBe(false);
    expect(matchesKindFilter('a.md', ['pdf', 'markdown'], types)).toBe(true);
    expect(matchesKindFilter('x.zzz', ['pdf'], types)).toBe(false);
    expect(matchesKindFilter('x.zzz', [], types)).toBe(true);
  });
});
