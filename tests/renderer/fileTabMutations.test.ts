import { describe, expect, it } from 'vitest'
import {
  closeEditorTabsForPath,
  clearFileClipboardForPath,
  editorTabsForPath,
  getUiSnapshot,
  openFileTab,
  remapFileClipboard,
  renameEditorPaths,
  setEditorDirty,
  setFileClipboard,
  syncContext
} from '../../src/renderer/src/uiStore'

describe('file-tab path mutations', () => {
  it('remaps open descendant editors, preserves dirty state, and avoids duplicate reopens', () => {
    const workspaceId = 'file-tab-mutation-ws'
    syncContext(workspaceId, 'task')
    openFileTab(workspaceId, '/ws/src/App.tsx', undefined, 'task')
    openFileTab(workspaceId, '/ws/src/components/Button.tsx', undefined, 'task')
    openFileTab(workspaceId, '/ws/src-old/Other.tsx', undefined, 'task')
    setEditorDirty('/ws/src/App.tsx', true)
    setFileClipboard({
      sourceWorkspaceId: workspaceId,
      path: '/ws/src/components/Button.tsx',
      name: 'Button.tsx',
      kind: 'file'
    })

    renameEditorPaths(workspaceId, '/ws/src', '/ws/source')
    remapFileClipboard(workspaceId, '/ws/src', '/ws/source')
    const moved = editorTabsForPath(workspaceId, '/ws/source')
    expect(moved.map((tab) => (tab.kind === 'editor' ? tab.path : ''))).toEqual([
      '/ws/source/App.tsx',
      '/ws/source/components/Button.tsx'
    ])
    expect(moved.find((tab) => tab.kind === 'editor' && tab.path.endsWith('/App.tsx'))).toMatchObject({
      dirty: true
    })
    expect(editorTabsForPath(workspaceId, '/ws/src-old')).toHaveLength(1)
    expect(getUiSnapshot().fileClipboard).toMatchObject({
      path: '/ws/source/components/Button.tsx',
      name: 'Button.tsx'
    })

    const before = getUiSnapshot().tabs.length
    openFileTab(workspaceId, '/ws/source/App.tsx', undefined, 'task')
    expect(getUiSnapshot().tabs).toHaveLength(before)

    closeEditorTabsForPath(workspaceId, '/ws/source')
    clearFileClipboardForPath(workspaceId, '/ws/source')
    expect(editorTabsForPath(workspaceId, '/ws/source')).toHaveLength(0)
    expect(editorTabsForPath(workspaceId, '/ws/src-old')).toHaveLength(1)
    expect(getUiSnapshot().fileClipboard).toBeUndefined()
  })
})
