import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { copyEntry, deleteEntry, renameEntry } from '../../src/main/workspace/files'
import type { RepositoryRecord, WorkspaceRoot } from '../../src/shared/types'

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

function repository(path: string): RepositoryRecord {
  return {
    id: 'repo',
    name: 'repo',
    path,
    relPath: 'projects/repo',
    role: 'other',
    baseBranch: 'main',
    commandProfile: {
      cwdMode: 'worktree',
      env: {},
      commands: {},
      initSubmodules: false,
      draft: false
    },
    registeredAt: '2026-01-01T00:00:00.000Z'
  }
}

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('renameEntry', () => {
  it('renames files and folders without losing their contents', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-rename-'))
    cleanup.push(root)
    await writeFile(join(root, 'before.txt'), 'keep')
    await mkdir(join(root, 'old-folder'))
    await writeFile(join(root, 'old-folder', 'nested.txt'), 'nested')
    const ws = workspace(root)

    const file = await renameEntry(ws, join(root, 'before.txt'), 'after.txt')
    const folder = await renameEntry(ws, join(root, 'old-folder'), 'new-folder')

    expect(file).toEqual({
      oldPath: join(root, 'before.txt'),
      path: join(root, 'after.txt'),
      kind: 'file'
    })
    expect(await readFile(file.path, 'utf8')).toBe('keep')
    expect(folder.kind).toBe('dir')
    expect(await readFile(join(folder.path, 'nested.txt'), 'utf8')).toBe('nested')
  })

  it('rejects collisions without replacing either entry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-rename-'))
    cleanup.push(root)
    await writeFile(join(root, 'source.txt'), 'source')
    await writeFile(join(root, 'existing.txt'), 'existing')

    await expect(
      renameEntry(workspace(root), join(root, 'source.txt'), 'existing.txt')
    ).rejects.toThrow('already exists')
    expect(await readFile(join(root, 'source.txt'), 'utf8')).toBe('source')
    expect(await readFile(join(root, 'existing.txt'), 'utf8')).toBe('existing')
  })
})

describe('deleteEntry', () => {
  it('deletes files and non-empty folders recursively', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-delete-'))
    cleanup.push(root)
    await writeFile(join(root, 'remove.txt'), 'remove')
    await mkdir(join(root, 'remove-folder', 'nested'), { recursive: true })
    await writeFile(join(root, 'remove-folder', 'nested', 'file.txt'), 'remove')
    const ws = workspace(root)

    expect(await deleteEntry(ws, join(root, 'remove.txt'))).toEqual({
      path: join(root, 'remove.txt'),
      kind: 'file'
    })
    expect(await deleteEntry(ws, join(root, 'remove-folder'))).toEqual({
      path: join(root, 'remove-folder'),
      kind: 'dir'
    })
    await expect(stat(join(root, 'remove.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(root, 'remove-folder'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('protects repositories, worktrees, and folders containing them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-delete-'))
    cleanup.push(root)
    const projects = join(root, 'projects')
    const repoPath = join(projects, 'repo')
    const worktreePath = join(root, 'worktrees', 'task', 'repo')
    await mkdir(repoPath, { recursive: true })
    await mkdir(worktreePath, { recursive: true })
    const ws = workspace(root)
    ws.repos.push(repository(repoPath))
    ws.tasks.push({
      id: 'task',
      slug: 'task',
      title: 'Task',
      repoScopes: { repo: 'in-scope' },
      worktrees: [
        {
          id: 'wt',
          repoId: 'repo',
          path: worktreePath,
          branch: 'task/test',
          origin: 'created',
          setupState: 'ready'
        }
      ],
      effectiveRootPath: worktreePath,
      createdAt: '2026-01-01T00:00:00.000Z',
      status: 'active'
    })

    await expect(deleteEntry(ws, repoPath)).rejects.toThrow('Refusing to copy, rename, or delete')
    await expect(renameEntry(ws, worktreePath, 'renamed')).rejects.toThrow(
      'Refusing to copy, rename, or delete'
    )
    await expect(deleteEntry(ws, projects)).rejects.toThrow('Refusing to copy, rename, or delete')
    expect((await stat(repoPath)).isDirectory()).toBe(true)
    expect((await stat(worktreePath)).isDirectory()).toBe(true)
  })

  it('rejects paths reached through a symlinked parent outside the workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-delete-'))
    const outside = await mkdtemp(join(tmpdir(), 'gris-outside-'))
    cleanup.push(root, outside)
    await writeFile(join(outside, 'keep.txt'), 'keep')
    await symlink(outside, join(root, 'outside-link'))

    await expect(
      deleteEntry(workspace(root), join(root, 'outside-link', 'keep.txt'))
    ).rejects.toThrow('outside registered workspaces and worktrees')
    expect(await readFile(join(outside, 'keep.txt'), 'utf8')).toBe('keep')
  })
})

