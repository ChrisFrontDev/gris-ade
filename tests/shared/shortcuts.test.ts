import { describe, expect, it } from 'vitest'
import { isCloseTabShortcut, type KeyboardShortcutInput } from '../../src/shared/shortcuts'

const base: KeyboardShortcutInput = {
  type: 'keyDown',
  key: 'w',
  meta: true,
  control: false,
  shift: false,
  alt: false
}

describe('isCloseTabShortcut', () => {
  it('accepts Cmd+W and Ctrl+W', () => {
    expect(isCloseTabShortcut(base)).toBe(true)
    expect(isCloseTabShortcut({ ...base, meta: false, control: true, key: 'W' })).toBe(true)
  })

  it('rejects key-up, repeats, and modified W shortcuts', () => {
    expect(isCloseTabShortcut({ ...base, type: 'keyUp' })).toBe(false)
    expect(isCloseTabShortcut({ ...base, isAutoRepeat: true })).toBe(false)
    expect(isCloseTabShortcut({ ...base, shift: true })).toBe(false)
    expect(isCloseTabShortcut({ ...base, alt: true })).toBe(false)
    expect(isCloseTabShortcut({ ...base, key: 'q' })).toBe(false)
  })
})
