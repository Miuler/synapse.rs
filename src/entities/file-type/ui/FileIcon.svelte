<script lang="ts">
  import {
    File,
    FileText,
    FileCode,
    FileImage,
    FileJson,
    GitBranch,
    Workflow,
    Binary,
    FileCog,
    FileBox,
    FileVideo,
    FileMusic,
    NotebookText,
    FileSpreadsheet,
    Bot,
    Folder,
    type IconProps
  } from 'lucide-svelte';

  import { fileTypesManager } from '../model/file-types.svelte';

  interface Props {
    path?: string;
    name?: string;
    extension?: string;
    kind?: string;
    size?: number;
    strokeWidth?: number;
    class?: string;
  }

  let {
    path = '',
    name = '',
    extension = '',
    kind,
    size = 15,
    strokeWidth = 2,
    class: className = ''
  }: Props = $props();

  // Extraer extensión y nombre si no se proporcionaron directamente
  const fileName = $derived((name || path.split('/').pop() || '').toLowerCase());
  const fileExt = $derived((extension || fileName.split('.').pop() || '').toLowerCase());

  // Clasificador de tipos de archivo para theming y variantes de icono
  type FileCategory = 'agent' | 'folder' | 'markdown' | 'rust' | 'code' | 'image' | 'pdf' | 'word' | 'excel' | 'json' | 'config' | 'diagram' | 'git' | 'binary' | 'model' | 'video' | 'audio' | 'notebook' | 'default';

  const category = $derived((): FileCategory => {
    if (kind === 'agent') return 'agent';
    if (kind === 'folder') return 'folder';
    if (kind === 'excalidraw' || kind === 'mermaid' || kind === 'canvas') return 'diagram';
    if (kind === 'pdf') return 'pdf';
    if (kind === 'image') return 'image';
    if (kind === 'markdown') return 'markdown';
    if (kind === 'model' || kind === 'video' || kind === 'audio' || kind === 'notebook') return kind;

    if (fileName === '.gitignore' || fileName === '.gitmodules') return 'git';
    if (fileName.endsWith('.lock') || fileName.endsWith('.lockb')) return 'config';

    // Variantes específicas con iconos propios
    if (fileExt === 'rs') return 'rust';
    if (fileExt === 'json') return 'json';

    // Integración automática con la lista de tipos soportados (supported_files.json)
    if (fileTypesManager.isDrawingFile(fileName) || fileExt === 'excalidraw') return 'diagram';
    if (fileTypesManager.isPdfFile(fileName) || fileExt === 'pdf') return 'pdf';
    if (fileTypesManager.isWordFile(fileName) || ['docx', 'doc', 'docm', 'dot', 'dotx'].includes(fileExt)) return 'word';
    if (fileTypesManager.isExcelFile(fileName) || ['xlsx', 'xls', 'xlsm', 'xlt', 'xltx'].includes(fileExt)) return 'excel';
    if (fileTypesManager.isModelFile(fileName)) return 'model';
    if (fileTypesManager.isVideoFile(fileName)) return 'video';
    if (fileTypesManager.isAudioFile(fileName)) return 'audio';
    if (fileTypesManager.isNotebookFile(fileName)) return 'notebook';
    if (fileExt === 'txt') return 'code';
    if (fileTypesManager.isMarkdownFile(fileName)) return 'markdown';
    if (fileTypesManager.isImageFile(fileName)) return 'image';
    if (fileTypesManager.isDiagramFile(fileName) || fileExt === 'canvas') return 'diagram';
    if (fileTypesManager.isCodeFile(fileName)) return 'code';

    switch (fileExt) {
      case 'md':
      case 'markdown':
        if (fileTypesManager.isDrawingFile(fileName)) return 'diagram';
        return 'markdown';
      case 'txt':
        return 'code';
      case 'rs':
        return 'rust';
      case 'ts':
      case 'js':
      case 'svelte':
      case 'html':
      case 'css':
      case 'py':
      case 'go':
      case 'c':
      case 'cpp':
      case 'sh':
      case 'bash':
        return 'code';
      case 'png':
      case 'jpg':
      case 'jpeg':
      case 'gif':
      case 'webp':
      case 'svg':
      case 'bmp':
      case 'ico':
        return 'image';
      case 'json':
        return 'json';
      case 'toml':
      case 'yaml':
      case 'yml':
      case 'xml':
      case 'ini':
      case 'env':
        return 'config';
      case 'mermaid':
      case 'mmd':
      case 'merman':
      case 'excalidraw':
      case 'canvas':
        return 'diagram';
      case 'wasm':
      case 'bin':
      case 'exe':
      case 'tar':
      case 'gz':
      case 'zip':
        return 'binary';
      default:
        return 'default';
    }
  });
