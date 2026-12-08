// What the studio has selected: whole paths or single shapes of them, several at
// once (lib/path/shapeSelection.ts), plus the nodes of the one path being edited.

import { useCallback, useRef, useState } from 'react'
import { NO_SELECTION, pickItem, pickShape, primaryPath, type ShapeSelection } from '../../../lib/path/shapeSelection'

export function useSelection() {
  const [selection, setSelectionState] = useState<ShapeSelection>(NO_SELECTION)
  const [selectedNodes, setSelectedNodes] = useState<ReadonlySet<string>>(() => new Set())
  // Mirror of the selection so the handlers stay referentially stable.
  const selectionRef = useRef<ShapeSelection>(NO_SELECTION)

  /** Node editing works on ONE path: its nodes go when that path stops being the only one. */
  const setSelection = useCallback((next: ShapeSelection) => {
    if (primaryPath(next) !== primaryPath(selectionRef.current)) setSelectedNodes(new Set())
    selectionRef.current = next
    setSelectionState(next)
  }, [])

  /**
   * Select a whole path, or nothing (null). Selecting the path that is already the
   * only one keeps what is picked of it: node editing (a marquee, a double-click)
   * calls this on the path it works on, and must not turn a picked shape into its
   * whole colour.
   */
  const handleSelectPath = useCallback(
    (id: string | null) => {
      if (id !== null && primaryPath(selectionRef.current) === id) return
      setSelection(pickItem(selectionRef.current, id))
    },
    [setSelection],
  )

  /** A row in the paths list: the whole path; a second plain click clears it, additive toggles it. */
  const handlePickItem = useCallback(
    (id: string, additive: boolean) => {
      const cur = selectionRef.current
      if (!additive && cur.size === 1 && cur.get(id) === 'all') setSelection(NO_SELECTION)
      else setSelection(pickItem(cur, id, additive))
    },
    [setSelection],
  )

  /** A click on the canvas: shape `shape` of path `id` (shapeSelection.ts shapeAt). */
  const handlePickShape = useCallback(
    (id: string, shape: number, additive: boolean) =>
      setSelection(pickShape(selectionRef.current, id, shape, additive)),
    [setSelection],
  )

  /** A path that left the document leaves the selection. */
  const forgetPath = useCallback(
    (id: string) => {
      const cur = selectionRef.current
      if (!cur.has(id)) return
      const next = new Map(cur)
      next.delete(id)
      setSelection(next)
    },
    [setSelection],
  )

  const handleSelectNodes = useCallback((keys: Set<string>) => setSelectedNodes(keys), [])

  return {
    selection,
    selectedPathId: primaryPath(selection),
    selectedNodes,
    setSelectedNodes,
    setSelection,
    handleSelectPath,
    handlePickItem,
    handlePickShape,
    forgetPath,
    handleSelectNodes,
  }
}
