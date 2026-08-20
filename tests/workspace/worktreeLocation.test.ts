import { mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { RepositoryRecord, WorkspaceRoot } from '../../src/shared/types'
import {
  recommendedWorktreesRootPath,
  resolveConfiguredWorktreesRootPath,
  validateWorktreesRootPath
} from '../../src/main/workspace/worktreeLocation'
import { makeRepo } from '../fixtures/makeFixture'

const cleanup: string[] = []

function repo(id: string, name: string, path: string, relPath: string): RepositoryRecord {
  return {
    id,
    name,
    path,
    relPath,
    role: relPath === '.' ? 'root' : 'other',
    baseBranch: 'main',
    commandProfile: {
      cwdMode: 'worktree',
      env: {},
      commands: {},
      initSubmodules: false,
      draft: false
    },
    registeredAt: new Date().toISOString()
  }
}

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('workspace worktree locations', () => {
  it('defaults to a workspace-namespaced sibling and resolves explicit config paths', () => {
    expect(recommendedWorktreesRootPath('/dev/monu/monu-projects')).toBe(
      '/dev/monu/worktrees/monu-projects'
    )
    expect(resolveConfiguredWorktreesRootPath('/dev/monu/monu-projects', '../custom')).toBe(
      '/dev/monu/custom'
    )
    expect(resolveConfiguredWorktreesRootPath('/dev/monu/monu-projects', '/tmp/gris')).toBe(
      '/tmp/gris'
    )
  })

  it('accepts the external sibling and rejects repository and symlink overlaps', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gris-location-'))
    cleanup.push(root)
    await makeRepo(root)
    const servicePath = join(root, 'service')
    await makeRepo(servicePath)
    const workspace: WorkspaceRoot = {
      id: 'workspace',
      path: root,
      name: basename(root),
      worktreesRootPath: recommendedWorktreesRootPath(root),
      rootRepoId: 'root',
      repos: [repo('root', basename(root), root, '.'), repo('service', 'service', servicePath, 'service')],
      tasks: [],
      detectedUnregistered: [],
      duplicateGroups: []
    }

    await expect(
      validateWorktreesRootPath(workspace, recommendedWorktreesRootPath(root))
    ).resolves.toMatchObject({
      rootPath: join(await realpath(dirname(root)), 'worktrees', basename(root)),
      location: 'external'
    })
    await expect(validateWorktreesRootPath(workspace, root)).rejects.toThrow(
      /cannot equal or contain the workspace root/i
    )
    await expect(
      validateWorktreesRootPath(workspace, join(servicePath, 'worktrees'))
    ).rejects.toThrow(/inside repository 'service'/i)

    const linkedService = join(root, 'linked-service')
    await symlink(servicePath, linkedService, 'dir')
    await expect(
      validateWorktreesRootPath(workspace, join(linkedService, 'worktrees'))
    ).rejects.toThrow(/inside repository 'service'/i)
  })

  it('rejects an external location that belongs to an unrelated Git repository', async () => {
    const workspacePath = await mkdtemp(join(tmpdir(), 'gris-workspace-'))
    const unrelatedRepo = await mkdtemp(join(tmpdir(), 'gris-unrelated-'))
    cleanup.push(workspacePath, unrelatedRepo)
    await makeRepo(workspacePath)
    await makeRepo(unrelatedRepo)
    const workspace: WorkspaceRoot = {
      id: 'workspace',
      path: workspacePath,
      name: basename(workspacePath),
      worktreesRootPath: recommendedWorktreesRootPath(workspacePath),
      rootRepoId: 'root',
      repos: [repo('root', basename(workspacePath), workspacePath, '.')],
      tasks: [],
      detectedUnregistered: [],
      duplicateGroups: []
    }

    await expect(
      validateWorktreesRootPath(workspace, join(unrelatedRepo, 'worktrees'))
    ).rejects.toThrow(/inside another Git repository/i)
  })
})
