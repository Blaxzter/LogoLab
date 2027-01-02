// The Cleanup canvas: pixel buffer, tools, history and actions behind
// CleanupStudio/CleanupControls. Everything mutable mid-gesture lives in refs (no
// re-render); the returned state is the reactive slice the UI binds to.
//
// What has to outlive the tab (the pristine pixels, the cutout, pins, history,
// the fill) is one `CleanupWork`, installed on load and read back on unmount: see
// components/cleanup/cleanupSession.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLogo, useStore } from '../state/store'
import { debounce } from '../lib/persist/local'
import { canvasToBlob, prefersDarkCheckerData } from '../lib/image'
import { announce } from '../lib/announce'
import { clearFailure, getFailure, raiseFailure } from '../lib/report/failureNotice'
import {
  autoRemove,
  brushStamp,
  brushStroke,
  cloneImageData,
  compositeOver,
  cropPad,
  defringe,
  sampleCornerColor,
  type BrushMode,
  type RemoveOptions,
} from '../lib/cleanup/bgRemove'
import { aiRemoveBackground } from '../lib/cleanup/aiRemove'
import {
  aiProgressLabel,
  applyClickTool,
  clickToolStatus,
  cropToContent,
  edgeOps,
  finishRemoval,
  imageDataEqual,
  imageDataToCanvas,
  isFormField,
  trimBounds,
  type CleanupTool,
  type EdgeOp,
  type KeepRemoveMarker,
} from '../lib/cleanup/cleanupOps'
import { downloadBlob } from '../lib/export/download'
import { alignedSource, NO_ORIGIN, trimmedOrigin, type Origin } from '../components/cleanup/restoreFrame'
import { dropPins, emptyHistory, record, step, type History, type Snapshot } from '../components/cleanup/cleanupHistory'
import {
  claimStoredWork,
  decodeForCleanup,
  newWork,
  openWork,
  restoreWork,
  saveWork,
  takeWork,
  type CleanupEntry,
  type CleanupWork,
} from '../components/cleanup/cleanupSession'
import { overlayOpen } from './useDialogFocus'
import type { PanZoom } from './usePanZoom'
import { usePinchZoom } from './usePinchZoom'
import { useUndoShortcuts } from './useUndoShortcuts'

export type { CleanupTool, KeepRemoveMarker }

/** A brush stroke is one write to the working logo, not one per pointer move (each bakes a PNG). */
const PUBLISH_MS = 400

/** The status bar's line: what the last action did, or (with `error`) why it could not. */
export interface CleanupStatus {
  text: string
  error?: unknown
}

/** The working buffer's placement in pristine, for the overlay ghost. */
export interface CleanupFrame {
  origin: Origin
  pw: number
  ph: number
}

export interface UseCleanupCanvasParams {
  pz: PanZoom
  /** Active tool (see CleanupTool). */
  tool: CleanupTool
  /** Color distance still counted as background (flood/color/keep/remove tools). */
  tolerance: number
  /** Edge softness 0–1 (feathers the cut/brush edge). */
  softness: number
  /** Brush diameter in image px (erase/restore). */
  brushSize: number
  /** Fringe-cleanup strength (0–1) applied after each flood/color/auto remove; 0 = off. */
  defringeStrength: number
  /** Color baked under the cutout while the background fill is on. */
  matteColor: string
}

/** What the working logo was written from: which pixels, over which fill. */
const signature = (revision: number, fill: string | null) => `${revision}|${fill ?? ''}`

/**
 * Space presses a control reached with the keyboard. One that only kept the focus
 * from a click doesn't count, or Space-drag would press "Auto-remove" again.
 */
const pressesTarget = (t: EventTarget | null): boolean =>
  t instanceof Element &&
  t.closest('button, a[href], [role="menuitem"], input:not([type="range"])') !== null &&
  t.matches(':focus-visible')

