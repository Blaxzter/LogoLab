// State for the icon-sheet splitter.
//
// Separate from `useStore`, which holds the single working logo: a sheet is N
// icons, each with its own trace. The sheet (source bytes and every trace) is
// persisted to its own IndexedDB slot, because a batch trace is expensive to
// redo after a reload.

import { create } from 'zustand'
import { PRODUCT_VECTORIZE_OPTIONS } from '../lib/trace'
import { cropTile, defaultTileName, detectSheetIcons, gridTiles, nameStem } from '../lib/sheet'
import { captionToName, matchCaptions, prepareCaption } from '../lib/sheet/captions.ts'
import { canRetrace, carryOver, sameRect } from '../lib/sheet/resplit.ts'
import { captionOcrSupported, loadCaptionReader, type CaptionRead } from '../lib/sheet/ocr.ts'
import type { ImageDataLike, Rect, SheetBackground, SheetGrid, TileKind } from '../lib/sheet'
import { traceTile, planTileTrace, tileTraceInput, type SheetColorMode } from '../lib/sheet/traceTile'
import type { EditableDoc } from '../lib/path/types'
import type { VectorizeOptions } from '../types'
import { announce } from '../lib/announce'
import { getImageData } from '../lib/image'
import { dismissNotice, getNotice, notify, runNoticeAction } from '../lib/notice'
import { logError } from '../lib/report/errorLog'
import { raiseFailure } from '../lib/report/failureNotice'
import { failureAdvice } from '../lib/report/failureAdvice'
import { saveSlot, SLOTS, srcToBlob, type StoredSheet } from '../lib/persist/session'
import { runPool, traceInputsMoved, type TileTraceInputs } from './sheetRun'

export type TileStatus = 'idle' | 'queued' | 'tracing' | 'done' | 'error'

export interface SheetIcon {
  id: string
  name: string
  /** Crop box in SHEET pixels. May hang off the edge (uniform boxes do). */
  rect: Rect
  /** What the detector thought this was; the user can overrule it. */
  kind: TileKind
  /** In the batch: traced, exported, counted. */
  included: boolean
  status: TileStatus
  progress: number
  error: string | null
  doc: EditableDoc | null
  svg: string | null
  stats: { paths: number; nodes: number; colors: number } | null
  /** The settings moved since the trace. Ask `outOfDate`, which also compares the box. */
  stale: boolean
  /** The box the trace on screen was cut from. */
  tracedRect: Rect | null
  /**
   * The document was changed by hand after it was traced (nodes, colors). It no
   * longer follows the sheet's settings, and "Re-trace all" leaves it alone.
   */
  edited: boolean
  /** Per-icon trace overrides; null ⇒ follow the sheet's defaults. */
  opts: VectorizeOptions | null
  /**
   * The options the last run actually used, after the per-tile colour/mono and
   * gradient decisions. The studio must open with these, not the sheet
   * defaults, or its controls won't match the document and the first tweak
   * re-traces the icon differently.
   */
  resolved: VectorizeOptions | null
  /** The user renamed it — a re-detect must not overwrite that. */
  renamed: boolean
  /** The user drew or edited this box by hand: a re-detect leaves it where it is. */
  manual: boolean
  /**
   * The caption under this icon, when the detector found one: its ink on the
   * sheet, and what the OCR read off it once it has run.
   */
  caption: TileCaption | null
}

export interface TileCaption {
  /** The caption's ink, in sheet px — what the OCR is shown. */
  ink: Rect
  /** What the OCR read; null until it has run on this caption. */
  text: string | null
  /** Tesseract's 0–100 confidence in `text`. */
  confidence: number | null
}

export interface SheetSource {
  src: string
  fileName: string | null
  width: number
  height: number
  svgText: string | null
  /**
   * We created this object URL and must revoke it. False when the sheet borrows
   * the app's working logo — revoking that one would blank the other tabs.
   */
  owned: boolean
}

export type DetectMode = 'auto' | 'grid'
export type GradientMode = 'auto' | 'flat' | 'rich'

export interface SheetDetectSettings {
  mode: DetectMode
  /** Colour distance from the paper that counts as ink. */
  threshold: number
  /** Merge gap in sheet px; null ⇒ let the detector pick it. */
  gap: number | null
  padding: number
  square: boolean
  uniform: boolean
  /** Keep the caption text the detector filtered out. */
  keepLabels: boolean
  /** Manual grid. */
  rows: number
  cols: number
  margin: number
  gutter: number
}

