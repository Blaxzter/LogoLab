// The picture the strokes make held against the raster: ink they miss, paint they lay beside it.
// What decides whether a solve stays, and whether a mark can be told in strokes at all.

import type { Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import { drawnLine } from './lostInk.ts'
import { clamp, unit } from './spans.ts'

/** The pixels one ink component's strokes answer for, and what the raster has there. */
export interface Patch {
  x0: number
  y0: number
  w: number
  h: number
  /** The coverage to paint; NaN where a fill does. */
  want: Float32Array
  /** Only every `step`-th pixel of a row is looked at, one further along on each next row, so no edge
   *  direction falls between them; what they say counts for all. */
  step: number
}

/** A stroke this many px wide for each pixel left out, up to three in four. */
export const stepOf = (W: number): number => clamp(Math.floor(W / 40), 1, 4)

/** Ink the strokes miss plus paint they lay beside it, in pixels. */
export function paintError(
  paths: StrokePath[],
  q: Patch,
  each?: (x: number, y: number, err: number, missed: boolean) => void,
): number {
  const sd = new Float32Array(q.w * q.h).fill(1)
  const { step } = q
  for (const p of paths) {
    const pts = drawnLine(p).filter((q, k, all) => k === 0 || q.x !== all[k - 1].x || q.y !== all[k - 1].y)
    if (pts.length === 1) pts.push(pts[0])
    const r = p.width / 2
    // A flat end cuts everything the last half-width of the line lays past it, the round joints
    // between the pieces of a curve too.
    const N = pts.length
    const run = [0]
    for (let k = 1; k < N; k++) run.push(run[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y))
    const flat = p.cap === 'butt' && !p.subPath.closed && run[N - 1] > 0
    const out0 = unit(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    const out1 = unit(pts[N - 1].x - pts[N - 2].x, pts[N - 1].y - pts[N - 2].y)
    for (let k = 1; k < pts.length; k++) {
      const [a, b] = [pts[k - 1], pts[k]]
      const L = Math.hypot(b.x - a.x, b.y - a.y)
      const u = unit(b.x - a.x, b.y - a.y)
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - r - 1 - q.x0))
      const x1 = Math.min(q.w - 1, Math.ceil(Math.max(a.x, b.x) + r + 1 - q.x0))
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - r - 1 - q.y0))
      const y1 = Math.min(q.h - 1, Math.ceil(Math.max(a.y, b.y) + r + 1 - q.y0))
      const [cut0, cut1] = [flat && run[k - 1] <= r, flat && run[N - 1] - run[k] <= r]
      for (let y = y0; y <= y1; y++)
        for (let x = x0 + ((((-x0 - y) % step) + step) % step); x <= x1; x += step) {
          const i = y * q.w + x
          if (sd[i] <= -1) continue
          const [dx, dy] = [x + 0.5 + q.x0 - a.x, y + 0.5 + q.y0 - a.y]
          const s = dx * u.x + dy * u.y
          const c = Math.abs(dy * u.x - dx * u.y)
          let d: number
          if (s < 0) d = Math.sqrt(s * s + c * c) - r
          else if (s > L) d = Math.sqrt((s - L) * (s - L) + c * c) - r
          else d = c - r
          const [px, py] = [x + 0.5 + q.x0, y + 0.5 + q.y0]
          if (cut0) d = Math.max(d, (px - pts[0].x) * out0.x + (py - pts[0].y) * out0.y)
          if (cut1) d = Math.max(d, (px - pts[N - 1].x) * out1.x + (py - pts[N - 1].y) * out1.y)
          if (d < sd[i]) sd[i] = d
        }
    }
  }
  let err = 0
  for (let y = 0; y < q.h; y++)
    for (let x = (step - (y % step)) % step; x < q.w; x += step) {
      const i = y * q.w + x
      const v = q.want[i]
      if (Number.isNaN(v)) continue
      const drawn = clamp(0.5 - sd[i], 0, 1)
      const off = step * Math.abs(drawn - v)
      err += off
      each?.(x, y, off, drawn < v)
    }
  return err
}

