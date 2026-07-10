/** Recursive editor grid shared by the UI store and pure layout tests. */
export type GridNode =
  | { id: string; kind: 'leaf' }
  | {
      id: string
      kind: 'split'
      direction: 'row' | 'column'
      children: GridNode[]
      sizes: number[]
    }

/** Replace a leaf with a split, or extend its same-direction parent. */
export function insertGridSibling(
  node: GridNode,
  targetLeaf: string,
  newLeaf: GridNode,
  direction: 'row' | 'column',
  placement: 'before' | 'after',
  splitId: string
): GridNode {
  if (node.kind === 'leaf') {
    if (node.id !== targetLeaf) return node
    const children = placement === 'before' ? [newLeaf, node] : [node, newLeaf]
    return { id: splitId, kind: 'split', direction, children, sizes: [0.5, 0.5] }
  }

  const index = node.children.findIndex(
    (child) => child.kind === 'leaf' && child.id === targetLeaf
  )
  if (index >= 0 && node.direction === direction) {
    const children = [...node.children]
    const sizes = [...node.sizes]
    const half = sizes[index] / 2
    sizes[index] = half
    const at = placement === 'before' ? index : index + 1
    children.splice(at, 0, newLeaf)
    sizes.splice(at, 0, half)
    return { ...node, children, sizes }
  }

  return {
    ...node,
    children: node.children.map((child) =>
      insertGridSibling(child, targetLeaf, newLeaf, direction, placement, splitId)
    )
  }
}
