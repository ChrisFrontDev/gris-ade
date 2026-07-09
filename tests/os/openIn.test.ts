import { describe, expect, it, vi } from 'vitest'
import { openInApp } from '../../src/main/os/openIn'

/** Hermetic: exec is injected — no real app ever launches. */
describe('openInApp', () => {
  it('launches via open -a with an argv array (no shell)', async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: '', stderr: '' })
    const result = await openInApp('/tmp/worktree', 'Visual Studio Code', exec)
    expect(result).toEqual({ ok: true })
    expect(exec).toHaveBeenCalledWith('open', ['-a', 'Visual Studio Code', '/tmp/worktree'])
  })

  it('trims the app name before launching', async () => {
    const exec = vi.fn().mockResolvedValue({ stdout: '', stderr: '' })
    await openInApp('/tmp/x', '  Cursor  ', exec)
    expect(exec).toHaveBeenCalledWith('open', ['-a', 'Cursor', '/tmp/x'])
  })

  it('classifies an unknown app into a friendly message', async () => {
    const exec = vi
      .fn()
      .mockRejectedValue(
        new Error("Command failed: open -a NopeApp /tmp/x\nUnable to find application named 'NopeApp'")
      )
    const result = await openInApp('/tmp/x', 'NopeApp', exec)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toContain("App 'NopeApp' not found")
  })

  it('passes other failures through as their last stderr line', async () => {
    const exec = vi
      .fn()
      .mockRejectedValue(new Error('Command failed: open -a Finder /gone\nThe file /gone does not exist.'))
    const result = await openInApp('/gone', 'Finder', exec)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).toBe('The file /gone does not exist.')
  })

  it('rejects empty and path-like app names without running anything', async () => {
    const exec = vi.fn()
    expect((await openInApp('/tmp/x', '   ', exec)).ok).toBe(false)
    expect((await openInApp('/tmp/x', '/usr/bin/evil', exec)).ok).toBe(false)
    expect(exec).not.toHaveBeenCalled()
  })
})