export function useCleanupCanvas(params: UseCleanupCanvasParams) {
  const { pz, tool, tolerance, softness, brushSize, defringeStrength, matteColor } = params

  const logo = useLogo()
  const setProcessedLogo = useStore((s) => s.setProcessedLogo)
  const setProcessedSvg = useStore((s) => s.setProcessedSvg)
  const restoreOriginal = useStore((s) => s.restoreOriginal)

  const matteColorRef = useRef(matteColor)
  matteColorRef.current = matteColor

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const workingRef = useRef<ImageData | null>(null)
  const pristineRef = useRef<ImageData | null>(null)
  // Pristine coordinates of working pixel (0,0). Moves only with a trim (and the
  // undo/redo/reset/AI swaps that replace the buffer wholesale).
  const originRef = useRef<Origin>(NO_ORIGIN)
  // View-pan state (Space-held or middle-button drag moves the stage, not pixels).
  const panningViewRef = useRef(false)
  const lastPanRef = useRef({ x: 0, y: 0 })
  const spaceHeldRef = useRef(false)
  const historyRef = useRef<History>(emptyHistory())
  const pinsRef = useRef<KeepRemoveMarker[]>([])
  const lastKeyRef = useRef<{ r: number; g: number; b: number } | null>(null)
  // The working-logo src the buffers go with: what was decoded, then whatever this
  // studio last wrote. The load effect skips a src that matches (a re-decode would
  // cost the undo history), and `publish` writes only while it still matches, so a
  // late write can never land on another image.
  const syncedSrcRef = useRef<string | null>(null)
  const entryRef = useRef<CleanupEntry | null>(null)
  const revisionRef = useRef(0)
  // Reset is loading the upload again.
  const resettingRef = useRef(false)
  // Revision + fill the working logo holds; null while it still is the entry image.
  const writtenRef = useRef<string | null>(null)
  // `publish` (below) through a ref, so the debounced wrapper runs the latest closure.
  const publishRef = useRef<() => void>(() => {})
  const publishSoon = useRef(debounce(() => publishRef.current(), PUBLISH_MS)).current
  // The cutout stored before a reload, claimed once at mount.
  const storedRef = useRef<ReturnType<typeof claimStoredWork> | undefined>(undefined)
  if (storedRef.current === undefined) storedRef.current = claimStoredWork()

  // Brush stroke state (refs: mutated mid-drag without re-rendering).
  const paintingRef = useRef(false)
  const lastPtRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
  const scaleRef = useRef(1) // displayed px per image px (for the cursor ring)
  const rafRef = useRef<number | null>(null)
  // A stroke spans pointerdown→up; snapshot the pre-stroke pixels and tally how
  // many the stroke actually changed, so a dead tap/drag commits no history.
  const strokePreRef = useRef<ImageData | null>(null)
  const strokeAffectedRef = useRef(0)
  // The Restore brush's source for the current stroke: pristine on the working grid.
  const strokeSrcRef = useRef<ImageData | null>(null)

  const [ready, setReady] = useState(false)
  // Bumped by every change to the working pixels. `undoLen` can't stand in for
  // it: past HISTORY_LIMIT the stack length stops moving while the pixels keep
  // changing, so a publish keyed on undoLen would quietly stop writing.
  const [revision, setRevision] = useState(0)
  const [undoLen, setUndoLen] = useState(0)
  const [redoLen, setRedoLen] = useState(0)
  const [markers, setMarkers] = useState<KeepRemoveMarker[]>([])
  // The background fill. Here and not with the rail's settings, because it belongs
  // to this image: a new one starts without it, and Reset takes it off.
  const [matteOn, setMatteOn] = useState(false)
  const matteOnRef = useRef(matteOn)
  const switchMatte = useCallback((on: boolean) => {
    matteOnRef.current = on
    setMatteOn(on)
  }, [])
  const [status, setStatus] = useState<CleanupStatus>({ text: '' })
  // The entry is an SVG, which any edit turns into pixels; the rail says so.
  const [entrySvg, setEntrySvg] = useState<'upload' | 'made' | null>(null)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiStatus, setAiStatus] = useState('')
  const [brushCursor, setBrushCursor] = useState<{ x: number; y: number } | null>(null)
  // Mirror of spaceHeldRef for cursor feedback (the ref drives the hot path).
  const [spacePan, setSpacePan] = useState(false)
  // Working-buffer dimensions, kept reactive so the footer/markers can scale.
  // null until the first decode; updated whenever the buffer is resized (crop or
  // a differently-sized undo/redo snapshot).
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null)
  // Where that buffer sits in pristine (a trim moves it) — what lines the overlay
  // ghost up with the result. null until the first decode.
  const [frame, setFrame] = useState<CleanupFrame | null>(null)

  const isBrush = tool === 'erase' || tool === 'restore'
  // Memoized so the tool callbacks below keep their identity between renders.
  const opts: RemoveOptions = useMemo(() => ({ tolerance, softness }), [tolerance, softness])

  // Two-finger pinch-zoom + pan on touch. One finger always drives the active
  // tool (paint/flood/marker); a second finger turns the gesture into navigation.
  // Zoom is measured around the canvas's own pane box, like the wheel handler.
  const paneBox = useCallback(() => {
    const pane = canvasRef.current?.closest('[data-zoom-pane]') as HTMLElement | null
    return (pane ?? stageRef.current)?.getBoundingClientRect() ?? null
  }, [])
  const pinch = usePinchZoom(pz, paneBox)

  /** Report what an action did, on screen and to a screen reader. */
  const say = useCallback((text: string) => {
    setStatus({ text })
    announce(text)
  }, [])

  /** The same for a failure, which also asks to be reported (its toast is read out by itself). */
  const sayFailed = useCallback((what: string, text: string, error: unknown) => {
    setStatus({ text, error })
    raiseFailure(what, text, error)
    if (!getFailure()) announce(text)
  }, [])

  /**
   * Sync reactive `dims` and `frame` to the current working buffer. Call after
   * any swap of the buffer: a trim can move the origin without changing the size.
   */
  const syncDims = useCallback(() => {
    const w = workingRef.current
    const p = pristineRef.current
    const origin = originRef.current
    setDims((d) => (!w ? null : d && d.w === w.width && d.h === w.height ? d : { w: w.width, h: w.height }))
    setFrame((f) =>
      !w || !p
        ? null
        : f && f.origin === origin && f.pw === p.width && f.ph === p.height
          ? f
          : { origin, pw: p.width, ph: p.height },
    )
  }, [])

  /** Pristine laid out on the working buffer's grid — the source every restore reads. */
  const restoreSource = useCallback((working: ImageData) => {
    const p = pristineRef.current
    return p ? alignedSource(p, originRef.current, working.width, working.height) : null
  }, [])

  const redraw = useCallback(() => {
    const canvas = canvasRef.current
    const working = workingRef.current
    if (!canvas || !working) return
    canvas.width = working.width
    canvas.height = working.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, working.width, working.height)
    ctx.putImageData(working, 0, 0)
  }, [])

  const scheduleRedraw = useCallback(() => {
    if (rafRef.current != null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      redraw()
    })
  }, [redraw])

  /** Put `work` on the canvas; the hook owns it from here. */
  const install = useCallback(
    (work: CleanupWork) => {
      syncedSrcRef.current = work.src
      entryRef.current = work.entry
      pristineRef.current = work.pristine
      workingRef.current = work.working
      originRef.current = work.origin
      historyRef.current = work.history
      pinsRef.current = work.pins
      lastKeyRef.current = work.key
      revisionRef.current = work.revision
      writtenRef.current = work.written
      setMarkers(work.pins)
      switchMatte(work.matteOn)
      setRevision(work.revision)
      setUndoLen(work.history.undo.length)
      setRedoLen(work.history.redo.length)
      setEntrySvg(work.entry.svgText ? (work.entry.isUpload ? 'upload' : 'made') : null)
      syncDims()
      setReady(true)
      redraw()
      // An edit cut short by a Clear and then undone may not be in the logo yet.
      publishSoon()
    },
    [syncDims, redraw, publishSoon, switchMatte],
  )

  // (Re)load the working pixels whenever the source image changes.
  useEffect(() => {
    if (logo.src && logo.src === syncedSrcRef.current) return
    let cancelled = false
    // A write still pending belongs to the image being replaced.
    publishSoon.cancel()
    syncedSrcRef.current = null
    entryRef.current = null
    // Not emptied in place: an undone Clear brings these very buffers back.
    workingRef.current = null
    pristineRef.current = null
    historyRef.current = emptyHistory()
    pinsRef.current = []
    if (!logo.src) return
    const src = logo.src
    const kept = takeWork(src)
    if (kept) {
      install(kept)
      return
    }
    setReady(false)
    // The last message was about the image before, unless it says why this one loads.
    if (!resettingRef.current) setStatus({ text: '' })
    resettingRef.current = false
    switchMatte(false)
    setMarkers([])
    setUndoLen(0)
    setRedoLen(0)
    setEntrySvg(null)
    const svgText = logo.isSvg ? logo.svgText : null
    const load = async () => {
      const stored = storedRef.current
      const restored = stored ? await restoreWork(stored) : null
      if (cancelled) return
      storedRef.current = null
      if (restored) {
        // The logo record was written from exactly this, so there is nothing to publish.
        install({ ...restored, written: signature(restored.revision, restored.matteOn ? matteColorRef.current : null) })
        return
      }
      const pristine = await decodeForCleanup(src, svgText)
      if (cancelled) return
      const { originalSrc, naturalWidth: w, naturalHeight: h } = useStore.getState().logo
      install(newWork(src, { isUpload: src === originalSrc, svgText, w, h }, pristine))
    }
    load().catch((err) => {
      if (!cancelled) sayFailed('the cleanup tab', 'Could not open this image for editing.', err)
    })
    return () => {
      cancelled = true
    }
  }, [logo.src, logo.isSvg, logo.svgText, install, publishSoon, sayFailed, switchMatte])

  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  const setStage = useCallback((el: HTMLDivElement | null) => {
    stageRef.current = el
  }, [])

  /**
   * The result's pane: the box the zoom buttons zoom around. Split makes it half the
   * stage, so the view is re-centred when its size changes, before the next paint.
   */
  const setPane = useCallback(
    (el: HTMLDivElement | null) => {
      pz.setViewport(el)
      if (!el) return
      let box = el.getBoundingClientRect()
      const watch = new ResizeObserver(() => {
        const was = box
        box = el.getBoundingClientRect()
        flushSync(() => pz.refit(was, box))
      })
      watch.observe(el)
      return () => {
        watch.disconnect()
        pz.setViewport(null)
      }
    },
    [pz.setViewport, pz.refit],
  )

  // Wheel over the stage zooms toward the cursor (native listener so we can
  // preventDefault the page scroll — React's onWheel is passive).
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      // Zoom around the pane under the cursor, not the whole stage: usePanZoom
      // needs the box to be the transformed element, and in split view each half
      // is its own [data-zoom-pane]. Passing the stage drifts the right pane.
      const pane = e.target instanceof Element ? e.target.closest('[data-zoom-pane]') : null
      const box = (pane ?? el).getBoundingClientRect()
      pz.zoomAround(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015), box)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [pz.zoomAround, logo.src])

  // Hold Space to pan. Only the flag is armed here; the drag itself runs in the
  // stage's pointer handlers.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isFormField(e.target) || pressesTarget(e.target) || overlayOpen()) return
      e.preventDefault() // no page scroll, and no second press of a button that was clicked
      spaceHeldRef.current = true
      setSpacePan(true)
    }
    const release = () => {
      spaceHeldRef.current = false
      setSpacePan(false)
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      // A button that kept the focus from a click fires on key UP.
      if (spaceHeldRef.current) e.preventDefault()
      release()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', release)
    }
  }, [])

  /** The state on screen as a history entry; `img` when the change has already mutated the buffer. */
  const snapshot = useCallback(
    (img: ImageData): Snapshot => ({ img, origin: originRef.current, pins: pinsRef.current }),
    [],
  )

  const setPins = useCallback((pins: KeepRemoveMarker[]) => {
    pinsRef.current = pins
    setMarkers(pins)
  }, [])

  /** The working pixels changed: show them, and have them published. */
  const changed = useCallback(() => {
    redraw()
    syncDims()
    setUndoLen(historyRef.current.undo.length)
    setRedoLen(historyRef.current.redo.length)
    setRevision(++revisionRef.current)
    // The backdrop was picked for the upload; a white mark cut out of its colored
    // background needs the other one. (Leaves a choice made by hand alone.)
    if (workingRef.current) useStore.getState().autoChecker(prefersDarkCheckerData(workingRef.current))
  }, [redraw, syncDims])

  /**
   * Commit a completed change to history. `before` is the state it started from.
   * Call only when pixels changed, so dead clicks leave no undo step. `pins` are
   * the ones to show from here on: none after a change that moves the picture.
   */
  const commit = useCallback(
    (before: Snapshot, pins: KeepRemoveMarker[] = pinsRef.current) => {
      record(historyRef.current, before)
      setPins(pins)
      changed()
    },
    [setPins, changed],
  )

  const clearMarkers = useCallback(() => {
    dropPins(historyRef.current)
    setPins([])
  }, [setPins])

  const travel = useCallback(
    (way: 'undo' | 'redo') => {
      const working = workingRef.current
      if (!working) return
      const next = step(historyRef.current, way, snapshot(working))
      if (!next) return
      workingRef.current = next.img
      originRef.current = next.origin
      setPins(next.pins)
      // A differently-sized snapshot means a crop is being undone: re-fit the view.
      if (working.width !== next.img.width || working.height !== next.img.height) pz.reset()
      changed()
      say(way === 'undo' ? 'Undid last change' : 'Redid change')
    },
    [snapshot, setPins, changed, say, pz.reset],
  )
  const handleUndo = useCallback(() => travel('undo'), [travel])
  const handleRedo = useCallback(() => travel('redo'), [travel])

  useUndoShortcuts(ready, aiBusy, handleUndo, handleRedo)

  /** Map a pointer event to floating-point image coordinates (and refresh scale). */
  const imgCoords = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    const working = workingRef.current
    if (!canvas || !working) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width === 0) return null
    scaleRef.current = rect.width / working.width
    return {
      x: ((e.clientX - rect.left) / rect.width) * working.width,
      y: ((e.clientY - rect.top) / rect.height) * working.height,
    }
  }, [])

  // Moving the view, on the whole stage and in the capture phase, so it is decided
  // before the canvas sees the press: a pinch, Space-drag or middle-drag never paints.
  const onStagePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (pinch.down(e)) {
        // The first finger may have started a stroke: revert it, so it leaves no pixels.
        if (paintingRef.current && strokePreRef.current) {
          workingRef.current = strokePreRef.current
          redraw()
        }
        paintingRef.current = false
        panningViewRef.current = false
        strokePreRef.current = null
        strokeAffectedRef.current = 0
        setBrushCursor(null)
        return
      }
      const onSource = (e.target as Element).closest('[data-source-pane]') !== null
      // One finger on the source picture has no tool to drive, so it pans.
      if (!spaceHeldRef.current && e.button !== 1 && !(onSource && e.pointerType === 'touch')) {
        if (onSource && e.button === 0) say('This is the original. The tools work on the Result picture.')
        return
      }
      panningViewRef.current = true
      lastPanRef.current = { x: e.clientX, y: e.clientY }
      setBrushCursor(null)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        /* pointer capture not available */
      }
    },
    [pinch, redraw, say],
  )

  const onStagePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (pinch.move(e) || !panningViewRef.current) return
      const box = paneBox()
      if (box) pz.panBy(e.clientX - lastPanRef.current.x, e.clientY - lastPanRef.current.y, box)
      lastPanRef.current = { x: e.clientX, y: e.clientY }
    },
    [pinch, paneBox, pz.panBy],
  )

  const onStagePointerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      pinch.up(e)
      panningViewRef.current = false
    },
    [pinch],
  )

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (panningViewRef.current || pinch.active()) return
      if (aiBusy) return
      const working = workingRef.current
      const p = imgCoords(e)
      if (!working || !p) return
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        /* pointer capture not available (e.g. synthetic event) */
      }

      // Single-click tools: magic/color remove + guided keep/remove markers.
      // Each is exactly one history step — snapshot, mutate, commit iff affected.
      if (tool === 'magic' || tool === 'color' || tool === 'keep' || tool === 'remove') {
        const ix = Math.floor(p.x)
        const iy = Math.floor(p.y)
        if (ix < 0 || iy < 0 || ix >= working.width || iy >= working.height) return
        const before = snapshot(cloneImageData(working))
        const wasClear = working.data[(iy * working.width + ix) * 4 + 3] === 0
        // Keep restores from the pristine pixels; the rest key the clicked color.
        const src = tool === 'keep' ? restoreSource(working) : null
        const { affected, key } = applyClickTool(tool, working, src, ix, iy, opts, defringeStrength)
        if (key) lastKeyRef.current = key
        if (affected > 0) {
          const isMarker = tool === 'keep' || tool === 'remove'
          commit(
            before,
            isMarker
              ? [...pinsRef.current, { x: ix / working.width, y: iy / working.height, kind: tool }]
              : pinsRef.current,
          )
        }
        say(clickToolStatus(tool, affected, wasClear))
        return
      }

      // Brush (erase / restore): snapshot the pre-stroke pixels, then dab once.
      // The stroke is committed on pointerup, only if it changed anything.
      strokePreRef.current = cloneImageData(working)
      strokeAffectedRef.current = 0
      paintingRef.current = true
      lastPtRef.current = p
      // Aligned once per stroke: after a trim, pristine's own grid is the wrong one.
      const src = tool === 'restore' ? restoreSource(working) : null
      strokeSrcRef.current = src
      strokeAffectedRef.current += brushStamp(working, p.x, p.y, brushSize / 2, 1 - softness, tool as BrushMode, src)
      scheduleRedraw()
    },
    [
      aiBusy,
      tool,
      opts,
      defringeStrength,
      brushSize,
      softness,
      imgCoords,
      restoreSource,
      snapshot,
      commit,
      say,
      scheduleRedraw,
      pinch,
    ],
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (panningViewRef.current || pinch.active()) return
      const p = imgCoords(e) // also refreshes scaleRef for the cursor ring
      if (isBrush && !aiBusy && !spaceHeldRef.current) setBrushCursor({ x: e.clientX, y: e.clientY })
      if (!paintingRef.current) return
      const working = workingRef.current
      if (!working || !p) return
      const last = lastPtRef.current
      const src = tool === 'restore' ? strokeSrcRef.current : undefined
      strokeAffectedRef.current += brushStroke(
        working,
        last.x,
        last.y,
        p.x,
        p.y,
        brushSize / 2,
        1 - softness,
        tool as BrushMode,
        src,
      )
      lastPtRef.current = p
      scheduleRedraw()
    },
    [isBrush, aiBusy, tool, brushSize, softness, imgCoords, scheduleRedraw, pinch],
  )

  const endStroke = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      // Release capture unconditionally: a second finger can turn a stroke into
      // a pinch and clear paintingRef before the first finger lifts.
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        /* not captured */
      }
      if (!paintingRef.current) return
      paintingRef.current = false
      redraw()
      // The whole stroke is one undo step, and only if it changed pixels.
      if (strokeAffectedRef.current > 0 && strokePreRef.current) {
        commit(snapshot(strokePreRef.current))
        say(tool === 'erase' ? 'Erased with brush' : 'Restored with brush')
      }
      strokePreRef.current = null
      strokeSrcRef.current = null
      strokeAffectedRef.current = 0
    },
    [tool, redraw, snapshot, commit, say],
  )

  /** Drop the brush cursor ring when the pointer leaves the canvas (not mid-stroke). */
  const onCanvasPointerLeave = useCallback(() => {
    if (!paintingRef.current) setBrushCursor(null)
  }, [])

  const handleAuto = useCallback(() => {
    const working = workingRef.current
    if (!working || aiBusy) return
    const before = snapshot(cloneImageData(working))
    const { color, affected } = autoRemove(working, opts)
    lastKeyRef.current = color
    if (affected > 0) {
      finishRemoval(working, color, defringeStrength)
      commit(before)
      say(`Auto-removed the corner background (${affected.toLocaleString()} px)`)
    } else {
      say('Nothing to auto-remove. The corners are already clear.')
    }
  }, [aiBusy, opts, defringeStrength, snapshot, commit, say])

  const handleAi = useCallback(async () => {
    const pristine = pristineRef.current
    if (!pristine || aiBusy) return
    setAiBusy(true)
    setAiStatus('Loading AI model…')
    setStatus({ text: '' })
    clearFailure()
    try {
      const result = await aiRemoveBackground(cloneImageData(pristine), (p) => setAiStatus(aiProgressLabel(p)))
      // The image was swapped or reset mid-run (the reload effect installs a new
      // pristine snapshot): drop the result rather than apply it to another image.
      if (pristineRef.current !== pristine || !workingRef.current) return
      // RMBG's soft matte keeps a tint of the old background (a colored halo);
      // defringe it against the original corner color.
      if (defringeStrength > 0) defringe(result, sampleCornerColor(pristine), defringeStrength)
      const before = snapshot(workingRef.current)
      // The result is cut from the WHOLE pristine image, so it replaces a trim:
      // back to pristine's frame, and a re-fit if that changed the size.
      workingRef.current = result
      originRef.current = NO_ORIGIN
      if (before.img.width !== result.width || before.img.height !== result.height) pz.reset()
      commit(before, [])
      say('Background removed. Touch up with Erase or Restore.')
    } catch (err) {
      console.error('[cleanup] AI background removal failed', err)
      sayFailed('the AI cutout', 'Could not run the AI cutout. Check your connection and try again.', err)
    } finally {
      setAiBusy(false)
      setAiStatus('')
    }
  }, [aiBusy, defringeStrength, snapshot, commit, say, sayFailed, pz.reset])

  const handleReset = useCallback(() => {
    if (aiBusy) return
    publishSoon.cancel()
    switchMatte(false)
    say('Reset to original')
    const pristine = pristineRef.current
    // The tab opened on something other than the upload (a trace, a drawing): the
    // upload is a new source, so let the load effect decode it.
    if (!pristine || !entryRef.current?.isUpload) {
      resettingRef.current = true
      restoreOriginal()
      return
    }
    historyRef.current = emptyHistory()
    setPins([])
    workingRef.current = cloneImageData(pristine)
    originRef.current = NO_ORIGIN
    // A prior trim may have changed the size; re-fit so the stage doesn't clamp
    // against stale dimensions.
    pz.reset()
    changed()
    // `publish` finds the pixels equal to the entry's and puts the upload back.
    publishRef.current()
  }, [aiBusy, restoreOriginal, setPins, changed, say, pz.reset, publishSoon, switchMatte])

  /**
   * Write the working pixels into the app's working logo, so every other tab
   * shows them. There is no Apply step: this runs (debounced) after each change,
   * and does nothing when the logo already holds these pixels, so opening the tab
   * never rewrites the logo. The fill is flattened into a copy here; `workingRef`
   * stays transparent, so switching it off brings the transparency back.
   * Undoing back to the pixels the tab opened on puts the original source back
   * rather than a PNG of it, so an SVG that was only looked at stays an SVG.
   */
  const publish = () => {
    const working = workingRef.current
    const pristine = pristineRef.current
    const entry = entryRef.current
    if (!working || !pristine || !entry || useStore.getState().logo.src !== syncedSrcRef.current) return
    const fill = matteOnRef.current ? matteColor : null
    const edited = fill !== null || !imageDataEqual(working, pristine)
    const sig = edited ? signature(revisionRef.current, fill) : null
    if (sig === writtenRef.current) return
    if (edited) {
      const canvas = imageDataToCanvas(fill !== null ? compositeOver(working, fill) : working)
      if (!canvas) return
      setProcessedLogo(canvas.toDataURL('image/png'), working.width, working.height)
    } else if (entry.isUpload) {
      restoreOriginal()
    } else if (entry.svgText) {
      setProcessedSvg(entry.svgText, entry.w, entry.h)
    } else {
      const canvas = imageDataToCanvas(pristine)
      if (!canvas) return
      setProcessedLogo(canvas.toDataURL('image/png'), canvas.width, canvas.height)
    }
    writtenRef.current = sig
    const { logo: written, assetKey } = useStore.getState()
    syncedSrcRef.current = written.src
    const work = readWork()
    if (work) saveWork(assetKey, work)
  }
  publishRef.current = publish

  /** Everything the tab must find again when it is reopened; null while nothing is loaded. */
  const readWork = useCallback((): CleanupWork | null => {
    const src = syncedSrcRef.current
    const entry = entryRef.current
    const pristine = pristineRef.current
    const working = workingRef.current
    if (!src || !entry || !pristine || !working) return null
    return {
      src,
      entry,
      pristine,
      working,
      origin: originRef.current,
      pins: pinsRef.current,
      history: historyRef.current,
      key: lastKeyRef.current,
      matteOn: matteOnRef.current,
      revision: revisionRef.current,
      written: writtenRef.current,
    }
  }, [])

  useEffect(() => {
    if (ready && !aiBusy) publishSoon()
  }, [ready, aiBusy, revision, matteOn, matteColor, publishSoon])

  useEffect(() => {
    const keep = openWork(readWork)
    return () => {
      // Leaving the tab right after a stroke still lands it.
      publishSoon.flush()
      keep()
      // The kept buffers belong to the next mount: an AI run still going here must
      // not write into them (it checks pristine when it lands).
      pristineRef.current = null
      workingRef.current = null
      syncedSrcRef.current = null
    }
  }, [readWork, publishSoon])

  /**
   * Save the cutout as a PNG. `crop` cuts the download to what is visible (plus that
   * many px of padding) without trimming the working image — the export menu's
   * "Crop to content". The matte, when on, is laid under the cropped pixels.
   */
  const handleDownload = useCallback(
    async (crop: { pad: number } | null = null) => {
      const working = workingRef.current
      if (!working) return
      const img = crop ? cropToContent(working, crop.pad) : working
      const canvas = imageDataToCanvas(matteOn ? compositeOver(img, matteColor) : img)
      if (!canvas) return
      const blob = await canvasToBlob(canvas, 'image/png')
      const base = (logo.fileName ?? 'logo').replace(/\.[^.]+$/, '')
      downloadBlob(blob, `${base}-nobg.png`)
      say(`Downloaded ${img.width}×${img.height} PNG${img !== working ? ', cropped to the cutout' : ''}`)
    },
    [matteOn, matteColor, logo.fileName, say],
  )

  /**
   * Run an in-place pixel op as a single history step (committed only if it
   * changed anything). `op.run` returns the affected-pixel count.
   */
  const oneShot = useCallback(
    (op: EdgeOp) => {
      const working = workingRef.current
      if (!working || aiBusy) return
      const before = snapshot(cloneImageData(working))
      const affected = op.run(working, lastKeyRef.current)
      if (affected > 0) commit(before)
      say(affected > 0 ? op.label(affected) : op.empty)
    },
    [aiBusy, snapshot, commit, say],
  )

  const growEdge = useCallback((radius: number) => oneShot(edgeOps.grow(radius)), [oneShot])
  const shrinkEdge = useCallback((radius: number) => oneShot(edgeOps.shrink(radius)), [oneShot])
  const featherEdge = useCallback((radius: number) => oneShot(edgeOps.feather(radius)), [oneShot])
  const defringeMore = useCallback((amount: number) => oneShot(edgeOps.defringe(amount)), [oneShot])
  const recolorAll = useCallback((hex: string) => oneShot(edgeOps.recolor(hex)), [oneShot])

  /**
   * Auto-trim transparent margins to the alpha bbox, padded by `pad` px. Crops the
   * working buffer to a new, smaller ImageData, so it re-fits the view (pz.reset)
   * and refreshes `dims`. One history step (undo restores the original size).
   */
  const autoTrim = useCallback(
    (pad: number) => {
      const working = workingRef.current
      if (!working || aiBusy) return
      const bounds = trimBounds(working, pad)
      if (bounds === 'empty') {
        say('Nothing to trim. The image is fully transparent.')
        return
      }
      if (bounds === 'tight') {
        say(pad ? `Nothing to trim. The margin is already ${pad}px.` : 'Nothing to trim. It is already cropped tight.')
        return
      }
      const before = snapshot(working)
      const next = cropPad(working, bounds, pad)
      workingRef.current = next
      originRef.current = trimmedOrigin(before.origin, bounds, pad)
      pz.reset()
      commit(before, [])
      say(`Trimmed to ${next.width}×${next.height}${pad ? ` (+${pad}px pad)` : ''}`)
    },
    [aiBusy, snapshot, commit, say, pz.reset],
  )

  return {
    // Refs the studio wires onto the DOM.
    canvasRef,
    setStage,
    setPane,
    // Reactive state.
    ready,
    undoLen,
    redoLen,
    markers,
    clearMarkers,
    matteOn,
    setMatteOn: switchMatte,
    entrySvg,
    aiBusy,
    aiStatus,
    status,
    brushCursor,
    spacePan,
    dims,
    frame,
    scaleRef,
    // Pointer handlers: the view moves on the stage, the tools work on the <canvas>.
    onStagePointerDown,
    onStagePointerMove,
    onStagePointerEnd,
    handlePointerDown,
    handlePointerMove,
    endStroke,
    onCanvasPointerLeave,
    // Actions.
    handleUndo,
    handleRedo,
    handleReset,
    handleDownload,
    handleAuto,
    handleAi,
    growEdge,
    shrinkEdge,
    featherEdge,
    defringeMore,
    recolorAll,
    autoTrim,
  }
}