export const DEFAULT_DETECT: SheetDetectSettings = {
  mode: 'auto',
  threshold: 24,
  gap: null,
  padding: 0.08,
  square: true,
  uniform: true,
  keepLabels: false,
  rows: 3,
  cols: 3,
  margin: 0,
  gutter: 0,
}

/** The most rows or columns the Grid sliders offer. */
export const GRID_MAX = 16

export interface SheetNaming {
  /** Put in front of every exported name (`ic-` → `ic-sun.svg`). */
  prefix: string
  /** Put after every exported name (`-24` → `sun-24.svg`). */
  suffix: string
  /** Name each icon after the caption under it, read by OCR. */
  fromCaptions: boolean
}

/**
 * Captions are read by default, since the caption is usually the name the user
 * wants. The OCR engine is only fetched when a sheet actually has captions.
 */
export const DEFAULT_NAMING: SheetNaming = { prefix: '', suffix: '', fromCaptions: true }

/** Below this OCR confidence a caption name is flagged for a second look. */
export const CAPTION_UNSURE_BELOW = 80

export type OcrStatus = 'idle' | 'loading' | 'reading' | 'done' | 'error'

export interface OcrState {
  status: OcrStatus
  /** Engine download/initialisation, 0–1 (`loading` only). */
  progress: number
  /** Captions read so far in this run, and how many it set out to read. */
  done: number
  total: number
  error: string | null
}

const IDLE_OCR: OcrState = { status: 'idle', progress: 0, done: 0, total: 0, error: null }

/**
 * Sheet tiles carry the paper colour around their icon, so the tracer's
 * background removal is on by default. Dropping the background region during
 * the trace leaves no fringe, unlike knocking pixels out beforehand.
 */
export const DEFAULT_SHEET_TRACE: VectorizeOptions = {
  ...PRODUCT_VECTORIZE_OPTIONS,
  removeBackground: true,
}

/** What the per-icon studio hands back. */
export interface TileResult {
  doc: EditableDoc
  svg: string
  stats: SheetIcon['stats']
  /** A new trace of the tile's current box, as opposed to the old one changed by hand. */
  fresh: boolean
  edited: boolean
  stale: boolean
  /** The options the document was traced with. */
  resolved: VectorizeOptions | null
}

interface SheetState {
  source: SheetSource | null
  /** Full-resolution sheet pixels — the source every crop is cut from. */
  image: ImageDataLike | null
  background: SheetBackground | null
  grid: SheetGrid | null
  warnings: string[]
  detect: SheetDetectSettings
  traceOptions: VectorizeOptions
  /**
   * Colour vs mono, decided per tile by default. Sheet icons are usually one ink
   * on paper, and the colour path would split that ink's shading into separate
   * regions. See planTileTrace.
   */
  colorMode: SheetColorMode
  /**
   * Trace small crops enlarged (toward ~512px long side) so the tracer can use
   * the sub-pixel edge information in the anti-aliasing. See `traceScale`.
   */
  hiRes: boolean
  /**
   * Gradient fitting is decided per crop by default. Forcing "flat" is useful
   * because icon sets are usually flat on purpose, and it also selects the
   * palette-first segmenter.
   */
  gradientMode: GradientMode
  tiles: SheetIcon[]
  selectedId: string | null
  /** A batch run is in flight. */
  running: boolean
  naming: SheetNaming
  /** Where the caption OCR is: not asked for, loading the engine, reading, done, failed. */
  ocr: OcrState

  setSource: (source: SheetSource, image: ImageDataLike) => void
  /**
   * Adopt a stored sheet with its boxes and traces. Not `setSource`: that
   * re-splits from scratch and would discard the restored tiles. Async because
   * the stored source bytes are decoded back to pixels rather than storing the
   * raster too.
   */
  hydrate: (stored: StoredSheet) => Promise<boolean>
  clear: () => void
  setColorMode: (mode: SheetColorMode) => void
  setHiRes: (on: boolean) => void
  setGradientMode: (mode: GradientMode) => void
  setNaming: (patch: Partial<SheetNaming>) => void
  /** Read every caption that has not been read yet and name its icon after it. */
  readCaptions: () => Promise<void>
  patchDetect: (patch: Partial<SheetDetectSettings>) => void
  redetect: () => void
  setTraceOptions: (patch: Partial<VectorizeOptions>) => void
  updateTile: (id: string, patch: Partial<SheetIcon>) => void
  /** `nudge`: one of a run of small steps (arrow keys), which undo as one. */
  setTileRect: (id: string, rect: Rect, nudge?: boolean) => void
  addTile: (rect: Rect) => string
  removeTile: (id: string) => void
  /** Take back the last box edit, else whatever the sheet's notice offers to undo. */
  undo: () => void
  select: (id: string | null) => void
  setAllIncluded: (included: boolean) => void
  /** Crop one tile's pixels out of the sheet (paper colour fills any overhang). */
  crop: (id: string) => ImageDataLike | null
  traceAll: (ids?: string[]) => Promise<void>
  stopAll: () => void
  /** Adopt a document the per-icon studio produced. */
  setTileDoc: (id: string, result: TileResult) => void
}

