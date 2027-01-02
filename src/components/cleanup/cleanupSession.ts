// What the cleanup studio remembers: its tool settings (localStorage, read
// synchronously while the studio mounts), and the open cutout. The working logo
// holds only the RESULT, flattened if a fill is on, so everything that leads back
// from it lives here: the pixels the tab opened on, the cutout without the fill,
// the pins and the undo steps.
//
// Between tabs that is a module-level slot, because the route is lazy and every
// tab switch unmounts the studio. Across a reload it is the `cleanup` slot in
// IndexedDB, without the undo steps (dozens of full-size buffers).

import { canvasToBlob, getImageData, parseSvgSize } from '../../lib/image'
import {
  imageDataToCanvas,
  MAX_SIDE,
  workingSize,
  type KeepRemoveMarker,
  type KeyColor,
} from '../../lib/cleanup/cleanupOps'
import { sampleCornerColor } from '../../lib/cleanup/bgRemove'
import { debounce, readLocal, writeLocal } from '../../lib/persist/local'
import { claim, saveSlot, SLOTS, type StoredCleanup } from '../../lib/persist/session'
import { keepAcrossClear, useStore } from '../../state/store'
import { emptyHistory, type History } from './cleanupHistory'
import type { Origin } from './restoreFrame'

const LS_KEY = 'cleanup'

/**
 * Every knob on the left rail. Not the pins, and not whether the background fill
 * is on: both belong to one image. A stored "fill on" once painted the next logo
 * white just by opening the tab.
 */
export interface CleanupSettings {
  viewMode: 'split' | 'result' | 'original' | 'overlay'
  tool: 'magic' | 'color' | 'erase' | 'restore' | 'keep' | 'remove'
  tolerance: number
  softness: number
  brushSize: number
  defringeStrength: number
  ghostOpacity: number
  matteColor: string
  edgeShift: number
  feather: number
  defringeAmt: number
  trimPad: number
  recolorColor: string
}

export const DEFAULT_CLEANUP_SETTINGS: CleanupSettings = {
  viewMode: 'split',
  tool: 'magic',
  tolerance: 36,
  softness: 0.25,
  brushSize: 40,
  defringeStrength: 0.7,
  ghostOpacity: 60,
  matteColor: '#ffffff',
  edgeShift: 0,
  feather: 2,
  defringeAmt: 0.9,
  trimPad: 8,
  recolorColor: '#ffffff',
}

/** Debounced: the rail is sliders, and each fires per pointer move. */
export const saveCleanupSettings = debounce((settings: CleanupSettings) => {
  writeLocal(LS_KEY, settings)
}, 300)

export const loadCleanupSettings = (): CleanupSettings => {
  saveCleanupSettings.flush()
  return readLocal(LS_KEY, DEFAULT_CLEANUP_SETTINGS)
}

/** The image the tab opened on, so undoing every edit can put exactly that back. */
export interface CleanupEntry {
  /** It was the upload itself, not a trace or a drawing made from it. */
  isUpload: boolean
  svgText: string | null
  w: number
  h: number
}

/** An open cutout: everything the canvas hook holds that a remount must find again. */
export interface CleanupWork {
  /** The working logo's `src` these pixels go with. */
  src: string
  entry: CleanupEntry
  /** The entry's pixels: what Restore, Keep, AI and Reset read. */
  pristine: ImageData
  /** The cutout, never flattened onto the fill. */
  working: ImageData
  origin: Origin
  pins: KeepRemoveMarker[]
  history: History
  /** The last color keyed out (defringe reads it). */
  key: KeyColor | null
  matteOn: boolean
  /** Bumped by every change to `working`. */
  revision: number
  /** What the working logo holds of this: a signature from the hook, null while it still is the entry. */
  written: string | null
}

/** Decode an image at the size Cleanup works at (see `workingSize`). */
export function decodeForCleanup(src: string, svgText: string | null): Promise<ImageData> {
  if (!svgText) return getImageData(src, MAX_SIDE, null, { upscale: false })
  const { width, height } = parseSvgSize(svgText)
  const size = workingSize(width, height, true)
  return getImageData(src, Math.max(size.w, size.h), svgText)
}

/** A freshly decoded image, nothing done to it yet. */
export function newWork(src: string, entry: CleanupEntry, pristine: ImageData): CleanupWork {
  return {
    src,
    entry,
    pristine,
    working: new ImageData(new Uint8ClampedArray(pristine.data), pristine.width, pristine.height),
    origin: { ox: 0, oy: 0 },
    pins: [],
    history: emptyHistory(),
    key: sampleCornerColor(pristine),
    matteOn: false,
    revision: 0,
    written: null,
  }
}

