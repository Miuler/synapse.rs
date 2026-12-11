import { expect, it } from 'bun:test';
import { computeHeadingNumbers, extractHeadingTree, flattenHeadings, headingPathAt } from './heading-anchor';

it('arma el árbol de títulos ignorando frontmatter y código', () => {
  const md = ['---', 'title: x', '---', '# Uno', '## Uno.a', '### Uno.a.i', '```', '# no', '```', '## Uno.b', '# Dos [[nota|Alias]]', '#### Suelto'].join('\n');
  const tree = extractHeadingTree(md);
  expect(tree.map((n) => n.text)).toEqual(['Uno', 'Dos Alias']);
  expect(tree[0].children.map((n) => n.text)).toEqual(['Uno.a', 'Uno.b']);
  expect(tree[0].children[0].children[0].text).toBe('Uno.a.i');
  expect(tree[1].children[0].level).toBe(4);
  expect(tree[1].raw).toBe('Dos [[nota|Alias]]');
});

it('ruta de títulos hasta una línea', () => {
  const tree = extractHeadingTree(['# A', 'x', '## B', '### C', '# D'].join('\n'));
  expect(flattenHeadings(tree).map((h) => h.line)).toEqual([0, 2, 3, 4]);
  expect(headingPathAt(tree, 3).map((h) => h.text)).toEqual(['A', 'B', 'C']);
  expect(headingPathAt(tree, 4).map((h) => h.text)).toEqual(['D']);
  expect(headingPathAt(tree, 1)).toEqual([]);
});

it('numera encabezados H2–H6 de forma jerárquica igual que la vista de lectura', () => {
  const tree = extractHeadingTree(['# Título', '## Uno', '### Uno.a', '### Uno.b', '## Dos', '# Otro', '## Tres', '#### Salto'].join('\n'));
  const nums = computeHeadingNumbers(tree);
  expect(nums.get(0)).toBeUndefined();
  expect(nums.get(1)).toBe('1.');
  expect(nums.get(2)).toBe('1.1.');
  expect(nums.get(3)).toBe('1.2.');
  expect(nums.get(4)).toBe('2.');
  expect(nums.get(5)).toBeUndefined();
  expect(nums.get(6)).toBe('3.');
  expect(nums.get(7)).toBe('3.0.1.');
});
