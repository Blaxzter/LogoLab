// Pure edits and messages behind the Cleanup canvas hook: every op mutates or reads an ImageData, no React.

import {
  alphaBounds,
  cropPad,
  closeSeams,
  colorAt,
  defringe,
  despeckle,
  floodRemove,
  floodRestore,
  growMatte,
  featherAlpha,
  recolor,
  removeColor,
  shrinkMatte,
  type RemoveOptions,
} from './bgRemove.ts'
import type { AiProgress } from './aiRemove.ts'

/**
 * The active painting/marker tool.
 * - 'magic'   — contiguous flood-remove from the clicked pixel.
 * - 'color'   — global color-key remove of the clicked color.
 * - 'erase'   — soft brush that rubs out alpha (drag).
 * - 'restore' — soft brush that paints the pristine pixels back (drag).
 * - 'keep'    — guided marker: flood-restore the clicked region (one history step).
 * - 'remove'  — guided marker: flood-remove the clicked region (one history step).
 */
export type CleanupTool = 'magic' | 'color' | 'erase' | 'restore' | 'keep' | 'remove'

/** The single-click tools (everything but the erase/restore brushes). */
export type ClickTool = Exclude<CleanupTool, 'erase' | 'restore'>

/**
 * A guided keep/remove pin, normalized (0–1) to the working image. Not stored
 * across a reload: its effect is already in the pixels.
 */
export type KeepRemoveMarker = { x: number; y: number; kind: 'keep' | 'remove' }

export type KeyColor = ReturnType<typeof colorAt>

/** Input types that hold no text. A slider keeps the focus after it is moved, so it must not count as a field. */
const NOT_TEXT = new Set(['range', 'checkbox', 'radio', 'color', 'button', 'submit', 'reset', 'file'])

/** True for a text-entry target, where Space and Ctrl+Z belong to the field. */
export function isFormField(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false
  if (t.tagName === 'INPUT') return !NOT_TEXT.has((t as HTMLInputElement).type)
  return t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'
}

/**
 * Longest side of the working pixels. Image models commonly emit ~2K, so a lower
 * cap would throw resolution away before any edit; the AI mask is computed at the
 * model's 1024 and scaled up to fit (see aiRemove.ts).
 */
export const MAX_SIDE = 2048

/** An SVG has no pixels of its own to keep, and a 24 px icon cut out at 24 px is a blur in every preview. */
const MIN_SVG_SIDE = 1024

