// Thin ink in colour art: lines about a pixel wide that the segmenters lose.
//
// Neither segmenter can hold a 1px line whose colour lies between two others. The palette
// path reads a grey line on white, in art that also has black, as the anti-aliasing of a
// black edge and routes it to white; the smoothness path marks the whole line as edge and
// floods it from the sides. Both rules are right about what they were written for. What
// tells a line from an edge is LOCAL: an anti-aliased pixel lies between the colours on its
// two sides, and a line's pixel has the same colour on both.
//
// So the line is read here from the raster, taken OUT of the picture before the regions are
// traced, and drawn over them again as a ribbon of constant width:
//
//   ridges       pixels that stand out from an even ground on both sides (ridgeMap);
//   lines        ridges chained across the gaps of a dashed line, long enough, and LOST by
//                the segmentation that ran (thinLines);
//   base         the picture with the lines painted out, which is what is segmented again;
//   ribbons      the centreline engine's paths over the lines, each with the width that
//                carries the ink measured across it, as one filled path per colour.
//
// Art with no lost line returns null and is traced exactly as before.
// Design notes and measurements: docs/vectorization-benchmarks.md §50.

import type { PathItem, PathNode, SubPath, Vec } from '../path/types'
import type { PaletteColor } from './types'
import type { PlanarFitOptions } from './planarFit/options.ts'
import { splitSegmentAt } from '../path/geometry.ts'
import { monoLabels } from './mono.ts'
import { traceCenterline } from './centerline/index.ts'

type Raster = { width: number; height: number; data: Uint8ClampedArray }
type Rgb = [number, number, number]

export interface ThinInkOptions {
  /** Largest RGB distance between the two sides of a line, and along each side: an even ground. */
  ground: number
  /** RGB distance from the ground at which a ridge pixel starts a line. */
  seed: number
  /** The same for a pixel that only continues one (a dash's end). */
  link: number
  /** Pixels a line may skip between two of its dashes. */
  gap: number
  /** Smallest extent of a line (px). */
  minLength: number
  /** Smallest share of the way to another palette colour (see `inkShare`). */
  minShare: number
  /** Smallest contrast of a line over the unevenness of its ground: JPEG ringing sits on ripples. */
  minOverRipple: number
}

export const DEFAULT_THIN_INK: ThinInkOptions = {
  ground: 12,
  seed: 40,
  link: 16,
  gap: 2,
  minLength: 16,
  minShare: 0.3,
  minOverRipple: 25,
}

/** The four directions ACROSS a line that are tried. */
const ACROSS: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
]
/** How far from the pixel its ground is read. 2 reads a 1px line, 3 one that covers two pixels. */
const REACH: readonly number[] = [2, 3]
const OPAQUE = 250
/** RGB distance from the segment between two colours at which a pixel counts as their mix. */
const MIX_EPS = 14

interface Ridges {
  /** RGB distance from the ground; 0 where the pixel is no ridge. */
  contrast: Float32Array
  /** A pixel of the ground beside it. */
  ground: Int32Array
}

