// Every pointer gesture on the stage: who owns a pointerdown, the live drag, the commit, Escape and double-click.

import { useEffect, useRef, useState } from 'react'
import type { EditableDoc, PathItem, Vec } from '../../../lib/path/types'
import { findItem, isText } from '../../../lib/path/docTree'
import { angleOf, itemBox, selectionBox, type Box, type Grip } from '../../../lib/editor/transform'
import { layoutGroup, plainText } from '../../../lib/text/edit'
import { lookupFace } from '../../../lib/text/fonts'
import { caretIndexAt, wordAt } from '../../../lib/text/layout'
import type { TextEditing } from '../studio/useTextEditing'
import {
  boxFromPoints,
  hitGrip,
  hitRotate,
  marqueeItems,
  marqueeNodes,
  onOutline,
  pickItem,
  pickNodePart,
  resolveTarget,
} from '../../../lib/editor/hitTest'
import { collectTargets, snapPoint, type SnapConfig } from '../../../lib/editor/snapping'
import { sampledPath } from '../../../lib/editor/appearance'
import { handleKeysFor, nodeKey, parseNodeKey, replaceIn, splitKey } from '../../../lib/editor/nodeEdit'
import { insertNode, setNodeKind } from '../../../lib/path/geometry'
import { applyAppearance, makePath } from '../editorDoc'
import type { EditorTool } from '../tools'
import { dragGesture } from './dragGesture'
import type { Gesture, Guides } from './gesture'
import type { NodeHover, PenHover } from './StageOverlays'
import { ANCHOR_PX, GRIP_PX, HANDLE_PX, HIT, ITEM_TOL_PX, ROTATE_OFFSET_PX, SEGMENT_PX } from './stageConstants'

export interface StageGestureInput {
  doc: EditableDoc
  tool: EditorTool
  selection: ReadonlySet<string>
  nodeSel: ReadonlySet<string>
  snap: SnapConfig
  penPathId: string | null
  enteredGroupId: string | null
  spaceHeld: boolean
  isDrawTool: boolean
  /** The transform box of the selection. */
  box: Box | null
  /** Paths whose nodes the node tool shows. */
  nodePaths: PathItem[]
  /** Screen pixels → viewBox units. */
  r: (px: number) => number
  toDoc: (e: { clientX: number; clientY: number }) => Vec
  buildShape: (a: Vec, b: Vec, shift: boolean) => PathItem | null
  onSelectionChange: (ids: Set<string>) => void
  onNodeSelChange: (keys: Set<string>) => void
  onDocChange: (doc: EditableDoc) => void
  onDocCommit: (doc: EditableDoc) => void
  undo: () => void
  onPenPathChange: (id: string | null) => void
  onToolDone: () => void
  onEnterGroup: (id: string | null) => void
  /** Open one path for node editing (Affinity / Photoshop: double-click a shape); a text opens for typing at `at`. */
  onEditNodes: (id: string, at?: Vec) => void
  text: TextEditing
  /** Leave node editing for the Move tool, keeping the selection. */
  onExitNodes: () => void
  /** Right-click (or a touch held still): open the context menu for what is under the pointer. */
  onMenu: (target: StageMenuTarget, at: { x: number; y: number }) => void
}

/** What a context menu on the stage acts on; the selection has already been moved onto it. */
export type StageMenuTarget =
  | { kind: 'canvas' }
  | { kind: 'items' }
  | { kind: 'nodes' }
  | { kind: 'segment'; pathId: string; sub: number; seg: number; t: number }

/** A touch held this long without moving opens the context menu (no right button on a tablet). */
const LONG_PRESS_MS = 550
const LONG_PRESS_SLOP_PX = 8

