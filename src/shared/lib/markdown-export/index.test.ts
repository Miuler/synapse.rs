import { describe, expect, test } from 'bun:test';
import { applyHeadingNumbers, markdownToCleanHtml } from './index';

describe('applyHeadingNumbers', () => {
  test('numera jerárquicamente desde h1 cuando existe h1', () => {
    const md = [
      '# OBJETIVO',
      '# ALCANCE',
      '## Alcance',
      '## Fuera de Alcance',
      '### Detalle',
      '# ARQUITECTURA',
      '## Datos Generales',
    ].join('\n');

    expect(applyHeadingNumbers(md)).toBe(
      [
        '# 1. OBJETIVO',
        '# 2. ALCANCE',
        '## 2.1. Alcance',
        '## 2.2. Fuera de Alcance',
        '### 2.2.1. Detalle',
        '# 3. ARQUITECTURA',
        '## 3.1. Datos Generales',
      ].join('\n'),
    );
  });

  test('numera desde h2 cuando no hay h1', () => {
    const md = [
      '## OBJETIVO',
      '## ALCANCE',
      '### Alcance',
      '### Fuera de Alcance',
      '## ARQUITECTURA',
      '### Datos Generales',
    ].join('\n');

    expect(applyHeadingNumbers(md)).toBe(
      [
        '## 1. OBJETIVO',
        '## 2. ALCANCE',
        '### 2.1. Alcance',
        '### 2.2. Fuera de Alcance',
        '## 3. ARQUITECTURA',
        '### 3.1. Datos Generales',
      ].join('\n'),
    );
  });

  test('ignora encabezados dentro de bloques de código y conserva frontmatter', () => {
    const md = [
      '---',
      'title: Demo',
      '---',
      '## Sección',
      '```bash',
      '# comentario',
      '```',
      '## Otra',
    ].join('\n');

    expect(applyHeadingNumbers(md)).toBe(
      [
        '---',
        'title: Demo',
        '---',
        '## 1. Sección',
        '```bash',
        '# comentario',
        '```',
        '## 2. Otra',
      ].join('\n'),
    );
  });

  test('el HTML generado incluye la numeración en los encabezados', () => {
    const html = markdownToCleanHtml(applyHeadingNumbers('## Objetivo\n### Alcance'));
    expect(html).toContain('<h2>1. Objetivo</h2>');
    expect(html).toContain('<h3>1.1. Alcance</h3>');
  });
});
