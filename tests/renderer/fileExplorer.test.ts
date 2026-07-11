import { describe, expect, it } from 'vitest'
import {
  creationParentPath,
  explorerClipboardShortcut,
  pathIsWithin,
  remapRenamedPath
} from '../../src/renderer/src/lib/fileExplorer'

describe('creationParentPath', () => {
  it('uses a selected directory as the creation target', () => {
    expect(creationParentPath({ path: '/ws/src', kind: 'dir' }, '/ws')).toBe('/ws/src')
  })

  it("uses a selected file's parent as the creation target", () => {
    expect(
      creationParentPath({ path: '/ws/src/App.tsx', kind: 'file', parentPath: '/ws/src' }, '/ws')
    ).toBe('/ws/src')
  })

  it('falls back to the visible root without a usable selection', () => {
    expect(creationParentPath(null, '/ws')).toBe('/ws')
    expect(creationParentPath({ path: '/ws/file', kind: 'file' }, '/ws')).toBe('/ws')
  })
})

describe('explorerClipboardShortcut', () => {
  const base = {
    key: '',
    metaKey: true,
    ctrlKey: false,
    editableTarget: false,
    hasSelection: true,
    hasClipboard: true
  }

  it('routes copy and paste only when their explorer state exists', () => {
    expect(explorerClipboardShortcut({ ...base, key: 'c' })).toBe('copy')
    expect(explorerClipboardShortcut({ ...base, key: 'V' })).toBe('paste')
    expect(explorerClipboardShortcut({ ...base, key: 'c', hasSelection: false })).toBeUndefined()
    expect(explorerClipboardShortcut({ ...base, key: 'v', hasClipboard: false })).toBeUndefined()
  })

  it('leaves text inputs and unmodified keys to their native behavior', () => {
    expect(explorerClipboardShortcut({ ...base, key: 'c', editableTarget: true })).toBeUndefined()
    expect(
      explorerClipboardShortcut({ ...base, key: 'c', metaKey: false, ctrlKey: false })
    ).toBeUndefined()
  })
})

describe('file-tree path mutations', () => {
  it('matches only the selected path and its descendants', () => {
    expect(pathIsWithin('/ws/src', '/ws/src')).toBe(true)
    expect(pathIsWithin('/ws/src/components/App.tsx', '/ws/src')).toBe(true)
    expect(pathIsWithin('/ws/src-old/App.tsx', '/ws/src')).toBe(false)
  })

  it('remaps a renamed folder without touching similarly-prefixed paths', () => {
    expect(remapRenamedPath('/ws/src/App.tsx', '/ws/src', '/ws/source')).toBe(
      '/ws/source/App.tsx'
    )
    expect(remapRenamedPath('/ws/src-old/App.tsx', '/ws/src', '/ws/source')).toBe(
      '/ws/src-old/App.tsx'
    )
  })
})
