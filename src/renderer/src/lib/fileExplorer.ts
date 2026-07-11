export interface ExplorerSelection {
  path: string
  kind: 'dir' | 'file'
  parentPath?: string
}

/** Toolbar creation follows the selected folder, or the selected file's parent. */
export function creationParentPath(
  selection: ExplorerSelection | null,
  fallbackRoot: string
): string {
  if (!selection) return fallbackRoot
  return selection.kind === 'dir' ? selection.path : (selection.parentPath ?? fallbackRoot)
}

export function pathIsWithin(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

/** Move a path with a renamed file/folder while preserving its descendant suffix. */
export function remapRenamedPath(path: string, oldPath: string, newPath: string): string {
  return pathIsWithin(path, oldPath) ? `${newPath}${path.slice(oldPath.length)}` : path
}

export function explorerClipboardShortcut(input: {
  key: string
  metaKey: boolean
  ctrlKey: boolean
  editableTarget: boolean
  hasSelection: boolean
  hasClipboard: boolean
}): 'copy' | 'paste' | undefined {
  if (input.editableTarget || (!input.metaKey && !input.ctrlKey)) return undefined
  const key = input.key.toLowerCase()
  if (key === 'c' && input.hasSelection) return 'copy'
  if (key === 'v' && input.hasClipboard) return 'paste'
  return undefined
}
