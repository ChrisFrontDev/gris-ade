import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function rendererSource(file: string): string {
  return readFileSync(new URL(`../../src/renderer/src/${file}`, import.meta.url), 'utf8')
}

describe('first-class Primary renderer surfaces', () => {
  it('offers managed agents from the Primary sidebar, launcher, and Agents panel', () => {
    const sidebar = rendererSource('components/Sidebar.tsx')
    const launcher = rendererSource('components/CommandMenu.tsx')
    const panel = rendererSource('components/AgentPanel.tsx')
    const sessionMenu = rendererSource('components/AgentSessionMenu.tsx')
    const moveDialog = rendererSource('components/MoveAgentToWorktreeDialog.tsx')

    expect(sidebar).toContain("onSpawnAgent({ kind: 'primary' }")
    expect(launcher).toContain("{ kind: 'primary' } as const")
    expect(launcher).toContain('Primary · workspace root')
    expect(panel).toContain(": { kind: 'primary' }")
    expect(sidebar).toContain('AGENT_CLIS.map')
    expect(launcher).toContain('AGENT_CLIS.map')
    expect(panel).toContain('AGENT_CLIS.map')
    expect(panel).toContain('Launch Claude, Codex, or Kimi here')
    expect(panel).toContain('openAgentReviewTab(')
    expect(panel).toContain('canResume ?')
    expect(sessionMenu).toContain('Resume conversation')
    expect(sessionMenu).toContain('Resume this agent conversation in ${resumeLabel}')
    expect(sessionMenu).toContain('Review this agent’s changes')
    expect(sessionMenu).toContain('Move to worktree…')
    expect(panel).toContain("sessionScope.kind === 'primary'")
    expect(moveDialog).toContain("invoke('agent:moveToWorktreePlan'")
    expect(moveDialog).toContain('It will not commit, stash, reset, push, or delete anything.')
    expect(panel).not.toContain('Launch Claude, Codex, or Kimi from a task worktree.')
  })

  it('makes the live-checkout state and Primary review visible without a launch gate', () => {
    const sidebar = rendererSource('components/Sidebar.tsx')
    const status = rendererSource('components/StatusBar.tsx')
    const launcher = rendererSource('components/CommandMenu.tsx')
    const panel = rendererSource('components/AgentPanel.tsx')

    expect(sidebar).toContain("openReviewTab(workspace.id, undefined, 'review · Primary')")
    expect(status).toContain('PRIMARY · LIVE CHECKOUT')
    expect(launcher).not.toContain('confirm(')
    expect(panel).not.toContain('confirm(')
  })

  it('exposes startup context settings and the Primary / last-task shortcut', () => {
    const app = rendererSource('App.tsx')
    const workspace = rendererSource('screens/WorkspaceView.tsx')
    const status = rendererSource('components/StatusBar.tsx')

    expect(workspace).toContain("value={workspace.startupContext ?? 'last'}")
    expect(workspace).toContain("invoke('workspace:setStartupContext'")
    expect(workspace).toContain('Last context')
    expect(workspace).toContain('Primary')
    expect(app).toContain("invoke('task:togglePrimaryLast'")
    expect(status).toContain('⌘⇧P')
  })

  it('lets users change only the location used by future task worktrees', () => {
    const workspace = rendererSource('screens/WorkspaceView.tsx')

    expect(workspace).toContain('workspace.worktreesRootPath')
    expect(workspace).toContain("invoke('workspace:chooseWorktreesRoot'")
    expect(workspace).toContain("invoke('workspace:useRecommendedWorktreesRoot'")
    expect(workspace).toContain('Used by new tasks only')
    expect(workspace).toContain('Existing worktrees stay at their recorded locations')
    expect(workspace).toContain('outside original project')
  })
})
