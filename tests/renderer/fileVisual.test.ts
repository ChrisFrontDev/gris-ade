import { describe, expect, it } from 'vitest'
import { fileVisualKind } from '../../src/renderer/src/lib/fileVisual'

describe('fileVisualKind', () => {
  it.each([
    ['index.ts', 'typescript'],
    ['App.tsx', 'react'],
    ['worker.mjs', 'javascript'],
    ['package.json', 'package'],
    ['pnpm-lock.yaml', 'package'],
    ['Dockerfile', 'container'],
    ['docker-compose.prod.yml', 'container'],
    ['README.md', 'markdown'],
    ['.env.local', 'config'],
    ['vite.config.ts', 'config'],
    ['logo.svg', 'image'],
    ['backup.tar', 'archive'],
    ['app.sqlite3', 'database'],
    ['styles.scss', 'style'],
    ['run.zsh', 'shell'],
    ['unknown.custom', 'file'],
    ['LICENSE', 'file']
  ] as const)('classifies %s as %s', (name, kind) => {
    expect(fileVisualKind(name)).toBe(kind)
  })
})
