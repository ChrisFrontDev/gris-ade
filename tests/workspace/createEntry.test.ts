import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createEntry, writeFileFromEditor } from '../../src/main/workspace/files'
import type { WorkspaceRoot } from '../../src/shared/types'

const cleanup: string[] = []

function workspace(path: string): WorkspaceRoot {
  return {
    id: 'ws',
    path,
    name: 'fixture',
    worktreesRootPath: join(path, 'worktrees'),
    repos: [],
    tasks: [],
    detectedUnregistered: [],
    duplicateGroups: []
  }
}

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('createEntry', () => {
  it('creates empty files and folders inside a registered workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-create-'))
    cleanup.push(root)
    const nested = join(root, 'src')
    await mkdir(nested)

    const file = await createEntry([workspace(root)], nested, 'index.ts', 'file')
    const folder = await createEntry([workspace(root)], nested, 'components', 'dir')

    expect(file).toEqual({ path: join(nested, 'index.ts'), kind: 'file' })
    expect(await readFile(file.path, 'utf8')).toBe('')
    expect(folder).toEqual({ path: join(nested, 'components'), kind: 'dir' })
    expect((await stat(folder.path)).isDirectory()).toBe(true)
  })

  it('rejects traversal names and parents outside the workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-create-'))
    const outside = await mkdtemp(join(tmpdir(), 'gris-outside-'))
    cleanup.push(root, outside)

    await expect(createEntry([workspace(root)], root, '../escape', 'file')).rejects.toThrow(
      'single file or folder name'
    )
    await expect(createEntry([workspace(root)], outside, 'escape', 'file')).rejects.toThrow(
      'outside registered workspaces and worktrees'
    )
  })

  it('refuses symlink escapes and never overwrites an existing file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-create-'))
    const outside = await mkdtemp(join(tmpdir(), 'gris-outside-'))
    cleanup.push(root, outside)
    await symlink(outside, join(root, 'outside-link'))
    await writeFile(join(root, 'keep.txt'), 'keep me')

    await expect(
      createEntry([workspace(root)], join(root, 'outside-link'), 'escape.txt', 'file')
    ).rejects.toThrow('outside registered workspaces and worktrees')
    await expect(createEntry([workspace(root)], root, 'keep.txt', 'file')).rejects.toThrow(
      'already exists'
    )
    expect(await readFile(join(root, 'keep.txt'), 'utf8')).toBe('keep me')
  })

  it('allows an explicitly registered task worktree outside the workspace root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-create-'))
    const worktree = await mkdtemp(join(tmpdir(), 'gris-worktree-'))
    cleanup.push(root, worktree)
    const ws = workspace(root)
    ws.tasks.push({
      id: 'task',
      slug: 'external',
      title: 'External worktree',
      repoScopes: {},
      worktrees: [
        {
          id: 'wt',
          repoId: 'repo',
          path: worktree,
          branch: 'task/external',
          origin: 'attached',
          setupState: 'ready'
        }
      ],
      effectiveRootPath: worktree,
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'active'
    })

    const created = await createEntry([ws], worktree, 'inside.txt', 'file')
    expect(created.path).toBe(join(worktree, 'inside.txt'))
    await writeFileFromEditor([ws], created.path, 'editable')
    expect(await readFile(created.path, 'utf8')).toBe('editable')
  })
})

describe('editor write containment', () => {
  it('rejects external file links, parent links, traversal, and dangling links', async () => {
    const base = await mkdtemp(join(tmpdir(), 'gris-write-'))
    cleanup.push(base)
    const root = join(base, 'workspace')
    const outside = join(base, 'outside')
    await mkdir(root)
    await mkdir(outside)
    const target = join(outside, 'keep.txt')
    await writeFile(target, 'original')
    await symlink(target, join(root, 'file-link'))
    await symlink(outside, join(root, 'parent-link'))
    await symlink(join(outside, 'missing.txt'), join(root, 'dangling-link'))
    for (const path of [
      join(root, 'file-link'), join(root, 'parent-link', 'keep.txt'),
      `${root}/../outside/keep.txt`, join(root, 'dangling-link'),
      join(root, 'parent-link', 'new.txt')
    ]) {
      await expect(writeFileFromEditor([workspace(root)], path, 'overwritten')).rejects.toThrow()
      expect(await readFile(target, 'utf8')).toBe('original')
    }
    await expect(stat(join(outside, 'missing.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(outside, 'new.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('saves ordinary files, missing files, and internal links through canonical workspace aliases', async () => {
    const base = await mkdtemp(join(tmpdir(), 'gris-write-'))
    cleanup.push(base)
    const root = join(base, 'workspace')
    const alias = join(base, 'alias')
    await mkdir(root)
    await symlink(root, alias)
    const ws = workspace(alias)
    const target = join(root, 'notes.txt')
    await writeFileFromEditor([ws], join(alias, 'notes.txt'), 'created')
    await symlink('notes.txt', join(root, 'internal-link'))
    await writeFileFromEditor([ws], join(alias, 'internal-link'), 'updated')
    expect(await readFile(target, 'utf8')).toBe('updated')
    await writeFileFromEditor([ws], target, '')
    expect(await readFile(target, 'utf8')).toBe('')
  })
})