/** The size Cleanup works at for an image of `w`×`h`: never above MAX_SIDE, and only an SVG is enlarged. */
export function workingSize(w: number, h: number, isSvg: boolean): { w: number; h: number } {
  const longest = Math.max(w, h)
  if (!(longest > 0)) return { w: 1, h: 1 }
  const side = Math.min(MAX_SIDE, isSvg ? Math.max(MIN_SVG_SIDE, longest) : longest)
  const k = side / longest
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

/** True when two buffers are byte-identical (a missing buffer counts as equal). */
export function imageDataEqual(w: ImageData | null, p: ImageData | null): boolean {
  if (!w || !p) return true
  if (w.width !== p.width || w.height !== p.height) return false
  const a = w.data
  const b = p.data
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * Tidy a fresh removal: close the AA seam where this cut meets an
 * already-removed region and wipe specks the flood stranded. Both run before
 * defringe so they sample the raw background colors.
 */
export function finishRemoval(working: ImageData, key: KeyColor, defringeStrength: number): void {
  closeSeams(working)
  despeckle(working)
  if (defringeStrength > 0) defringe(working, key, defringeStrength)
}

/**
 * Apply a single-click tool at pixel (ix, iy) in place. `key` is the clicked
 * color (null for 'keep', which restores from `pristine` instead of keying).
 */
export function applyClickTool(
  tool: ClickTool,
  working: ImageData,
  pristine: ImageData | null,
  ix: number,
  iy: number,
  opts: RemoveOptions,
  defringeStrength: number,
): { affected: number; key: KeyColor | null } {
  if (tool === 'keep') {
    return { affected: pristine ? floodRestore(working, pristine, ix, iy, opts) : 0, key: null }
  }
  // magic / remove: contiguous flood-remove at the pixel; remove == magic
  // but seeded by a marker. color: global color key.
  const key = colorAt(working, ix, iy)
  const affected = tool === 'color' ? removeColor(working, key, opts) : floodRemove(working, ix, iy, opts)
  if (affected > 0) finishRemoval(working, key, defringeStrength)
  return { affected, key }
}

/**
 * Status line after a single-click tool ran (`affected` 0 = nothing happened).
 * `wasClear`: the clicked pixel was already transparent, where no tolerance helps.
 */
export function clickToolStatus(tool: ClickTool, affected: number, wasClear: boolean): string {
  const px = `${affected.toLocaleString()} px`
  if (tool === 'keep')
    return affected > 0 ? `Brought back ${px}` : 'Nothing to bring back there. Try another spot or raise Tolerance.'
  if (affected === 0)
    return wasClear ? 'That spot is already transparent.' : 'Nothing there is within tolerance. Try raising it.'
  return `Removed ${px} (${tool === 'color' ? 'this color everywhere' : 'connected area'})`
}

/** The config files arrive before the model and are a few kB: 100% of those is not the download. */
const MODEL_BYTES = 5e6

/** The AI run's progress line. */
export function aiProgressLabel(p: AiProgress): string {
  if (p.phase === 'process') return 'Removing the background…'
  if (p.percent == null || (p.total ?? 0) < MODEL_BYTES) return 'Downloading AI model…'
  // Everything is here; the runtime still has to build the session from it.
  if (p.percent >= 100) return 'Preparing the AI model…'
  return `Downloading AI model (${p.percent}%)`
}

/**
 * Where an auto-trim would crop to, or why it can't: 'empty' (fully
 * transparent) or 'tight' (the padded box is already the frame).
 */
export function trimBounds(
  working: ImageData,
  pad: number,
): { x: number; y: number; w: number; h: number } | 'empty' | 'tight' {
  const bounds = alphaBounds(working)
  if (!bounds) return 'empty'
  const tight =
    bounds.x === pad &&
    bounds.y === pad &&
    bounds.w + 2 * pad === working.width &&
    bounds.h + 2 * pad === working.height
  if (tight) return 'tight'
  return bounds
}

/**
 * The pixels a "Crop to content" download writes: the cutout's alpha bbox with up to
 * `pad` pixels round it, never past the image's own edges — a crop only ever makes
 * the image smaller. The image as is when nothing in it is visible, or when the
 * padded box already covers it (a crop that cuts nothing must not ADD a margin).
 */
export function cropToContent(working: ImageData, pad: number): ImageData {
  const bounds = alphaBounds(working)
  if (!bounds) return working
  const x0 = Math.max(0, bounds.x - pad)
  const y0 = Math.max(0, bounds.y - pad)
  const x1 = Math.min(working.width, bounds.x + bounds.w + pad)
  const y1 = Math.min(working.height, bounds.y + bounds.h + pad)
  if (x0 === 0 && y0 === 0 && x1 === working.width && y1 === working.height) return working
  return cropPad(working, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, 0)
}

/** One edge-refine op: the in-place edit (returns affected px) plus its status lines. */
export interface EdgeOp {
  run: (working: ImageData, key: KeyColor | null) => number
  label: (affected: number) => string
  empty: string
}

/** The rail's edge-refine / recolor ops, each a single history step. */
export const edgeOps = {
  grow: (radius: number): EdgeOp => ({
    run: (w) => growMatte(w, radius),
    label: (n) => `Grew the edge by ${radius}px (${n.toLocaleString()} px)`,
    empty: 'The edge is already filled. Nothing to grow.',
  }),
  shrink: (radius: number): EdgeOp => ({
    run: (w) => shrinkMatte(w, radius),
    label: (n) => `Shrank the edge by ${radius}px (${n.toLocaleString()} px)`,
    empty: 'Nothing to shrink. The edge is already tight.',
  }),
  feather: (radius: number): EdgeOp => ({
    run: (w) => featherAlpha(w, radius),
    label: (n) => `Feathered the edge by ${radius}px (${n.toLocaleString()} px)`,
    empty: 'Nothing to feather.',
  }),
  defringe: (amount: number): EdgeOp => ({
    run: (w, key) => {
      // defringe doesn't report a count; treat any semi-transparent edge as
      // a change so the step commits (the op is a near-no-op otherwise).
      defringe(w, key ?? undefined, amount)
      return alphaBounds(w) ? 1 : 0
    },
    label: () => `Defringed the edges (strength ${amount.toFixed(1)})`,
    empty: 'Nothing to defringe. There are no soft edges.',
  }),
  recolor: (hex: string): EdgeOp => ({
    run: (w) => recolor(w, hex),
    label: (n) => `Recolored ${n.toLocaleString()} px to ${hex}`,
    empty: 'Nothing to recolor. The cutout is empty.',
  }),
}

/** Paint a buffer onto a fresh canvas of its size (null if no 2D context). */
export function imageDataToCanvas(data: ImageData): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = data.width
  canvas.height = data.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.putImageData(data, 0, 0)
  return canvas
}
