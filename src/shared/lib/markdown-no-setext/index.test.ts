import { describe, expect, test } from 'bun:test';
import { Marked } from 'marked';
import { markdown } from '@codemirror/lang-markdown';
import { noSetextLezer, noSetextMarked } from './index';

const marked = new Marked({ gfm: true, breaks: true });
marked.use(noSetextMarked());
const parser = markdown({ extensions: [noSetextLezer] }).language.parser;

describe('sin títulos Setext', () => {
  for (const underline of ['=', '-', '===', '---', '- ']) {
    const source = `Mi texto\n${underline}\n`;
    test(JSON.stringify(underline), () => {
      expect(marked.parse(source) as string).not.toMatch(/<h[1-6]/);
      expect(parser.parse(source).toString()).not.toContain('Heading');
    });
  }

  test('los títulos con # siguen funcionando', () => {
    expect(marked.parse('# Hola') as string).toContain('<h1>');
    expect(parser.parse('# Hola').toString()).toContain('ATXHeading1');
  });
});
