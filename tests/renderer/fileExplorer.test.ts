import { describe, expect, it } from 'vitest'
import { creationParentPath } from '../../src/renderer/src/lib/fileExplorer'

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
