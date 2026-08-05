import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function source(file: string): string {
  return readFileSync(new URL(`../../src/renderer/src/${file}`, import.meta.url), 'utf8')
}

describe('Finish Task Center renderer flow', () => {
  it('is reachable from task surfaces and renders as a task-scoped tab', () => {
    const sidebar = source('components/Sidebar.tsx')
    const panel = source('components/TaskPanel.tsx')
    const menu = source('components/TaskActionsMenu.tsx')
    const app = source('App.tsx')
    const store = source('uiStore.ts')

    expect(menu).toContain('Finish task…')
    expect(sidebar).toContain('openFinishTaskTab(')
    expect(panel).toContain('Finish…')
    expect(store).toContain("kind: 'finish'")
    expect(app).toContain('<FinishTaskView')
  })

  it('keeps delivery and cleanup explicit', () => {
    const view = source('screens/FinishTaskView.tsx')

    expect(view).toContain("invoke('task:finishPlan'")
    expect(view).toContain("'task:verifyDelivery'")
    expect(view).toContain("'task:confirmDelivery'")
    expect(view).toContain('Confirm delivered')
    expect(view).toContain('Clean up delivered task…')
    expect(view).toContain('will not commit, stash, reset,')
    expect(view).toContain('PR handoff')
  })
})
