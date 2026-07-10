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
