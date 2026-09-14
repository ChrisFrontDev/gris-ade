// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorTab } from '../../src/renderer/src/components/EditorTab'
import { setEditorDirty } from '../../src/renderer/src/uiStore'

vi.mock('../../src/renderer/src/uiStore', () => ({ setEditorDirty: vi.fn() }))
vi.mock('../../src/renderer/src/components/MarkdownView', () => ({
  MarkdownView: ({ source }: { source: string }) => createElement('pre', null, source)
}))
// Model the editor's mount-only initial value and content-change contract.
// React still performs the real unmount/remount when switching modes.
vi.mock('../../src/renderer/src/components/MonacoEditor', () => ({
  default: ({ initialValue, onChange }: {
    initialValue: string
    onChange: (value: string) => void
  }) => createElement('textarea', {
    defaultValue: initialValue,
    onInput: (event: React.FormEvent<HTMLTextAreaElement>) => onChange(event.currentTarget.value)
  })
}))

let container: HTMLDivElement
let root: Root
const invoke = vi.fn()
const path = '/workspace/notes.md'

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.defineProperty(window, 'gris', { configurable: true, value: { invoke } })
  invoke.mockImplementation(async (channel: string) => {
    if (channel === 'fs:read') return { content: '# Original', binary: false }
    return undefined
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => { root.render(createElement(EditorTab, { path })) })
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  Reflect.deleteProperty(window, 'gris')
  vi.unstubAllGlobals()
})

async function click(label: string): Promise<void> {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent === label)
  expect(button).toBeDefined()
  await act(async () => { button!.click() })
}

function editor(): HTMLTextAreaElement {
  const input = container.querySelector('textarea')
  expect(input).not.toBeNull()
  return input!
}

async function edit(value: string): Promise<void> {
  await act(async () => {
    editor().value = value
    editor().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it.each(['# Edited', ''])('preserves the buffer %j across preview, further edits, and save', async value => {
  await click('code')
  await edit(value)
  expect(setEditorDirty).toHaveBeenLastCalledWith(path, true)
  await click('view')
  expect(container.querySelector('pre')?.textContent).toBe(value)
  await click('code')
  expect(editor().value).toBe(value)
  await edit(`${editor().value}\nMore text`)
  await click('save')
  expect(invoke).toHaveBeenLastCalledWith('fs:write', { path, content: `${value}\nMore text` })
  expect(setEditorDirty).toHaveBeenLastCalledWith(path, false)
  await click('view')
  await click('code')
  expect(editor().value).toBe(`${value}\nMore text`)
  expect(invoke.mock.calls.filter(([channel]) => channel === 'fs:read')).toHaveLength(1)
})

it('retains unsaved text and dirty state after a failed save and another preview cycle', async () => {
  await click('code')
  await edit('# Keep this draft')
  invoke.mockRejectedValueOnce(new Error('Write failed'))
  await click('save')
  expect(container.textContent).toContain('Write failed')
  await click('view')
  await click('code')
  expect(editor().value).toBe('# Keep this draft')
  expect(setEditorDirty).toHaveBeenLastCalledWith(path, true)
})
