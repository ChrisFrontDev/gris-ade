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
    'editorLineNumber.activeForeground': '#a9b0c4',
    'editor.selectionBackground': '#a3bfe84d',
    'editorWidget.background': '#1a1c23',
    'editorWidget.border': '#ffffff12',
    'scrollbarSlider.background': '#ffffff14',
    'scrollbarSlider.hoverBackground': '#ffffff20',
    'scrollbarSlider.activeBackground': '#ffffff26',
    'editorOverviewRuler.border': '#00000000',
    // diff surfaces: vs-dark's defaults render as saturated slabs on the
    // near-black shell — keep the hue, drop the alpha way down
    'diffEditor.insertedLineBackground': '#2ea04312',
    'diffEditor.insertedTextBackground': '#2ea04314',
    'diffEditor.removedLineBackground': '#f8514912',
    'diffEditor.removedTextBackground': '#f8514914',
    'diffEditorGutter.insertedLineBackground': '#2ea04320',
    'diffEditorGutter.removedLineBackground': '#f8514920',
    'diffEditor.diagonalFill': '#ffffff08',
    'diffEditor.unchangedRegionBackground': '#16181e',
    'diffEditor.unchangedRegionForeground': '#8a91a3',
    'diffEditorOverview.insertedForeground': '#2ea04380',
    'diffEditorOverview.removedForeground': '#f8514980'
  }
})

export { monaco }