export function useStageGestures({
  doc,
  tool,
  selection,
  nodeSel,
  snap,
  penPathId,
  enteredGroupId,
  spaceHeld,
  isDrawTool,
  box,
  nodePaths,
  r,
  toDoc,
  buildShape,
  onSelectionChange,
  onNodeSelChange,
  onDocChange,
  onDocCommit,
  undo,
  onPenPathChange,
  onToolDone,
  onEnterGroup,
  onEditNodes,
  onExitNodes,
  onMenu,
  text,
}: StageGestureInput) {
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [guides, setGuides] = useState<Guides>({
    x: null,
    y: null,
  })
  const [hoverId, setHoverId] = useState<string | null>(null)
  const [hoverGrip, setHoverGrip] = useState<Grip | 'rotate' | null>(null)
  /** The node-tool part a press would grab. */
  const [hoverPart, setHoverPart] = useState<NodeHover | null>(null)
  /** The pointer is over the open text — the only place the I-beam belongs while typing. */
  const [hoverText, setHoverText] = useState(false)
  /** Where the pen's next click would put a point, or that it would close the path. */
  const [penHover, setPenHover] = useState<PenHover | null>(null)
  const longPress = useRef<{ timer: number; x: number; y: number } | null>(null)
  /** When a long press last opened the menu: Android follows it with its own contextmenu event. */
  const longPressFiredAt = useRef(-Infinity)
  const vw = doc.viewBox[2]

  /* ---------------------------------------------------------- pointers */

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Let the ZoomSurface underneath have it: explicit pan requests only.
    if (spaceHeld || e.button === 1 || tool === 'pan') return
    if (e.button !== 0) return

    const p = toDoc(e)
    const additive = e.shiftKey
    e.stopPropagation()
    if (e.pointerType === 'touch') armLongPress(e.clientX, e.clientY)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* capture unavailable */
    }

    /* ---- the open text: a click places the caret, a drag selects ---- */
    if (text.edit && text.layout) {
      if (overOpenText(p)) {
        const idx = caretIndexAt(text.layout.carets, p)
        const anchor = e.shiftKey ? text.edit.anchor : idx
        text.setRange(anchor, idx)
        setGesture({ kind: 'text-select', anchor })
        return
      }
      // A click outside finishes typing. With the Text tool that is ALL it
      // does — the text is deselected, and the NEXT click starts a new one —
      // rather than closing this text and opening an empty one in one go.
      text.end()
      if (tool === 'text') {
        onSelectionChange(new Set())
        return
      }
    }

    /* ---- text tool: type into a text, along a shape, or somewhere new ---- */
    if (tool === 'text') {
      const hit = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: false })
      const it = hit ? findItem(doc.items, hit.leafId) : null
      if (it && isText(it)) text.begin(it.id, caretIndexAt(layoutGroup(it, lookupFace).layout.carets, p))
      else text.create(p, outlineAt(p)?.id)
      return
    }

    /* ---- pen: build a path click by click ---- */
    if (tool === 'pen') {
      handlePenDown(p)
      return
    }

    /* ---- eyedropper: the clicked shape's look onto the selection ---- */
    if (tool === 'eyedropper') {
      // One commit per click, so each sample is its own undo step. With
      // nothing selected there is nothing to paint; the status bar says so.
      const source = sampleAt(p)
      if (source && selection.size > 0) {
        const next = applyAppearance(doc, selection, source, e.shiftKey ? 'fill' : 'all')
        if (next !== doc) onDocCommit(next)
      }
      return
    }

    /* ---- drawing tools: rubber-band a new shape ---- */
    if (isDrawTool) {
      setGesture({ kind: 'draw', start: p, current: p, shift: e.shiftKey })
      return
    }

    /* ---- transform box grips (select tool, something selected) ---- */
    if (tool === 'select' && box) {
      const grip = hitGrip(box, p, r(GRIP_PX * HIT))
      if (grip) {
        setGesture({
          kind: 'grip',
          grip,
          start: p,
          base: doc,
          box,
          targets: collectTargets(doc.items, doc.viewBox, selection, snap),
        })
        return
      }
      if (hitRotate(box, p, r(GRIP_PX * HIT), r(ROTATE_OFFSET_PX))) {
        setGesture({
          kind: 'rotate',
          base: doc,
          center: { x: box.x + box.w / 2, y: box.y + box.h / 2 },
          startAngle: angleOf({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, p),
        })
        return
      }
    }

    /* ---- node tool: handles, anchors, then the curve ---- */
    if (tool === 'node') {
      for (const path of nodePaths) {
        const hit = pickNodePart(path, p, {
          anchorTol: r(ANCHOR_PX * HIT),
          handleTol: r(HANDLE_PX * HIT),
          segmentTol: r(SEGMENT_PX * HIT),
          handlesVisibleFor: handleKeysFor(path, nodeSel),
        })
        if (!hit) continue

        if (hit.kind === 'handle') {
          setGesture({
            kind: 'handle',
            start: p,
            base: doc,
            itemId: path.id,
            sub: hit.sub!,
            idx: hit.idx!,
            which: hit.handle!,
            // Alt breaks the smooth constraint for this drag only, which is how
            // you put a cusp in a curve without converting the node first.
            mirror: !e.altKey,
          })
          return
        }
        if (hit.kind === 'anchor') {
          const key = nodeKey(path.id, hit.sub!, hit.idx!)
          let next: Set<string>
          if (additive) {
            next = new Set(nodeSel)
            if (next.has(key)) next.delete(key)
            else next.add(key)
          } else {
            next = nodeSel.has(key) ? new Set(nodeSel) : new Set([key])
          }
          onNodeSelChange(next)
          if (!selection.has(path.id)) onSelectionChange(new Set([path.id]))
          setGesture({
            kind: 'nodes',
            start: p,
            base: doc,
            refs: [...next].map(parseNodeKey),
            targets: collectTargets(doc.items, doc.viewBox, new Set([path.id]), snap),
            moved: false,
          })
          return
        }
        if (hit.kind === 'segment') {
          if (!selection.has(path.id)) onSelectionChange(new Set([path.id]))
          setGesture({
            kind: 'segment',
            start: p,
            base: doc,
            itemId: path.id,
            sub: hit.sub!,
            seg: hit.seg!,
            t: hit.t!,
            from: hit.point!,
            // Alt slides the whole segment instead of bending it.
            whole: e.altKey,
          })
          return
        }
      }
      // A click on another shape moves node editing to it, as in Affinity:
      // no trip back to the Move tool to pick the next path. Shift-click adds
      // it to (or takes it out of) the shapes being edited, nodes kept.
      const other = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: false })
      const otherItem = other ? findItem(doc.items, other.leafId) : null
      if (other && otherItem?.kind === 'path') {
        if (additive) {
          const next = new Set(selection)
          if (next.has(other.leafId)) {
            next.delete(other.leafId)
            onNodeSelChange(new Set([...nodeSel].filter((k) => parseNodeKey(k).itemId !== other.leafId)))
          } else next.add(other.leafId)
          onSelectionChange(next)
          return
        }
        if (!selection.has(other.leafId)) {
          onNodeSelChange(new Set())
          onSelectionChange(new Set([other.leafId]))
          return
        }
      }
      // Nothing under the pointer — rubber-band select nodes.
      if (!additive) onNodeSelChange(new Set())
      setGesture({ kind: 'marquee', start: p, current: p, additive })
      return
    }

    /* ---- select tool ---- */
    const hit = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), {
      groupsAreAtomic: enteredGroupId === null,
    })
    if (!hit) {
      if (!additive) {
        onSelectionChange(new Set())
        onEnterGroup(null)
      }
      setGesture({ kind: 'marquee', start: p, current: p, additive })
      return
    }

    // Inside an entered group, resolve to the leaf; outside, to the group.
    const targetId = resolveTarget(doc, hit, enteredGroupId)
    let nextSel: Set<string>
    if (additive) {
      nextSel = new Set(selection)
      if (nextSel.has(targetId)) nextSel.delete(targetId)
      else nextSel.add(targetId)
    } else {
      nextSel = selection.has(targetId) ? new Set(selection) : new Set([targetId])
    }
    onSelectionChange(nextSel)

    const moveBox = selectionBox(doc.items, nextSel)
    if (moveBox) {
      setGesture({
        kind: 'move',
        start: p,
        base: doc,
        box: moveBox,
        targets: collectTargets(doc.items, doc.viewBox, nextSel, snap),
        moved: false,
      })
    }
  }

  /**
   * The path an eyedropper click samples: the shape under the pointer, inside
   * groups (you sample what you see, not a folder); a text gives its outlines.
   */
  const sampleAt = (p: Vec): PathItem | null => {
    const tol = r(ITEM_TOL_PX * HIT)
    const hit = pickItem(doc.items, p, tol, { groupsAreAtomic: false })
    const it = hit ? findItem(doc.items, hit.leafId) : null
    return it ? sampledPath(it, p, tol) : null
  }

  /**
   * The path whose outline is under the pointer: where the Text tool types along
   * the curve. Inside a fill it is null, so a word can go on top of a shape.
   */
  const outlineAt = (p: Vec): PathItem | null => {
    const tol = r(SEGMENT_PX * HIT)
    const hit = pickItem(doc.items, p, tol, { groupsAreAtomic: false })
    const it = hit ? findItem(doc.items, hit.leafId) : null
    return it?.kind === 'path' && onOutline(it, p, tol) ? it : null
  }

  /** Over the open text (its box, or the caret of an empty one): where a click edits it. */
  const overOpenText = (p: Vec): boolean => {
    if (!text.edit || !text.layout) return false
    const open = findItem(doc.items, text.edit.id)
    const b = open ? itemBox(open) : null
    const pad = r(ITEM_TOL_PX * HIT)
    if (b && p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad) return true
    // An empty text has no box yet: its caret is the target.
    const c = text.layout.carets[caretIndexAt(text.layout.carets, p)]
    return (
      !!c &&
      Math.hypot(p.x - c.top.x, p.y - (c.top.y + c.bottom.y) / 2) <=
        Math.hypot(c.bottom.x - c.top.x, c.bottom.y - c.top.y)
    )
  }

  /** The path the pen is extending; undo can take it away under the pen. */
  const penItem = (): PathItem | null => {
    const it = penPathId ? findItem(doc.items, penPathId) : null
    return it?.kind === 'path' ? it : null
  }

  const penPoint = (p: Vec): Vec =>
    snap.enabled
      ? snapPoint(p, collectTargets(doc.items, doc.viewBox, new Set(penPathId ? [penPathId] : []), snap), snap).point
      : p

  /** A click at `p` lands on the path's first node and closes it. */
  const closesPen = (item: PathItem, p: Vec): boolean => {
    const { nodes } = item.subPaths[0]
    return nodes.length > 2 && Math.hypot(nodes[0].x - p.x, nodes[0].y - p.y) <= r(ANCHOR_PX * HIT)
  }

  const handlePenDown = (p: Vec) => {
    setPenHover(null)
    const snapped = penPoint(p)
    const open = penItem()

    if (!open) {
      const item = makePath([{ nodes: [{ ...snapped, hIn: null, hOut: null, kind: 'corner' }], closed: false }])
      item.fill = 'none'
      item.stroke = { color: '#111827', width: Math.max(1, vw / 256), cap: 'round', join: 'round' }
      const next = { ...doc, items: [...doc.items, item] }
      onDocCommit(next)
      onPenPathChange(item.id)
      onSelectionChange(new Set([item.id]))
      setGesture({ kind: 'pen-handle', start: p, base: next, itemId: item.id, sub: 0, idx: 0 })
      return
    }

    const item = open
    const sp = item.subPaths[0]
    // Clicking the first node closes the loop and ends the path; its paint stays.
    if (closesPen(item, p)) {
      const closed: PathItem = { ...item, subPaths: [{ ...sp, closed: true }] }
      onDocCommit({ ...doc, items: replaceIn(doc.items, closed) })
      onPenPathChange(null)
      onToolDone()
      return
    }

    const nodes = [...sp.nodes, { ...snapped, hIn: null, hOut: null, kind: 'corner' as const }]
    const next: PathItem = { ...item, subPaths: [{ ...sp, nodes }] }
    const nextDoc = { ...doc, items: replaceIn(doc.items, next) }
    onDocCommit(nextDoc)
    setGesture({
      kind: 'pen-handle',
      start: p,
      base: nextDoc,
      itemId: item.id,
      sub: 0,
      idx: nodes.length - 1,
    })
  }

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = toDoc(e)
    if (!gesture) {
      const onText = overOpenText(p)
      if (onText !== hoverText) setHoverText(onText)
      if (tool === 'select') {
        // Grips first, matching pointerdown: they can sit on the artwork, and
        // the cursor must show what a press would actually do.
        const grip = box ? hitGrip(box, p, r(GRIP_PX * HIT)) : null
        const onRotate = box && !grip && hitRotate(box, p, r(GRIP_PX * HIT), r(ROTATE_OFFSET_PX))
        setHoverGrip(grip ?? (onRotate ? 'rotate' : null))
        if (grip || onRotate) {
          if (hoverId) setHoverId(null)
          return
        }
        const hit = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), {
          groupsAreAtomic: enteredGroupId === null,
        })
        setHoverId(hit ? resolveTarget(doc, hit, enteredGroupId) : null)
        if (hoverPart) setHoverPart(null)
      } else if (tool === 'node') {
        if (hoverGrip) setHoverGrip(null)
        const part = nodePartAt(p)
        setHoverPart((prev) => (sameHover(prev, part) ? prev : part))
        // Off the open paths, another shape is what a click would switch to.
        const other = part ? null : pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: false })
        const otherItem = other ? findItem(doc.items, other.leafId) : null
        setHoverId(otherItem?.kind === 'path' && !nodePaths.some((n) => n.id === otherItem.id) ? otherItem.id : null)
      } else if (tool === 'eyedropper') {
        if (hoverGrip) setHoverGrip(null)
        if (hoverPart) setHoverPart(null)
        // Outline the shape a click would sample (the text, for a text's glyphs).
        const hit = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: false })
        setHoverId(hit ? hit.leafId : null)
      } else if (tool === 'text') {
        if (hoverGrip) setHoverGrip(null)
        if (hoverPart) setHoverPart(null)
        // Light up the curve a click would type along.
        setHoverId(text.edit ? null : (outlineAt(p)?.id ?? null))
      } else {
        if (hoverId) setHoverId(null)
        if (hoverGrip) setHoverGrip(null)
        if (hoverPart) setHoverPart(null)
      }
      if (tool === 'pen') {
        const open = penItem()
        setPenHover({ at: penPoint(p), closes: open !== null && closesPen(open, p) })
      } else if (penHover) setPenHover(null)
      return
    }
    if (longPress.current) {
      const lp = longPress.current
      if (Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > LONG_PRESS_SLOP_PX) cancelLongPress()
    }
    e.stopPropagation()
    if (gesture.kind === 'text-select') {
      if (text.layout) text.setRange(gesture.anchor, caretIndexAt(text.layout.carets, p))
      return
    }
    dragGesture(gesture, p, e, { selection, snap, r, setGesture, setGuides, onDocChange })
  }

  /** The pointer left the canvas: nothing on it would take a click any more. */
  const onPointerLeave = () => {
    if (gesture) return
    setHoverId(null)
    setHoverPart(null)
    setHoverGrip(null)
    setHoverText(false)
    setPenHover(null)
  }

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    cancelLongPress()
    if (!gesture) return
    e.stopPropagation()
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* already released */
    }

    switch (gesture.kind) {
      case 'marquee': {
        const band = boxFromPoints(gesture.start, gesture.current)
        if (band.w < r(2) && band.h < r(2)) break
        if (tool === 'node') {
          const keys = new Set(gesture.additive ? nodeSel : [])
          for (const path of nodePaths) {
            for (const k of marqueeNodes(path, band)) keys.add(nodeKey(path.id, ...splitKey(k)))
          }
          onNodeSelChange(keys)
        } else {
          const found = marqueeItems(doc.items, band, {
            groupsAreAtomic: enteredGroupId === null,
          })
          const next = new Set(gesture.additive ? selection : [])
          for (const id of found) next.add(id)
          onSelectionChange(next)
        }
        break
      }

      case 'draw': {
        const item = buildShape(gesture.start, gesture.current, e.shiftKey)
        if (item) {
          onDocCommit({ ...doc, items: [...doc.items, item] })
          onSelectionChange(new Set([item.id]))
          onToolDone()
        }
        break
      }

      case 'move':
      case 'grip':
      case 'rotate':
      case 'nodes':
      case 'handle':
      case 'segment':
      case 'pen-handle':
        // The live preview already holds the final document; committing it
        // makes the whole gesture one undo step. A plain click (nothing
        // dragged) left `base` as it was: committing it would push an empty
        // undo step and clear redo.
        if (doc !== gesture.base) onDocCommit(doc)
        break
    }
    setGesture(null)
    setGuides({ x: null, y: null })
  }

  /** A second finger landed: the first one was the start of a pinch, not of an edit. */
  const abortGesture = () => {
    cancelLongPress()
    if (!gesture) return
    // The pen commits its point on the press, so that takes an undo.
    if (gesture.kind === 'pen-handle') undo()
    else if ('base' in gesture) onDocChange(gesture.base)
    setGesture(null)
    setGuides({ x: null, y: null })
  }

  /** Escape abandons an in-flight gesture and restores the pre-drag document. */
  useEffect(() => {
    if (!gesture) return
    const onKey = (e: KeyboardEvent) => {
      // Shift changes the shape being drawn without the pointer moving.
      if (e.key === 'Shift' && gesture.kind === 'draw') setGesture({ ...gesture, shift: e.type === 'keydown' })
      if (e.key !== 'Escape' || e.type !== 'keydown') return
      e.preventDefault()
      e.stopPropagation()
      if ('base' in gesture) onDocChange(gesture.base)
      setGesture(null)
      setGuides({ x: null, y: null })
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
  }, [gesture, onDocChange])

  /* ------------------------------------------------------ hover + menu */

  const nodeHit = (path: PathItem, p: Vec) =>
    pickNodePart(path, p, {
      anchorTol: r(ANCHOR_PX * HIT),
      handleTol: r(HANDLE_PX * HIT),
      segmentTol: r(SEGMENT_PX * HIT),
      handlesVisibleFor: handleKeysFor(path, nodeSel),
    })

  /** The node-tool part under `p` on any open path: handle, then anchor, then curve. */
  const nodePartAt = (p: Vec): NodeHover | null => {
    for (const path of nodePaths) {
      const hit = nodeHit(path, p)
      if (!hit) continue
      if (hit.kind === 'segment') return { kind: 'segment', pathId: path.id, sub: hit.sub!, seg: hit.seg! }
      if (hit.kind === 'anchor' || hit.kind === 'handle') {
        return { kind: hit.kind, pathId: path.id, sub: hit.sub!, idx: hit.idx!, which: hit.handle }
      }
    }
    return null
  }

  /**
   * Resolve what a menu at `p` acts on, moving the selection onto it the way a
   * click would: a right-click on something unselected selects it, one on the
   * selection keeps it whole.
   */
  const openMenuAt = (p: Vec, at: { x: number; y: number }) => {
    if (tool === 'node') {
      for (const path of nodePaths) {
        const hit = nodeHit(path, p)
        if (!hit) continue
        if (hit.kind === 'segment') {
          onMenu({ kind: 'segment', pathId: path.id, sub: hit.sub!, seg: hit.seg!, t: hit.t! }, at)
          return
        }
        const key = nodeKey(path.id, hit.sub!, hit.idx!)
        if (!nodeSel.has(key)) onNodeSelChange(new Set([key]))
        onMenu({ kind: 'nodes' }, at)
        return
      }
      const other = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: false })
      if (other) {
        if (!selection.has(other.leafId)) {
          onNodeSelChange(new Set())
          onSelectionChange(new Set([other.leafId]))
        }
        onMenu({ kind: 'items' }, at)
        return
      }
      onMenu({ kind: 'canvas' }, at)
      return
    }
    const hit = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: enteredGroupId === null })
    if (!hit) {
      onMenu({ kind: 'canvas' }, at)
      return
    }
    const target = resolveTarget(doc, hit, enteredGroupId)
    if (!selection.has(target)) onSelectionChange(new Set([target]))
    onMenu({ kind: 'items' }, at)
  }

  const live = useRef({ gesture, openMenuAt })
  live.current = { gesture, openMenuAt }

  const onContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault()
    e.stopPropagation()
    if (gesture || text.edit) return
    if (performance.now() - longPressFiredAt.current < 1000) return
    openMenuAt(toDoc(e), { x: e.clientX, y: e.clientY })
  }

  const cancelLongPress = () => {
    if (!longPress.current) return
    clearTimeout(longPress.current.timer)
    longPress.current = null
  }

  /** A touch held still opens the menu; whatever the press started is undone first. */
  const armLongPress = (x: number, y: number) => {
    cancelLongPress()
    const timer = window.setTimeout(() => {
      longPress.current = null
      longPressFiredAt.current = performance.now()
      // The timer outlives the render that armed it: read the live gesture and handlers.
      const g = live.current.gesture
      if (g && 'base' in g) onDocChange(g.base)
      setGesture(null)
      setGuides({ x: null, y: null })
      live.current.openMenuAt(toDoc({ clientX: x, clientY: y }), { x, y })
    }, LONG_PRESS_MS)
    longPress.current = { timer, x, y }
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies(cancelLongPress): only touches a ref
  useEffect(() => () => cancelLongPress(), [])

  /* ------------------------------------------------------ double click */

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    // Always ours: the ZoomSurface below would otherwise reset the zoom.
    e.stopPropagation()
    const p = toDoc(e)

    // In the open text a double-click selects the word under it.
    if (text.edit && text.layout) {
      const open = findItem(doc.items, text.edit.id)
      if (open && isText(open)) {
        const [a, b] = wordAt(plainText(open.text), caretIndexAt(text.layout.carets, p))
        text.setRange(a, b)
      }
      return
    }

    if (tool === 'node') {
      for (const path of nodePaths) {
        const hit = pickNodePart(path, p, {
          anchorTol: r(ANCHOR_PX * HIT),
          handleTol: r(HANDLE_PX * HIT),
          segmentTol: r(SEGMENT_PX * HIT),
        })
        if (!hit) continue
        if (hit.kind === 'anchor') {
          const node = path.subPaths[hit.sub!].nodes[hit.idx!]
          onDocCommit({
            ...doc,
            items: replaceIn(
              doc.items,
              setNodeKind(path, { sub: hit.sub!, idx: hit.idx! }, node.kind === 'smooth' ? 'corner' : 'smooth'),
            ),
          })
          return
        }
        if (hit.kind === 'segment') {
          onDocCommit({
            ...doc,
            items: replaceIn(doc.items, insertNode(path, hit.sub!, hit.seg!, hit.t!)),
          })
          return
        }
      }
      // Off every node and curve: another shape switches to it, empty space
      // ends node editing — the double-click that got you in gets you out.
      const other = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: false })
      if (other) onEditNodes(other.leafId, p)
      else onExitNodes()
      return
    }

    if (tool !== 'select') return

    // Select tool: double-click a group to enter it (its children become
    // selectable); double-click a shape to edit its nodes. Inside a group the
    // first double-click already lands on the shape, so it goes straight in.
    const hit = pickItem(doc.items, p, r(ITEM_TOL_PX * HIT), { groupsAreAtomic: enteredGroupId === null })
    if (!hit) {
      onEnterGroup(null)
      return
    }
    const target = resolveTarget(doc, hit, enteredGroupId)
    if (target !== hit.leafId) {
      onEnterGroup(target)
      onSelectionChange(new Set([hit.leafId]))
      return
    }
    onEditNodes(hit.leafId, p)
  }

  return {
    gesture,
    guides,
    hoverId,
    hoverGrip,
    hoverPart,
    hoverText,
    penHover,
    abortGesture,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerLeave,
    onDoubleClick,
    onContextMenu,
  }
}

function sameHover(a: NodeHover | null, b: NodeHover | null): boolean {
  if (a === b) return true
  if (!a || !b || a.pathId !== b.pathId || a.sub !== b.sub) return false
  if (a.kind === 'segment' || b.kind === 'segment') {
    return a.kind === 'segment' && b.kind === 'segment' && a.seg === b.seg
  }
  return a.kind === b.kind && a.idx === b.idx && a.which === b.which
}
