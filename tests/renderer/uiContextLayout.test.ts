import { describe, expect, it } from 'vitest'
import {
  getUiSnapshot,
  gridLeaves,
  openBrowserTab,
  openTerminalTab,
  openTranscriptTab,
  splitGroup,
  syncContext
} from '../../src/renderer/src/uiStore'
import { editorContextKey } from '../../src/renderer/src/lib/contextLayout'

describe('uiStore context layout isolation', () => {
  it('keeps task and primary split trees independent and restores each one', () => {
    syncContext('ws', 'task-a')
    openBrowserTab('ws', 'https://a.example', 'task-a')
    splitGroup('main', 'row')
    const taskAGrid = getUiSnapshot().grid
    expect(gridLeaves(taskAGrid)).toHaveLength(2)

    syncContext('ws', 'task-b')
    expect(getUiSnapshot().grid).toEqual({ id: 'main', kind: 'leaf' })
    openBrowserTab('ws', 'https://b.example', 'task-b')
    splitGroup('main', 'column')
    const taskBGrid = getUiSnapshot().grid
    expect(taskBGrid).not.toEqual(taskAGrid)

    syncContext('ws')
    expect(getUiSnapshot().grid).toEqual({ id: 'main', kind: 'leaf' })

    syncContext('other-ws', 'task-a')
    expect(getUiSnapshot().grid).toEqual({ id: 'main', kind: 'leaf' })

    syncContext('ws', 'task-a')
    expect(getUiSnapshot().grid).toEqual(taskAGrid)
    syncContext('ws', 'task-b')
    expect(getUiSnapshot().grid).toEqual(taskBGrid)
  })

  it('routes an explicitly scoped async tab open into its destination layout', () => {
    syncContext('ws', 'task-a')
    const taskAKey = editorContextKey('ws', 'task-a')
    const taskBKey = editorContextKey('ws', 'task-b')
    const expectedGroup = getUiSnapshot().contextLayouts[taskBKey].focusedGroup

    openTerminalTab(
      'ws',
      { id: 'agent-b', label: 'codex', cwd: '/worktrees/b', agent: 'codex' },
      'task-b'
    )

    const snapshot = getUiSnapshot()
    expect(snapshot.contextKey).toBe(taskAKey)
    expect(snapshot.activeTabId).not.toBe('term:agent-b')
    expect(snapshot.contextLayouts[taskBKey].activeTabId).toBe('term:agent-b')
    expect(snapshot.contextLayouts[taskBKey].groupOf['term:agent-b']).toBe(expectedGroup)
  })

  it('honors every explicit conversation or terminal replay request for an existing tab', () => {
    syncContext('ws', 'task-a')
    openTranscriptTab('ws', 'agent-transcript', 'Agent result', 'task-a', 'conversation')

    let transcript = getUiSnapshot().tabs.find(
      (tab) => tab.id === 'transcript:agent-transcript'
    )
    expect(transcript).toMatchObject({
      kind: 'transcript',
      initialMode: 'conversation',
      modeRequestId: 0
    })

    openTranscriptTab('ws', 'agent-transcript', 'Agent result', 'task-a', 'terminal')
    transcript = getUiSnapshot().tabs.find((tab) => tab.id === 'transcript:agent-transcript')
    expect(transcript).toMatchObject({
      kind: 'transcript',
      initialMode: 'terminal',
      modeRequestId: 1
    })

    openTranscriptTab('ws', 'agent-transcript', 'Agent result', 'task-a', 'conversation')
    transcript = getUiSnapshot().tabs.find((tab) => tab.id === 'transcript:agent-transcript')
    expect(transcript).toMatchObject({
      kind: 'transcript',
      initialMode: 'conversation',
      modeRequestId: 2
    })
    expect(getUiSnapshot().activeTabId).toBe('transcript:agent-transcript')
  })
})
