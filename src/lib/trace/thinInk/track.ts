// Following a thin line through the raster.
//
// A line is walked along its own direction, a pixel at a time, and at every step re-centred on
// the centroid of the ink across it. That is what a skeleton cannot do: the walk carries its
// direction through a crossing and over a dash gap, so two lines that cross stay two lines, a
// net has no junctions to resolve, and every point is placed to a few hundredths of a pixel.
// A step is one of four things: ON the line (even ground on both sides, the line's own ink),
// COVERED (ink, but something else beside it: a crossing), BLANK (no ink: a dash gap, or the
// end) or FOREIGN (another shape's colour: the end).

import type { Vec } from '../../path/types'
import {
  dist,
  OPAQUE,
  quantile,
  readAcross,
  sampleAt,
  shareOf,
  type Raster,
  type Rgb,
  type ThinInkOptions,
} from './read.ts'

/** The four directions ACROSS a line that are tried. */
const ACROSS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
]
/** How far from the pixel its ground is read. 2 reads a 1px line, 3 one that covers two pixels. */
const GROUND_AT: readonly number[] = [2, 3]

export interface Ridges {
  /** RGB distance from the ground; 0 where the pixel is no ridge. */
  contrast: Float32Array
  /** A pixel of the ground beside it. */
  ground: Int32Array
}

/** Pixels that stand out from one even ground on both sides, in any of four directions. */
export function ridgeMap(img: Raster, o: ThinInkOptions): Ridges {
  const { width: w, height: h, data: D } = img
  const contrast = new Float32Array(w * h)
  const ground = new Int32Array(w * h).fill(-1)
  const d2 = (a: number, b: number): number => {
    const r = D[a * 4] - D[b * 4]
    const g = D[a * 4 + 1] - D[b * 4 + 1]
    const bl = D[a * 4 + 2] - D[b * 4 + 2]
    return r * r + g * g + bl * bl
  }
  const even = o.ground * o.ground
  const link = o.link * o.link
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      if (D[p * 4 + 3] < OPAQUE) continue
      let best = 0
      for (const [dx, dy] of ACROSS) {
        const s = dy * w + dx
        for (const k of GROUND_AT) {
          const e = k + 1
          if (dx !== 0 && (x - e < 0 || x + e >= w)) continue
          if (dy !== 0 && (y - e < 0 || y + e >= h)) continue
          const a = p - k * s
          const c2 = d2(p, a)
          if (c2 < link || c2 <= best) continue
          const b = p + k * s
          if (D[a * 4 + 3] < OPAQUE || D[b * 4 + 3] < OPAQUE) continue
          if (d2(a, b) > even || d2(a, a - s) > even || d2(b, b + s) > even) continue
          const top = (Math.sqrt(c2) + 2) ** 2
          if (d2(p - s, a) > top || d2(p + s, a) > top) continue
          best = c2
          ground[p] = a
        }
      }
      if (best > 0) contrast[p] = Math.sqrt(best)
    }
  }
  return { contrast, ground }
}

/** A point ON a line, with what was read there. */
export interface TrackPoint {
  at: Vec
  /** Distance walked to it. */
  s: number
  ground: Rgb
  peak: Rgb
  contrast: number
  ink: number
}

export interface Track {
  /** The points on the line, in order; crossings and dash gaps are the jumps in `s`. */
  points: TrackPoint[]
  /** Ranges of `s` where the line has no ink: dash gaps. */
  blanks: [number, number][]
  closed: boolean
  /** Steps taken to find it, those past its ends too. */
  steps: number
}

/** Points a direction is read from: a tangent as long as this lags a circle by little. */
const WINDOW = 12