describe('copyEntry', () => {
  it('copies files and folders recursively without overwriting collisions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-copy-'))
    cleanup.push(root)
    await writeFile(join(root, 'notes.md'), 'original')
    await mkdir(join(root, 'docs'))
    await writeFile(join(root, 'docs', 'guide.md'), 'guide')
    const destination = join(root, 'destination')
    await mkdir(destination)
    await writeFile(join(destination, 'notes.md'), 'existing')
    const ws = workspace(root)

    const first = await copyEntry(ws, ws, join(root, 'notes.md'), destination)
    const second = await copyEntry(ws, ws, join(root, 'notes.md'), destination)
    const folder = await copyEntry(ws, ws, join(root, 'docs'), destination)
    const folderCollision = await copyEntry(ws, ws, join(root, 'docs'), destination)

    expect(first.name).toBe('notes copy.md')
    expect(second.name).toBe('notes copy 2.md')
    expect(await readFile(first.path, 'utf8')).toBe('original')
    expect(await readFile(join(destination, 'notes.md'), 'utf8')).toBe('existing')
    expect(folder.name).toBe('docs')
    expect(await readFile(join(folder.path, 'guide.md'), 'utf8')).toBe('guide')
    expect(folderCollision.name).toBe('docs copy')
    expect(await readFile(join(folderCollision.path, 'guide.md'), 'utf8')).toBe('guide')
  })

  it('supports authorized cross-workspace copies', async () => {
    const sourceRoot = await mkdtemp(join(tmpdir(), 'gris-copy-source-'))
    const destinationRoot = await mkdtemp(join(tmpdir(), 'gris-copy-destination-'))
    cleanup.push(sourceRoot, destinationRoot)
    await writeFile(join(sourceRoot, 'shared.ts'), 'export const shared = true\n')

    const copied = await copyEntry(
      workspace(sourceRoot),
      { ...workspace(destinationRoot), id: 'destination' },
      join(sourceRoot, 'shared.ts'),
      destinationRoot
    )
    expect(copied.path).toBe(join(destinationRoot, 'shared.ts'))
    expect(await readFile(copied.path, 'utf8')).toContain('shared = true')
  })

  it('blocks protected roots, descendant loops, and unauthorized destinations', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-copy-'))
    const outside = await mkdtemp(join(tmpdir(), 'gris-outside-'))
    cleanup.push(root, outside)
    const source = join(root, 'source')
    const child = join(source, 'child')
    const repoPath = join(root, 'repo')
    await mkdir(child, { recursive: true })
    await mkdir(repoPath)
    const ws = workspace(root)
    ws.repos.push(repository(repoPath))

    await expect(copyEntry(ws, ws, source, child)).rejects.toThrow('into itself')
    await expect(copyEntry(ws, ws, repoPath, root)).rejects.toThrow(
      'Refusing to copy, rename, or delete'
    )
    await expect(copyEntry(ws, ws, source, outside)).rejects.toThrow(
      'outside registered workspaces and worktrees'
    )
  })
})