/** No tile is smaller than this (px): in a thin stroke's the pixels' own error is a large share. */
const SPOT_MIN = 8
/** Ink past a corner or an end reaches this many half-widths at most: a 60° miter's tip. */
const TIP_REACH_R = 2

/** Where a stroke's paint is round whatever the ink does: its corners and its ends, each with the
 *  directions its arms leave in. */
function tipsOf(paths: StrokePath[]): { x: number; y: number; r: number; arms: Vec[] }[] {
  return paths.flatMap((p) => {
    const { nodes, closed } = p.subPath
    return nodes.flatMap((n, k) => {
      const [a, b] = closed || (k > 0 && k < nodes.length - 1) ? [-1, 1] : k === 0 ? [0, 1] : [-1, 0]
      const arms: Vec[] = []
      if (a) arms.push(n.hIn ?? nodes[(k - 1 + nodes.length) % nodes.length])
      if (b) arms.push(n.hOut ?? nodes[(k + 1) % nodes.length])
      return [{ x: n.x, y: n.y, r: p.width / 2, arms: arms.map((q) => unit(q.x - n.x, q.y - n.y)) }]
    })
  })
}

/** Error over tiles half a width wide that overlap by half, each as a share of its tile. */
function tiles(
  paths: StrokePath[],
  q: Patch,
  W: number,
  leave?: (x: number, y: number, missed: boolean) => boolean,
): Map<number, number> {
  const a = Math.max(W / 2, SPOT_MIN)
  const n = Math.ceil((2 * q.w) / a) + 2
  const sum = new Map<number, number>()
  paintError(paths, q, (x, y, e, missed) => {
    if (e < 0.02 || leave?.(x, y, missed)) return
    const [i, j] = [Math.floor((2 * x) / a), Math.floor((2 * y) / a)]
    for (const [k, l] of [
      [i, j],
      [i + 1, j],
      [i, j + 1],
      [i + 1, j + 1],
    ])
      sum.set(l * n + k, (sum.get(l * n + k) ?? 0) + e / (a * a))
  })
  return sum
}

/** What the picture looks like, tile by tile, to hold another drawing against. */
export const tilesOf = (paths: StrokePath[], q: Patch, W: number): Map<number, number> => tiles(paths, q, W)

/** A tile this far off (a share of it) is as good as met… */
const TILE_MET = 0.04
/** …and one that was off already may be off by this much more. */
const TILE_MORE = 0.02

/** The lower of two readings of every tile. */
export function lower(a: Map<number, number>, b: Map<number, number>): Map<number, number> {
  const out = new Map<number, number>()
  for (const [k, v] of a) out.set(k, Math.min(v, b.get(k) ?? 0))
  return out
}

/** No tile of `now` is worse than it was. */
export function noWorse(now: Map<number, number>, was: Map<number, number>): boolean {
  for (const [k, v] of now) if (v > TILE_MET && v > (was.get(k) ?? 0) + TILE_MORE) return false
  return true
}

/**
 * The worst spot: error over a tile half a width wide, as a share of the tile. The tip of a sharp
 * corner and the corners of a flat end stand out of a round join or cap and are no misreading.
 */
export function spot(paths: StrokePath[], q: Patch, W: number): number {
  const tips = tipsOf(paths)
  const past = (x: number, y: number, missed: boolean): boolean =>
    missed &&
    tips.some((t) => {
      const [dx, dy] = [x + 0.5 + q.x0 - t.x, y + 0.5 + q.y0 - t.y]
      const reach = TIP_REACH_R * t.r
      return dx * dx + dy * dy < reach * reach && t.arms.every((u) => dx * u.x + dy * u.y <= 0)
    })
  let most = 0
  for (const v of tiles(paths, q, W, past).values()) most = Math.max(most, v)
  return most
}
