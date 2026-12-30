// From the points on a line to its path: a straight line or a circle's arc where the points
// are one, a fitted curve where they are neither, with its ends where the ink ends.

import type { PathNode, SubPath, Vec } from '../../path/types'
import { ellipseSubPaths } from '../../path/model.ts'
import { arcSlice, fitCircle } from '../circleFit.ts'
import { fitSingleCubic } from '../curveFit.ts'
import { fitFilletLoop } from '../planarFit/fillet.ts'
import { quantile } from './read.ts'
import { samplePath } from './ribbon.ts'

export type Shape =
  | { kind: 'line'; a: Vec; b: Vec }
  | { kind: 'arc'; cx: number; cy: number; r: number; a: Vec; mid: Vec; b: Vec }
  | { kind: 'curve'; pts: Vec[] }
  | { kind: 'closed'; sub: SubPath }

/** How far the points may lie from a line or a circle: nearly all of them, and any one (px). */
const FIT_TOL = 0.3
const FIT_WORST = 0.7
/** Slope (px over the whole line) under which a line is upright or level. */
const UPRIGHT = 0.3

const fits = (residuals: number[]): boolean =>
  quantile(residuals, 0.95) <= FIT_TOL && Math.max(...residuals) <= FIT_WORST

/** The least-squares line through points, as its two ends. */
function lineThrough(pts: readonly Vec[]): { a: Vec; b: Vec; residuals: number[] } {
  let mx = 0
  let my = 0
  for (const p of pts) {
    mx += p.x / pts.length
    my += p.y / pts.length
  }
  let xx = 0
  let xy = 0
  let yy = 0
  for (const p of pts) {
    xx += (p.x - mx) ** 2
    xy += (p.x - mx) * (p.y - my)
    yy += (p.y - my) ** 2
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2
  const d = { x: Math.cos(angle), y: Math.sin(angle) }
  const along = pts.map((p) => (p.x - mx) * d.x + (p.y - my) * d.y)
  const residuals = pts.map((p) => Math.abs((p.y - my) * d.x - (p.x - mx) * d.y))
  const [t0, t1] =
    along[0] < along[along.length - 1]
      ? [Math.min(...along), Math.max(...along)]
      : [Math.max(...along), Math.min(...along)]
  const a = { x: mx + d.x * t0, y: my + d.y * t0 }
  const b = { x: mx + d.x * t1, y: my + d.y * t1 }
  if (Math.abs(a.x - b.x) < UPRIGHT) a.x = b.x = mx
  if (Math.abs(a.y - b.y) < UPRIGHT) a.y = b.y = my
  return { a, b, residuals }
}

/** Smallest radius of an arc worth reading as one (px). */
const MIN_RADIUS = 4

/** The shape the points of a track lie on, or null when they lie on none. */
export function shapeOf(pts: readonly Vec[], closed: boolean): Shape | null {
  const circle = fitCircle([...pts])
  const round =
    circle !== null &&
    circle.r >= MIN_RADIUS &&
    fits(pts.map((p) => Math.abs(Math.hypot(p.x - circle.cx, p.y - circle.cy) - circle.r)))
  if (closed) {
    if (circle && round) {
      const sub = ellipseSubPaths(circle.cx, circle.cy, circle.r, circle.r)
      return sub ? { kind: 'closed', sub: sub[0] } : null
    }
    const even = evenly(pts, true)
    const nodes = fitFilletLoop(even, new Uint8Array(even.length).fill(1)) ?? smoothCurve(even, true)
    return nodes && near({ nodes, closed: true }, pts) ? { kind: 'closed', sub: { nodes, closed: true } } : null
  }
  const line = lineThrough(pts)
  if (fits(line.residuals)) return { kind: 'line', a: line.a, b: line.b }
  if (circle && round) {
    const on = (p: Vec): Vec => {
      const d = Math.hypot(p.x - circle.cx, p.y - circle.cy) || 1
      return { x: circle.cx + ((p.x - circle.cx) * circle.r) / d, y: circle.cy + ((p.y - circle.cy) * circle.r) / d }
    }
    return { kind: 'arc', ...circle, a: on(pts[0]), mid: on(pts[pts.length >> 1]), b: on(pts[pts.length - 1]) }
  }
  return { kind: 'curve', pts: evenly(pts, false) }
}

/** The points a pixel apart, the jumps at crossings filled in along the chord. */
function evenly(pts: readonly Vec[], closed: boolean): Vec[] {
  const out: Vec[] = []
  for (let i = 0; i < pts.length; i++) {
    out.push({ ...pts[i] })
    if (i + 1 === pts.length && !closed) break
    const q = pts[(i + 1) % pts.length]
    const n = Math.round(Math.hypot(q.x - pts[i].x, q.y - pts[i].y))
    for (let k = 1; k < n; k++)
      out.push({ x: pts[i].x + ((q.x - pts[i].x) * k) / n, y: pts[i].y + ((q.y - pts[i].y) * k) / n })
  }
  return out
}

/** Whether a fitted path stays with the points it was fitted to. */
function near(sub: SubPath, pts: readonly Vec[]): boolean {
  const path = samplePath(sub, 0.5)
  const residuals = pts.map((p) => {
    let best = Infinity
    for (const { at } of path) best = Math.min(best, Math.hypot(at.x - p.x, at.y - p.y))
    return best
  })
  return quantile(residuals, 0.95) <= 2 * FIT_TOL && Math.max(...residuals) <= 2 * FIT_WORST
}

/** The point `t` px beyond an end of an open shape, and the direction there (outward). */
export function beyond(s: Shape, atStart: boolean, t: number): { at: Vec; dir: Vec } {
  if (s.kind === 'closed') throw new Error('a closed line has no end')
  if (s.kind === 'arc') {
    const from = atStart ? s.a : s.b
    const angle = Math.atan2(from.y - s.cy, from.x - s.cx)
    const turn = turning(s) * (atStart ? -1 : 1)
    const a = angle + (turn * t) / s.r
    return {
      at: { x: s.cx + s.r * Math.cos(a), y: s.cy + s.r * Math.sin(a) },
      dir: { x: -Math.sin(a) * turn, y: Math.cos(a) * turn },
    }
  }
  let [p, q] = s.kind === 'line' ? [s.a, s.b] : [s.pts[0], s.pts[Math.min(6, s.pts.length - 1)]]
  if (!atStart)
    [p, q] = s.kind === 'line' ? [s.b, s.a] : [s.pts[s.pts.length - 1], s.pts[Math.max(0, s.pts.length - 7)]]
  const l = Math.hypot(p.x - q.x, p.y - q.y) || 1
  const dir = { x: (p.x - q.x) / l, y: (p.y - q.y) / l }
  return { at: { x: p.x + dir.x * t, y: p.y + dir.y * t }, dir }
}

/** +1 when an arc runs with growing angle, −1 against it. */
function turning(s: { cx: number; cy: number; a: Vec; mid: Vec; b: Vec }): 1 | -1 {
  const ang = (p: Vec): number => Math.atan2(p.y - s.cy, p.x - s.cx)
  const norm = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return norm(ang(s.mid) - ang(s.a)) <= norm(ang(s.b) - ang(s.a)) ? 1 : -1
}

/** Move an end of an open shape `t` px along itself (back when negative). */
export function moveEnd(s: Shape, atStart: boolean, t: number): void {
  if (s.kind === 'closed' || t === 0) return
  if (s.kind === 'curve') {
    if (t < 0) {
      // Drop what lies past the new end.
      let left = -t
      while (s.pts.length > 2 && left > 0) {
        const [p, q] = atStart ? [s.pts[0], s.pts[1]] : [s.pts[s.pts.length - 1], s.pts[s.pts.length - 2]]
        const l = Math.hypot(p.x - q.x, p.y - q.y)
        if (l > left) {
          Object.assign(p, { x: p.x + ((q.x - p.x) * left) / l, y: p.y + ((q.y - p.y) * left) / l })
          break
        }
        if (atStart) s.pts.shift()
        else s.pts.pop()
        left -= l
      }
      return
    }
    const added: Vec[] = []
    for (let k = 1; k < t; k++) added.push(beyond(s, atStart, k).at)
    added.push(beyond(s, atStart, t).at)
    if (atStart) s.pts.unshift(...added.reverse())
    else s.pts.push(...added)
    return
  }
  const { at } = beyond(s, atStart, t)
  if (atStart) s.a = at
  else s.b = at
}

/** Most a curve may leave its points (px), the points the direction at a node is read from
 *  (each way), and the least length of a piece. */
const CURVE_TOL = 0.35
const TANGENT_REACH = 5
const MIN_PIECE = 8

/**
 * A curve through points a pixel apart: the longest cubics that stay with them, end to end,
 * each leaving a node the way the last one arrived. A walked line has no corners, so neither
 * has its curve. Null when that takes pieces too short to be a drawn curve.
 */
function smoothCurve(pts: readonly Vec[], closed: boolean): PathNode[] | null {
  const n = pts.length
  if (n < MIN_PIECE) return null
  const at = (i: number): Vec => pts[closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))]
  const tangent = (i: number): Vec => {
    const a = at(i - TANGENT_REACH)
    const b = at(i + TANGENT_REACH)
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
  }
  const last = closed ? n : n - 1
  const nodes: PathNode[] = [{ ...at(0), hIn: null, hOut: null, kind: closed ? 'smooth' : 'corner' }]
  for (let i = 0; i < last; ) {
    const t = tangent(i)
    const piece = (j: number) => {
      const back = tangent(j)
      const arc = Array.from({ length: j - i + 1 }, (_, k) => at(i + k))
      const c = fitSingleCubic(arc, t, { x: -back.x, y: -back.y })
      // A handle longer than its piece draws a loop or a flap.
      const long = Math.max(
        Math.hypot(c.c1.x - arc[0].x, c.c1.y - arc[0].y),
        Math.hypot(c.c2.x - arc[j - i].x, c.c2.y - arc[j - i].y),
      )
      return c.maxDev <= CURVE_TOL && long <= j - i ? c : null
    }
    // Grow by doubling, then close in on the longest that fits.
    let good = i
    let step = MIN_PIECE
    let bad = last + 1
    while (good < last) {
      const j = Math.min(last, i + step)
      if (!piece(j)) {
        bad = j
        break
      }
      good = j
      step *= 2
    }
    while (bad - good > 1 && good < last) {
      const mid = (good + bad) >> 1
      if (mid > i && piece(mid)) good = mid
      else bad = mid
    }
    // What is left over is no piece of its own: share it.
    if (last - good > 0 && last - good < MIN_PIECE) good = i + ((last - i) >> 1)
    if (good - i < MIN_PIECE / 2) return null
    const c = piece(good)
    if (!c) return null
    nodes[nodes.length - 1].hOut = c.c1
    nodes.push({ ...at(good), hIn: c.c2, hOut: null, kind: 'smooth' })
    i = good
  }
  const end = nodes[nodes.length - 1]
  if (closed) {
    nodes.pop()
    nodes[0].hIn = end.hIn
  } else end.kind = 'corner'
  return (closed ? n : n - 1) / (closed ? nodes.length : nodes.length - 1) >= MIN_PIECE ? nodes : null
}

/** A shape as a path; null where a curve cannot be drawn smoothly through its points. */
export function pathOf(s: Shape): SubPath | null {
  if (s.kind === 'closed') return s.sub
  if (s.kind === 'line')
    return {
      closed: false,
      nodes: [s.a, s.b].map((p): PathNode => ({ x: p.x, y: p.y, hIn: null, hOut: null, kind: 'corner' })),
    }
  if (s.kind === 'arc') return { closed: false, nodes: arcSlice(s.cx, s.cy, s.r, s.a, s.b, s.mid) }
  const nodes = smoothCurve(s.pts, false)
  return nodes && near({ nodes, closed: false }, s.pts) ? { nodes, closed: false } : null
}
