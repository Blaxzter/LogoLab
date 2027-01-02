// The regions of a picture, carried over to the same picture without its thin lines.
//
// Segmenting that picture again is the obvious way and not a usable one. The palette is
// clustered from a seed hashed off the pixels, so painting out one line re-rolls the palette of
// the whole picture, and the smoothness segmenter regroups regions far from any line: shapes
// nowhere near one change (docs/vectorization-benchmarks.md §50). The regions found the first
// time stand. What the painted-out pixels belong to is put right in them, and in a palette the
// shapes whose colour the lines had crowded out of it.

import type { PaletteColor, QuantizeResult } from './types'
import type { RegionSamples } from './gradientSample.ts'
import { despeckleComponents, type PaletteSegmentOptions } from './paletteSegment.ts'

type Picture = { width: number; height: number; data: Uint8ClampedArray }

/** RGB distance from which a pixel is another colour than its region, not a shade of it. */
const FOREIGN_DISTANCE = 48
/** RGB steps to the 8 neighbours (sum over channels) within which a pixel lies inside a flat shape. */
const INSIDE_STEP = 12
/** RGB distance under which a shape's colour is one the palette already has. */
const SAME_COLOUR = 24

const off = (D: Uint8ClampedArray, i: number, c: PaletteColor): number =>
  Math.hypot(D[i * 4] - c.r, D[i * 4 + 1] - c.g, D[i * 4 + 2] - c.b)

/**
 * `labels` with the pixels that differ between the two pictures given to the regions beside
 * them: each takes the label of the nearest pixel around whose colour is the one it was
 * painted, so a region grows over the line that crossed it and nothing else moves. What is left
 * of a region that WAS the line goes with it: the pale rim beside it, or the wedge between two
 * lines at a crossing, none of it in the region's colour.
 */
export function carryLabels(
  labels: Int32Array,
  palette: readonly PaletteColor[] | null,
  before: Picture,
  after: Picture,
): Int32Array {
  const { width: w, height: h, data: D } = after
  const B = before.data
  const out = labels.slice()
  const open = new Uint8Array(w * h)
  for (let i = 0; i < out.length; i++) {
    const o = i * 4
    if (out[i] >= 0 && (D[o] !== B[o] || D[o + 1] !== B[o + 1] || D[o + 2] !== B[o + 2])) open[i] = 1
  }
  const alike = (i: number, j: number): boolean =>
    Math.hypot(D[i * 4] - D[j * 4], D[i * 4 + 1] - D[j * 4 + 1], D[i * 4 + 2] - D[j * 4 + 2]) <= SAME_COLOUR
  const around = (i: number): number[] => {
    const x = i % w
    return [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w].filter((j) => j >= 0 && j < w * h)
  }
  const painted = new Array<number>(palette?.length ?? 0).fill(0)
  for (let i = 0; i < out.length; i++) if (open[i]) painted[labels[i]]++
  const seen = open.slice()
  for (let i = 0; palette && i < out.length; i++) {
    const l = labels[i]
    if (l < 0 || seen[i] || painted[l] === 0) continue
    seen[i] = 1
    const rest = [i]
    let own = false
    let beside = false
    for (let k = 0; k < rest.length; k++) {
      own ||= off(D, rest[k], palette[l]) <= SAME_COLOUR
      for (const j of around(rest[k])) {
        if (labels[j] !== l) continue
        beside ||= open[j] === 1
        if (seen[j]) continue
        seen[j] = 1
        rest.push(j)
      }
    }
    if (beside && !own && rest.length <= painted[l]) for (const j of rest) open[j] = 2
  }
  // First from pixels of the same colour, then, for what no such pixel reaches, from any.
  for (const strict of [true, false]) {
    let front: number[] = []
    for (let i = 0; i < out.length; i++) if (open[i]) front.push(i)
    while (front.length > 0) {
      const given: [number, number][] = []
      for (const i of front) {
        const from = around(i).find((j) => !open[j] && labels[j] >= 0 && (!strict || alike(i, j)))
        if (from !== undefined) given.push([i, out[from]])
      }
      if (given.length === 0) break
      for (const [i, l] of given) {
        out[i] = l
        open[i] = 0
      }
      front = front.filter((i) => open[i])
    }
  }
  return out
}

