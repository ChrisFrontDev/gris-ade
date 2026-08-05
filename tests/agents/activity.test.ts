import { execFile } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startAgentActivityMonitor, __test } from '../../src/main/agents/activity'
import { ensureClaudeActivityPlugin, codexActivityArgs } from '../../src/main/agents/hooks'
import { ensureShims, shimDir } from '../../src/main/terminal/shim'
import type { AgentExecutionScope } from '../../src/main/agents/scope'

const execFileAsync = promisify(execFile)
const contexts: AgentExecutionScope[] = []

describe('agent activity bridge', () => {
  afterEach(async () => {
    await Promise.all(
      contexts.splice(0).map((context) => rm(shimDir(context), { recursive: true, force: true }))
    )
  })

  it('parses only validated lifecycle records', () => {
    expect(
      __test.parseActivityEvent('{"activity":"needs-input","at":"2026-07-11T12:00:00Z"}')
    ).toEqual({ activity: 'needs-input', at: '2026-07-11T12:00:00Z' })
    expect(__test.parseActivityEvent('{"activity":"guessing","at":"now"}')).toBeUndefined()
    expect(__test.parseActivityEvent('not json')).toBeUndefined()
  })

  it('delivers events written by the real generated hook shim', async () => {
    const taskId = `activity-${process.pid}-${Date.now()}`
    const context = { workspaceId: 'activity-workspace', scope: { kind: 'task', taskId } } as const
    contexts.push(context)
    await ensureShims(context)
    const received: Array<{ activity: string; at: string }> = []
    const monitor = await startAgentActivityMonitor((activity, at) => {
      received.push({ activity, at })
    })

    await execFileAsync(join(shimDir(context), 'gris-agent-status'), ['working'], {
      env: { ...process.env, ...monitor.env }
    })

    await vi.waitFor(() => expect(received).toHaveLength(1))
    expect(received[0].activity).toBe('working')
    monitor.dispose()
  })

  it('generates additive Claude and Codex lifecycle hook configuration', async () => {
    const plugin = await ensureClaudeActivityPlugin()
    const hooks = JSON.parse(await readFile(join(plugin, 'hooks', 'hooks.json'), 'utf8'))
    expect(Object.keys(hooks.hooks)).toEqual(
      expect.arrayContaining([
        'UserPromptSubmit',
        'PermissionRequest',
        'Notification',
        'Elicitation',
        'Stop'
      ])
    )
    expect(JSON.stringify(hooks)).toContain('gris-agent-status needs-input')
    expect(JSON.stringify(hooks)).toContain('gris-agent-status finished')

    const codex = codexActivityArgs()
    expect(codex).toContain('--dangerously-bypass-hook-trust')
    expect(codex.join(' ')).toContain('hooks.UserPromptSubmit')
    expect(codex.join(' ')).toContain('hooks.PermissionRequest')
    expect(codex.join(' ')).toContain('hooks.Stop')
  })
})