/** Bumped by every stopAll/new run so late results from a dead run are dropped. */
let runToken = 0
const controllers = new Map<string, AbortController>()

const REDETECT_DEBOUNCE_MS = 160
let redetectTimer: number | null = null

function blankTile(id: string, name: string, rect: Rect, kind: TileKind): SheetIcon {
  return {
    id,
    name,
    rect,
    kind,
    included: kind === 'icon',
    status: 'idle',
    progress: 0,
    error: null,
    doc: null,
    svg: null,
    stats: null,
    stale: false,
    tracedRect: null,
    edited: false,
    opts: null,
    resolved: null,
    renamed: false,
    manual: false,
    caption: null,
  }
}

/**
 * OCR results by caption ink box, so a re-detect (which rebuilds every tile)
 * does not re-read unchanged captions. Cleared with the sheet.
 */
const captionCache = new Map<string, CaptionRead>()
const captionKey = (r: Rect) => `${r.x}:${r.y}:${r.w}:${r.h}`
/** Bumped by anything that makes an in-flight caption run obsolete. */
let ocrToken = 0

/** A tile whose worker is gone: back to what it had. */
const settled = (t: SheetIcon): SheetIcon =>
  t.status === 'queued' || t.status === 'tracing' ? { ...t, status: t.doc ? 'done' : 'idle', progress: 0 } : t

/** The sheet's settings changed: traces that follow them are out of date, not re-run unasked. */
const settingsMoved = (t: SheetIcon): SheetIcon => (t.doc && !t.opts && !t.edited ? { ...t, stale: true } : t)

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/* ------------------------------------------------------------------- undo */

/** The sheet's one notice (lib/notice): what was just lost, and its undo. */
const NOTICE = 'sheet'

/** Undo steps for box edits, newest last. A new split or sheet ends their use. */
let boxEdits: { key: string; at: number; run: () => void }[] = []
const NUDGE_MS = 1000

function pushBoxEdit(key: string, run: () => void, nudge = false): void {
  const last = boxEdits.at(-1)
  const at = Date.now()
  if (nudge && last?.key === key && at - last.at < NUDGE_MS) last.at = at
  else boxEdits.push({ key, at, run })
}

type Snapshot = Pick<
  SheetState,
  'source' | 'image' | 'background' | 'grid' | 'warnings' | 'tiles' | 'selectedId' | 'detect'
>
const snapshot = (s: SheetState): Snapshot => ({
  source: s.source,
  image: s.image,
  background: s.background,
  grid: s.grid,
  warnings: s.warnings,
  tiles: s.tiles,
  selectedId: s.selectedId,
  detect: s.detect,
})

/**
 * The sheet before a run of splits that dropped work. A slider drag splits many
 * times: they all undo to here, and a trace dropped on the way comes back by
 * itself once its box does. Ends with the next piece of work.
 */
let beforeSplit: { state: Snapshot; lost: number } | null = null
/** The detection settings before the first change of a debounced run. */
let detectBefore: SheetDetectSettings | null = null

/** New work on the sheet: undoing the splits before it would throw it away. */
function endSplits(): void {
  if (!beforeSplit) return
  beforeSplit = null
  dismissNotice(NOTICE)
}

/** The object URL of a sheet that was replaced or removed, alive until its undo is gone. */
let parkedSrc: string | null = null
function parkSource(source: SheetSource | null): void {
  if (parkedSrc && parkedSrc !== source?.src) URL.revokeObjectURL(parkedSrc)
  parkedSrc = source?.owned ? source.src : null
}

