// The Cleanup canvas: pixel buffer, tools, history and actions behind
// CleanupStudio/CleanupControls. Everything mutable mid-gesture lives in refs (no
// re-render); the returned state is the reactive slice the UI binds to.
//
// History is its own capped stack of full ImageData snapshots rather than
// useHistory, because each entry is a whole buffer and needs the cap. Each entry
// carries the buffer's ORIGIN in pristine (see restoreFrame.ts): a trim moves it,
// and undoing a trim has to move it back with the pixels.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLogo, useStore } from '../state/store'
import { debounce } from '../lib/persist/local'
import { canvasToBlob, getImageData } from '../lib/image'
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
import type { PanZoom } from './usePanZoom'
import { usePinchZoom } from './usePinchZoom'
import { useUndoShortcuts } from './useUndoShortcuts'

export type { CleanupTool, KeepRemoveMarker }

// Longest-side cap for the working buffer. AI logo generators commonly emit ~2K,
// so a lower cap would discard source resolution before any edit. The AI alpha
// mask is computed at the model's 1024 and upscaled to fit (see aiRemove.ts).
const MAX_DIM = 2048
const HISTORY_LIMIT = 30
/** A brush stroke is one write to the working logo, not one per pointer move (each bakes a PNG). */
const PUBLISH_MS = 400

/** One history entry: a working buffer and where it sits in pristine. */
interface Snapshot {
  img: ImageData
  origin: Origin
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
  /** Matte preview is on — bakes a solid background into Apply/Download. */
  matteOn: boolean
  /** Matte color (hex) baked under the cutout when `matteOn`. */
  matteColor: string
  /**
   * Called after a guided keep/remove click actually changed pixels, with the
   * click position normalized (0–1) to the image — the studio adds a pin here.
   */
  onMarkerPlaced?: (nx: number, ny: number, kind: 'keep' | 'remove') => void
  /**
   * Un-applied pixels from a previous session, resolved once after the source
   * decodes. The pristine snapshot still comes from the source — Reset has to
   * mean "back to the upload", not "back to where I was before the reload" — so
   * this replaces only the working buffer, and `modified` is re-derived from it.
   * Returning null (nothing stored, or stored for a different image) is a no-op.
   */
  seedWorking?: (() => Promise<ImageData | null>) | null
}

