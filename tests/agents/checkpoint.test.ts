import { randomUUID } from 'node:crypto'
import { rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  agentCheckpointFileVersions,
  captureAgentCheckpoint,
  listAgentCheckpointDiffs,
  persistAgentCheckpoint
} from '../../src/main/agents/checkpoint'
import { replaceState } from '../../src/main/store'
import type { AgentSessionRecord, WorkspaceRoot } from '../../src/shared/types'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { git, makeMonuLikeWorkspace, type MonuLikeFixture } from '../fixtures/makeFixture'

describe('agent launch checkpoints', () => {
  let fixture: MonuLikeFixture
  let workspace: WorkspaceRoot
  let repoPath: string

  beforeAll(async () => {
    fixture = await makeMonuLikeWorkspace(['repo-a'])
    repoPath = join(fixture.root, 'repo-a')
    await writeFile(join(repoPath, 'rename-me.txt'), 'move without edits\n')
    await git(repoPath, 'add', 'rename-me.txt')
    await git(repoPath, 'commit', '-m', 'checkpoint fixture')
    workspace = {
      id: 'checkpoint-workspace',
      path: fixture.root,
      name: 'checkpoint',
      worktreesRootPath: join(fixture.root, 'worktrees'),
      repos: [repoRecord('repo-a', repoPath)],
      tasks: [],
      detectedUnregistered: [],
      duplicateGroups: []
    }
    replaceState({
      ...structuredClone(INITIAL_APP_STATE),
      workspaces: [workspace],
      activeWorkspaceId: workspace.id
    })
  })

  afterAll(async () => fixture.cleanup())

  it('subtracts pre-launch dirt and renders launch-time contents as the before version', async () => {
    await writeFile(join(repoPath, 'README.md'), '# dirty before launch\n')
    await writeFile(join(repoPath, 'preexisting.txt'), 'already here\n')
    const statusBefore = await git(repoPath, 'status', '--porcelain=v1')
    const headBefore = await git(repoPath, 'rev-parse', 'HEAD')

    const captured = await captureAgentCheckpoint([{ repoId: 'repo-a', dir: repoPath }])
    expect(captured).toBeDefined()
    expect(await git(repoPath, 'status', '--porcelain=v1')).toBe(statusBefore)
    expect(await git(repoPath, 'rev-parse', 'HEAD')).toBe(headBefore)

    const id = randomUUID()
    await persistAgentCheckpoint(id, captured!)
    const session: AgentSessionRecord = {
      id,
      workspaceId: workspace.id,
      scope: { kind: 'primary' },
      agent: 'codex',
      launchCheckpoint: captured!.checkpoint,
      status: 'running',
      startedAt: new Date().toISOString()
    }

    await writeFile(join(repoPath, 'README.md'), '# changed by agent\n')
    await rename(join(repoPath, 'rename-me.txt'), join(repoPath, 'renamed.txt'))
    await writeFile(join(repoPath, 'agent-new.ts'), 'export const agent = true\n')
    await git(repoPath, 'add', '-A')
    await git(repoPath, 'commit', '-m', 'agent work')

    const [review] = await listAgentCheckpointDiffs(session, workspace)
    const statuses = Object.fromEntries(review.files.map((file) => [file.path, file.status]))
    expect(statuses).toMatchObject({
      'README.md': 'modified',
      'agent-new.ts': 'added',
      'renamed.txt': 'renamed'
    })
    expect(statuses).not.toHaveProperty('preexisting.txt')
    expect(statuses).not.toHaveProperty('rename-me.txt')
    expect(review.files.find((file) => file.path === 'renamed.txt')).toMatchObject({
      additions: 0,
      deletions: 0
    })

    const versions = await agentCheckpointFileVersions(
      session,
      workspace,
      { workspaceId: workspace.id, repoId: 'repo-a' },
      'README.md'
    )
    expect(versions).toMatchObject({
      before: '# dirty before launch\n',
      after: '# changed by agent\n',
      binary: false
    })
  })
})

function repoRecord(id: string, path: string): WorkspaceRoot['repos'][number] {
  return {
    id,
    name: id,
    path,
    relPath: id,
    role: 'other',
    baseBranch: 'main',
    commandProfile: {
      cwdMode: 'repo-root',
      env: {},
      commands: {},
      initSubmodules: false,
      draft: false
    },
    registeredAt: '2026-08-05T00:00:00.000Z'
  }
}
