// Undo and redo for the traced document, and whether it carries hand edits.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { EditableDoc } from '../../../lib/path/types'
import type { VectorizeOptions } from '../../../types'
import { paletteAfterStep } from './paletteStep'
import type { SetOpts } from './types'

export function useUndoRedo({
  history,
  uneditedRef,
  dirtyRef,
  optsRef,
  skipRetraceRef,
  setOpts,
}: {
  history: { value: EditableDoc | null; undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean }
  /** The documents that are a trace as it landed: stepping back to one leaves nothing to lose. */
  uneditedRef: RefObject<WeakSet<EditableDoc>>
  dirtyRef: RefObject<boolean>
  optsRef: RefObject<VectorizeOptions>
  skipRetraceRef: RefObject<boolean>
  setOpts: SetOpts
}) {
  const { value: doc, undo: historyUndo, redo: historyRedo, canUndo, canRedo } = history
  const [edited, setEdited] = useState(false)
  /** The document an undo or redo left, until the effect below has seen where it led. */
  const leftRef = useRef<EditableDoc | null>(null)

  const undo = useCallback(() => {
    if (!canUndo) return
    leftRef.current = doc
    historyUndo()
  }, [canUndo, doc, historyUndo])
  const redo = useCallback(() => {
    if (!canRedo) return
    leftRef.current = doc
    historyRedo()
  }, [canRedo, doc, historyRedo])

  // biome-ignore lint/correctness/useExhaustiveDependencies(setOpts): a state setter, stable
  // biome-ignore lint/correctness/useExhaustiveDependencies(optsRef.current.palette): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(uneditedRef.current.has): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(dirtyRef.current): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(dirtyRef): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(skipRetraceRef): a ref, read when the code runs
  useEffect(() => {
    const left = leftRef.current
    leftRef.current = null
    if (left && doc && left !== doc) {
      dirtyRef.current = !uneditedRef.current.has(doc)
      const palette = optsRef.current.palette
      const next = palette && paletteAfterStep(palette, left, doc)
      if (next && next !== palette) {
        // The artwork already has the opacity.
        skipRetraceRef.current = true
        setOpts((o) => ({ ...o, palette: next }))
      }
    }
    setEdited(dirtyRef.current)
  }, [doc])

  return { undo, redo, edited }
}
