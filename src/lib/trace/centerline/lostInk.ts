// Ink a stroke's width deep that the assembled strokes do not paint. The skeleton stages drop
// short branches on purpose (thinning grows one toward every corner), and now and then a dropped
// branch was the mark itself: the two ends of a dollar sign's bar stand half a width out of the S
// they cross, which is as long as a spur, and without them the sign is an S.
//
// The ink says which it was. A corner's tip, a cap's corner and the sliver beside a stroke drawn a
// pixel off its centre are all narrower than the stroke, so the ink is first OPENED by a disc a
// little under the stroke's half-width: what is left of it is ink some full-width stroke has
// passed through. The part of that no stroke paints was lost. A round nub comes back as the
// short stroke it is, from the nearest stroke's centre to its own; anything else goes to
// the fills with the shape it has.

import type { Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import { flatten } from '../circleFit.ts'
import { distanceTransform } from './distance.ts'

/** The opening's radius, as a share of the half-width. */
export const LOST_CORE_R = 0.9
/** Lost ink stands at least this many half-widths of the stroke beside it out of the paint. */
export const LOST_DEPTH_R = 0.5
/** …and at least this many to say that a small mark was misread (confidence.ts). */
export const TORN_DEPTH_R = 0.35
/** …and covers at least this many squared half-widths: half a cap's disc is 1.57. */
export const LOST_AREA_R = 0.5
/** A nub's end lies at most this many widths from the centre of the stroke it stands on. */
const NUB_REACH_W = 1.25
/** The short stroke has to paint this share of the lost ink it stands for. */
const NUB_COVER = 0.85
/** Margin (px) beyond a stroke's half-width that still counts as painted. */
const PAINT_MARGIN = 0.75

export interface LostInk {
  /** The nubs, as strokes to add. */
  nubs: StrokePath[]
  /** The rest, one pixel list per piece. */
  pieces: number[][]
  /** One pixel of every piece that is no nub, the shallower ones too. */
  torn: number[]
}

/**
 * `skip` marks ink that is not the strokes' to paint (the fills). `W` is the picture's stroke
 * width.
 */
export function lostInk(
  ink: Uint8Array,
  dt: Float32Array,
  paths: StrokePath[],
  skip: Uint8Array | null,
  W: number,
  width: number,
  height: number,
): LostInk {
  const n = width * height
  const r = W / 2
  const out: LostInk = { nubs: [], pieces: [], torn: [] }
  if (paths.length === 0 || r < 2) return out
  const painted = new Uint8Array(n)
  const drawn = new Map(paths.map((p) => [p, drawnLine(p)]))
  for (const p of paths) paintPath(painted, drawn.get(p)!, p.width / 2 + PAINT_MARGIN, width, height)
  if (skip) for (let i = 0; i < n; i++) if (skip[i]) painted[i] = 1

  let any = false
  const open = new Uint8Array(n)
  for (let i = 0; i < n; i++)
    if (ink[i] && !painted[i]) {
      open[i] = 1
      any = true
    }
  if (!any) return out
  // Distance of every pixel to the core (0 on it) and to the paint.
  const offCore = new Uint8Array(n)
  const coreR = LOST_CORE_R * r
  for (let i = 0; i < n; i++) offCore[i] = ink[i] && dt[i] - 0.5 >= coreR ? 0 : 1
  const toCore = distanceTransform(offCore, width, height)
  const unpainted = new Uint8Array(n)
  for (let i = 0; i < n; i++) unpainted[i] = painted[i] ? 0 : 1
  const toPaint = distanceTransform(unpainted, width, height)
  for (let i = 0; i < n; i++) if (open[i] && toCore[i] > coreR + 0.5) open[i] = 0

  const stack: number[] = []
  for (let s = 0; s < n; s++) {
    if (!open[s]) continue
    const piece: number[] = []
    let far = s
    open[s] = 0
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!
      piece.push(i)
      if (toPaint[i] > toPaint[far]) far = i
      const x = i % width
      const y = (i / width) | 0
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [px, py] = [x + dx, y + dy]
          if (px < 0 || py < 0 || px >= width || py >= height) continue
          const j = py * width + px
          if (open[j]) {
            open[j] = 0
            stack.push(j)
          }
        }
    }
    if (toPaint[far] < 0.5 * TORN_DEPTH_R * r) continue
    // Measured on the stroke beside it, which need not be the picture's width: the miter tip of
    // a wide one is as deep as a thin one's middle.
    const tip = { x: (far % width) + 0.5, y: ((far / width) | 0) + 0.5 }
    const rh = nearest(drawn, tip).host.width / 2
    if (toPaint[far] < TORN_DEPTH_R * rh || piece.length < LOST_AREA_R * rh * rh) continue
    const cap = capCentre(tip, dt, Math.max(r, rh), LOST_CORE_R * rh, width, height)
    if (!cap) continue
    const nub = asNub(piece, cap, drawn, width)
    const lost = toPaint[far] >= LOST_DEPTH_R * rh
    if (!nub) out.torn.push(piece[0])
    if (lost && nub) out.nubs.push(nub)
    else if (lost) out.pieces.push(piece)
  }
  return out
}

