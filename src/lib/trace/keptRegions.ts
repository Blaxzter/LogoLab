// The palette segmenter's regions, carried over to the same picture without its thin lines.
//
// Segmenting that picture again is the obvious way and not a usable one: the palette is
// clustered from a seed hashed off the pixels, so painting out one line re-rolls the palette
// of the whole picture, and shapes nowhere near a line change (docs/vectorization-benchmarks.md
// §50). The regions found the first time stand, and two things are put right in them: what
// the painted-out pixels belong to, and the shapes whose colour the lines had crowded out of
// the palette.

import type { PaletteColor, QuantizeResult } from './types'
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

/** `q` over `after`, which is `before` with some lines painted out. */
export function keepRegions(q: QuantizeResult, opts: PaletteSegmentOptions, before: Picture, after: Picture) {
  const { width: w, height: h, data: D } = after
  const B = before.data
  const labels = q.labels.slice()
  for (let i = 0; i < labels.length; i++) {
    const o = i * 4
    if (labels[i] < 0 || (D[o] === B[o] && D[o + 1] === B[o + 1] && D[o + 2] === B[o + 2])) continue
    let best = Infinity
    q.palette.forEach((c, l) => {
      const d = q.counts[l] > 0 ? off(D, i, c) : Infinity
      if (d < best) {
        best = d
        labels[i] = l
      }
    })
  }
  const palette = q.palette.map((c) => ({ ...c }))
  recolourShapes(labels, palette, after, opts.minRegionArea)
  const by = { data: D, palette }
  const evidence = opts.regionEvidence !== false ? by : undefined
  const clean = despeckleComponents(labels, w, h, opts.minRegionArea, evidence, by, opts.dissolve !== 'mean')
  const counts = new Array<number>(palette.length).fill(0)
  for (const l of clean) if (l >= 0) counts[l]++
  return { palette, labels: clean, counts }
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
