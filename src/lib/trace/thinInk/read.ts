// Reading a thin line off the raster: colours at a point, and the ink across a line.

import type { Vec } from '../../path/types'

export type Raster = { width: number; height: number; data: Uint8ClampedArray }
export type Rgb = [number, number, number]

export interface ThinInkOptions {
  /** Largest RGB distance between the two sides of a line, and along each side: an even ground. */
  ground: number
  /** RGB distance from the ground from which a pixel is part of a ridge. */
  link: number
  /** Smallest ink of a line: RGB distance from the ground integrated ACROSS it (a pixel of
   *  #ccc on white is 88), so that a line reads the same wherever it falls on the pixel grid.
   *  JPEG at quality 75 to 90 draws false ones of up to 65 beside a soft shadow. */
  minInk: number
  /** Pixels a line may skip between two of its dashes. */
  gap: number
  /** Smallest length of a line (px), and in widths of the line. */
  minLength: number
  minAspect: number
  /** How far across the picture (px) one line of an ink has to reach for any of them to be
   *  drawn: under it they are the strokes of small letters, and two letters of a word are worse
   *  than none. */
  minReach: number
}

export const DEFAULT_THIN_INK: ThinInkOptions = {
  ground: 12,
  link: 16,
  minInk: 70,
  gap: 4,
  minLength: 20,
  minAspect: 12,
  minReach: 64,
}

/** Alpha from which a pixel is opaque: the colours of a line on transparency are not its own. */
export const OPAQUE = 250

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
export const rgbOf = (D: Uint8ClampedArray, i: number): Rgb => [D[i * 4], D[i * 4 + 1], D[i * 4 + 2]]
export const dist = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export const quantile = (v: readonly number[], q: number): number => {
  if (v.length === 0) return 0
  const s = [...v].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

/** The source at a point (pixel centres at +0.5), bilinear, clamped to the raster. */
export function sampleAt(img: Raster, x: number, y: number): Rgb {
  const { width: w, height: h, data: D } = img
  const fx = Math.max(0, Math.min(w - 1, x - 0.5))
  const fy = Math.max(0, Math.min(h - 1, y - 0.5))
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = Math.min(w - 1, x0 + 1)
  const y1 = Math.min(h - 1, y0 + 1)
  const c = (k: number): number =>
    lerp(
      lerp(D[(y0 * w + x0) * 4 + k], D[(y0 * w + x1) * 4 + k], fx - x0),
      lerp(D[(y1 * w + x0) * 4 + k], D[(y1 * w + x1) * 4 + k], fx - x0),
      fy - y0,
    )
  return [c(0), c(1), c(2)]
}

/** RGB distance from the way between a line's ground and its ink at which a colour is another shape's. */
const OFF_LINE = 30

/** Share of a line's ink in a colour: 0 on its ground, 1 at its peak, null off the way between
 *  them (another shape) or further than `past` along it (a stronger one). */
export function shareOf(c: Rgb, ground: Rgb, peak: Rgb, past = 1.3): number | null {
  const u: Rgb = [peak[0] - ground[0], peak[1] - ground[1], peak[2] - ground[2]]
  const v: Rgb = [c[0] - ground[0], c[1] - ground[1], c[2] - ground[2]]
  const t = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (u[0] ** 2 + u[1] ** 2 + u[2] ** 2 || 1)
  const off = Math.hypot(v[0] - t * u[0], v[1] - t * u[1], v[2] - t * u[2])
  return off > OFF_LINE || t > past ? null : t
}

/** Reach of the reading across a line (px each way): ink up to 2, ground beyond. */
const REACH = 3
const STEP = 0.25

export interface Across {
  /** The colour beside the line. */
  ground: Rgb
  /** The strongest colour across it, and its RGB distance from the ground. */
  peak: Rgb
  contrast: number
  /** RGB distance from the ground, integrated across the line. */
  ink: number
  /** The centroid of that ink, along the normal (−dir.y, dir.x). */
  off: number
}

const SAMPLES = (2 * REACH) / STEP + 1
/** Colours across the line, reused: this is read at every step of every walk. */
const profile = new Float64Array(SAMPLES * 3)

/** The profile across a line through `at` running along `dir`; null where its ground is uneven. */
export function readAcross(img: Raster, at: Vec, dir: Vec, o: ThinInkOptions): Across | null {
  const { width: w, height: h, data: D } = img
  const read = (i: number): void => {
    const t = i * STEP - REACH
    const fx = Math.max(0, Math.min(w - 1, at.x - dir.y * t - 0.5))
    const fy = Math.max(0, Math.min(h - 1, at.y + dir.x * t - 0.5))
    const x0 = Math.floor(fx)
    const y0 = Math.floor(fy)
    const x1 = Math.min(w - 1, x0 + 1)
    const top = y0 * w
    const low = Math.min(h - 1, y0 + 1) * w
    for (let k = 0; k < 3; k++)
      profile[i * 3 + k] = lerp(
        lerp(D[(top + x0) * 4 + k], D[(top + x1) * 4 + k], fx - x0),
        lerp(D[(low + x0) * 4 + k], D[(low + x1) * 4 + k], fx - x0),
        fy - y0,
      )
  }
  const apart = (i: number, r: number, g: number, b: number): number =>
    Math.hypot(profile[i * 3] - r, profile[i * 3 + 1] - g, profile[i * 3 + 2] - b)
  const between = (i: number, j: number): number => apart(i, profile[j * 3], profile[j * 3 + 1], profile[j * 3 + 2])
  const end = SAMPLES - 1
  const inner = 0.5 / STEP
  for (const i of [0, end, inner, end - inner]) read(i)
  if (between(0, end) > o.ground || between(0, inner) > o.ground || between(end, end - inner) > o.ground) return null
  const mid = (k: number): number => (profile[k] + profile[end * 3 + k]) / 2
  const ground: Rgb = [mid(0), mid(1), mid(2)]
  let peak = ground
  let contrast = 0
  for (let i = 0; i < SAMPLES; i++) {
    if (i !== 0 && i !== end && i !== inner && i !== end - inner) read(i)
    const d = apart(i, ground[0], ground[1], ground[2])
    if (d > contrast) {
      contrast = d
      peak = [profile[i * 3], profile[i * 3 + 1], profile[i * 3 + 2]]
    }
  }
  if (contrast < 1) return { ground, peak, contrast, ink: 0, off: 0 }
  let ink = 0
  let off = 0
  for (let i = 0; i < SAMPLES; i++) {
    let d = 0
    for (let k = 0; k < 3; k++) d += (profile[i * 3 + k] - ground[k]) * (peak[k] - ground[k])
    d = Math.max(0, d / contrast) * STEP
    ink += d
    off += d * (i * STEP - REACH)
  }
  return { ground, peak, contrast, ink, off: off / ink }
}
