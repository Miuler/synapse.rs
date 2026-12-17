export { default as CodeEditor } from './ui/CodeEditor.svelte';
export * from './ui/CodeEditor.svelte';
export { foldAllLevels, registerVimFolding } from './lib/vim-folding';
export { unfoldAll } from '@codemirror/language';
export { renameOccurrencesKeymap } from './lib/rename-occurrences';
export { lineKeymap } from './lib/line-keymap';
export { documentWordsCompletion, withDocumentWords } from './lib/document-words';
export { minimalChange } from './lib/minimal-change';
export { openReplacePanel } from './lib/open-replace';
export { extractKeyTree, keyLineAt, type KeyNode } from './lib/json-ref';
export { gitDiffGutter, setGitBaseContent, computeLineDiff, type LineDiffKind, type LineDiffMark } from './lib/git-diff-gutter';
export { vimReadOnlyEditExtension, exitVimInsertIfActive, willEnterVimInsertMode } from './lib/vim-read-only-edit';

export { markdownNumberedHeadingsExtension } from './lib/markdown-live-preview';
