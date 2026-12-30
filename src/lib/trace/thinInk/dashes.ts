// Reading the dash pattern of a line: how long its dashes and gaps are, and where they start.
//
// At a few pixels a dash the raster shows no dash and no gap, only ink that swells and fades. Its
// period and phase are exact all the same, being read over the whole line, and so is the share of
// it that is dash: a square wave of share D swings by 2·sin(πD)/πD of its mean, less what the pixels
// blur away of it.

import type { SubPath } from '../../path/types'
import { measurePath, pointAt, slicePath, type MeasuredPath } from '../../path/dash.ts'
import { sampleAt, shareOf, type Raster, type Rgb } from './read.ts'

export interface Dashes {
  /** Length of a dash and its gap together (px), and the share of it that is dash. */
  period: number
  share: number
  /** Where along the path a dash starts, in [0, period). */
  start: number
  /** Where a closed path is opened. */
  cut: number
  /** Share of the ink's variation along the line that the pattern explains. */
  explained: number
}

/** The spacing of the readings along a line, and the reach across it (px). */
const STEP = 0.25
const REACH = 1.75
/** Periods looked for (px): under the first the raster shows an even grey. */
const PERIODS: readonly [number, number] = [2.6, 48]
/** Periods a line has to run through for its pattern to be one. */
const MIN_REPEATS = 4
/** Least share of the ink's variation along the line that the pattern has to explain. */
const EXPLAINED = 0.6
/** Shares of dash that are drawn as dashes. */
const SHARES: readonly [number, number] = [0.12, 0.92]

/** Ink along a line, relative to its peak; NaN where another shape covers it. */
function inkAlong(img: Raster, path: MeasuredPath, ground: Rgb, peak: Rgb): Float64Array {
  const out = new Float64Array(Math.floor(path.length / STEP))
  for (let i = 0; i < out.length; i++) {
    const { at, dir } = pointAt(path, (i + 0.5) * STEP)
    let sum = 0
    for (let t = -REACH; t <= REACH; t += 0.5) {
      const share = shareOf(sampleAt(img, at.x - dir.y * t, at.y + dir.x * t), ground, peak, 1.5)
      if (share === null) {
        sum = Number.NaN
        break
      }
      sum += Math.max(0, share) * 0.5
    }
    out[i] = sum
  }
  // Where another line crosses there is more ink than this one has.
  const known = [...out].filter((v) => !Number.isNaN(v)).sort((a, b) => a - b)
  const top = 1.35 * (known[Math.floor(0.85 * known.length)] ?? 0)
  return out.map((v) => (v > top ? Number.NaN : v))
}

/** Swing and phase of the wave of one period in the ink, and the mean. */
function wave(ink: Float64Array, period: number, from: number): { mean: number; swing: number; phase: number } {
  // Least squares of 1, cos and sin: the covered stretches leave the three correlated.
  const m = [0, 0, 0, 0, 0, 0]
  const b = [0, 0, 0]
  const k = (2 * Math.PI) / period
  for (let i = 0; i < ink.length; i++) {
    const v = ink[(i + from) % ink.length]
    if (Number.isNaN(v)) continue
    const c = Math.cos(k * (i + 0.5) * STEP)
    const s = Math.sin(k * (i + 0.5) * STEP)
    m[0]++
    m[1] += c
    m[2] += s
    m[3] += c * c
    m[4] += c * s
    m[5] += s * s
    b[0] += v
    b[1] += v * c
    b[2] += v * s
  }
  const [n, c, s, cc, cs, ss] = m
  const det = n * (cc * ss - cs * cs) - c * (c * ss - cs * s) + s * (c * cs - cc * s)
  if (Math.abs(det) < 1e-9) return { mean: 0, swing: 0, phase: 0 }
  const mean = (b[0] * (cc * ss - cs * cs) - c * (b[1] * ss - cs * b[2]) + s * (b[1] * cs - cc * b[2])) / det
  const x = (n * (b[1] * ss - cs * b[2]) - b[0] * (c * ss - cs * s) + s * (c * b[2] - b[1] * s)) / det
  const y = (n * (cc * b[2] - b[1] * cs) - c * (c * b[2] - b[1] * s) + b[0] * (c * cs - cc * s)) / det
  return { mean, swing: Math.hypot(x, y), phase: Math.atan2(y, x) }
}

/** The strongest period within [lo, hi]. */
function strongest(ink: Float64Array, lo: number, hi: number, from: number): number {
  const length = ink.length * STEP
  let best = 0
  let top = -1
  // A quarter turn of phase over the whole line from one to the next.
  for (let f = 1 / hi; f <= 1 / lo; f += 1 / (4 * length)) {
    const { swing } = wave(ink, 1 / f, from)
    if (swing > top) {
      top = swing
      best = 1 / f
    }
  }
  for (let step = 1 / (8 * length); step > 1e-3 / length; step /= 2)
    for (const f of [1 / best - step, 1 / best + step]) {
      if (f <= 0) continue
      const { swing } = wave(ink, 1 / f, from)
      if (swing > top) {
        top = swing
        best = 1 / f
      }
    }
  return best
}

/** Share of a wave's swing that is left once pixels have averaged it and it is read between them. */
const kept = (period: number): number => {
  const x = Math.PI / period
  const once = Math.sin(x) / x
  return once * once * once
}

