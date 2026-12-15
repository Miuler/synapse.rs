import { describe, expect, it } from 'bun:test';
import { extractFrontmatterAndBody, replaceFrontmatter } from './frontmatter-extractor';

describe('frontmatter-extractor', () => {
  it('no borra el cuerpo si el cierre --- tiene espacios y hay otra regla --- más abajo', () => {
    const doc = '---\ntitle: Hola\n---   \n\n# Cuerpo\n\nTexto importante\n\n---\n\nFinal\n';
    const next = replaceFrontmatter(doc, { title: 'Editado' });
    expect(next).toContain('title: Editado');
    expect(next).toContain('# Cuerpo');
    expect(next).toContain('Texto importante');
    expect(next).toContain('Final');
  });

  it('no borra el contenido si el bloque entre --- no es YAML válido', () => {
    const doc = '---\n# Esto no es YAML: [sin cerrar\nContenido importante\n---\n';
    const extracted = extractFrontmatterAndBody(doc);
    expect(extracted.hasFrontmatter).toBe(false);
    expect(extracted.cleanContent).toBe(doc);
    expect(replaceFrontmatter(doc, { title: 'X' })).toBe(doc);
  });
});