export function ridgeMap(img: Raster, o: ThinInkOptions = DEFAULT_THIN_INK): Ridges {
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
        for (const k of REACH) {
          const e = k + 1
          if (x - e < 0 || x + e >= w || (dy !== 0 && (y - e < 0 || y + e >= h))) continue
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

/** One line, or one connected net of lines: the ridge pixels, and the pixels bridging its gaps. */
interface ThinLine {
  pixels: number[]
  bridges: number[]
}

const rgbOf = (D: Uint8ClampedArray, i: number): Rgb => [D[i * 4], D[i * 4 + 1], D[i * 4 + 2]]
const dist = (a: Rgb, b: Rgb): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/**
 * How far a line's colour is on the way from its ground to the nearest palette colour that
 * could explain it as a mix: 1 when none does. Two shapes that abut let a quarter of what lies
 * beneath them through (coverage a next to 1 − a leaves a(1 − a) open), a hairline the renderer
 * drew and the artist did not; JPEG ringing beside an edge is as faint. Ink worth drawing back
 * goes further than that.
 */
function inkShare(ground: Rgb, ink: Rgb, palette: readonly PaletteColor[]): { share: number; toward: Rgb | null } {
  let share = 1
  let toward: Rgb | null = null
  for (const c of palette) {
    const v: Rgb = [c.r - ground[0], c.g - ground[1], c.b - ground[2]]
    const len2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2
    if (len2 < 1) continue
    const u: Rgb = [ink[0] - ground[0], ink[1] - ground[1], ink[2] - ground[2]]
    const t = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / len2
    if (t <= 0 || t >= share) continue
    if (Math.hypot(u[0] - t * v[0], u[1] - t * v[1], u[2] - t * v[2]) > MIX_EPS) continue
    share = t
    toward = [c.r, c.g, c.b]
  }
  return { share, toward }
}

/** Largest RGB distance from the ground within `RING_REACH`: the edge whose ringing a ridge may be. */
const RING_REACH = 8
function strongestNear(img: Raster, p: number, ground: Rgb): number {
  const { width: w, height: h, data: D } = img
  const x = p % w
  const y = (p - x) / w
  let best = 1
  for (let Y = Math.max(0, y - RING_REACH); Y <= Math.min(h - 1, y + RING_REACH); Y++)
    for (let X = Math.max(0, x - RING_REACH); X <= Math.min(w - 1, x + RING_REACH); X++) {
      const d = dist(rgbOf(D, Y * w + X), ground)
      if (d > best) best = d
    }
  return best
}

const quantile = (v: number[], q: number): number => {
  if (v.length === 0) return 0
  const s = [...v].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

/** A kept stretch of a line may be this much stronger than its lost ones: it sits square on the
 *  pixels where they straddle two. A black outline beside a grey line is stronger again. */
const SAME_LINE = 1.6

/** The lines the segmentation lost: ridges it labelled as their ground, chained, long enough,
 *  and strong enough to be ink. */
function thinLines(
  img: Raster,
  ridges: Ridges,
  labels: Int32Array,
  palette: readonly PaletteColor[],
  minPixels: number,
  o: ThinInkOptions,
): ThinLine[] {
  const { width: w, height: h, data: D } = img
  const { contrast, ground } = ridges
  const lost = (p: number): boolean => {
    const c = palette[labels[p]]
    if (!c || labels[p] === labels[ground[p]]) return true
    // Labelled as something else: still lost when that colour is nearer the ground than the ink.
    const g = rgbOf(D, ground[p])
    const u = rgbOf(D, p).map((v, k) => v - g[k])
    const v = [c.r - g[0], c.g - g[1], c.b - g[2]]
    return u[0] * v[0] + u[1] * v[1] + u[2] * v[2] < 0.5 * (u[0] ** 2 + u[1] ** 2 + u[2] ** 2)
  }
  // Chained over LOST pixels only: a line meets the shapes it ends in, and their own outline
  // is a ridge too where it is thin, but one the segmentation kept.
  const taken = new Uint8Array(w * h)
  const reach = o.gap + 1
  const chain = (from: readonly number[], accept: (p: number) => boolean): ThinLine => {
    const pixels: number[] = []
    const bridges: number[] = []
    const stack = [...from]
    for (const p of from) taken[p] = 1
    while (stack.length > 0) {
      const p = stack.pop()!
      pixels.push(p)
      const x = p % w
      const y = (p - x) / w
      for (let r = 1; r <= reach; r++)
        for (let dy = -r; dy <= r; dy++)
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
            const X = x + dx
            const Y = y + dy
            if (X < 0 || Y < 0 || X >= w || Y >= h) continue
            const q = Y * w + X
            if (taken[q] || !accept(q)) continue
            taken[q] = 1
            stack.push(q)
            for (let k = 1; k < r; k++) bridges.push(Math.round(y + (dy * k) / r) * w + Math.round(x + (dx * k) / r))
          }
    }
    return { pixels, bridges }
  }
  const extent = (pixels: readonly number[]): number => {
    let x0 = w
    let x1 = 0
    let y0 = h
    let y1 = 0
    for (const p of pixels) {
      const x = p % w
      const y = (p - x) / w
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
    return Math.max(x1 - x0, y1 - y0) + 1
  }
  /** How uneven the ground is beside a line: the second smallest step to a neighbour. */
  const ripple = (p: number): number => {
    const g = ground[p]
    const at = rgbOf(D, g)
    const x = g % w
    const steps = [g - w, g + w, x > 0 ? g - 1 : g, x < w - 1 ? g + 1 : g]
    return quantile(
      steps.filter((q) => q >= 0 && q < w * h).map((q) => dist(at, rgbOf(D, q))),
      0.25,
    )
  }

  const out: ThinLine[] = []
  for (let s = 0; s < contrast.length; s++) {
    if (taken[s] || contrast[s] < o.seed || !lost(s)) continue
    const line = chain([s], (q) => contrast[q] >= o.link && lost(q))
    if (extent(line.pixels) < o.minLength || line.pixels.length < minPixels) continue
    // The ink is read off the line's strongest pixels: the others are partly ground.
    const strong = quantile(
      line.pixels.map((p) => contrast[p]),
      0.75,
    )
    if (strong < o.seed || strong < o.minOverRipple * quantile(line.pixels.map(ripple), 0.5)) continue
    const shares = line.pixels
      .filter((p) => contrast[p] >= strong)
      .map((p) => {
        const g = rgbOf(D, ground[p])
        return Math.min(inkShare(g, rgbOf(D, p), palette).share, contrast[p] / strongestNear(img, p, g))
      })
    if (quantile(shares, 0.5) < o.minShare) continue
    // The stretches of the same line that were kept come along, so it is drawn once and whole.
    const rest = chain(line.pixels, (q) => contrast[q] >= o.link && contrast[q] <= SAME_LINE * strong)
    out.push({ pixels: rest.pixels, bridges: [...line.bridges, ...rest.bridges] })
  }
  return out
}

// --- taking the lines out ----------------------------------------------------------

/** RGB distance from the way between a line's ground and its ink at which a colour is another shape's. */
const OFF_LINE = 30
/** How far past the ink on that way it may be: the peak is a high quantile, not the maximum. */
const PAST_INK = 1.3

/** Share of a line's ink in a colour: 0 on its ground, 1 at its peak, null on another shape. */
function shareOf(c: Rgb, ground: Rgb, peak: Rgb): number | null {
  const u: Rgb = [peak[0] - ground[0], peak[1] - ground[1], peak[2] - ground[2]]
  const v: Rgb = [c[0] - ground[0], c[1] - ground[1], c[2] - ground[2]]
  const t = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (u[0] ** 2 + u[1] ** 2 + u[2] ** 2 || 1)
  const off = Math.hypot(v[0] - t * u[0], v[1] - t * u[1], v[2] - t * u[2])
  return off > OFF_LINE || t > PAST_INK ? null : t
}

/**
 * `img` with the lines the strokes will draw set to the ground beside them. Only pixels on the
 * way from the ground to the ink are touched, and none next to another shape: an outline's own
 * anti-aliasing is on that way too, and taking it out notches the outline.
 */
function paintOut(img: Raster, strokes: readonly Stroke[], o: ThinInkOptions): Raster {
  const { width: w, height: h, data: D } = img
  const data = D.slice()
  for (const { sub, ground, peak } of strokes) {
    const share = (x: number, y: number): number | null =>
      x < 0 || y < 0 || x >= w || y >= h ? 0 : shareOf(rgbOf(D, y * w + x), ground, peak)
    for (const { at, dir } of samplePath(sub, 0.5)) {
      // A shaded ground changes along the line.
      const local = groundAt(img, at, dir, o)
      const paint = local && dist(local, ground) <= 2 * o.ground ? local : ground
      for (let y = Math.floor(at.y) - 1; y <= Math.floor(at.y) + 1; y++)
        for (let x = Math.floor(at.x) - 1; x <= Math.floor(at.x) + 1; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h || share(x, y) === null) continue
          if ([share(x - 1, y), share(x + 1, y), share(x, y - 1), share(x, y + 1)].includes(null)) continue
          for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = paint[k]
        }
    }
  }
  return { width: w, height: h, data }
}

// --- drawing them back --------------------------------------------------------------

interface Stroke {
  sub: SubPath
  length: number
  ground: Rgb
  /** The strongest colour the line reaches. */
  peak: Rgb
  /** RGB distance integrated across the line, averaged along it (dash gaps included). */
  mass: number
  /** The same where the line is inked: in a dash, not in the gap after it. */
  full: number
  /** Share of the path with one even ground on both sides. */
  even: number
  /** How much the ink mass varies along the path once dashes are averaged over (relative). */
  unsteady: number
  ink: Rgb
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

function bezierAt(a: PathNode, b: PathNode, t: number): { at: Vec; dir: Vec } {
  const line = !a.hOut && !b.hIn
  const c1 = line ? { x: lerp(a.x, b.x, 1 / 3), y: lerp(a.y, b.y, 1 / 3) } : (a.hOut ?? a)
  const c2 = line ? { x: lerp(a.x, b.x, 2 / 3), y: lerp(a.y, b.y, 2 / 3) } : (b.hIn ?? b)
  const u = 1 - t
  const at = {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  }
  const dx = u * u * (c1.x - a.x) + 2 * u * t * (c2.x - c1.x) + t * t * (b.x - c2.x)
  const dy = u * u * (c1.y - a.y) + 2 * u * t * (c2.y - c1.y) + t * t * (b.y - c2.y)
  const l = Math.hypot(dx, dy) || 1
  return { at, dir: { x: dx / l, y: dy / l } }
}

/** Points about `step` apart along a sub-path, with the direction there. */
function samplePath(sp: SubPath, step: number): { at: Vec; dir: Vec }[] {
  const out: { at: Vec; dir: Vec }[] = []
  const n = sp.nodes.length
  for (let s = 0; s < (sp.closed ? n : n - 1); s++) {
    const a = sp.nodes[s]
    const b = sp.nodes[(s + 1) % n]
    const k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
    for (let i = 0; i < k; i++) out.push(bezierAt(a, b, (i + 0.5) / k))
  }
  return out
}

/** The source at a point (pixel centres at +0.5), bilinear, clamped to the raster. */
function sampleAt(img: Raster, x: number, y: number): Rgb {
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

/** Reach of the reading across a line (px each way). */
const HALF = 3

/** The even ground beside a path at a point, or null where its two sides differ. */
function groundAt(img: Raster, at: Vec, dir: Vec, o: ThinInkOptions): Rgb | null {
  const a = sampleAt(img, at.x - dir.y * HALF, at.y + dir.x * HALF)
  const b = sampleAt(img, at.x + dir.y * HALF, at.y - dir.x * HALF)
  return dist(a, b) > o.ground ? null : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
}

/** The stretch of an open path between two places on it, each a segment and a parameter. */
function stretch(nodes: readonly PathNode[], from: [number, number], to: [number, number]): SubPath {
  const out: PathNode[] = []
  // The start of a segment is the end of the one before: a segment of no length has no direction.
  if (to[1] === 0 && to[0] > from[0]) to = [to[0] - 1, 1]
  for (let i = from[0]; i <= to[0]; i++) {
    let a = { ...nodes[i] }
    let b = { ...nodes[i + 1] }
    if (i === to[0] && to[1] < 1) {
      const cut = splitSegmentAt(a, b, to[1])
      a = { ...a, hOut: cut.aHOut }
      b = cut.mid
    }
    if (i === from[0] && from[1] > 0) {
      const t = i === to[0] ? from[1] / to[1] : from[1]
      const cut = splitSegmentAt(a, b, t)
      a = cut.mid
      b = { ...b, hIn: cut.bHIn }
    }
    if (out.length > 0) out[out.length - 1].hOut = a.hOut
    else out.push(a)
    out.push(b)
  }
  out[0].hIn = null
  out[out.length - 1].hOut = null
  return { nodes: out, closed: false }
}

/** The colour a high quantile of the samples reaches from their ground: the line's own, or nearest it. */
function peakOf(samples: readonly { c: Rgb; g: Rgb }[]): Rgb {
  const ordered = [...samples].sort((a, b) => dist(a.c, a.g) - dist(b.c, b.g))
  return ordered[Math.floor(0.9 * (ordered.length - 1))].c
}

/**
 * A line that runs from one shape into the next, or out of the far side of one, is one path to
 * the centreline engine and two lines in the picture: cut it into the stretches that lie on one
 * ground with nothing but the line between them.
 */
function splitByGround(img: Raster, sub: SubPath, o: ThinInkOptions): SubPath[] {
  const nodes = sub.closed ? [...sub.nodes, { ...sub.nodes[0] }] : sub.nodes
  const samples: { place: [number, number]; c: Rgb; g: Rgb | null }[] = []
  for (let i = 0; i + 1 < nodes.length; i++) {
    const n = Math.max(2, Math.ceil(Math.hypot(nodes[i + 1].x - nodes[i].x, nodes[i + 1].y - nodes[i].y)))
    for (let k = 0; k < n + (i + 2 === nodes.length ? 1 : 0); k++) {
      const { at, dir } = bezierAt(nodes[i], nodes[i + 1], k / n)
      samples.push({ place: [i, k / n], c: sampleAt(img, at.x, at.y), g: groundAt(img, at, dir, o) })
    }
  }
  const same = (a: Rgb, b: Rgb): boolean => dist(a, b) <= 2 * o.ground
  const pieces: { ground: Rgb; peak: Rgb; from: number; to: number }[] = []
  for (let i = 0; i < samples.length; ) {
    const g = samples[i].g
    let end = i + 1
    if (g) {
      while (end < samples.length && samples[end].g && same(g, samples[end].g!)) end++
      const last = pieces[pieces.length - 1]
      const between = last ? samples.slice(last.to + 1, i) : []
      if (last && same(last.ground, g) && between.every(({ c }) => shareOf(c, last.ground, last.peak) !== null))
        last.to = end - 1
      // A crossing line reads as another ground for its own width: too short to be one.
      else if (end - i >= o.minLength / 3) {
        const alike = samples.filter((s) => s.g && same(g, s.g)) as { c: Rgb; g: Rgb }[]
        pieces.push({ ground: g, peak: peakOf(alike), from: i, to: end - 1 })
      }
    }
    i = end
  }
  if (pieces.length === 0) return [sub]
  // One stretch, and nothing foreign before or after it: the whole path.
  const [{ ground, peak, from, to }] = pieces
  const rest = [...samples.slice(0, from), ...samples.slice(to + 1)]
  if (pieces.length === 1 && rest.every(({ c }) => shareOf(c, ground, peak) !== null)) return [sub]
  return pieces.map((p) => stretch(nodes, samples[p.from].place, samples[p.to].place))
}

/** Spread of a running mean over two dashes (10 samples, 5 px), relative to the mean. */
function unsteadiness(masses: readonly number[]): number {
  const span = Math.min(10, masses.length)
  const means: number[] = []
  let sum = 0
  for (let i = 0; i < masses.length; i++) {
    sum += masses[i] - (i >= span ? masses[i - span] : 0)
    if (i >= span - 1) means.push(sum / span)
  }
  const mean = means.reduce((a, b) => a + b, 0) / means.length
  return Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / means.length) / (mean || 1)
}

/** Read a centreline's ground, colour and ink mass off the source; null when it has no even ground. */
function readStroke(img: Raster, sub: SubPath, o: ThinInkOptions): Stroke | null {
  const samples = samplePath(sub, 0.5)
  const step = 0.25
  const masses: number[] = []
  const peaks: { d: number; c: Rgb }[] = []
  const g: [number[], number[], number[]] = [[], [], []]
  let length = 0
  for (let i = 1; i < samples.length; i++)
    length += Math.hypot(samples[i].at.x - samples[i - 1].at.x, samples[i].at.y - samples[i - 1].at.y)
  for (const { at, dir } of samples) {
    const ground = groundAt(img, at, dir, o)
    if (!ground) continue
    let mass = 0
    let peak = { d: -1, c: ground }
    for (let t = -HALF; t <= HALF; t += step) {
      const c = sampleAt(img, at.x + dir.y * t, at.y - dir.x * t)
      const d = dist(c, ground)
      mass += d * step
      if (d > peak.d) peak = { d, c }
    }
    masses.push(mass)
    peaks.push(peak)
    for (let k = 0; k < 3; k++) g[k].push(ground[k])
  }
  if (masses.length === 0) return null
  // A crossing line adds its own mass: read the mean over the samples that are this line's alone.
  const cap = 2 * quantile(masses, 0.5) || Infinity
  const own = masses.filter((m) => m <= cap)
  const ordered = [...peaks].sort((a, b) => a.d - b.d)
  const peak = ordered[Math.floor(0.9 * (ordered.length - 1))].c
  return {
    sub,
    length,
    ground: [quantile(g[0], 0.5), quantile(g[1], 0.5), quantile(g[2], 0.5)],
    peak,
    mass: own.reduce((s, m) => s + m, 0) / own.length,
    full: quantile(own, 0.75),
    even: masses.length / samples.length,
    unsteady: unsteadiness(own),
    ink: peak,
  }
}

/** A line whose own colour fills it is wider than the strongest pixel alone accounts for. */
const OWN_INK_WIDTH = 1.2
/** Colours of two lines on one ground this close (RGB) are one ink. */
const SAME_INK = 48

/**
 * Give every stroke its ink. A line of a pixel or more reaches its own colour somewhere along
 * its length; a thinner one never does, and its colour and its width cannot both be read: it
 * takes the palette colour its pixels are a mix of, and the width that leaves.
 */
function settleInks(strokes: Stroke[], palette: readonly PaletteColor[], o: ThinInkOptions): void {
  const left = [...strokes].sort((a, b) => b.length - a.length)
  while (left.length > 0) {
    const head = left[0]
    const group = left.filter((s) => dist(s.ground, head.ground) <= 2 * o.ground && dist(s.peak, head.peak) <= SAME_INK)
    for (const s of group) left.splice(left.indexOf(s), 1)
    const total = group.reduce((s, x) => s + x.length, 0)
    const strongest = group
      .filter((s) => s.length >= Math.min(o.minLength, head.length))
      .reduce((a, b) => (dist(b.peak, b.ground) > dist(a.peak, a.ground) ? b : a))
    const wide = quantile(
      group.map((s) => s.full),
      0.5,
    )
    const reach = dist(strongest.peak, strongest.ground)
    const { toward } = inkShare(strongest.ground, strongest.peak, palette)
    const ink = wide / reach >= OWN_INK_WIDTH || !toward ? strongest.peak : toward
    // Lines of one drawing are one width unless the measurement says otherwise.
    const mean = group.reduce((s, x) => s + x.mass * x.length, 0) / total
    for (const s of group) {
      s.ink = [Math.round(ink[0]), Math.round(ink[1]), Math.round(ink[2])]
      if (Math.abs(s.mass - mean) <= 0.25 * mean) s.mass = mean
    }
  }
}

/** Farthest a free end is moved (px). */
const MAX_WALK = 24
/**
 * Bring a free end to the shape the line runs into. The ridge test wants even ground on both
 * sides, so it stops a few pixels short of an edge, further where a line and an edge meet at a
 * narrow angle; and the centreline may have run on into the shape. Walk on while the source
 * shows the line's own colours, back while it shows another's, and stop half a pixel over the
 * edge.
 */
function extendEnds(img: Raster, s: Stroke, paths: Int32Array, self: number, o: ThinInkOptions): void {
  const { width: w, height: h } = img
  if (s.sub.closed) return
  const reach = dist(s.peak, s.ground)
  const nodes = s.sub.nodes
  const inkAt = (x: number, y: number): number | null => shareOf(sampleAt(img, x, y), s.ground, s.peak)
  for (const atStart of [true, false]) {
    const end = atStart ? nodes[0] : nodes[nodes.length - 1]
    const { dir } = atStart ? bezierAt(nodes[0], nodes[1], 0.02) : bezierAt(nodes[nodes.length - 2], end, 0.98)
    const d = atStart ? { x: -dir.x, y: -dir.y } : dir
    const at = (t: number): number | null => inkAt(end.x + d.x * t, end.y + d.y * t)
    // Beside the line, a little ahead: ground on one side at least, or this is along an edge.
    const beside = (t: number): boolean =>
      [2, -2].some((k) => {
        const c = sampleAt(img, end.x + d.x * t - d.y * k, end.y + d.y * t + d.x * k)
        return dist(c, s.ground) <= 2 * o.ground
      })
    let to = 0
    if (at(0) === null) {
      while (to > -MAX_WALK && at(to) === null) to -= 0.5
      if (to <= -MAX_WALK) continue
      to += 0.5
    } else {
      for (let t = 0.5; t <= MAX_WALK; t += 0.5) {
        const x = end.x + d.x * t
        const y = end.y + d.y * t
        if (x < 0 || y < 0 || x >= w || y >= h) break
        // Another line's own path: this one has arrived.
        const there = paths[Math.floor(y) * w + Math.floor(x)]
        if (there !== 0 && there !== self) {
          to = t
          break
        }
        const c = at(t)
        if (c === null) {
          to = t
          break
        }
        if (c * reach >= o.link && beside(t)) to = t
        else if (t - to > o.gap) break
      }
    }
    if (to === 0) continue
    const move = (v: Vec): Vec => ({ x: v.x + d.x * to, y: v.y + d.y * to })
    Object.assign(end, move(end))
    end.hIn = end.hIn && move(end.hIn)
    end.hOut = end.hOut && move(end.hOut)
  }
}

const signedArea = (sp: SubPath): number => {
  let a = 0
  const pts = samplePath(sp, 1)
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i].at
    const q = pts[(i + 1) % pts.length].at
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

const reversed = (nodes: PathNode[]): PathNode[] =>
  [...nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn }))

/** One side of a stroke: its nodes moved `by` along their normals, handles scaled with the chord. */
function offsetSide(sp: SubPath, by: number): PathNode[] {
  const n = sp.nodes.length
  const segs = sp.closed ? n : n - 1
  const dirs = (i: number): { into: Vec | null; out: Vec | null } => ({
    into: i > 0 || sp.closed ? bezierAt(sp.nodes[(i - 1 + n) % n], sp.nodes[i], 0.999).dir : null,
    out: i < segs ? bezierAt(sp.nodes[i], sp.nodes[(i + 1) % n], 0.001).dir : null,
  })
  const moved = sp.nodes.map((p, i): Vec => {
    const { into, out } = dirs(i)
    const a = into ?? out!
    const b = out ?? into!
    const m = { x: -(a.y + b.y), y: a.x + b.x }
    const l = Math.hypot(m.x, m.y)
    // The mitre: the two sides' normals meet at |m| / 2 = cos of half the turn.
    const k = l < 0.7 ? by : (2 * by) / l
    const u = l < 0.7 ? { x: -b.y, y: b.x } : { x: m.x / l, y: m.y / l }
    return { x: p.x + u.x * k, y: p.y + u.y * k }
  })
  return sp.nodes.map((p, i): PathNode => {
    const at = moved[i]
    const handle = (h: Vec | null, j: number): Vec | null => {
      if (!h) return null
      const q = sp.nodes[j]
      const chord = Math.hypot(q.x - p.x, q.y - p.y) || 1
      const k = Math.hypot(moved[j].x - at.x, moved[j].y - at.y) / chord
      return { x: at.x + (h.x - p.x) * k, y: at.y + (h.y - p.y) * k }
    }
    const kind = i === 0 || i === n - 1 ? (sp.closed ? p.kind : 'corner') : p.kind
    return { x: at.x, y: at.y, hIn: handle(p.hIn, (i - 1 + n) % n), hOut: handle(p.hOut, (i + 1) % n), kind }
  })
}

/** A stroke of constant width as filled outlines, wound so that crossing ribbons union (nonzero). */
export function ribbon(sp: SubPath, width: number): SubPath[] {
  const left = offsetSide(sp, width / 2)
  const right = offsetSide(sp, -width / 2)
  const wound = (nodes: PathNode[], positive: boolean): SubPath => {
    const s: SubPath = { nodes, closed: true }
    return signedArea(s) > 0 === positive ? s : { nodes: reversed(nodes), closed: true }
  }
  if (!sp.closed) {
    const back = reversed(right)
    left[0].hIn = null
    left[left.length - 1].hOut = null
    back[0].hIn = null
    back[back.length - 1].hOut = null
    return [wound([...left, ...back], true)]
  }
  const outerIsLeft =
    Math.abs(signedArea({ nodes: left, closed: true })) > Math.abs(signedArea({ nodes: right, closed: true }))
  return [wound(outerIsLeft ? left : right, true), wound(outerIsLeft ? right : left, false)]
}

/** Enlargement of the line raster for the centreline engine: its strokes want about 3 px. */
const LINE_SCALE = 3
const LINE_MAX_DIM = 2048
/** What a dash gap reads as in the line raster: over the cut, so a dashed line is one line. */
const GAP_COVERAGE = 0.7

/** Reach of the smoothing along a line (px each way): two dashes of a fine dotted line. */
const EVEN_REACH = 5
/**
 * Average the coverage along each line, in the direction its own pixels run. A dashed line's
 * coverage is a row of blobs, and a pixel staircase steps from row to row; the centre read off
 * either wobbles by half a pixel, and the fit follows it. Where the pixels around do not run one
 * way (a crossing, a corner) they are left alone.
 */
function evenAlong(cov: Float32Array, on: Uint8Array, w: number, h: number): void {
  const src = cov.slice()
  const at = (x: number, y: number): number => {
    const X = Math.floor(x)
    const Y = Math.floor(y)
    if (X < 0 || Y < 0 || X + 1 >= w || Y + 1 >= h) return 0
    const i = Y * w + X
    return lerp(lerp(src[i], src[i + 1], x - X), lerp(src[i + w], src[i + w + 1], x - X), y - Y)
  }
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      if (!on[p] && !on[p - 1] && !on[p + 1] && !on[p - w] && !on[p + w]) continue
      let n = 0
      let mx = 0
      let my = 0
      let xx = 0
      let xy = 0
      let yy = 0
      for (let Y = Math.max(0, y - EVEN_REACH); Y <= Math.min(h - 1, y + EVEN_REACH); Y++)
        for (let X = Math.max(0, x - EVEN_REACH); X <= Math.min(w - 1, x + EVEN_REACH); X++) {
          const c = on[Y * w + X] * src[Y * w + X]
          if (c === 0) continue
          n += c
          mx += c * (X - x)
          my += c * (Y - y)
          xx += c * (X - x) ** 2
          xy += c * (X - x) * (Y - y)
          yy += c * (Y - y) ** 2
        }
      if (n < 3) continue
      mx /= n
      my /= n
      const a = xx / n - mx * mx
      const b = xy / n - mx * my
      const d = yy / n - my * my
      const mid = (a + d) / 2
      const spread = Math.hypot((a - d) / 2, b)
      if (mid - spread > 0.1 * (mid + spread)) continue
      const angle = Math.atan2(2 * b, a - d) / 2
      const ux = Math.cos(angle)
      const uy = Math.sin(angle)
      let sum = 0
      for (let t = -EVEN_REACH; t <= EVEN_REACH; t++) sum += at(x + ux * t, y + uy * t)
      cov[p] = sum / (2 * EVEN_REACH + 1)
    }
}