/** The ink pixel nearest `p`, no further than 1.1 `r`, that lies `deep` px inside the ink. */
function capCentre(p: Vec, dt: Float32Array, r: number, deep: number, width: number, height: number): Vec | null {
  const R = Math.ceil(1.1 * r)
  let d0 = Infinity
  let end: Vec | null = null
  for (let y = Math.max(0, Math.floor(p.y - R)); y <= Math.min(height - 1, p.y + R); y++)
    for (let x = Math.max(0, Math.floor(p.x - R)); x <= Math.min(width - 1, p.x + R); x++) {
      if (dt[y * width + x] - 0.5 < deep) continue
      const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y)
      if (d < d0) {
        d0 = d
        end = { x: x + 0.5, y: y + 0.5 }
      }
    }
  return end
}

/** The piece as a short round stroke standing on the stroke nearest it, or null. */
function asNub(piece: number[], end: Vec, drawn: Map<StrokePath, Vec[]>, width: number): StrokePath | null {
  // The core's rim is a tenth of a half-width outside the cap's centre.
  const { host, foot, d: best } = nearest(drawn, end)
  if (best > NUB_REACH_W * host.width || best < 1) return null
  const back = Math.min(best / 2, ((1 - LOST_CORE_R) * host.width) / 2)
  const cap = { x: end.x + ((foot.x - end.x) / best) * back, y: end.y + ((foot.y - end.y) / best) * back }
  const w = host.width
  let covered = 0
  for (const i of piece)
    if (segDist({ x: (i % width) + 0.5, y: ((i / width) | 0) + 0.5 }, foot, cap) <= w / 2 + PAINT_MARGIN) covered++
  if (covered < NUB_COVER * piece.length) return null
  return {
    subPath: {
      nodes: [foot, cap].map((p) => ({ x: p.x, y: p.y, hIn: null, hOut: null, kind: 'corner' as const })),
      closed: false,
    },
    width: w,
    cap: 'round',
    polyline: line(foot, cap),
  }
}

/** The drawn stroke nearest `p`, and the point of it that is. */
function nearest(drawn: Map<StrokePath, Vec[]>, p: Vec): { host: StrokePath; foot: Vec; d: number } {
  let out: { host: StrokePath; foot: Vec; d: number } | null = null
  for (const [host, pts] of drawn)
    for (const [k, b] of pts.entries()) {
      const a = pts[Math.max(0, k - 1)]
      const [dx, dy] = [b.x - a.x, b.y - a.y]
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      const foot = { x: a.x + t * dx, y: a.y + t * dy }
      const d = Math.hypot(foot.x - p.x, foot.y - p.y)
      if (!out || d < out.d) out = { host, foot, d }
    }
  return out!
}

function segDist(p: Vec, a: Vec, b: Vec): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

function line(a: Vec, b: Vec): Vec[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)))
  return Array.from({ length: n + 1 }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }))
}

/** The path as it is drawn: the fitted one, its corners rebuilt, not the points it was fitted to. */
export function drawnLine(p: StrokePath): Vec[] {
  const pts = flatten(p.subPath)
  // `flatten` leaves each segment's end to the next one, and the last has none.
  const last = p.subPath.nodes[p.subPath.closed ? 0 : p.subPath.nodes.length - 1]
  if (last) pts.push({ x: last.x, y: last.y })
  return pts
}

/** Paint a polyline's band into a mask, no gap wider than a pixel between its discs. */
function paintPath(mask: Uint8Array, pts: Vec[], r: number, width: number, height: number): void {
  for (let k = 0; k < pts.length; k++)
    for (const q of k ? line(pts[k - 1], pts[k]).slice(1) : [pts[k]]) {
      const x0 = Math.max(0, Math.floor(q.x - r))
      const x1 = Math.min(width - 1, Math.ceil(q.x + r))
      const y0 = Math.max(0, Math.floor(q.y - r))
      const y1 = Math.min(height - 1, Math.ceil(q.y + r))
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - q.y
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - q.x
          if (dx * dx + dy * dy <= r * r) mask[y * width + x] = 1
        }
      }
    }
}

/** Set `piece` and the ink within `by` px of it in `mask`; returns how many pixels were new. */
export function growInto(
  mask: Uint8Array,
  piece: number[],
  ink: Uint8Array,
  by: number,
  width: number,
  height: number,
): number {
  let added = 0
  let front = piece
  for (const i of piece)
    if (!mask[i]) {
      mask[i] = 1
      added++
    }
  for (let step = 0; step < by; step++) {
    const next: number[] = []
    for (const i of front) {
      const x = i % width
      const y = (i / width) | 0
      for (const j of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, y < height - 1 ? i + width : -1])
        if (j >= 0 && ink[j] && !mask[j]) {
          mask[j] = 1
          added++
          next.push(j)
        }
    }
    front = next
  }
  return added
}