/** The share of dash that gives a swing of `ratio` times the mean. */
function shareFor(ratio: number): number {
  let [lo, hi] = [0, 1]
  for (let i = 0; i < 40; i++) {
    const d = (lo + hi) / 2
    if ((2 * Math.sin(Math.PI * d)) / (Math.PI * d) > ratio) lo = d
    else hi = d
  }
  return (lo + hi) / 2
}

/** The dashes of a line; null when its ink has no steady pattern. `near` is the period to expect. */
export function readDashes(img: Raster, sub: SubPath, ground: Rgb, peak: Rgb, near?: number): Dashes | null {
  const path = measurePath(sub)
  const { length } = path
  if (length < MIN_REPEATS * PERIODS[0]) return null
  const ink = inkAlong(img, path, ground, peak)
  const known = ink.filter((v) => !Number.isNaN(v))
  if (known.length < ink.length / 2) return null
  const range: [number, number] = near
    ? [near * 0.98, near * 1.02]
    : [PERIODS[0], Math.min(PERIODS[1], length / MIN_REPEATS)]
  if (range[0] >= range[1]) return null
  let period = strongest(ink, range[0], range[1], 0)
  let from = 0
  if (path.closed) {
    // The pattern starts where the line was begun, and need not close up there.
    let top = -1
    for (let c = 0; c < ink.length; c += Math.max(1, Math.round(period / (2 * STEP)))) {
      const { swing } = wave(ink, period, c)
      if (swing > top * 1.001) {
        top = swing
        from = c
      }
    }
    period = strongest(ink, period * 0.98, period * 1.02, from)
  }
  const { mean, swing, phase } = wave(ink, period, from)
  if (mean <= 0) return null
  // What a pattern of this period explains: the ink's mean at each point of it.
  const bins = Math.max(6, Math.round(period / STEP / 2))
  const sum = new Float64Array(bins)
  const count = new Float64Array(bins)
  const binOf = (i: number): number => Math.floor(((((i + 0.5) * STEP) % period) / period) * bins)
  const at = (i: number): number => ink[(i + from) % ink.length]
  for (let i = 0; i < ink.length; i++)
    if (!Number.isNaN(at(i))) {
      sum[binOf(i)] += at(i)
      count[binOf(i)]++
    }
  const average = known.reduce((a, b) => a + b, 0) / known.length
  let all = 0
  let left = 0
  for (let i = 0; i < ink.length; i++)
    if (!Number.isNaN(at(i))) {
      all += (at(i) - average) ** 2
      left += (at(i) - sum[binOf(i)] / count[binOf(i)]) ** 2
    }
  const explained = all > 0 ? 1 - left / all : 0
  if (explained < EXPLAINED) return null
  const share = shareFor(swing / mean / kept(period))
  if (share < SHARES[0] || share > SHARES[1]) return null
  const start = (phase / (2 * Math.PI)) * period - (share * period) / 2
  return { period, share, start: ((start % period) + period) % period, cut: from * STEP, explained }
}

/** A pattern that explains this much runs through the whole line. */
const THROUGH = 0.8

/**
 * The dashes of a line whose period is known, in two pieces where the pattern begins anew on the
 * way: a circle's does where the circle was begun, wherever along this arc of it that is.
 */
export function readRuns(
  img: Raster,
  sub: SubPath,
  ground: Rgb,
  peak: Rgb,
  near: number,
): { sub: SubPath; dashes: Dashes }[] | null {
  const whole = readDashes(img, sub, ground, peak, near)
  const one = whole && [{ sub, dashes: whole }]
  const path = measurePath(sub)
  if (path.closed || (whole && whole.explained >= THROUGH) || path.length < 2 * MIN_REPEATS * near) return one
  const ink = inkAlong(img, path, ground, peak)
  const least = Math.ceil((MIN_REPEATS * near) / STEP)
  let at = 0
  let top = 0
  for (let c = least; c <= ink.length - least; c += Math.max(1, Math.round(near / (4 * STEP)))) {
    const swing = c * wave(ink.subarray(0, c), near, 0).swing + (ink.length - c) * wave(ink.subarray(c), near, 0).swing
    if (swing > top) {
      top = swing
      at = c * STEP
    }
  }
  const halves = [slicePath(path, 0, at), slicePath(path, at, path.length)].map((s) => {
    const dashes = s && readDashes(img, s, ground, peak, near)
    return dashes ? { sub: s, dashes } : null
  })
  const [a, b] = halves
  if (!a || !b) return one
  const both = (a.dashes.explained * at + b.dashes.explained * (path.length - at)) / path.length
  return both > (whole?.explained ?? 0) + 0.05 ? [a, b] : one
}

/** The path cut so that a pattern begun at each piece's first point draws the dashes where they are. */
export function dashedPath(sub: SubPath, { period, share, start, cut }: Dashes): SubPath[] {
  const path = measurePath(sub)
  const pieces: (SubPath | null)[] = []
  // The rest of a dash that began before the line did.
  const rest = start + share * period - period
  if (rest > 0.05) pieces.push(slicePath(path, cut, cut + rest))
  pieces.push(slicePath(path, cut + start, cut + path.length))
  return pieces.filter((p) => p !== null)
}