/** A first or last segment this short (px) that turns this far off its line is no part of it. */
const HOOK = 3
const HOOK_TURN = Math.cos((30 * Math.PI) / 180)
/**
 * Drop the hook thinning leaves where a line ends flat, at the image's border above all: a
 * segment of a pixel or two into the corner of the line's own end.
 */
function unhook(sp: SubPath): SubPath {
  if (sp.closed) return sp
  let { nodes } = sp
  for (let side = 0; side < 2; side++) {
    while (nodes.length > 2) {
      const [a, b, c] = nodes
      const l = Math.hypot(b.x - a.x, b.y - a.y)
      const { dir } = bezierAt(b, c, 0.02)
      if (l >= HOOK || (dir.x * (b.x - a.x) + dir.y * (b.y - a.y)) / (l || 1) >= HOOK_TURN) break
      nodes = [{ ...b, hIn: null, kind: 'corner' }, ...nodes.slice(2)]
    }
    nodes = reversed(nodes)
  }
  return { closed: false, nodes }
}

/** A net's centrelines in picture coordinates, from the centreline engine. */
function centrelines(
  img: Raster,
  line: ThinLine,
  ridges: Ridges,
  fitOpts: PlanarFitOptions,
  fidelity: number,
): SubPath[] {
  const { width: w, height: h, data: D } = img
  const { pixels, bridges } = line
  const pad = 4
  let x0 = w
  let x1 = 0
  let y0 = h
  let y1 = 0
  for (const p of pixels) {
    const x = p % w
    const y = (p - x) / w
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  x0 = Math.max(0, x0 - pad)
  y0 = Math.max(0, y0 - pad)
  const W = Math.min(w, x1 + pad + 1) - x0
  const H = Math.min(h, y1 + pad + 1) - y0
  // Coverage of the net's own box: how much of the line's ink each pixel holds.
  const cov = new Float32Array(W * H)
  const on = new Uint8Array(W * H)
  const local = (p: number): number => ((p - (p % w)) / w - y0) * W + (p % w) - x0
  const strong = quantile(
    pixels.map((p) => ridges.contrast[p]),
    0.75,
  )
  for (const p of pixels) {
    const g = rgbOf(D, ridges.ground[p])
    const x = p % w
    const y = (p - x) / w
    for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++)
      for (let X = Math.max(0, x - 1); X <= Math.min(w - 1, x + 1); X++) {
        const q = Y * w + X
        cov[local(q)] = Math.max(cov[local(q)], Math.min(1, dist(rgbOf(D, q), g) / strong))
      }
  }
  for (const p of [...pixels, ...bridges]) {
    cov[local(p)] = Math.max(cov[local(p)], GAP_COVERAGE)
    on[local(p)] = 1
  }
  evenAlong(cov, on, W, H)
  const s = Math.max(1, Math.min(LINE_SCALE, Math.floor(LINE_MAX_DIM / Math.max(W, H))))
  const data = new Uint8ClampedArray(W * s * H * s * 4)
  const at = (x: number, y: number): number =>
    cov[Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))]
  for (let y = 0; y < H * s; y++)
    for (let x = 0; x < W * s; x++) {
      const fx = (x + 0.5) / s - 0.5
      const fy = (y + 0.5) / s - 0.5
      const X = Math.floor(fx)
      const Y = Math.floor(fy)
      const c = lerp(lerp(at(X, Y), at(X + 1, Y), fx - X), lerp(at(X, Y + 1), at(X + 1, Y + 1), fx - X), fy - Y)
      const o = (y * W * s + x) * 4
      data[o] = data[o + 1] = data[o + 2] = 255 * (1 - c)
      data[o + 3] = 255
    }
  const seg = monoLabels({ data, width: W * s, height: H * s }, 128, false, s * s * 4)
  const { doc } = traceCenterline({
    seg,
    width: W * s,
    height: H * s,
    fitOpts,
    fidelity,
    strokesOnly: true,
    traceFills: () => ({ items: [] }),
  })
  const back = (v: Vec): Vec => ({ x: v.x / s + x0, y: v.y / s + y0 })
  const out: SubPath[] = []
  for (const it of doc.items) {
    if (it.kind !== 'path') continue
    for (const sp of it.subPaths) {
      if (sp.nodes.length < 2) continue
      const nodes = sp.nodes.map((n) => ({
        ...back(n),
        hIn: n.hIn && back(n.hIn),
        hOut: n.hOut && back(n.hOut),
        kind: n.kind,
      }))
      out.push(unhook({ closed: sp.closed, nodes }))
    }
  }
  return out
}

