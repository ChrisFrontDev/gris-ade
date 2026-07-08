import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'

/**
 * Shared Monaco bootstrap for the editor and diff surfaces. Syntax
 * highlighting comes from Monarch tokenizers (in-process, all languages);
 * only the base editor worker is loaded — no semantic language services.
 */

self.MonacoEnvironment = {
  getWorker: () => new editorWorker()
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  vue: 'html',
  svelte: 'html',
  md: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  py: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  sql: 'sql',
  graphql: 'graphql',
  dockerfile: 'dockerfile',
  xml: 'xml',
  lua: 'lua',
  r: 'r',
  dart: 'dart'
}

export function languageFor(path: string): string {
  const name = path.split('/').pop()?.toLowerCase() ?? ''
  if (name === 'dockerfile') return 'dockerfile'
  const ext = name.split('.').pop() ?? ''
  return LANGUAGE_BY_EXT[ext] ?? 'plaintext'
}

monaco.editor.defineTheme('gris-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#121318',
    'editorGutter.background': '#121318',
    'editor.lineHighlightBackground': '#ffffff08',
    'editorLineNumber.foreground': '#565b6b',
    'editorLineNumber.activeForeground': '#a9b0c4'
  }
})

export { monaco }