export function useCleanupCanvas(params: UseCleanupCanvasParams) {
  const {
    pz,
    tool,
    tolerance,
    softness,
    brushSize,
    defringeStrength,
    matteOn,
    matteColor,
    onMarkerPlaced,
    seedWorking,
  } = params

  const logo = useLogo()
  const setProcessedLogo = useStore((s) => s.setProcessedLogo)
  const setProcessedSvg = useStore((s) => s.setProcessedSvg)
  const restoreOriginal = useStore((s) => s.restoreOriginal)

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
  // undoRef holds snapshots taken before each change (oldest→newest); redoRef
  // holds states undone past. Any new change clears redo.
  const undoRef = useRef<Snapshot[]>([])
  const redoRef = useRef<Snapshot[]>([])
  const lastKeyRef = useRef<{ r: number; g: number; b: number } | null>(null)
  // The working-logo src this studio last wrote. When logo.src equals it, the
  // reload effect skips the redundant re-decode, keeping the undo history.
  // Matching on the value (not a boolean) is idempotent — a re-upload never collides.
  const appliedSrcRef = useRef<string | null>(null)
  // The working logo as this tab found it (the pristine pixels' source), so undoing
  // every edit can put exactly that back — an SVG stays an SVG.
  const entryRef = useRef<{ src: string; svgText: string | null; w: number; h: number } | null>(null)
  // True while the working logo holds something this studio wrote since it loaded.
  const publishedRef = useRef(false)
  // `publish` (below) through a ref, so the debounced wrapper runs the latest closure.
  const publishRef = useRef<() => void>(() => {})
  const publishSoon = useRef(debounce(() => publishRef.current(), PUBLISH_MS)).current
  // The restore seed, held in a ref so consuming it can't be undone by a
  // re-render and so the decode effect doesn't re-run when the caller's closure
  // changes identity.
  const seedWorkingRef = useRef(seedWorking ?? null)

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
  // changing, so a studio persisting on undoLen would quietly stop saving.
  const [revision, setRevision] = useState(0)
  const [undoLen, setUndoLen] = useState(0)
  const [redoLen, setRedoLen] = useState(0)
  // True when the working pixels differ from the pixels the tab opened on —
  // derived from real pixel divergence (not undo depth), so the 30-step cap can
  // never make an edited image read as "unmodified".
  const [modified, setModified] = useState(false)
  const [status, setStatus] = useState<string>('')
  // Bumped each time the working pixels are (re)loaded from a NEW source — not by
  // this studio's own writes — so the studio knows when its pins went stale.
  const [loads, setLoads] = useState(0)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiStatus, setAiStatus] = useState('')
  // The backend the last AI run actually used (set once a device produced a
  // result), surfaced as a small "AI ready (wasm)" status line.
  const [aiDevice, setAiDevice] = useState<'webgpu' | 'wasm' | null>(null)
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
  const pinch = usePinchZoom(pz, () => {
    const pane = canvasRef.current?.closest('[data-zoom-pane]') as HTMLElement | null
    return (pane ?? stageRef.current)?.getBoundingClientRect() ?? null
  })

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

  // (Re)load the working pixels whenever the source image changes.
  useEffect(() => {
    // The src change came from our own Apply — workingRef already holds those
    // pixels. Skip the re-decode and keep the "Applied" UI state intact.
    if (logo.src && logo.src === appliedSrcRef.current) return
    let cancelled = false
    // A write still pending belongs to the image being replaced.
    publishSoon.cancel()
    publishedRef.current = false
    entryRef.current = null
    setLoads((n) => n + 1)
    setReady(false)
    setModified(false)
    undoRef.current = []
    redoRef.current = []
    setUndoLen(0)
    setRedoLen(0)
    originRef.current = NO_ORIGIN
    if (!logo.src) {
      workingRef.current = null
      pristineRef.current = null
      setDims(null)
      setFrame(null)
      return
    }
    // Rasterize an SVG at its intrinsic size (capped to MAX_DIM), never upscaled,
    // the same as raster sources.
    getImageData(logo.src, MAX_DIM, logo.isSvg ? logo.svgText : null, { upscale: false })
      .then(async (data) => {
        if (cancelled) return
        entryRef.current = {
          src: logo.src!,
          svgText: logo.isSvg ? logo.svgText : null,
          w: logo.naturalWidth,
          h: logo.naturalHeight,
        }
        pristineRef.current = cloneImageData(data)
        lastKeyRef.current = sampleCornerColor(data)
        // A restored session's un-applied pixels replace the working buffer (see
        // `seedWorking`). Consumed once — a later source change is a new image
        // and must start from that image's own pixels.
        let working = data
        const seedOnce = seedWorkingRef.current
        seedWorkingRef.current = null
        if (seedOnce) {
          const seeded = await seedOnce().catch(() => null)
          if (cancelled) return
          if (seeded && seeded.width === data.width && seeded.height === data.height) {
            working = seeded
            setModified(true)
          }
        }
        workingRef.current = working
        originRef.current = NO_ORIGIN
        syncDims()
        setReady(true)
        // Drawing happens in the [ready] effect, after React commits the
        // (re)mounted <canvas>, so it never targets a detached element.
      })
      .catch(() => {
        if (!cancelled) setStatus('Could not load this image for editing.')
      })
    return () => {
      cancelled = true
    }
  }, [logo.src, logo.isSvg, logo.svgText, syncDims])

  useEffect(() => {
    if (ready) redraw()
  }, [ready, redraw])

  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    },
    [],
  )

  const setStage = useCallback(
    (el: HTMLDivElement | null) => {
      stageRef.current = el
      pz.setViewport(el)
    },
    [pz.setViewport],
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
  // canvas pointer handlers so it composes with painting.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || isFormField(e.target)) return
      spaceHeldRef.current = true
      setSpacePan(true)
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag !== 'BUTTON' && tag !== 'A') e.preventDefault() // stop page scroll
    }
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      spaceHeldRef.current = false
      setSpacePan(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  /** True when the working pixels are byte-identical to the pristine upload. */
  const equalsPristine = useCallback(() => imageDataEqual(workingRef.current, pristineRef.current), [])

  /**
   * Commit a completed change to history. `pre` is the snapshot taken before the
   * mutation, at `origin` (the current one unless the change moved it). Call only
   * when pixels changed, so dead clicks leave no undo step.
   */
  const commit = useCallback((pre: ImageData, origin: Origin = originRef.current) => {
    undoRef.current.push({ img: pre, origin })
    if (undoRef.current.length > HISTORY_LIMIT) undoRef.current.shift()
    redoRef.current = []
    setUndoLen(undoRef.current.length)
    setRedoLen(0)
    setModified(true)
    setRevision((n) => n + 1)
  }, [])

  const handleUndo = useCallback(() => {
    if (!undoRef.current.length) return
    const working = workingRef.current
    if (working) redoRef.current.push({ img: working, origin: originRef.current })
    const { img: next, origin } = undoRef.current.pop()!
    // A differently-sized snapshot means a crop is being undone — re-fit the view
    // and refresh `dims` so the stage doesn't clamp against stale dimensions.
    const resized = !working || working.width !== next.width || working.height !== next.height
    workingRef.current = next
    originRef.current = origin
    setUndoLen(undoRef.current.length)
    setRedoLen(redoRef.current.length)
    redraw()
    if (resized) pz.reset()
    syncDims()
    setModified(!equalsPristine())
    setRevision((n) => n + 1)
    setStatus('Undid last change')
  }, [redraw, equalsPristine, pz.reset, syncDims])

  const handleRedo = useCallback(() => {
    if (!redoRef.current.length) return
    const working = workingRef.current
    if (working) undoRef.current.push({ img: working, origin: originRef.current })
    const { img: next, origin } = redoRef.current.pop()!
    const resized = !working || working.width !== next.width || working.height !== next.height
    workingRef.current = next
    originRef.current = origin
    setUndoLen(undoRef.current.length)
    setRedoLen(redoRef.current.length)
    redraw()
    if (resized) pz.reset()
    syncDims()
    setModified(!equalsPristine())
    setRevision((n) => n + 1)
    setStatus('Redid change')
  }, [redraw, equalsPristine, pz.reset, syncDims])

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

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      // A second touch finger turns the gesture into a pinch-zoom/pan. Abandon any
      // in-progress brush stroke, reverting its partial dab so it leaves no pixels.
      if (pinch.down(e)) {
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
      // View-pan gesture: Space-held or middle-button drag moves the stage
      // instead of editing pixels. Takes precedence over every tool.
      if (spaceHeldRef.current || e.button === 1) {
        panningViewRef.current = true
        lastPanRef.current = { x: e.clientX, y: e.clientY }
        setBrushCursor(null)
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          /* pointer capture not available */
        }
        return
      }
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
        const pre = cloneImageData(working)
        // Keep restores from the pristine pixels; the rest key the clicked color.
        const src = tool === 'keep' ? restoreSource(working) : null
        const { affected, key } = applyClickTool(tool, working, src, ix, iy, opts, defringeStrength)
        if (key) lastKeyRef.current = key
        if (affected > 0) {
          commit(pre)
          redraw()
          if (tool === 'keep' || tool === 'remove') onMarkerPlaced?.(ix / working.width, iy / working.height, tool)
        }
        setStatus(clickToolStatus(tool, affected))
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
      commit,
      redraw,
      scheduleRedraw,
      onMarkerPlaced,
      pinch,
    ],
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      // Two-finger pinch consumes the move (zoom/pan); never paints.
      if (pinch.move(e)) return
      if (panningViewRef.current) {
        // Pan within the canvas's own pane box (see the wheel handler).
        const pane = canvasRef.current?.closest('[data-zoom-pane]') as HTMLElement | null
        const box = (pane ?? stageRef.current)?.getBoundingClientRect()
        if (box) {
          pz.panBy(e.clientX - lastPanRef.current.x, e.clientY - lastPanRef.current.y, box)
        }
        lastPanRef.current = { x: e.clientX, y: e.clientY }
        return
      }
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
    [isBrush, aiBusy, tool, brushSize, softness, imgCoords, scheduleRedraw, pz.panBy, pinch],
  )

  const endStroke = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      pinch.up(e)
      // Release capture unconditionally: a second finger can turn a stroke into
      // a pinch and clear paintingRef before the first finger lifts.
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        /* not captured */
      }
      if (panningViewRef.current) {
        panningViewRef.current = false
        try {
          e.currentTarget.releasePointerCapture(e.pointerId)
        } catch {
          /* already released */
        }
        return
      }
      if (!paintingRef.current) return
      paintingRef.current = false
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        /* pointer already released */
      }
      redraw()
      // The whole stroke is one undo step, and only if it changed pixels.
      if (strokeAffectedRef.current > 0 && strokePreRef.current) {
        commit(strokePreRef.current)
        setStatus(tool === 'erase' ? 'Erased with brush' : 'Restored with brush')
      }
      strokePreRef.current = null
      strokeSrcRef.current = null
      strokeAffectedRef.current = 0
    },
    [tool, redraw, commit, pinch],
  )

  /** Drop the brush cursor ring when the pointer leaves the canvas (not mid-stroke). */
  const onCanvasPointerLeave = useCallback(() => {
    if (!paintingRef.current) setBrushCursor(null)
  }, [])

  const handleAuto = useCallback(() => {
    const working = workingRef.current
    if (!working || aiBusy) return
    const pre = cloneImageData(working)
    const { color, affected } = autoRemove(working, opts)
    lastKeyRef.current = color
    if (affected > 0) {
      finishRemoval(working, color, defringeStrength)
      commit(pre)
      redraw()
      setStatus(`Auto-removed the corner background (${affected.toLocaleString()} px)`)
    } else {
      setStatus('Nothing to auto-remove. The corners are already clear.')
    }
  }, [aiBusy, opts, defringeStrength, commit, redraw])

  const handleAi = useCallback(async () => {
    const pristine = pristineRef.current
    if (!pristine || aiBusy) return
    setAiBusy(true)
    setAiStatus('Loading AI model…')
    setStatus('')
    let device: 'webgpu' | 'wasm' | null = null
    try {
      const result = await aiRemoveBackground(cloneImageData(pristine), (p) => {
        // The device is confirmed only once a backend produced a result; capture
        // it for the status line and the persisted `aiDevice`.
        if (p.device) device = p.device
        setAiStatus(aiProgressLabel(p))
      })
      // The image was swapped or reset mid-run (the reload effect installs a new
      // pristine snapshot): drop the result rather than apply it to another image.
      if (pristineRef.current !== pristine || !workingRef.current) return
      // Commit the pre-AI state only now that we have a result (a failed run
      // leaves history untouched), then swap in the AI output.
      const prev = workingRef.current
      commit(cloneImageData(prev))
      // RMBG's soft matte keeps a tint of the old background (a coloured halo);
      // defringe it against the original corner color.
      if (defringeStrength > 0) defringe(result, sampleCornerColor(pristine), defringeStrength)
      // The result is cut from the WHOLE pristine image, so it replaces a trim:
      // back to pristine's frame, and a re-fit if that changed the size.
      workingRef.current = result
      originRef.current = NO_ORIGIN
      redraw()
      if (prev.width !== result.width || prev.height !== result.height) pz.reset()
      syncDims()
      setAiDevice(device)
      setStatus(
        `AI removed the background${device ? ` (${device})` : ''}. Touch up with the Erase and Restore brushes if needed.`,
      )
    } catch (err) {
      console.error('[cleanup] AI background removal failed', err)
      setStatus(`AI background removal failed: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setAiBusy(false)
      setAiStatus('')
    }
  }, [aiBusy, defringeStrength, commit, redraw, pz.reset, syncDims])

  const handleReset = useCallback(() => {
    if (aiBusy) return
    publishSoon.cancel()
    // The tab opened on something other than the upload (a trace, an earlier
    // cleanup): the upload is a new source, so let the reload effect decode it.
    if (entryRef.current && entryRef.current.src !== logo.originalSrc) {
      restoreOriginal()
      setStatus('Reset to original')
      return
    }
    undoRef.current = []
    redoRef.current = []
    setUndoLen(0)
    setRedoLen(0)
    // Restore the working pixels directly from the pristine snapshot — don't
    // rely on logo.src changing identity (it won't if nothing was Applied).
    if (pristineRef.current) {
      workingRef.current = cloneImageData(pristineRef.current)
      originRef.current = NO_ORIGIN
      redraw()
      // A prior trim may have changed dims; re-fit so the stage doesn't clamp
      // against stale dimensions.
      pz.reset()
      syncDims()
    }
    setModified(false)
    setRevision((n) => n + 1)
    // Pre-arm the reload guard so restoreOriginal's src change skips a redundant
    // re-decode (the in-memory pristine is already correct) and doesn't flicker.
    if (logo.originalSrc) appliedSrcRef.current = logo.originalSrc
    publishedRef.current = false
    restoreOriginal()
    setStatus('Reset to original')
  }, [aiBusy, restoreOriginal, redraw, pz.reset, syncDims, logo.originalSrc])

  /**
   * Bake the working buffer to a canvas for export. When the matte preview is on
   * the cutout is flattened onto `matteColor` in a copy; workingRef is never
   * mutated, so turning the matte off keeps the transparency.
   */
  const bakeCanvas = useCallback((): HTMLCanvasElement | null => {
    const working = workingRef.current
    if (!working) return null
    return imageDataToCanvas(matteOn ? compositeOver(working, matteColor) : working)
  }, [matteOn, matteColor])

  /**
   * Write the working pixels into the app's working logo, so every other tab
   * shows them. There is no Apply step: this runs (debounced) after each change.
   * Undoing back to the pixels the tab opened on puts the original source back
   * rather than a PNG of it, so an SVG that was only looked at stays an SVG.
   */
  const publish = () => {
    const working = workingRef.current
    const entry = entryRef.current
    if (!working || !entry) return
    const edited = matteOn || !equalsPristine()
    if (!edited && !publishedRef.current) return
    if (edited) {
      const canvas = bakeCanvas()
      if (!canvas) return
      setProcessedLogo(canvas.toDataURL('image/png'), working.width, working.height)
    } else if (entry.src === logo.originalSrc) {
      restoreOriginal()
    } else if (entry.svgText) {
      setProcessedSvg(entry.svgText, entry.w, entry.h)
    } else {
      const canvas = pristineRef.current && imageDataToCanvas(pristineRef.current)
      if (!canvas) return
      setProcessedLogo(canvas.toDataURL('image/png'), canvas.width, canvas.height)
    }
    publishedRef.current = edited
    // Lets the reload effect recognise this src as our own and skip it; the
    // working buffer already holds these pixels and keeps its undo history.
    appliedSrcRef.current = useStore.getState().logo.src
  }
  publishRef.current = publish

  useEffect(() => {
    if (!ready || aiBusy) return
    publishSoon()
  }, [ready, aiBusy, revision, modified, matteOn, matteColor, publishSoon])
  // Leaving the tab right after a stroke still lands it.
  useEffect(() => () => publishSoon.flush(), [publishSoon])

  /**
   * The working pixels as PNG bytes — what the studio stores so an un-applied
   * cutout survives a reload. Not `bakeCanvas`: the matte is only a preview, and
   * baking it in would restore a flattened image instead of the cutout.
   */
  const snapshotWorking = useCallback(async (): Promise<Blob | null> => {
    const working = workingRef.current
    if (!working) return null
    const canvas = imageDataToCanvas(working)
    if (!canvas) return null
    return canvasToBlob(canvas, 'image/png').catch(() => null)
  }, [])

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
      if (crop && img !== working) setStatus(`Downloaded ${img.width}×${img.height}, cropped to the cutout`)
    },
    [matteOn, matteColor, logo.fileName],
  )

  /**
   * Run an in-place pixel op as a single history step (committed only if it
   * changed anything). `op.run` returns the affected-pixel count.
   */
  const oneShot = useCallback(
    (op: EdgeOp) => {
      const working = workingRef.current
      if (!working || aiBusy) return
      const pre = cloneImageData(working)
      const affected = op.run(working, lastKeyRef.current)
      if (affected > 0) {
        commit(pre)
        redraw()
        setStatus(op.label(affected))
      } else {
        setStatus(op.empty)
      }
    },
    [aiBusy, commit, redraw],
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
        setStatus('Nothing to trim. The image is fully transparent.')
        return
      }
      if (bounds === 'tight') {
        setStatus('Nothing to trim. It is already cropped tight.')
        return
      }
      const pre = cloneImageData(working)
      const preOrigin = originRef.current
      workingRef.current = cropPad(working, bounds, pad)
      originRef.current = trimmedOrigin(preOrigin, bounds, pad)
      commit(pre, preOrigin)
      redraw()
      pz.reset()
      syncDims()
      const next = workingRef.current
      setStatus(`Trimmed to ${next.width}×${next.height}${pad ? ` (+${pad}px pad)` : ''}`)
    },
    [aiBusy, commit, redraw, pz.reset, syncDims],
  )

  return {
    // Refs the studio wires onto the DOM.
    canvasRef,
    setStage,
    // Reactive state.
    ready,
    revision,
    snapshotWorking,
    undoLen,
    redoLen,
    modified,
    loads,
    aiBusy,
    aiStatus,
    aiDevice,
    status,
    brushCursor,
    spacePan,
    dims,
    frame,
    scaleRef,
    // Pointer + lifecycle handlers for the <canvas>.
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