/** How near a line a remove marker has to be to mean the line (px). */
const REMOVE_REACH = 2

const nearest = (c: Rgb, palette: readonly PaletteColor[]): Rgb => {
  let best: Rgb = c
  let d = Infinity
  for (const p of palette) {
    const q: Rgb = [p.r, p.g, p.b]
    if (dist(c, q) < d) {
      d = dist(c, q)
      best = q
    }
  }
  return best
}

export interface ThinInk {
  /** The picture without the lines, for the segmentation and everything after it. */
  base: Raster
  /** The lines, one filled path per colour, to paint over the regions. */
  items: PathItem[]
  /** The `remove` points that lay on a line: it is gone, and the region under it is not meant. */
  removed: Vec[]
}

export interface ThinInkRequest {
  /** The palette the user locked: lines take its colours too. */
  locked?: readonly PaletteColor[]
  /** Points (px) whose line is taken out and not drawn. */
  remove?: readonly Vec[]
}

const widthOf = (s: Stroke): number => s.mass / (dist(s.ink, s.ground) || 1)
/** Widths a ribbon is drawn at: under the first nobody sees it, over the second it is a shape. */
const WIDTHS: readonly [number, number] = [0.3, 2.5]
/** Smallest share of its length a line runs over one even ground, and largest unsteadiness of its ink. */
const EVEN_MIN = 0.65
const UNSTEADY_MAX = 0.4
/** Smallest share of a net's length that has to read as lines. */
const NET_MIN = 0.45

