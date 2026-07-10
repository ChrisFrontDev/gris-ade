export type FileVisualKind =
  | 'archive'
  | 'code'
  | 'config'
  | 'container'
  | 'database'
  | 'file'
  | 'html'
  | 'image'
  | 'javascript'
  | 'json'
  | 'markdown'
  | 'package'
  | 'react'
  | 'shell'
  | 'style'
  | 'text'
  | 'typescript'

const EXTENSIONS: Record<string, FileVisualKind> = {
  // application code
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'react',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'react',
  vue: 'code',
  svelte: 'code',
  py: 'code',
  rb: 'code',
  php: 'code',
  go: 'code',
  rs: 'code',
  java: 'code',
  kt: 'code',
  swift: 'code',
  c: 'code',
  h: 'code',
  cpp: 'code',
  hpp: 'code',

  // structured/configuration files
  json: 'json',
  jsonc: 'json',
  yaml: 'config',
  yml: 'config',
  toml: 'config',
  ini: 'config',
  xml: 'config',
  conf: 'config',
  config: 'config',

  // content and frontend assets
  md: 'markdown',
  mdx: 'markdown',
  txt: 'text',
  log: 'text',
  html: 'html',
  htm: 'html',
  css: 'style',
  scss: 'style',
  sass: 'style',
  less: 'style',

  // command-line files
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  ps1: 'shell',

  // media, archives and data
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  ico: 'image',
  avif: 'image',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  tgz: 'archive',
  bz2: 'archive',
  xz: 'archive',
  rar: 'archive',
  '7z': 'archive',
  sql: 'database',
  db: 'database',
  sqlite: 'database',
  sqlite3: 'database'
}

const PACKAGE_FILES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'cargo.toml',
  'cargo.lock',
  'go.mod',
  'go.sum',
  'gemfile',
  'gemfile.lock',
  'requirements.txt',
  'pyproject.toml',
  'composer.json',
  'composer.lock'
])

/** Visual category for a file-tree entry. Exact names win over extensions. */
export function fileVisualKind(name: string): FileVisualKind {
  const lower = name.toLowerCase()
  if (PACKAGE_FILES.has(lower)) return 'package'
  if (lower === 'dockerfile' || lower.startsWith('docker-compose')) return 'container'
  if (
    lower === '.gitignore' ||
    lower === '.gitattributes' ||
    lower === '.editorconfig' ||
    lower.startsWith('.env') ||
    lower.startsWith('tsconfig.') ||
    lower.startsWith('vite.config.') ||
    lower.startsWith('vitest.config.') ||
    lower.startsWith('eslint.config.')
  ) {
    return 'config'
  }
  const dot = lower.lastIndexOf('.')
  if (dot <= 0 || dot === lower.length - 1) return 'file'
  return EXTENSIONS[lower.slice(dot + 1)] ?? 'file'
}