/** Smallest share of two regions' border that has to run where a line was for them to be one. */
const DIVIDED_BY_LINE = 0.8

/**
 * Join the regions of `labels` that only a line kept apart: over nearly all of their border they
 * meet where `after` was painted over, and they are one colour. A grid cuts its page into cells, and the
 * smoothness segmenter makes each cell a region. Returns the label each label becomes; the
 * largest of a group keeps its own.
 */
export function joinDivided(
  labels: Int32Array,
  palette: readonly PaletteColor[],
  before: Picture,
  after: Picture,
): Int32Array {
  const n = palette.length
  const { width: w, height: h, data: D } = after
  const B = before.data
  const painted = (i: number): boolean =>
    D[i * 4] !== B[i * 4] || D[i * 4 + 1] !== B[i * 4 + 1] || D[i * 4 + 2] !== B[i * 4 + 2]
  const borders = new Map<number, { a: number; b: number; all: number; line: number }>()
  const count = new Array<number>(n).fill(0)
  const meet = (i: number, j: number): void => {
    const a = Math.min(labels[i], labels[j])
    const b = Math.max(labels[i], labels[j])
    if (a < 0 || a === b) return
    const e = borders.get(a * n + b) ?? { a, b, all: 0, line: 0 }
    borders.set(a * n + b, e)
    e.all++
    const step = Math.hypot(D[i * 4] - D[j * 4], D[i * 4 + 1] - D[j * 4 + 1], D[i * 4 + 2] - D[j * 4 + 2])
    if ((painted(i) || painted(j)) && step <= SAME_COLOUR) e.line++
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (labels[i] >= 0) count[labels[i]]++
      if (x + 1 < w) meet(i, i + 1)
      if (y + 1 < h) meet(i, i + w)
    }
  const to = Int32Array.from({ length: n }, (_, l) => l)
  const root = (l: number): number => (to[l] === l ? l : root(to[l]))
  for (const { a, b, all, line } of borders.values()) {
    if (line < DIVIDED_BY_LINE * all) continue
    const [ra, rb] = [root(a), root(b)]
    if (ra === rb) continue
    const [ca, cb] = [palette[ra], palette[rb]]
    if (Math.hypot(ca.r - cb.r, ca.g - cb.g, ca.b - cb.b) > SAME_COLOUR) continue
    if (count[ra] >= count[rb]) to[rb] = ra
    else to[ra] = rb
  }
  return to.map((_, l) => root(l))
}

/** The paint samples of regions joined by `to`, pooled under the label they became. */
export function joinSamples(samples: readonly RegionSamples[], to: Int32Array): RegionSamples[] {
  return samples.map((own, l) => {
    const all = samples.filter((_, k) => to[k] === l)
    if (to[l] !== l || all.length < 2) return own
    const pool = (key: 'xs' | 'ys' | 'rs' | 'gs' | 'bs'): Float64Array => {
      const out = new Float64Array(all.reduce((n, s) => n + s.n, 0))
      let at = 0
      for (const s of all) {
        out.set(s[key].subarray(0, s.n), at)
        at += s.n
      }
      return out
    }
    const xs = pool('xs')
    return { xs, ys: pool('ys'), rs: pool('rs'), gs: pool('gs'), bs: pool('bs'), n: xs.length }
  })
}

/** `q` over `after`, which is `before` with some lines painted out. */
export function keepRegions(q: QuantizeResult, opts: PaletteSegmentOptions, before: Picture, after: Picture) {
  const { width: w, height: h, data: D } = after
  const labels = carryLabels(q.labels, q.palette, before, after)
  const palette = q.palette.map((c) => ({ ...c }))
  recolourShapes(labels, palette, after, opts.minRegionArea)
  const by = { data: D, palette }
  const evidence = opts.regionEvidence !== false ? by : undefined
  const clean = despeckleComponents(labels, w, h, opts.minRegionArea, evidence, by, opts.dissolve !== 'mean')
  return { palette, labels: clean, counts: countLabels(clean, palette.length) }
}

