// Edits to the traced document from the canvas, the paths list and the palette editor.

import { useCallback, type RefObject } from 'react'
import { normalizeHex, rgbToHex } from '../../../lib/colorUtils'
import { isStrokeOnly, representativePaint, withPaintOpacity } from '../../../lib/path/model'
import type { EditableDoc, PathItem } from '../../../lib/path/types'
import type { VectorizeOptions } from '../../../types'
import type { SetOpts } from './types'

export function useDocEdits({
  doc,
  forceColorOn,
  historySet,
  historyCommitMerged,
  dirtyRef,
  optsRef,
  docRef,
  skipRetraceRef,
  setOpts,
  forgetPath,
  uneditedRef,
}: {
  doc: EditableDoc | null
  forceColorOn: boolean
  historySet: (next: EditableDoc, commit?: boolean) => void
  historyCommitMerged: (next: EditableDoc, key: string) => void
  dirtyRef: RefObject<boolean>
  optsRef: RefObject<VectorizeOptions>
  docRef: RefObject<EditableDoc | null>
  skipRetraceRef: RefObject<boolean>
  setOpts: SetOpts
  /** Take a deleted path out of the selection. */
  forgetPath: (id: string) => void
  /** Documents that carry no hand edits (useUndoRedo.ts). */
  uneditedRef: RefObject<WeakSet<EditableDoc>>
}) {
  // biome-ignore lint/correctness/useExhaustiveDependencies(dirtyRef): a ref, read when the code runs
  const commitDoc = useCallback(
    (d: EditableDoc) => {
      historySet(d, true)
      dirtyRef.current = true
    },
    [historySet],
  )

  // The canvas edits the force-coloured derived doc, but only its geometry.
  // Restore the base fills and gradients before storing so turning force colour
  // off never reveals baked-in overrides.
  const mergeFills = useCallback(
    (edited: EditableDoc): EditableDoc => {
      if (!forceColorOn || !doc) return edited
      const base = new Map<string, PathItem>()
      for (const it of doc.items) if (it.kind === 'path') base.set(it.id, it)
      return {
        ...edited,
        items: edited.items.map((it) => {
          if (it.kind !== 'path') return it
          const b = base.get(it.id)
          return b ? { ...it, fill: b.fill, gradient: b.gradient, overlays: b.overlays } : it
        }),
      }
    },
    [doc, forceColorOn],
  )

  // Lock / edit / clear the flat-art palette. An array locks it; null reverts to
  // automatic extraction. An opacity-only change can't move a region boundary, so
  // the matching paths' fill-opacity is updated live and the re-trace skipped;
  // hue / add / remove fall through to the debounced re-trace.
  // biome-ignore lint/correctness/useExhaustiveDependencies(docRef.current): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(setOpts): a state setter, stable
  // biome-ignore lint/correctness/useExhaustiveDependencies(optsRef.current.palette): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(skipRetraceRef): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(uneditedRef.current.has): a ref, read when the code runs
  // biome-ignore lint/correctness/useExhaustiveDependencies(uneditedRef.current.add): a ref, read when the code runs
  const handlePaletteChange = useCallback(
    (palette: { r: number; g: number; b: number; a?: number }[] | null) => {
      const old = optsRef.current.palette ?? null
      const cur = docRef.current
      const rgbKey = (c: { r: number; g: number; b: number }) => `${c.r},${c.g},${c.b}`
      const fo = (c: { a?: number }) => (c.a !== undefined && c.a < 255 ? c.a / 255 : undefined)
      const alphaOnly =
        !!palette &&
        !!old &&
        !!cur &&
        palette.length === old.length &&
        palette.every((c, i) => rgbKey(c) === rgbKey(old[i]))
      if (alphaOnly) {
        // Map each colour whose opacity changed → its new fill-opacity (RGB is
        // unchanged, so the swatch hex IS the path's paint).
        const remap = new Map<string, number | undefined>()
        for (let i = 0; i < palette!.length; i++) {
          if (fo(palette![i]) !== fo(old![i])) remap.set(rgbToHex(palette![i]), fo(palette![i]))
        }
        if (remap.size > 0) {
          // A COMMIT, merged per swatch: the slider fires on every move and has no
          // release event. A bare preview left the opacity out of history, so the
          // next edit's undo entry was cut from before it and undoing that edit
          // stripped the opacity too.
          const next: EditableDoc = {
            ...cur!,
            items: cur!.items.map((it) => {
              if (it.kind !== 'path') return it
              const hex = normalizeHex(representativePaint(it))
              return hex && remap.has(hex) ? withPaintOpacity(it, remap.get(hex)) : it
            }),
          }
          // The palette holds the opacity, so a re-trace keeps it: not a hand edit.
          if (uneditedRef.current.has(cur!)) uneditedRef.current.add(next)
          historyCommitMerged(next, `palette-alpha:${[...remap.keys()].join(',')}`)
          skipRetraceRef.current = true // canvas already updated; no re-trace needed
        }
      }
      setOpts((o) => ({ ...o, palette: palette ?? undefined }))
    },
    [historyCommitMerged],
  )

  const handleCanvasChange = useCallback((d: EditableDoc) => historySet(mergeFills(d)), [historySet, mergeFills])
  // biome-ignore lint/correctness/useExhaustiveDependencies(dirtyRef): a ref, read when the code runs
  const handleCanvasCommit = useCallback(
    (d: EditableDoc) => {
      historySet(mergeFills(d), true)
      dirtyRef.current = true
    },
    [historySet, mergeFills],
  )

  const handleRecolor = useCallback(
    (id: string, fill: string, commit: boolean) => {
      if (!doc) return
      const next = {
        ...doc,
        items: doc.items.map((it) => {
          if (it.id !== id || it.kind !== 'path') return it
          // A stroke-only path's visible colour is its stroke; writing `fill`
          // would do nothing.
          if (isStrokeOnly(it)) {
            return { ...it, stroke: { ...it.stroke!, color: fill } }
          }
          // Picking a solid swatch color drops any fitted gradient, and the layers over it.
          return { ...it, fill, gradient: undefined, overlays: undefined }
        }),
      }
      if (commit) commitDoc(next)
      else historySet(next)
    },
    [doc, commitDoc, historySet],
  )

  const handleToggleVisible = useCallback(
    (id: string) => {
      if (!doc) return
      commitDoc({
        ...doc,
        items: doc.items.map((it) => (it.id === id ? { ...it, visible: !it.visible } : it)),
      })
    },
    [doc, commitDoc],
  )

  const handleDeleteItem = useCallback(
    (id: string) => {
      if (!doc) return
      commitDoc({
        ...doc,
        items: doc.items.filter((it) => it.id !== id),
      })
      forgetPath(id)
    },
    [doc, commitDoc, forgetPath],
  )

  return {
    commitDoc,
    handlePaletteChange,
    handleCanvasChange,
    handleCanvasCommit,
    handleRecolor,
    handleToggleVisible,
    handleDeleteItem,
  }
}
