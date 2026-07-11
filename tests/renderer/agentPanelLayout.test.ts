import { describe, expect, it } from 'vitest'
import {
  getUiSnapshot,
  setPanelWidth,
  setRightPanel
} from '../../src/renderer/src/uiStore'

describe('agent panel layout', () => {
  it('opens at a readable width but still allows a later manual resize', () => {
    setPanelWidth('right', 220)
    setRightPanel('agents')
    expect(getUiSnapshot().layout.rightWidth).toBe(320)

    setPanelWidth('right', 250)
    expect(getUiSnapshot().layout.rightWidth).toBe(250)
  })
})