/** Where a walk is heading: a line, or a parabola where the points bend, through the last points. */
function heading(
  points: readonly TrackPoint[],
  from: Vec,
  dir: Vec,
  sign: number,
): (s: number) => { at: Vec; dir: Vec } {
  const last = points.slice(-WINDOW)
  const n = last.length
  const s1 = n > 0 ? last[n - 1].s : 0
  if (n < 4) {
    const p = n > 0 ? last[n - 1].at : from
    return (s) => ({ at: { x: p.x + dir.x * Math.abs(s - s1), y: p.y + dir.y * Math.abs(s - s1) }, dir })
  }
  // Least squares of x and y against s, measured from the last point.
  const m = [0, 0, 0, 0, 0]
  const bx = [0, 0, 0]
  const by = [0, 0, 0]
  for (const { s, at } of last) {
    const u = (s - s1) * sign
    let q = 1
    for (let k = 0; k < 5; k++) {
      m[k] += q
      if (k < 3) {
        bx[k] += q * at.x
        by[k] += q * at.y
      }
      q *= u
    }
  }
  const det2 = m[0] * m[2] - m[1] * m[1]
  const line = (b: number[]): number[] => [(b[0] * m[2] - b[1] * m[1]) / det2, (b[1] * m[0] - b[0] * m[1]) / det2, 0]
  const worst = (cx: number[], cy: number[]): number => {
    let most = 0
    for (const { s, at } of last) {
      const u = (s - s1) * sign
      const d = Math.hypot(cx[0] + cx[1] * u + cx[2] * u * u - at.x, cy[0] + cy[1] * u + cy[2] * u * u - at.y)
      if (d > most) most = d
    }
    return most
  }
  let cx = line(bx)
  let cy = line(by)
  if (n >= 8 && worst(cx, cy) > 0.12) {
    const d =
      m[0] * (m[2] * m[4] - m[3] * m[3]) - m[1] * (m[1] * m[4] - m[3] * m[2]) + m[2] * (m[1] * m[3] - m[2] * m[2])
    if (Math.abs(d) > 1e-6) {
      const solve = (b: number[]): number[] => [
        (b[0] * (m[2] * m[4] - m[3] * m[3]) - m[1] * (b[1] * m[4] - m[3] * b[2]) + m[2] * (b[1] * m[3] - m[2] * b[2])) /
          d,
        (m[0] * (b[1] * m[4] - b[2] * m[3]) - b[0] * (m[1] * m[4] - m[3] * m[2]) + m[2] * (m[1] * b[2] - b[1] * m[2])) /
          d,
        (m[0] * (m[2] * b[2] - m[3] * b[1]) - m[1] * (m[1] * b[2] - m[2] * b[1]) + b[0] * (m[1] * m[3] - m[2] * m[2])) /
          d,
      ]
      cx = solve(bx)
      cy = solve(by)
    }
  }
  // From the last point itself: past a bend the fit lags behind it.
  const at0 = last[n - 1].at
  // A step is a pixel whatever the points' own spacing, or an error in it feeds on itself.
  const speed = Math.hypot(cx[1], cy[1]) || 1
  return (s) => {
    const u = (s - s1) * sign
    const dx = cx[1] + 2 * cx[2] * u
    const dy = cy[1] + 2 * cy[2] * u
    const l = Math.hypot(dx, dy) || 1
    return {
      at: { x: at0.x + (cx[1] * u + cx[2] * u * u) / speed, y: at0.y + (cy[1] * u + cy[2] * u * u) / speed },
      dir: { x: dx / l, y: dy / l },
    }
  }
}

/** Longest stretch of a line a crossing may cover (px): two thin lines at 15° overlap this long. */
const MAX_COVERED = 24
/** How long a crossing may show more ink than the line itself (px). Only a line spread over two
 *  pixel rows can: each row has half its colour, and where others cross it a pixel is covered
 *  whole. Longer, and it is a shape. */
const MAX_DOUBLE = 6
/** Most a point may lie beside where the walk expected it (px). */
const MAX_STRAY = 1