export function countLabels(labels: Int32Array, n: number): number[] {
  const counts = new Array<number>(n).fill(0)
  for (const l of labels) if (l >= 0) counts[l]++
  return counts
}

/**
 * Give a flat shape that its region paints another colour its own one (edits `labels` and
 * `palette`). In a palette crowded with the greys of a grid, a small blue wedge had no entry
 * and was filed under a grey. Only pixels INSIDE a flat shape count as evidence: along an
 * edge every pixel is off its region's colour.
 */
function recolourShapes(labels: Int32Array, palette: PaletteColor[], img: Picture, minArea: number): void {
  const { width: w, height: h, data: D } = img
  const step = (i: number, j: number): number =>
    Math.abs(D[i * 4] - D[j * 4]) + Math.abs(D[i * 4 + 1] - D[j * 4 + 1]) + Math.abs(D[i * 4 + 2] - D[j * 4 + 2])
  const inside = (i: number): boolean => {
    const x = i % w
    if (x === 0 || x === w - 1 || i < w || i >= w * (h - 1)) return false
    return [i - w - 1, i - w, i - w + 1, i - 1, i + 1, i + w - 1, i + w, i + w + 1].every(
      (j) => step(i, j) <= INSIDE_STEP,
    )
  }
  /** The connected pixels from `start` that pass, taken off `seen`. */
  const flood = (start: number, seen: Uint8Array, pass: (i: number) => boolean): number[] => {
    const out = [start]
    seen[start] = 1
    for (let k = 0; k < out.length; k++) {
      const p = out[k]
      const x = p % w
      for (const j of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
        if (j >= 0 && j < w * h && !seen[j] && pass(j)) {
          seen[j] = 1
          out.push(j)
        }
    }
    return out
  }
  const foreign = new Uint8Array(w * h)
  let any = false
  for (let i = 0; i < w * h; i++) {
    const c = palette[labels[i]]
    if (!c || off(D, i, c) <= FOREIGN_DISTANCE || !inside(i)) continue
    foreign[i] = 1
    any = true
  }
  if (!any) return
  const seenShape = new Uint8Array(w * h)
  const seenRegion = new Uint8Array(w * h)
  const out = labels.slice()
  for (let i = 0; i < w * h; i++) {
    if (!foreign[i] || seenRegion[i]) continue
    const own = labels[i]
    const region = flood(i, seenRegion, (j) => labels[j] === own)
    const found = new Set<number>()
    for (const p of region) {
      if (!foreign[p] || seenShape[p]) continue
      const shape = flood(p, seenShape, (j) => foreign[j] === 1 && labels[j] === own && step(p, j) <= FOREIGN_DISTANCE)
      if (shape.length < minArea / 2) continue
      const mid = (k: number): number => shape.map((j) => D[j * 4 + k]).sort((a, b) => a - b)[shape.length >> 1]
      const c = { r: mid(0), g: mid(1), b: mid(2) }
      let l = palette.findIndex((e) => Math.hypot(e.r - c.r, e.g - c.g, e.b - c.b) <= SAME_COLOUR)
      if (l < 0) l = palette.push(c) - 1
      found.add(l)
    }
    if (found.size === 0) continue
    // The rest of the region goes to the nearest of what is there: the shapes just found,
    // the regions around it, and its own colour if any flat part of it really has that.
    const near = new Set(found)
    let genuine = 0
    for (const p of region) {
      if (!foreign[p] && off(D, p, palette[own]) <= FOREIGN_DISTANCE && inside(p)) genuine++
      const x = p % w
      for (const j of [x > 0 ? p - 1 : p, x < w - 1 ? p + 1 : p, p - w, p + w])
        if (j >= 0 && j < w * h && labels[j] >= 0 && labels[j] !== own) near.add(labels[j])
    }
    if (genuine > 0) near.add(own)
    const choices = [...near]
    for (const p of region)
      out[p] = choices.reduce((a, b) => (off(D, p, palette[b]) < off(D, p, palette[a]) ? b : a), choices[0])
  }
  labels.set(out)
}