/** Put a snapshot back: the undo of a split, a Replace or a Remove. */
function restore(before: Snapshot): void {
  const { source, stopAll, naming, readCaptions } = useSheetStore.getState()
  stopAll()
  ocrToken++
  if (redetectTimer !== null) clearTimeout(redetectTimer)
  redetectTimer = null
  detectBefore = null
  beforeSplit = null
  boxEdits = []
  if (parkedSrc === before.source?.src) parkedSrc = null
  if (source?.owned && source.src !== before.source?.src) URL.revokeObjectURL(source.src)
  useSheetStore.setState({ ...before, ocr: IDLE_OCR })
  if (naming.fromCaptions) void readCaptions()
}

function dropTile(id: string): void {
  controllers.get(id)?.abort()
  controllers.delete(id)
  useSheetStore.setState((s) => ({
    tiles: s.tiles.filter((t) => t.id !== id),
    selectedId: s.selectedId === id ? null : s.selectedId,
  }))
}

/** The name a tile gets by itself: its caption when that is wanted and known, else its number. */
function autoName(tile: Pick<SheetIcon, 'caption'>, index: number, stem: string, fromCaptions: boolean): string {
  if (fromCaptions && tile.caption?.text) {
    const name = captionToName(tile.caption.text)
    if (name) return name
  }
  return defaultTileName(index, stem)
}

/** How many tiles trace at once. Each one is a dedicated Worker holding its own copy of the pixels. */
function concurrency(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  return Math.max(1, Math.min(4, cores - 1))
}

