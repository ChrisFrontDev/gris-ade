import { describe, expect, it } from 'vitest'
import {
  isCloseTabShortcut,
  isToggleContextShortcut,
  type KeyboardShortcutInput
} from '../../src/shared/shortcuts'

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

describe('isToggleContextShortcut', () => {
  const toggle = { ...base, key: 'p', shift: true }

  it('accepts exact Cmd/Ctrl+Shift+P', () => {
    expect(isToggleContextShortcut(toggle)).toBe(true)
    expect(isToggleContextShortcut({ ...toggle, meta: false, control: true, key: 'P' })).toBe(true)
  })

  it('rejects repeats, key-up, Alt, missing Shift, and other keys', () => {
    expect(isToggleContextShortcut({ ...toggle, type: 'keyUp' })).toBe(false)
    expect(isToggleContextShortcut({ ...toggle, isAutoRepeat: true })).toBe(false)
    expect(isToggleContextShortcut({ ...toggle, alt: true })).toBe(false)
    expect(isToggleContextShortcut({ ...toggle, shift: false })).toBe(false)
    expect(isToggleContextShortcut({ ...toggle, key: 'k' })).toBe(false)
  })
})
