// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { CleanupDialog } from '../../src/renderer/src/components/CleanupDialog'
import type { TaskRecord, WorkspaceRoot } from '../../src/shared/types'

it('shows planning failure and disables cleanup instead of remaining on the loading message', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const invoke = vi.fn().mockRejectedValue(new Error('git status failed'))
  Object.defineProperty(window, 'gris', { configurable: true, value: { invoke } })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () => {
      root.render(createElement(CleanupDialog, {
        workspace: { id: 'ws' } as WorkspaceRoot,
        task: { id: 'task', title: 'Task' } as TaskRecord,
        onClose: vi.fn()
      }))
    })
    expect(container.textContent).toContain('git status failed')
    expect(container.textContent).not.toContain('Checking worktree state…')
    const button = [...container.querySelectorAll('button')].find(b => b.textContent === 'Run cleanup')!
    expect(button.disabled).toBe(true)
    await act(async () => { button.click() })
    expect(invoke).toHaveBeenCalledTimes(1)
  } finally {
    await act(async () => { root.unmount() })
    container.remove()
    Reflect.deleteProperty(window, 'gris')
    vi.unstubAllGlobals()
  }
})
