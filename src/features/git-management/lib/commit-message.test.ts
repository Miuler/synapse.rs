import { expect, it } from 'bun:test';
import { cleanCommitMessage } from './commit-message';

it('quita la valla que envuelve el mensaje y respeta las de dentro', () => {
  expect(cleanCommitMessage('  feat: algo\r\n\r\ncuerpo\n')).toBe('feat: algo\n\ncuerpo');
  expect(cleanCommitMessage('```text\nfeat: algo\n```')).toBe('feat: algo');
  expect(cleanCommitMessage('feat: algo\n\n```\ncódigo\n```')).toBe('feat: algo\n\n```\ncódigo\n```');
  expect(cleanCommitMessage('``````')).toBe('``````');
});
