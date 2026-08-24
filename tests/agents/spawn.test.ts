import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceRoot } from '../../src/shared/types'
import type { CapturedAgentCheckpoint } from '../../src/main/agents/checkpoint'
import { INITIAL_APP_STATE } from '../../src/shared/types'
import { getState, replaceState } from '../../src/main/store'

// hermetic: no real PTY or shim files — capture what spawnAgent asked for
const createPty = vi.fn((_opts: unknown) => ({ id: `pty-${createPty.mock.calls.length}` }))
const captureAgentCheckpoint = vi.fn(
  async (_targets: unknown): Promise<CapturedAgentCheckpoint | undefined> => undefined
)
const persistAgentCheckpoint = vi.fn(async (_id: string, _checkpoint: unknown) => {})
const activityMonitorHarness = vi.hoisted(() => ({
  onActivity: undefined as
    | ((activity: 'working' | 'needs-input' | 'finished', at: string, providerSessionId?: string) => void)
    | undefined
}))
vi.mock('../../src/main/terminal/pty', () => ({
  createPty: (opts: unknown) => createPty(opts)
}))
vi.mock('../../src/main/terminal/shim', () => ({
  ensureShims: vi.fn(async () => {}),
  shimEnv: vi.fn(() => ({ PATH: '/shimmed' }))
}))
vi.mock('../../src/main/agents/activity', () => ({
  startAgentActivityMonitor: vi.fn(
    async (
      onActivity: (
        activity: 'working' | 'needs-input' | 'finished',
        at: string,
        providerSessionId?: string
      ) => void
    ) => {
      activityMonitorHarness.onActivity = onActivity
      return {
        env: { GRIS_ADE_AGENT_ACTIVITY_FILE: '/tmp/activity.jsonl' },
        dispose: vi.fn()
      }
    }
  )
}))
vi.mock('../../src/main/agents/hooks', () => ({
  ensureClaudeActivityPlugin: vi.fn(async () => '/gris/claude-plugin'),
  codexActivityArgs: vi.fn(() => ['--dangerously-bypass-hook-trust', '-c', 'hooks=gris'])
}))
vi.mock('../../src/main/agents/checkpoint', () => ({
  captureAgentCheckpoint: (targets: unknown) => captureAgentCheckpoint(targets),
  persistAgentCheckpoint: (id: string, checkpoint: unknown) =>
    persistAgentCheckpoint(id, checkpoint)
}))

import { spawnAgent } from '../../src/main/agents/spawn'

const TASK_SCOPE = { kind: 'task', taskId: 't1' } as const
const PRIMARY_SCOPE = { kind: 'primary' } as const

function makeWorkspace(): WorkspaceRoot {
  return {
    id: 'ws1',
    path: '/ws',
    name: 'ws',
    worktreesRootPath: '/ws/worktrees',
    repos: [
      {
        id: 'r1',
        name: 'svc-api',
        path: '/ws/svc-api',
        relPath: 'svc-api',
        role: 'backend',
        baseBranch: 'main',
        commandProfile: {
          commands: {},
          cwdMode: 'repo-root' as const,
          env: {},
          initSubmodules: false,
          draft: false
        },
        registeredAt: '2026-01-01T00:00:00.000Z'
      }
    ],
    tasks: [
      {
        id: 't1',
        slug: 'add-sso',
        title: 'Add SSO',
        repoScopes: { r1: 'in-scope' },
        worktrees: [
          {
            id: 'wt1',
            repoId: 'r1',
            path: '/ws/worktrees/add-sso/svc-api',
            branch: 'task/add-sso',
            baseRef: 'main',
            origin: 'created',
            setupState: 'ready'
          }
        ],
        effectiveRootPath: '/ws/worktrees/add-sso/root',
        createdAt: '2026-01-01T00:00:00.000Z',
        status: 'active'
      }
    ],
    detectedUnregistered: [],
    duplicateGroups: []
  }
}

