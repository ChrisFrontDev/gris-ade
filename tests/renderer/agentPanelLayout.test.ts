import { readFileSync } from 'node:fs'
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

  it('keeps panel navigation in the fixed header instead of a floating control', () => {
    const source = readFileSync(
      new URL('../../src/renderer/src/components/AgentPanel.tsx', import.meta.url),
      'utf8'
    )
    const headerSwitch = source.indexOf('<PanelSwitch />')
    const contextualToolbar = source.indexOf('data-panel-toolbar="agents"')
    const scrollContainer = source.indexOf('className="min-h-0 flex-1 overflow-y-auto"')

    expect(headerSwitch).toBeGreaterThan(0)
    expect(contextualToolbar).toBeGreaterThan(headerSwitch)
    expect(contextualToolbar).toBeLessThan(scrollContainer)
    expect(headerSwitch).toBeLessThan(scrollContainer)
    expect(source).not.toContain('Panel navigation')
    expect(source).not.toContain('absolute bottom-3 right-3')
  })

  it('places file creation and refresh controls below the file-panel title row', () => {
    const source = readFileSync(
      new URL('../../src/renderer/src/components/FilePanel.tsx', import.meta.url),
      'utf8'
    )
    const headerSwitch = source.indexOf('<PanelSwitch />')
    const contextualToolbar = source.indexOf('data-panel-toolbar="files"')
    const filterField = source.indexOf('placeholder="Find files"')

    expect(contextualToolbar).toBeGreaterThan(headerSwitch)
    expect(contextualToolbar).toBeLessThan(filterField)
  })
})
