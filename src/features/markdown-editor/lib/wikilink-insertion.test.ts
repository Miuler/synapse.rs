import { describe, expect, it } from 'bun:test';
import { wikilinkInsertion } from './wikilink-insertion';

describe('wikilinkInsertion', () => {
  const result = (rest: string) => {
    const { insert, replaced } = wikilinkInsertion('algo', rest);
    return `[[${insert}${rest.slice(replaced)}`;
  };

  it('no duplica el cierre', () => {
    expect(result('')).toBe('[[algo]]');
    expect(result(']]')).toBe('[[algo]]');
    expect(result(']] y más')).toBe('[[algo]] y más');
    expect(result(']')).toBe('[[algo]]');
    expect(result('viejo]] fin')).toBe('[[algo]] fin');
  });

  it('respeta el alias, el apartado y lo que no es del enlace', () => {
    expect(result('|alias]]')).toBe('[[algo|alias]]');
    expect(result('#Título]]')).toBe('[[algo#Título]]');
    expect(result(' texto [[otro]]')).toBe('[[algo]] texto [[otro]]');
  });
});
