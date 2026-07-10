import { describe, expect, it } from 'vitest'
import {
  insertGridSibling,
  type GridNode
} from '../../src/renderer/src/lib/gridModel'

describe('insertGridSibling', () => {
  it('creates left/right and top/bottom splits in the requested order', () => {
    const leaf: GridNode = { id: 'main', kind: 'leaf' }
    const right = insertGridSibling(
      leaf,
      'main',
      { id: 'right', kind: 'leaf' },
      'row',
      'after',
      'split-row'
    )
    const top = insertGridSibling(
      leaf,
      'main',
      { id: 'top', kind: 'leaf' },
      'column',
      'before',
      'split-column'
    )

    expect(right).toMatchObject({
      id: 'split-row',
      kind: 'split',
      direction: 'row',
      children: [{ id: 'main' }, { id: 'right' }]
    })
    expect(top).toMatchObject({
      id: 'split-column',
      kind: 'split',
      direction: 'column',
      children: [{ id: 'top' }, { id: 'main' }]
    })
  })

  it('extends a same-direction parent and divides only the target pane size', () => {
    const grid: GridNode = {
      id: 'row',
      kind: 'split',
      direction: 'row',
      children: [
        { id: 'left', kind: 'leaf' },
        { id: 'right', kind: 'leaf' }
      ],
      sizes: [0.6, 0.4]
    }
    const result = insertGridSibling(
      grid,
      'left',
      { id: 'new-left', kind: 'leaf' },
      'row',
      'before',
      'unused'
    )

    expect(result).toMatchObject({
      children: [{ id: 'new-left' }, { id: 'left' }, { id: 'right' }],
      sizes: [0.3, 0.3, 0.4]
    })
  })
})