export const useSheetStore = create<SheetState>((set, get) => ({
  source: null,
  image: null,
  background: null,
  grid: null,
  warnings: [],
  detect: DEFAULT_DETECT,
  traceOptions: DEFAULT_SHEET_TRACE,
  colorMode: 'auto',
  hiRes: true,
  gradientMode: 'auto',
  tiles: [],
  selectedId: null,
  running: false,
  naming: DEFAULT_NAMING,
  ocr: IDLE_OCR,

  setSource: (source, image) => {
    get().stopAll()
    ocrToken++
    captionCache.clear()
    const before = snapshot(get())
    parkSource(before.source)
    beforeSplit = null
    boxEdits = []
    dismissNotice(NOTICE)
    set({
      source,
      image,
      tiles: [],
      selectedId: null,
      grid: null,
      background: null,
      warnings: [],
      ocr: IDLE_OCR,
      // A new sheet starts from default detection settings; a previous sheet's
      // tuned threshold rarely transfers.
      detect: { ...DEFAULT_DETECT, mode: get().detect.mode },
    })
    get().redetect()
    announce(`${plural(get().tiles.length, 'icon')} found.`)
    if (before.tiles.some((t) => t.doc || t.manual || t.renamed)) {
      notify({ id: NOTICE, message: 'Sheet replaced.', action: { label: 'Undo', run: () => restore(before) } })
    }
  },

  hydrate: async (stored) => {
    const src = URL.createObjectURL(stored.source)
    let image: ImageDataLike
    try {
      // Decode at exactly the stored size: every tile rect is in those pixels,
      // and re-deriving the cap could slide every box off its icon.
      image = await getImageData(src, Math.max(stored.width, stored.height), stored.svgText)
    } catch {
      URL.revokeObjectURL(src)
      return false
    }
    // A tile caught mid-batch comes back settled, not "tracing": its worker
    // died with the old page.
    const tiles = (stored.tiles as SheetIcon[]).map((t) => ({
      ...t,
      status: (t.doc ? 'done' : 'idle') as TileStatus,
      progress: 0,
      error: null,
      // Missing on a sheet stored before these existed.
      edited: t.edited ?? false,
      tracedRect: t.tracedRect ?? (t.doc && !t.stale ? t.rect : null),
    }))
    set({
      source: {
        src,
        fileName: stored.fileName,
        width: stored.width,
        height: stored.height,
        svgText: stored.svgText,
        owned: true,
      },
      image,
      tiles,
      selectedId: stored.selectedId,
      background: stored.background as SheetBackground | null,
      grid: stored.grid as SheetGrid | null,
      warnings: stored.warnings,
      detect: stored.detect as SheetDetectSettings,
      traceOptions: stored.traceOptions,
      colorMode: stored.colorMode as SheetColorMode,
      gradientMode: stored.gradientMode as GradientMode,
      hiRes: stored.hiRes,
      naming: stored.naming as SheetNaming,
      running: false,
      ocr: IDLE_OCR,
    })
    return true
  },

  clear: () => {
    get().stopAll()
    ocrToken++
    captionCache.clear()
    const before = snapshot(get())
    parkSource(before.source)
    beforeSplit = null
    detectBefore = null
    boxEdits = []
    set({
      source: null,
      image: null,
      background: null,
      grid: null,
      warnings: [],
      tiles: [],
      selectedId: null,
      detect: DEFAULT_DETECT,
      ocr: IDLE_OCR,
    })
    if (before.source) {
      notify({ id: NOTICE, message: 'Sheet removed.', action: { label: 'Undo', run: () => restore(before) } })
    }
  },

  setColorMode: (mode) => set((s) => ({ colorMode: mode, tiles: s.tiles.map(settingsMoved) })),

  // Resolution changes every tile's trace, hand-tuned ones included.
  setHiRes: (on) =>
    set((s) => ({ hiRes: on, tiles: s.tiles.map((t) => (t.doc && !t.edited ? { ...t, stale: true } : t)) })),

  setGradientMode: (mode) =>
    set((s) => ({
      gradientMode: mode,
      traceOptions: mode === 'auto' ? s.traceOptions : { ...s.traceOptions, gradients: mode === 'rich' },
      tiles: s.tiles.map(settingsMoved),
    })),

  // Update the control immediately and debounce the re-split, which is too
  // slow to run on every slider tick.
  patchDetect: (patch) => {
    const { detect, grid } = get()
    detectBefore ??= detect
    const next = { ...detect, ...patch }
    // The grid starts from the layout Auto found, until its size is set by hand.
    const untouched = detect.rows === DEFAULT_DETECT.rows && detect.cols === DEFAULT_DETECT.cols
    if (patch.mode === 'grid' && detect.mode === 'auto' && grid && untouched) {
      next.rows = Math.min(GRID_MAX, grid.rows)
      next.cols = Math.min(GRID_MAX, grid.cols)
    }
    set({ detect: next })
    if (redetectTimer !== null) clearTimeout(redetectTimer)
    redetectTimer = setTimeout(() => {
      redetectTimer = null
      get().redetect()
    }, REDETECT_DEBOUNCE_MS) as unknown as number
  },

  redetect: () => {
    const { image, detect, naming } = get()
    if (!image) return
    get().stopAll()
    // The tiles a caption run is naming are about to be replaced.
    ocrToken++
    boxEdits = []

    const now = snapshot(get())
    const before = beforeSplit?.state ?? { ...now, detect: detectBefore ?? now.detect }
    detectBefore = null
    const stem = nameStem(get().source?.fileName)
    /** Lay the work so far over the new split, and offer back what found no place in it. */
    const adopt = (split: SheetIcon[]): Pick<SheetState, 'tiles' | 'selectedId'> => {
      const { tiles, lost } = carryOver(beforeSplit ? [...now.tiles, ...before.tiles] : now.tiles, split)
      const known = beforeSplit?.lost ?? 0
      beforeSplit = lost.length > 0 ? { state: before, lost: lost.length } : null
      if (lost.length === 0) dismissNotice(NOTICE)
      else if (lost.length !== known || getNotice()?.id === NOTICE) {
        const traces = lost.filter((t) => t.doc).length
        const what = traces > 0 ? plural(traces, 'traced icon') : plural(lost.length, 'renamed icon')
        notify({
          id: NOTICE,
          message: `The new split dropped ${what}.`,
          action: { label: 'Undo', run: () => restore(before) },
        })
      }
      return {
        tiles: tiles.map((t, i) => (t.renamed ? t : { ...t, name: autoName(t, i, stem, naming.fromCaptions) })),
        selectedId: tiles.some((t) => t.id === now.selectedId) ? now.selectedId : null,
      }
    }

    if (detect.mode === 'grid') {
      const raw = gridTiles(image.width, image.height, detect)
      set({
        ...adopt(raw.map((t) => blankTile(t.id, '', t.box, 'icon'))),
        grid: { rows: detect.rows, cols: detect.cols, pitchX: 0, pitchY: 0 },
        warnings: [],
        background: null,
        ocr: IDLE_OCR,
      })
      return
    }

    const result = detectSheetIcons(image, {
      threshold: detect.threshold,
      gap: detect.gap ?? undefined,
      padding: detect.padding,
      square: detect.square,
      uniform: detect.uniform,
    })
    const visible = result.tiles.filter((t) => (detect.keepLabels ? t.kind !== 'noise' : t.kind === 'icon'))
    // Pair every icon with its caption even if captions are not read now; the
    // naming toggle uses the pairing later.
    const captions = matchCaptions(result.tiles, result.grid)
    const split = visible.map((t) => {
      const match = captions.get(t.id)
      const cached = match ? captionCache.get(captionKey(match.ink)) : undefined
      const tile = blankTile(t.id, '', t.box, t.kind)
      tile.caption = match
        ? { ink: match.ink, text: cached?.text ?? null, confidence: cached?.confidence ?? null }
        : null
      return tile
    })
    set({
      ...adopt(split),
      grid: result.grid,
      background: result.background,
      warnings: result.warnings,
      ocr: IDLE_OCR,
    })
    if (naming.fromCaptions) void get().readCaptions()
  },

  setNaming: (patch) => {
    const before = get().naming
    set({ naming: { ...before, ...patch } })
    if (patch.fromCaptions === undefined || patch.fromCaptions === before.fromCaptions) return
    if (patch.fromCaptions) {
      void get().readCaptions()
      return
    }
    // Back to numbers. Names the user typed stay; a run in flight is dropped.
    ocrToken++
    const stem = nameStem(get().source?.fileName)
    set((s) => ({
      ocr: IDLE_OCR,
      tiles: s.tiles.map((t, i) => (t.renamed ? t : { ...t, name: defaultTileName(i, stem) })),
    }))
  },

  readCaptions: async () => {
    const token = ++ocrToken
    const stem = nameStem(get().source?.fileName)
    // What is already known applies at once; only the rest needs the engine.
    set((s) => ({
      tiles: s.tiles.map((t, i) => (t.renamed ? t : { ...t, name: autoName(t, i, stem, true) })),
    }))
    const pending = get().tiles.filter((t) => t.caption && t.caption.text === null)
    if (pending.length === 0) {
      set((s) => ({ ocr: { ...IDLE_OCR, status: s.tiles.some((t) => t.caption) ? 'done' : 'idle' } }))
      return
    }
    if (!captionOcrSupported()) {
      set({
        ocr: {
          ...IDLE_OCR,
          status: 'error',
          error: 'Reading captions needs Web Workers and WebAssembly, which this browser does not support.',
        },
      })
      return
    }

    set({ ocr: { status: 'loading', progress: 0, done: 0, total: pending.length, error: null } })
    let reader: Awaited<ReturnType<typeof loadCaptionReader>>
    try {
      reader = await loadCaptionReader((progress) => {
        if (token === ocrToken) set((s) => ({ ocr: { ...s.ocr, progress } }))
      })
    } catch (err) {
      if (token === ocrToken) {
        set((s) => ({
          ocr: {
            ...s.ocr,
            status: 'error',
            error: err instanceof Error ? err.message : 'Could not load the OCR engine',
          },
        }))
      }
      return
    }
    if (token !== ocrToken) return
    set((s) => ({ ocr: { ...s.ocr, status: 'reading', progress: 1 } }))

    let done = 0
    for (const tile of pending) {
      const { image, background } = get()
      if (token !== ocrToken || !image || !background || !tile.caption) return
      const ink = tile.caption.ink
      let read: CaptionRead
      try {
        read = await reader.read(prepareCaption(image, ink, background))
      } catch (err) {
        if (token === ocrToken) {
          set((s) => ({
            ocr: { ...s.ocr, status: 'error', error: err instanceof Error ? err.message : 'Could not read a caption' },
          }))
        }
        return
      }
      if (token !== ocrToken) return
      captionCache.set(captionKey(ink), read)
      done++
      set((s) => ({
        ocr: { ...s.ocr, done },
        tiles: s.tiles.map((t, i) => {
          if (t.id !== tile.id || !t.caption) return t
          const next = { ...t, caption: { ...t.caption, text: read.text, confidence: read.confidence } }
          return t.renamed ? next : { ...next, name: autoName(next, i, stem, true) }
        }),
      }))
    }
    if (token === ocrToken) set((s) => ({ ocr: { ...s.ocr, status: 'done' } }))
  },

  setTraceOptions: (patch) =>
    set((s) => ({
      traceOptions: { ...s.traceOptions, ...patch },
      tiles: s.tiles.map(settingsMoved),
    })),

  updateTile: (id, patch) => set((s) => ({ tiles: s.tiles.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),

  setTileRect: (id, rect, nudge) => {
    const tile = get().tiles.find((t) => t.id === id)
    // A click on a box ends as a move of nothing: it must not count as an edit.
    if (!tile || sameRect(tile.rect, rect)) return
    endSplits()
    const { rect: old, manual } = tile
    pushBoxEdit(`${nudge ? 'nudge' : 'rect'} ${id}`, () => get().updateTile(id, { rect: old, manual }), nudge)
    get().updateTile(id, { rect, manual: true })
  },

  addTile: (rect) => {
    endSplits()
    const id = `manual-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const stem = nameStem(get().source?.fileName)
    pushBoxEdit(`add ${id}`, () => dropTile(id))
    set((s) => ({
      tiles: [...s.tiles, { ...blankTile(id, defaultTileName(s.tiles.length, stem), rect, 'icon'), manual: true }],
      selectedId: id,
    }))
    return id
  },

  removeTile: (id) => {
    const { tiles } = get()
    const index = tiles.findIndex((t) => t.id === id)
    if (index < 0) return
    endSplits()
    dropTile(id)
    const undo = () => {
      set((s) => ({
        tiles: [...s.tiles.slice(0, index), settled(tiles[index]), ...s.tiles.slice(index)],
        selectedId: id,
      }))
    }
    pushBoxEdit(`remove ${id}`, undo)
    notify({
      id: NOTICE,
      message: 'Box removed.',
      action: {
        label: 'Undo',
        run: () => {
          boxEdits = boxEdits.filter((e) => e.run !== undo)
          undo()
        },
      },
    })
  },

  undo: () => {
    const last = boxEdits.pop()
    if (!last) {
      runNoticeAction(NOTICE)
      return
    }
    if (last.key.startsWith('remove')) dismissNotice(NOTICE)
    last.run()
  },

  select: (id) => set({ selectedId: id }),

  setAllIncluded: (included) => set((s) => ({ tiles: s.tiles.map((t) => ({ ...t, included })) })),

  crop: (id) => {
    const { image, tiles, background } = get()
    const tile = tiles.find((t) => t.id === id)
    if (!image || !tile) return null
    const fill =
      background && !background.transparent ? { r: background.r, g: background.g, b: background.b, a: 255 } : null
    return cropTile(image, tile.rect, fill)
  },

  traceAll: async (ids) => {
    const token = ++runToken
    const state = get()
    if (!state.image) return
    const queue = (ids ?? state.tiles.filter(canRetrace).map((t) => t.id)).filter((id) =>
      state.tiles.some((t) => t.id === id),
    )
    if (queue.length === 0) return
    endSplits()

    set((s) => ({
      running: true,
      tiles: s.tiles.map((t) => (queue.includes(t.id) ? { ...t, status: 'queued', progress: 0, error: null } : t)),
    }))

    // What a tile's trace is cut from, read off the tile and the sheet as they are now.
    const inputsOf = (tile: SheetIcon): TileTraceInputs => {
      const s = get()
      return {
        rect: tile.rect,
        opts: tile.opts,
        traceOptions: s.traceOptions,
        colorMode: s.colorMode,
        gradientMode: s.gradientMode,
        hiRes: s.hiRes,
        background: s.background,
      }
    }

    await runPool(queue, concurrency(), async (id) => {
      if (token !== runToken) return 'stop'
      const tile = get().tiles.find((t) => t.id === id)
      const pixels = get().crop(id)
      if (!tile || !pixels) return
      const started = inputsOf(tile)
      const controller = new AbortController()
      controllers.set(id, controller)
      get().updateTile(id, { status: 'tracing', progress: 0 })
      try {
        const state = get()
        const plan = planTileTrace(pixels, tile.opts ?? state.traceOptions, {
          colorMode: tile.opts ? tile.opts.mode : state.colorMode,
          gradientMode: tile.opts ? 'flat' : state.gradientMode,
          background: state.background,
          hiRes: state.hiRes,
        })
        // A hand-tuned tile keeps its own options as they are: they come from the
        // studio, which opened on a plan, so their smoothing is already scaled to
        // the tile. Only the resolution and the ink still come from the planner.
        const opts = tile.opts ?? plan.opts
        const result = await traceTile(
          tileTraceInput(pixels, plan.scale),
          opts,
          controller.signal,
          (p) => {
            if (token === runToken) get().updateTile(id, { progress: p.fraction })
          },
          plan.recolor,
        )
        if (token !== runToken) return 'stop'
        set((s) => ({
          tiles: s.tiles.map((t) =>
            t.id === id
              ? {
                  ...t,
                  status: 'done',
                  progress: 1,
                  doc: result.doc,
                  svg: result.svg,
                  stats: result.stats,
                  error: null,
                  edited: false,
                  // The box or the settings may have changed while this traced:
                  // then the doc lands out of date, not done.
                  tracedRect: started.rect,
                  stale: traceInputsMoved(started, { ...inputsOf(t), rect: started.rect }),
                  // `opts` stays null for a tile following the sheet defaults
                  // (so a defaults change marks it stale); `resolved` is what
                  // this run used and what the studio opens with.
                  opts: t.opts,
                  resolved: opts,
                }
              : t,
          ),
        }))
      } catch (err) {
        // A dead run stops every worker; a single tile aborted (its box was
        // deleted mid-trace) only skips that tile — see runPool.
        if (err instanceof DOMException && err.name === 'AbortError') return token === runToken ? undefined : 'stop'
        // Logged even if this run was superseded, so a later issue report
        // still sees the failure.
        logError('sheet-tile', err)
        if (token === runToken) {
          get().updateTile(id, {
            status: 'error',
            error: err instanceof Error ? err.message : 'Trace failed',
          })
          // raiseFailure keys on what+message, so many tiles failing the
          // same way ask only once.
          const advice = failureAdvice(err)
          raiseFailure(
            'the icon sheet',
            advice?.message ?? 'An icon in the sheet could not be traced.',
            err,
            advice?.recovery === 'reload' ? { kind: 'reload' } : undefined,
          )
        }
      } finally {
        controllers.delete(id)
      }
    })
    if (token !== runToken) return
    set({ running: false })
    const failed = get().tiles.filter((t) => queue.includes(t.id) && t.status === 'error').length
    announce(`${plural(queue.length - failed, 'icon')} traced${failed > 0 ? `, ${failed} failed` : ''}.`)
  },

  stopAll: () => {
    runToken++
    for (const c of controllers.values()) c.abort()
    controllers.clear()
    set((s) => ({
      running: false,
      tiles: s.tiles.map(settled),
    }))
  },

  setTileDoc: (id, { fresh, ...result }) => {
    endSplits()
    set((s) => ({
      tiles: s.tiles.map((t) =>
        t.id === id ? { ...t, ...result, status: 'done', error: null, tracedRect: fresh ? t.rect : t.tracedRect } : t,
      ),
    }))
  },
}))

export const useSheetTiles = () => useSheetStore((s) => s.tiles)
export const useSheetSource = () => useSheetStore((s) => s.source)

/* ------------------------------------------------------------- persistence */

/**
 * The source bytes, cached by object URL: reading a blob URL back is a full
 * copy, and the rest of the sheet state changes far more often than the source.
 */
let sourceBytes: { src: string; blob: Blob } | null = null

async function persistSheet(): Promise<void> {
  const s = useSheetStore.getState()
  const src = s.source?.src
  if (!src || !s.image) {
    sourceBytes = null
    saveSlot(SLOTS.sheet, null)
    return
  }
  if (sourceBytes?.src !== src) {
    const blob = await srcToBlob(src)
    if (!blob) return
    sourceBytes = { src, blob }
  }
  // Re-read: the sheet may have been replaced while those bytes were copied.
  const now = useSheetStore.getState()
  if (now.source?.src !== src) return
  saveSlot(
    SLOTS.sheet,
    {
      source: sourceBytes.blob,
      fileName: now.source.fileName,
      width: now.source.width,
      height: now.source.height,
      svgText: now.source.svgText,
      tiles: now.tiles,
      selectedId: now.selectedId,
      background: now.background,
      grid: now.grid,
      warnings: now.warnings,
      detect: now.detect,
      traceOptions: now.traceOptions,
      colorMode: now.colorMode,
      gradientMode: now.gradientMode,
      hiRes: now.hiRes,
      naming: now.naming,
    } satisfies Omit<StoredSheet, 'v'>,
    1200,
  )
}

useSheetStore.subscribe((s, prev) => {
  const changed =
    s.source !== prev.source ||
    s.image !== prev.image ||
    s.tiles !== prev.tiles ||
    s.selectedId !== prev.selectedId ||
    s.background !== prev.background ||
    s.grid !== prev.grid ||
    s.warnings !== prev.warnings ||
    s.detect !== prev.detect ||
    s.traceOptions !== prev.traceOptions ||
    s.colorMode !== prev.colorMode ||
    s.gradientMode !== prev.gradientMode ||
    s.hiRes !== prev.hiRes ||
    s.naming !== prev.naming ||
    s.running !== prev.running
  if (!changed) return
  // Skip saves during a batch: every progress tick rewrites `tiles`, and each
  // save structured-clones every traced document. The run's end flips
  // `running` off, which saves the whole result once.
  if (s.running) return
  void persistSheet()
})