/** Walk one way from a point. `taken` tells where another line already runs that way. */
function walk(
  img: Raster,
  start: TrackPoint,
  dir: Vec,
  sign: 1 | -1,
  seen: readonly TrackPoint[],
  taken: (at: Vec, dir: Vec) => boolean,
  o: ThinInkOptions,
): Track {
  const { width: w, height: h } = img
  // The way back starts from what the way out has read.
  const points: TrackPoint[] = [...seen]
  const own = points.length
  const blanks: [number, number][] = []
  let ref = start
  const inks: number[] = [start.ink]
  /** The ink of the line where it is inked: in a dash, not at its end. */
  let full = start.ink
  let blank = 0
  let covered = 0
  let double = 0
  let lastOn = start.s
  let parallel = 0
  const limit = 4 * (w + h)
  let steps = 0
  for (let k = 1; k <= limit; k++) {
    steps = k
    const s = start.s + sign * k
    const next = heading(points, start.at, dir, sign)(s)
    const { at } = next
    if (at.x < 0 || at.y < 0 || at.x > w || at.y > h) break
    const r = readAcross(img, at, next.dir, o)
    let on = false
    if (r && dist(r.ground, ref.ground) <= 2 * o.ground) {
      if (r.contrast < Math.max(o.link, 0.25 * ref.contrast)) {
        if (++blank > o.gap) break
        continue
      }
      // The same line has the same ink, however it falls on the pixels; its colour may be up to
      // twice as strong where it sits square on them.
      if (r.ink > 1.6 * full || shareOf(r.peak, r.ground, ref.peak, 2.2) === null) break
      on = Math.abs(r.off) <= MAX_STRAY
    } else {
      const c = sampleAt(img, at.x, at.y)
      let share = shareOf(c, ref.ground, ref.peak)
      const halved = full >= 1.5 * ref.contrast
      if (share === null && halved && ++double <= MAX_DOUBLE) share = shareOf(c, ref.ground, ref.peak, 2.05)
      if (share === null) break
      if (share < 0.35) {
        if (++blank > o.gap) break
        continue
      }
    }
    if (blank > 0) {
      blanks.push([s - sign * blank, s - sign])
      blank = 0
    }
    if (!on || !r) {
      if (++covered > MAX_COVERED) break
      continue
    }
    covered = 0
    double = 0
    const p: TrackPoint = {
      at: { x: at.x - next.dir.y * r.off, y: at.y + next.dir.x * r.off },
      s,
      ground: r.ground,
      peak: r.peak,
      contrast: r.contrast,
      ink: r.ink,
    }
    parallel = taken(p.at, next.dir) ? parallel + 1 : 0
    if (parallel >= 3) {
      points.length = Math.max(own, points.length - 2)
      break
    }
    // Round and back at the start, still heading the same way: a closed line.
    const first = seen.length > 0 ? seen[0] : (points[0] ?? start)
    if (k > 12 && Math.hypot(p.at.x - first.at.x, p.at.y - first.at.y) <= 0.75 && first !== p) {
      const second = points[own + 1]
      if (second && (second.at.x - first.at.x) * next.dir.x + (second.at.y - first.at.y) * next.dir.y > 0)
        return { points: points.slice(own), blanks, closed: true, steps }
    }
    points.push(p)
    lastOn = s
    inks.push(r.ink)
    if (inks.length <= 32) full = quantile(inks, 0.9)
    ref = { ...p, peak: p.contrast >= ref.contrast ? p.peak : ref.peak, contrast: Math.max(p.contrast, ref.contrast) }
  }
  return {
    points: points.slice(own),
    blanks: blanks.filter(([, b]) => (sign > 0 ? b < lastOn : b > lastOn)),
    closed: false,
    steps,
  }
}

const RAYS = 48
const RAY = 10

/** The line through a pixel, followed both ways; null when there is none. */
export function track(
  img: Raster,
  p: number,
  ground: Rgb,
  taken: (at: Vec, dir: Vec) => boolean,
  o: ThinInkOptions,
): Track | null {
  const { width: w } = img
  const from = { x: (p % w) + 0.5, y: Math.floor(p / w) + 0.5 }
  const ink = sampleAt(img, from.x, from.y)
  // The ray with the most of the line's ink along it.
  let best = 0
  let dir: Vec | null = null
  for (let k = 0; k < RAYS; k++) {
    const a = (2 * Math.PI * k) / RAYS
    const d = { x: Math.cos(a), y: Math.sin(a) }
    let sum = 0
    for (let t = 1; t <= RAY; t++) {
      const share = shareOf(sampleAt(img, from.x + d.x * t, from.y + d.y * t), ground, ink)
      if (share === null) break
      sum += Math.min(1, Math.max(0, share))
    }
    if (sum > best) {
      best = sum
      dir = d
    }
  }
  if (!dir || best < RAY / 3) return null
  // The seed itself may lie in a crossing, or at the end of a dash: start from the fullest of
  // the clean readings along the ray.
  let start: TrackPoint | null = null
  for (let k = 0; k < 3 * (RAY + 1); k++) {
    // Half a pixel to either side as well: a line two pixels wide has its middle between them.
    const t = Math.floor(k / 3)
    const n = ((k % 3) - 1) / 2
    const at = { x: from.x + dir.x * t - dir.y * n, y: from.y + dir.y * t + dir.x * n }
    const r = readAcross(img, at, dir, o)
    if (!r || r.contrast < o.link || Math.abs(r.off) > MAX_STRAY || dist(r.ground, ground) > 2 * o.ground) continue
    if (shareOf(r.peak, ground, ink, 2.2) === null || (start && r.ink <= start.ink)) continue
    start = {
      at: { x: at.x - dir.y * r.off, y: at.y + dir.x * r.off },
      s: 0,
      ground: r.ground,
      peak: r.peak,
      contrast: r.contrast,
      ink: r.ink,
    }
  }
  if (!start) return null
  const out = walk(img, start, dir, 1, [start], taken, o)
  if (out.closed) return { ...out, points: [start, ...out.points] }
  // The way back, heading where the way out came from.
  const seen = [...out.points.slice(0, WINDOW - 1).reverse(), start]
  const back = walk(img, start, { x: -dir.x, y: -dir.y }, -1, seen, taken, o)
  return {
    points: [...back.points.reverse(), start, ...out.points],
    blanks: [...back.blanks.map(([a, b]): [number, number] => [b, a]).reverse(), ...out.blanks],
    closed: false,
    steps: out.steps + back.steps,
  }
}