describe('spawnAgent', () => {
  beforeEach(() => {
    replaceState(structuredClone(INITIAL_APP_STATE))
    createPty.mockClear()
    captureAgentCheckpoint.mockClear()
    persistAgentCheckpoint.mockClear()
    activityMonitorHarness.onActivity = undefined
  })

  it('spawns inside a repo worktree when repoId is given', async () => {
    const ws = makeWorkspace()
    const result = await spawnAgent(ws, TASK_SCOPE, 'r1', 'claude')
    expect(result.cwd).toBe('/ws/worktrees/add-sso/svc-api')
    expect(result.label).toBe('claude · svc-api')
    expect(createPty).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/ws/worktrees/add-sso/svc-api',
        shell: 'claude',
        // bypass by default (user choice); settings deny rules still apply
        args: [
          '--dangerously-skip-permissions',
          '--plugin-dir',
          '/gris/claude-plugin'
        ],
        env: {
          PATH: '/shimmed',
          GRIS_ADE_AGENT_ACTIVITY_FILE: '/tmp/activity.jsonl'
        }
      })
    )
    expect(getState().agentSessions[0]).toMatchObject({
      title: 'claude · svc-api',
      cwd: '/ws/worktrees/add-sso/svc-api',
      scope: TASK_SCOPE,
      repoId: 'r1',
      worktreeId: 'wt1',
      activity: 'needs-input',
      status: 'running'
    })
    expect(captureAgentCheckpoint).toHaveBeenLastCalledWith([
      {
        repoId: 'r1',
        worktreeId: 'wt1',
        dir: '/ws/worktrees/add-sso/svc-api'
      }
    ])

    const options = createPty.mock.calls[0][0] as {
      onInput: (id: string, data: string) => void
    }
    options.onInput(result.id, '\r')
    expect(getState().agentSessions[0].activity).toBe('working')
  })

  it('spawns at the task root when repoId is omitted', async () => {
    const ws = makeWorkspace()
    const result = await spawnAgent(ws, TASK_SCOPE, undefined, 'codex')
    expect(result.cwd).toBe('/ws/worktrees/add-sso/root')
    expect(result.label).toBe('codex · add-sso (root)')
    expect(createPty).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/ws/worktrees/add-sso/root',
        shell: 'codex',
        args: [
          '--dangerously-bypass-approvals-and-sandbox',
          '--dangerously-bypass-hook-trust',
          '-c',
          'hooks=gris'
        ]
      })
    )
    const session = getState().agentSessions[0]
    expect(session.repoId).toBeUndefined()
    expect(session.worktreeId).toBeUndefined()
    expect(session).toMatchObject({
      title: 'codex · add-sso (root)',
      cwd: '/ws/worktrees/add-sso/root',
      scope: TASK_SCOPE,
      agent: 'codex',
      activity: 'needs-input',
      status: 'running'
    })
    const providerSessionId = '22222222-2222-4222-8222-222222222222'
    activityMonitorHarness.onActivity?.(
      'working',
      '9999-08-23T12:00:00.000Z',
      providerSessionId
    )
    expect(getState().agentSessions[0]).toMatchObject({ providerSessionId, activity: 'working' })
    expect(captureAgentCheckpoint).toHaveBeenLastCalledWith([
      {
        repoId: 'r1',
        worktreeId: 'wt1',
        dir: '/ws/worktrees/add-sso/svc-api'
      }
    ])
  })

  it('spawns Kimi in autonomous mode through the same scoped PTY path', async () => {
    const ws = makeWorkspace()
    const result = await spawnAgent(ws, TASK_SCOPE, 'r1', 'kimi')

    expect(result).toMatchObject({
      cwd: '/ws/worktrees/add-sso/svc-api',
      label: 'kimi · svc-api'
    })
    expect(createPty).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cwd: '/ws/worktrees/add-sso/svc-api',
        shell: 'kimi',
        args: ['--auto'],
        env: {
          PATH: '/shimmed',
          GRIS_ADE_AGENT_ACTIVITY_FILE: '/tmp/activity.jsonl'
        }
      })
    )
    expect(getState().agentSessions.at(-1)).toMatchObject({
      agent: 'kimi',
      scope: TASK_SCOPE,
      activity: 'needs-input',
      status: 'running'
    })
  })

  it('resumes provider-native conversations with safe provider-specific arguments', async () => {
    const ws = makeWorkspace()
    const claudeId = '11111111-1111-4111-8111-111111111111'
    const codexId = '22222222-2222-4222-8222-222222222222'
    const kimiId = '33333333-3333-4333-8333-333333333333'

    await spawnAgent(ws, TASK_SCOPE, 'r1', 'claude', claudeId)
    expect(createPty).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [
          '--dangerously-skip-permissions',
          '--plugin-dir',
          '/gris/claude-plugin',
          '--resume',
          claudeId
        ]
      })
    )
    expect(getState().agentSessions.at(-1)?.providerSessionId).toBe(claudeId)

    await spawnAgent(ws, TASK_SCOPE, 'r1', 'codex', codexId)
    expect(createPty).toHaveBeenLastCalledWith(
      expect.objectContaining({
        args: [
          '--dangerously-bypass-approvals-and-sandbox',
          '--dangerously-bypass-hook-trust',
          '-c',
          'hooks=gris',
          'resume',
          codexId
        ]
      })
    )
    expect(getState().agentSessions.at(-1)?.providerSessionId).toBe(codexId)

    await spawnAgent(ws, TASK_SCOPE, 'r1', 'kimi', kimiId)
    expect(createPty).toHaveBeenLastCalledWith(
      expect.objectContaining({ args: ['--auto', '--session', kimiId] })
    )
    expect(getState().agentSessions.at(-1)?.providerSessionId).toBe(kimiId)
  })

  it('refuses unsafe provider session ids before creating a PTY', async () => {
    await expect(
      spawnAgent(makeWorkspace(), TASK_SCOPE, 'r1', 'codex', '../another-session')
    ).rejects.toThrow(/invalid provider session id/i)
    expect(createPty).not.toHaveBeenCalled()
  })

  it('refuses agent names outside the managed catalog before privileged work', async () => {
    await expect(
      spawnAgent(makeWorkspace(), TASK_SCOPE, 'r1', 'shell' as never)
    ).rejects.toThrow(/unsupported agent/i)
    expect(captureAgentCheckpoint).not.toHaveBeenCalled()
    expect(createPty).not.toHaveBeenCalled()
  })

  it('refuses a root spawn while no worktree is ready', async () => {
    const ws = makeWorkspace()
    ws.tasks[0].worktrees[0].setupState = 'pending'
    await expect(spawnAgent(ws, TASK_SCOPE, undefined, 'claude')).rejects.toThrow(/no ready worktree/i)
    expect(createPty).not.toHaveBeenCalled()
  })

  it('refuses a repo spawn when that repo has no ready worktree', async () => {
    const ws = makeWorkspace()
    await expect(spawnAgent(ws, TASK_SCOPE, 'other-repo', 'claude')).rejects.toThrow(
      /unknown repository/i
    )
  })

  it('rejects an unknown task', async () => {
    await expect(spawnAgent(makeWorkspace(), { kind: 'task', taskId: 'nope' }, undefined, 'claude')).rejects.toThrow(
      /unknown task/i
    )
  })

  it('spawns managed agents in Primary at a registered repo or workspace root', async () => {
    const workspace = makeWorkspace()
    const repoResult = await spawnAgent(workspace, PRIMARY_SCOPE, 'r1', 'claude')
    expect(repoResult).toMatchObject({
      cwd: '/ws/svc-api',
      label: 'claude · Primary · svc-api'
    })
    expect(getState().agentSessions.at(-1)).toMatchObject({
      workspaceId: 'ws1',
      scope: PRIMARY_SCOPE,
      repoId: 'r1',
      cwd: '/ws/svc-api'
    })
    expect(captureAgentCheckpoint).toHaveBeenLastCalledWith([
      { repoId: 'r1', worktreeId: undefined, dir: '/ws/svc-api' }
    ])

    const rootResult = await spawnAgent(workspace, PRIMARY_SCOPE, undefined, 'codex')
    expect(rootResult).toMatchObject({ cwd: '/ws', label: 'codex · Primary (root)' })
    expect(getState().agentSessions.at(-1)).toMatchObject({
      scope: PRIMARY_SCOPE,
      cwd: '/ws',
      repoId: undefined,
      worktreeId: undefined
    })
    expect(captureAgentCheckpoint).toHaveBeenLastCalledWith([
      { repoId: 'r1', dir: '/ws/svc-api' }
    ])
  })

  it('refuses an unregistered repository in Primary', async () => {
    await expect(
      spawnAgent(makeWorkspace(), PRIMARY_SCOPE, 'not-registered', 'claude')
    ).rejects.toThrow(/unknown repository/i)
  })

  it('captures before PTY creation and stores the checkpoint on the session', async () => {
    const checkpoint = {
      checkpoint: {
        version: 1 as const,
        capturedAt: '2026-08-05T12:00:00.000Z',
        repos: [{ repoId: 'r1', head: 'abc123', files: [] }]
      },
      snapshots: []
    }
    captureAgentCheckpoint.mockResolvedValueOnce(checkpoint)

    await spawnAgent(makeWorkspace(), PRIMARY_SCOPE, 'r1', 'codex')

    expect(captureAgentCheckpoint.mock.invocationCallOrder[0]).toBeLessThan(
      createPty.mock.invocationCallOrder[0]
    )
    expect(persistAgentCheckpoint).toHaveBeenCalledWith('pty-1', checkpoint)
    expect(getState().agentSessions.at(-1)?.launchCheckpoint).toEqual(checkpoint.checkpoint)
  })
})
