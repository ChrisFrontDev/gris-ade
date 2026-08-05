export interface KeyboardShortcutInput {
  type: string
  key: string
  meta: boolean
  control: boolean
  shift: boolean
  alt: boolean
  isAutoRepeat?: boolean
}

/** Exact Cmd/Ctrl+W only; modified variants keep their native meaning. */
export function isCloseTabShortcut(input: KeyboardShortcutInput): boolean {
  return (
    input.type === 'keyDown' &&
    !input.isAutoRepeat &&
    (input.meta || input.control) &&
    !input.shift &&
    !input.alt &&
    input.key.toLowerCase() === 'w'
  )
}

/** Exact Cmd/Ctrl+Shift+P toggles Primary / last task context. */
export function isToggleContextShortcut(input: KeyboardShortcutInput): boolean {
  return (
    input.type === 'keyDown' &&
    !input.isAutoRepeat &&
    (input.meta || input.control) &&
    input.shift &&
    !input.alt &&
    input.key.toLowerCase() === 'p'
  )
}