/**
 * The strokes of one net of lines. Ridges chain up in hatching, in a row of dots and in a small
 * letter as well, and the centreline engine finds paths through any of them: a stroke is a line
 * when it runs over even ground, with steady ink, about a pixel wide, and a net is drawn only
 * when most of it is lines.
 */
function drawable(
  img: Raster,
  line: ThinLine,
  ridges: Ridges,
  palette: readonly PaletteColor[],
  fitOpts: PlanarFitOptions,
  fidelity: number,
  o: ThinInkOptions,
): Stroke[] {
  let total = 0
  const read: Stroke[] = []
  for (const sub of centrelines(img, line, ridges, fitOpts, fidelity))
    for (const piece of splitByGround(img, sub, o)) {
      const s = readStroke(img, piece, o)
      if (!s) continue
      total += s.length
      if (s.length >= o.minLength / 2 && s.even >= EVEN_MIN && s.unsteady <= UNSTEADY_MAX) read.push(s)
    }
  settleInks(read, palette, o)
  const kept = read.filter((s) => widthOf(s) >= WIDTHS[0] && widthOf(s) <= WIDTHS[1])
  const drawn = kept.reduce((sum, s) => sum + s.length, 0)
  return drawn >= o.minLength && drawn >= NET_MIN * total ? kept : []
}