/* -------------------------------------------------------------- between tabs */

/** The cutout while the tab is closed. */
let kept: CleanupWork | null = null
/** Reads it off the mounted studio. */
let readOpen: (() => CleanupWork | null) | null = null

const isCurrent = (work: CleanupWork | null) => work !== null && work.src === useStore.getState().logo.src

/** The studio is mounted: `read` returns its current work. Call the result on unmount to keep it. */
export function openWork(read: () => CleanupWork | null): () => void {
  readOpen = read
  return () => {
    const work = read()
    kept = isCurrent(work) ? work : null
    readOpen = null
  }
}

/** Take the kept cutout, if it is what the working logo at `src` was made from. */
export function takeWork(src: string): CleanupWork | null {
  const work = kept?.src === src ? kept : null
  kept = null
  return work
}

// Another tab wrote the logo, or it was cleared: these are no longer its pixels.
useStore.subscribe((s) => {
  if (kept && kept.src !== s.logo.src) kept = null
})

keepAcrossClear(() => {
  const work = readOpen ? readOpen() : kept
  const { assetKey } = useStore.getState()
  return () => {
    kept = work
    if (work) saveWork(assetKey, work)
  }
})

/* ----------------------------------------------------------- across a reload */

async function toPng(img: ImageData): Promise<Blob | null> {
  const canvas = imageDataToCanvas(img)
  return canvas && canvasToBlob(canvas, 'image/png').catch(() => null)
}

/**
 * Store the work behind the working logo `assetKey`, or drop the slot when the
 * logo is still what the tab opened on. Pixels the logo record already holds (the
 * upload, a cutout without a fill) are not encoded a second time, so the usual
 * save is written at once and survives a page that is closing.
 */
export function saveWork(assetKey: string, work: CleanupWork): void {
  if (work.written === null) {
    saveSlot(SLOTS.cleanup, null)
    return
  }
  const { entry, pristine, working, origin, matteOn } = work
  const needsWorking = matteOn
  const needsEntry = !entry.isUpload && !entry.svgText
  const write = (workingPng: Blob | null, entryPng: Blob | null) =>
    saveSlot(
      SLOTS.cleanup,
      {
        assetKey,
        working: workingPng,
        origin,
        matteOn,
        entry: { ...entry, png: entryPng },
        pristine: { w: pristine.width, h: pristine.height },
      } satisfies Omit<StoredCleanup, 'v'>,
      0,
    )
  if (!needsWorking && !needsEntry) {
    write(null, null)
    return
  }
  void Promise.all([needsWorking ? toPng(working) : null, needsEntry ? toPng(pristine) : null]).then(([w, e]) => {
    if ((needsWorking && !w) || (needsEntry && !e)) return
    // The logo moved on while this was encoding: a newer save owns the slot.
    if (useStore.getState().assetKey === assetKey) write(w, e)
  })
}

const decodeBlob = async (blob: Blob): Promise<ImageData> => {
  const url = URL.createObjectURL(blob)
  try {
    // No size cap: these pixels have to line up with the pristine ones.
    return await getImageData(url, Infinity, null, { upscale: false })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * The stored cutout, out of the boot payload. Claimed once, at mount; `restoreWork`
 * decides whether it still belongs to the logo on screen.
 */
export const claimStoredWork = (): StoredCleanup | null => claim('cleanup')

/** Decode a stored cutout, or null when it was cut from another image or can't be read. */
export async function restoreWork(stored: StoredCleanup): Promise<CleanupWork | null> {
  const { logo, originalMeta, assetKey } = useStore.getState()
  // Records from before the source was stored with the pixels have no `entry`.
  if (stored.assetKey !== assetKey || !stored.entry || !logo.src || !logo.originalSrc) return null
  const { png, ...entry } = stored.entry
  try {
    const [pristine, working] = await Promise.all([
      png
        ? decodeBlob(png)
        : decodeForCleanup(logo.originalSrc, entry.isUpload ? (originalMeta?.svgText ?? null) : entry.svgText),
      stored.working ? decodeBlob(stored.working) : getImageData(logo.src, Infinity, null, { upscale: false }),
    ])
    // The origin only means something on the grid it was measured on.
    if (pristine.width !== stored.pristine.w || pristine.height !== stored.pristine.h) return null
    return { ...newWork(logo.src, entry, pristine), working, origin: stored.origin, matteOn: stored.matteOn }
  } catch {
    return null
  }
}