</script>

{#if category() === 'folder'}
  <Folder {size} {strokeWidth} class="synapse-file-icon synapse-file-folder {className}" />
{:else if category() === 'agent'}
  <Bot {size} {strokeWidth} class="synapse-file-icon synapse-file-agent {className}" />
{:else if category() === 'markdown'}
  <FileText {size} {strokeWidth} class="synapse-file-icon synapse-file-md {className}" />
{:else if category() === 'rust'}
  <FileCode {size} {strokeWidth} class="synapse-file-icon synapse-file-rs {className}" />
{:else if category() === 'code'}
  <FileCode {size} {strokeWidth} class="synapse-file-icon synapse-file-code {className}" />
{:else if category() === 'image'}
  <FileImage {size} {strokeWidth} class="synapse-file-icon synapse-file-image {className}" />
{:else if category() === 'pdf'}
  <FileText {size} {strokeWidth} class="synapse-file-icon synapse-file-pdf {className}" />
{:else if category() === 'word'}
  <FileText {size} {strokeWidth} class="synapse-file-icon synapse-file-word {className}" />
{:else if category() === 'excel'}
  <FileSpreadsheet {size} {strokeWidth} class="synapse-file-icon synapse-file-excel {className}" />
{:else if category() === 'model'}
  <FileBox {size} {strokeWidth} class="synapse-file-icon synapse-file-model {className}" />
{:else if category() === 'video'}
  <FileVideo {size} {strokeWidth} class="synapse-file-icon synapse-file-video {className}" />
{:else if category() === 'audio'}
  <FileMusic {size} {strokeWidth} class="synapse-file-icon synapse-file-audio {className}" />
{:else if category() === 'notebook'}
  <NotebookText {size} {strokeWidth} class="synapse-file-icon synapse-file-notebook {className}" />
{:else if category() === 'json'}
  <FileJson {size} {strokeWidth} class="synapse-file-icon synapse-file-json {className}" />
{:else if category() === 'config'}
  <FileCog {size} {strokeWidth} class="synapse-file-icon synapse-file-config {className}" />
{:else if category() === 'diagram'}
  <Workflow {size} {strokeWidth} class="synapse-file-icon synapse-file-diagram {className}" />
{:else if category() === 'git'}
  <GitBranch {size} {strokeWidth} class="synapse-file-icon synapse-file-git {className}" />
{:else if category() === 'binary'}
  <Binary {size} {strokeWidth} class="synapse-file-icon synapse-file-binary {className}" />
{:else}
  <File {size} {strokeWidth} class="synapse-file-icon synapse-file-default {className}" />
{/if}

<style>
  :global(.synapse-file-icon) {
    flex-shrink: 0;
    display: inline-block;
    vertical-align: middle;
    color: var(--icon-file-color, var(--accent, #0969da));
    transition: color 0.15s ease;
  }

  :global(.synapse-file-icon.synapse-file-pdf) {
    color: var(--icon-file-pdf-color, #cf222e);
  }

  :global(.synapse-file-icon.synapse-file-word) {
    color: var(--icon-file-word-color, #185abd);
  }

  :global(.synapse-file-icon.synapse-file-excel) {
    color: var(--icon-file-excel-color, #107c41);
  }

  :global(.synapse-file-icon.synapse-file-model) {
    color: var(--icon-file-model-color, #0f8b8d);
  }

  :global(.synapse-file-icon.synapse-file-video) {
    color: var(--icon-file-video-color, #b4488f);
  }

  :global(.synapse-file-icon.synapse-file-audio) {
    color: var(--icon-file-audio-color, #7a5cc9);
  }

  :global(.synapse-file-icon.synapse-file-notebook) {
    color: var(--icon-file-notebook-color, #e07a1f);
  }

  :global(.synapse-file-icon.synapse-file-rs) {
    color: var(--icon-file-rs-color, #dea584);
  }

  :global(.synapse-file-icon.synapse-file-image) {
    color: var(--icon-file-image-color, #2da44e);
  }

  :global(.synapse-file-icon.synapse-file-diagram) {
    color: var(--icon-file-diagram-color, #8250df);
  }

  :global(.synapse-file-icon.synapse-file-config) {
    color: var(--icon-file-config-color, #6e7781);
  }

  :global(.synapse-file-icon.synapse-file-json) {
    color: var(--icon-file-json-color, #bf8700);
  }

  :global(.synapse-file-icon.synapse-file-git) {
    color: var(--icon-file-git-color, #fd8c73);
  }
</style>