/**
 * The thin lines `labels` lost, as ribbons, and the picture without them. Null when it lost
 * none, which is nearly all art. `minPixels` is the Despeckle floor: a line of fewer pixels is
 * dropped like any other speck.
 */
export function peelThinInk(
  img: Raster,
  labels: Int32Array,
  palette: readonly PaletteColor[],
  minPixels: number,
  fitOpts: PlanarFitOptions,
  fidelity: number,
  { locked, remove = [] }: ThinInkRequest = {},
  o: ThinInkOptions = DEFAULT_THIN_INK,
): ThinInk | null {
  const ridges = ridgeMap(img, o)
  const lines = thinLines(img, ridges, labels, palette, minPixels, o)
  if (lines.length === 0) return null
  let strokes = lines.flatMap((line) => drawable(img, line, ridges, palette, fitOpts, fidelity, o))
  if (strokes.length === 0) return null
  const { width: w, height: h } = img
  /** Which stroke runs through a pixel (its index + 1), -1 for several, 0 for none. */
  const owner = (r: number): Int32Array => {
    const mask = new Int32Array(w * h)
    strokes.forEach((s, i) => {
      for (const { at } of samplePath(s.sub, 0.5))
        for (let y = Math.max(0, Math.floor(at.y - r)); y <= Math.min(h - 1, Math.floor(at.y + r)); y++)
          for (let x = Math.max(0, Math.floor(at.x - r)); x <= Math.min(w - 1, Math.floor(at.x + r)); x++) {
            const p = y * w + x
            mask[p] = mask[p] === 0 || mask[p] === i + 1 ? i + 1 : -1
          }
    })
    return mask
  }
  const paths = owner(0)
  strokes.forEach((s, i) => extendEnds(img, s, paths, i + 1, o))
  // Once more over every net: a grid cut into nets by the shapes on it is still one ink.
  settleInks(strokes, palette, o)
  if (locked) {
    for (const s of strokes) s.ink = nearest(s.ink, locked)
    // The user's palette has no colour for this line but the one it lies on.
    strokes = strokes.filter((s) => dist(s.ink, nearest(s.ground, locked)) > 0)
    if (strokes.length === 0) return null
  }
  const byInk = new Map<string, SubPath[]>()
  const removed: Vec[] = []
  for (const s of strokes) {
    const near = Math.max(REMOVE_REACH, widthOf(s))
    const hits = remove.filter((m) =>
      samplePath(s.sub, 0.5).some(({ at }) => Math.hypot(at.x - m.x, at.y - m.y) <= near),
    )
    if (hits.length > 0) {
      removed.push(...hits)
      continue
    }
    const hex = `#${s.ink.map((v) => v.toString(16).padStart(2, '0')).join('')}`
    byInk.set(hex, [...(byInk.get(hex) ?? []), ...ribbon(s.sub, widthOf(s))])
  }
  const items = [...byInk].map(
    ([fill, subPaths], i): PathItem => ({
      kind: 'path',
      id: `line-${i}`,
      fill,
      fillRule: 'nonzero',
      subPaths,
      visible: true,
    }),
  )
  return { base: paintOut(img, strokes, o), items, removed }
}
