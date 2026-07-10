import { describe, expect, it } from 'vitest'
import {
  createContextLayout,
  editorContextKey,
  switchContextLayout
} from '../../src/renderer/src/lib/contextLayout'

describe('context layouts', () => {
  it('keys primary and task layouts independently', () => {
    expect(editorContextKey('ws', undefined)).toBe('ws::primary')
    expect(editorContextKey('ws', 'task-a')).toBe('ws::task-a')
    expect(editorContextKey('other', 'task-a')).toBe('other::task-a')
  })

  it('starts new contexts with one pane and restores a previous split snapshot', () => {
    const taskA = createContextLayout('ws', 'task-a')
    const splitA = {
      ...taskA,
      grid: {
        id: 'split-a',
        kind: 'split' as const,
        direction: 'row' as const,
        children: [
          { id: 'main', kind: 'leaf' as const },
          { id: 'agent', kind: 'leaf' as const }
        ],
        sizes: [0.4, 0.6]
      },
      focusedGroup: 'agent',
      activeTabId: 'term:agent'
    }

    const taskB = switchContextLayout({}, splitA, 'ws', 'task-b')
    expect(taskB.active.grid).toEqual({ id: 'main', kind: 'leaf' })
    expect(taskB.active.activeTabId).toBe('overview')

    const restored = switchContextLayout(taskB.layouts, taskB.active, 'ws', 'task-a')
    expect(restored.active.grid).toEqual(splitA.grid)
    expect(restored.active.focusedGroup).toBe('agent')
    expect(restored.active.activeTabId).toBe('term:agent')
  })
})
