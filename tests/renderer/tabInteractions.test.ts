import { describe, expect, it } from 'vitest'
import {
  isAgentTab,
  paneDropRegion,
  tabIdsForCloseAction
} from '../../src/renderer/src/lib/tabInteractions'
import type { Tab } from '../../src/renderer/src/uiStore'

const overview: Tab = { id: 'overview', kind: 'overview', label: 'overview' }
const saved: Tab = {
  id: 'saved',
  kind: 'editor',
  label: 'saved.ts',
  path: '/saved.ts',
  workspaceId: 'ws'
}
const dirty: Tab = { ...saved, id: 'dirty', label: 'dirty.ts', path: '/dirty.ts', dirty: true }
const terminal: Tab = {
  id: 'terminal',
  kind: 'terminal',
  label: 'terminal',
  ptyId: 'pty-terminal',
  cwd: '/ws',
  workspaceId: 'ws'
}
const agent: Tab = {
  ...terminal,
  id: 'agent',
  ptyId: 'pty-agent',
  label: 'claude',
  agent: 'claude'
}
const kimiAgent: Tab = {
  ...terminal,
  id: 'kimi-agent',
  ptyId: 'pty-kimi',
  label: 'kimi',
  agent: 'kimi'
}

describe('tab context close actions', () => {
  const tabs = [overview, saved, dirty, terminal, agent]

  it('preserves unsaved editors during every bulk action', () => {
    expect(tabIdsForCloseAction(tabs, 'saved', 'close-others')).toEqual([
      'terminal',
      'agent'
    ])
    expect(tabIdsForCloseAction(tabs, 'saved', 'close-right')).toEqual(['terminal', 'agent'])
    expect(tabIdsForCloseAction(tabs, 'saved', 'close-all')).toEqual([
      'saved',
      'terminal',
      'agent'
    ])
  })

  it('distinguishes saved editors and agent terminals', () => {
    expect(tabIdsForCloseAction(tabs, 'saved', 'close-saved')).toEqual(['saved'])
    expect(tabIdsForCloseAction(tabs, 'saved', 'close-except-agents')).toEqual([
      'saved',
      'terminal'
    ])
    expect(isAgentTab(agent)).toBe(true)
    expect(isAgentTab(kimiAgent)).toBe(true)
    expect(isAgentTab(terminal)).toBe(false)
  })

  it('allows one dirty target to reach the explicit confirmation UI', () => {
    expect(tabIdsForCloseAction(tabs, 'dirty', 'close')).toEqual(['dirty'])
    expect(tabIdsForCloseAction(tabs, 'overview', 'close')).toEqual([])
  })
})

describe('paneDropRegion', () => {
  const rect = { left: 100, top: 100, width: 400, height: 300 }

  it('maps the four edges to split directions', () => {
    expect(paneDropRegion(rect, 105, 250)).toBe('left')
    expect(paneDropRegion(rect, 495, 250)).toBe('right')
    expect(paneDropRegion(rect, 300, 105)).toBe('top')
    expect(paneDropRegion(rect, 300, 395)).toBe('bottom')
  })

  it('uses the center to move into an existing pane and resolves corners by proximity', () => {
    expect(paneDropRegion(rect, 300, 250)).toBe('center')
    expect(paneDropRegion(rect, 110, 120)).toBe('left')
  })
})
