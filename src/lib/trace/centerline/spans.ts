// The strokes as spans between two nodes, and an edge point held against them: which stroke it
// belongs to, where along it, and how far off that stroke's paint ends (solve.ts).

import type { PathNode, Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import type { EdgePoints } from './edge.ts'

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)

export const unit = (x: number, y: number): Vec => {
  const l = Math.hypot(x, y) || 1
  return { x: x / l, y: y / l }
}

/** One span of a path between two nodes, as a cubic; `line` when it has no handles. */
export interface Span {
  path: number
  a: PathNode
  b: PathNode
  line: boolean
  /** The span starts / ends the path (an open one). */
  first: boolean
  last: boolean
}

const straight = (a: PathNode, b: PathNode): boolean => {
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const off = (p: Vec | null): number => (p ? Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / L : 0)
  return off(a.hOut) < 0.02 && off(b.hIn) < 0.02
}

export function spansOf(paths: StrokePath[]): Span[] {
  const out: Span[] = []
  paths.forEach((p, path) => {
    const { nodes, closed } = p.subPath
    const m = closed ? nodes.length : nodes.length - 1
    for (let i = 0; i < m; i++) {
      const [a, b] = [nodes[i], nodes[(i + 1) % nodes.length]]
      const line = straight(a, b)
      if (line) {
        a.hOut = null
        b.hIn = null
      } else {
        a.hOut ??= { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }
        b.hIn ??= { x: b.x + (a.x - b.x) / 3, y: b.y + (a.y - b.y) / 3 }
      }
      out.push({ path, a, b, line, first: !closed && i === 0, last: !closed && i === m - 1 })
    }
  })
  return out
}

/** The span's point at `t`, and its derivative. */
export function spanAt(s: { a: Vec & { hOut: Vec | null }; b: Vec & { hIn: Vec | null }; line: boolean }, t: number) {
  const { a, b } = s
  if (s.line || !a.hOut || !b.hIn)
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: b.x - a.x, dy: b.y - a.y }
  const u = 1 - t
  const [p1, p2] = [a.hOut, b.hIn]
  const [b0, b1, b2, b3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  const [d0, d1, d2] = [3 * u * u, 6 * u * t, 3 * t * t]
  return {
    x: b0 * a.x + b1 * p1.x + b2 * p2.x + b3 * b.x,
    y: b0 * a.y + b1 * p1.y + b2 * p2.y + b3 * b.y,
    dx: d0 * (p1.x - a.x) + d1 * (p2.x - p1.x) + d2 * (b.x - p2.x),
    dy: d0 * (p1.y - a.y) + d1 * (p2.y - p1.y) + d2 * (b.y - p2.y),
  }
}

/** The span sampled, for the coarse half of the nearest-point search. */
interface Sampled {
  k: number
  x: Float64Array
  y: Float64Array
  x0: number
  y0: number
  x1: number
  y1: number
}

export function sample(s: Span, step: number): Sampled {
  const len = s.line
    ? 0
    : Math.hypot(s.a.hOut!.x - s.a.x, s.a.hOut!.y - s.a.y) +
      Math.hypot(s.b.hIn!.x - s.a.hOut!.x, s.b.hIn!.y - s.a.hOut!.y) +
      Math.hypot(s.b.x - s.b.hIn!.x, s.b.y - s.b.hIn!.y)
  const k = s.line ? 1 : clamp(Math.ceil(len / step), 4, 48)
  const out: Sampled = {
    k,
    x: new Float64Array(k + 1),
    y: new Float64Array(k + 1),
    x0: Infinity,
    y0: Infinity,
    x1: -Infinity,
    y1: -Infinity,
  }
  for (let i = 0; i <= k; i++) {
    const p = spanAt(s, i / k)
    out.x[i] = p.x
    out.y[i] = p.y
    out.x0 = Math.min(out.x0, p.x)
    out.y0 = Math.min(out.y0, p.y)
    out.x1 = Math.max(out.x1, p.x)
    out.y1 = Math.max(out.y1, p.y)
  }
  return out
}

/** Where on the sampled span `(x, y)` is nearest: squared distance and parameter. */
export function nearestOn(c: Sampled, x: number, y: number, best: number): { d2: number; t: number } | null {
  let d2 = best
  let t = -1
  for (let i = 0; i < c.k; i++) {
    const ex = c.x[i + 1] - c.x[i]
    const ey = c.y[i + 1] - c.y[i]
    const l2 = ex * ex + ey * ey
    const q = l2 > 0 ? clamp(((x - c.x[i]) * ex + (y - c.y[i]) * ey) / l2, 0, 1) : 0
    const [rx, ry] = [x - c.x[i] - q * ex, y - c.y[i] - q * ey]
    const d = rx * rx + ry * ry
    if (d < d2) {
      d2 = d
      t = (i + q) / c.k
    }
  }
  return t < 0 ? null : { d2, t }
}

export const dto = (c: Sampled, x: number, y: number): number => Math.sqrt(nearestOn(c, x, y, Infinity)!.d2)

/** Two Newton steps from the chord's foot onto the curve itself. */
export function refineFoot(s: Span, x: number, y: number, t: number): number {
  if (s.line) return t
  for (let k = 0; k < 2; k++) {
    const p = spanAt(s, t)
    const l2 = p.dx * p.dx + p.dy * p.dy
    if (l2 < 1e-9) break
    t = clamp(t + ((x - p.x) * p.dx + (y - p.y) * p.dy) / l2, 0, 1)
  }
  return t
}

/** Outward direction of an open path's end. */
export function endDir(s: Span, last: boolean): Vec {
  const [e, h, o] = last ? [s.b, s.b.hIn, s.a] : [s.a, s.a.hOut, s.b]
  const q = h && Math.hypot(h.x - e.x, h.y - e.y) > 0.5 ? h : o
  return unit(e.x - q.x, e.y - q.y)
}

/** The turn at a joint, in degrees; `a`/`b` the points its two sides leave toward. */
export function turnAt(a: Vec, n: Vec, b: Vec): number {
  const u = unit(n.x - a.x, n.y - a.y)
  const v = unit(b.x - n.x, b.y - n.y)
  return (Math.acos(clamp(u.x * v.x + u.y * v.y, -1, 1)) * 180) / Math.PI
}

export interface Joint {
  n: PathNode
  prev: Span
  next: Span
}

export function jointsOf(paths: StrokePath[], spans: Span[]): Joint[] {
  const out: Joint[] = []
  let k = 0
  for (const p of paths) {
    const m = p.subPath.closed ? p.subPath.nodes.length : p.subPath.nodes.length - 1
    for (let i = 0; i < m; i++) {
      if (i === 0 && !p.subPath.closed) continue
      if (m > 1) out.push({ n: spans[k + i].a, prev: spans[k + ((i - 1 + m) % m)], next: spans[k + i] })
    }
    k += m
  }
  return out
}

export const before = (j: Joint): Vec => (j.prev.line ? j.prev.a : j.prev.b.hIn!)

export const after = (j: Joint): Vec => (j.next.line ? j.next.b : j.next.a.hOut!)

/** An end within this many widths of another stroke's centre ends ON that stroke: a round one that
 *  stands further out shows, a flat one is hidden to the far edge. */
const ATTACH_W = 0.3
const ATTACH_BUTT_W = 0.6
/** …unless both are flat and it stands this far past the other's centre, at the other's end (the
 *  other's half-widths): then its face is part of the corner's outline. */
const PAST_R = 0.8
const PAST_END_R = 1.2

/** Does an end facing along `u` at `n` stand out of the corner `host` ends at? */
function facesOut(n: Vec, u: Vec, host: StrokePath): boolean {
  const { nodes, closed } = host.subPath
  if (closed || host.cap !== 'butt') return false
  const r = host.width / 2
  return [nodes[0], nodes[nodes.length - 1]].some((e) => {
    const [dx, dy] = [n.x - e.x, n.y - e.y]
    const past = dx * u.x + dy * u.y
    return past > PAST_R * r && Math.hypot(dx - past * u.x, dy - past * u.y) < PAST_END_R * r
  })
}

/** An open end that stops on another stroke, or on its own, and where. */
interface Tie {
  n: PathNode
  span: Span
  /** Indices of the span the end belongs to and of the one it stops on. */
  at: number
  on: number
}

export function tiesOf(paths: StrokePath[], spans: Span[]): Tie[] {
  const out: Tie[] = []
  const cs = spans.map((s) => sample(s, 2))
  spans.forEach((s, k) => {
    for (const last of [false, true]) {
      if (last ? !s.last : !s.first) continue
      const n = last ? s.b : s.a
      const reach = (paths[s.path].cap === 'butt' ? ATTACH_BUTT_W : ATTACH_W) * paths[s.path].width
      let best = reach * reach
      let on = -1
      spans.forEach((o, j) => {
        // Its own path only well away along it.
        if (o.path === s.path && Math.abs(j - k) < 2) return
        const q = nearestOn(cs[j], n.x, n.y, best)
        // Two ends side by side are two ends until they nearly touch: nothing hides a flat one.
        const atEnd = q && ((q.t <= 0 && o.first) || (q.t >= 1 && o.last))
        const near = ATTACH_W * paths[s.path].width
        if (q && !(atEnd && (o.path === s.path || q.d2 > near * near))) {
          best = q.d2
          on = j
        }
      })
      const host = on < 0 || spans[on].path === s.path ? null : paths[spans[on].path]
      if (host && paths[s.path].cap === 'butt' && facesOut(n, endDir(s, last), host)) continue
      if (on >= 0) out.push({ n, span: spans[on], at: k, on })
    }
  })
  return out
}

/** This close to the other stroke's centre (its half-widths) an end's edge can be the other's. */
const HOST_ZONE_R = 0.9

/** One edge point held against the strokes. */
export interface Foot {
  span: Int32Array
  t: Float64Array
  /** Distance past the stroke's painted edge (+ = the ink reaches further out), NaN = no say. */
  r: Float64Array
  /** Direction the equation reads along. */
  ux: Float64Array
  uy: Float64Array
}

/** Hold every edge point against the strokes. */
export function feet(paths: StrokePath[], spans: Span[], e: EdgePoints, W: number, ties: Tie[]): Foot {
  const n = e.n
  const out: Foot = {
    span: new Int32Array(n).fill(-1),
    t: new Float64Array(n),
    r: new Float64Array(n).fill(NaN),
    ux: new Float64Array(n),
    uy: new Float64Array(n),
  }
  const cs = spans.map((s) => sample(s, Math.max(2, 0.15 * W)))
  const half = spans.map((s) => paths[s.path].width / 2)
  const hostOf = new Map<number, number[]>()
  for (const { at, on } of ties) hostOf.set(at, [...(hostOf.get(at) ?? []), on])
  let hint = 0
  for (let i = 0; i < n; i++) {
    const [x, y] = [e.x[i], e.y[i]]
    // Nearest by the distance to the PAINT, so a thin stroke beside a thick one keeps its own edge.
    let best = Infinity
    let bs = -1
    let bt = 0
    const tryOne = (j: number): void => {
      const c = cs[j]
      const reach = best + half[j]
      if (reach < Infinity) {
        const ox = Math.max(0, c.x0 - x, x - c.x1)
        const oy = Math.max(0, c.y0 - y, y - c.y1)
        if (ox * ox + oy * oy >= reach * reach) return
      }
      const q = nearestOn(c, x, y, reach < Infinity ? Math.max(0, reach) * Math.max(0, reach) : Infinity)
      if (!q) return
      best = Math.sqrt(q.d2) - half[j]
      bs = j
      bt = q.t
    }
    if (hint < spans.length) tryOne(hint)
    for (let j = 0; j < spans.length; j++) if (j !== hint) tryOne(j)
    if (bs < 0) continue
    hint = bs
    let s = spans[bs]
    let t = refineFoot(s, x, y, bt)
    let p = spanAt(s, t)
    // Where a stroke ends on another the two paint the same ink, and an edge there is the other's
    // if it lies where the other has it: or an end drawn too far would drag its host along.
    for (const h of hostOf.get(bs) ?? []) {
      const by = nearestOn(cs[h], p.x, p.y, HOST_ZONE_R * half[h] * (HOST_ZONE_R * half[h]))
      if (!by) continue
      const q = nearestOn(cs[h], x, y, Infinity)!
      const th = refineFoot(spans[h], x, y, q.t)
      const ph = spanAt(spans[h], th)
      const off = Math.abs(Math.hypot(x - ph.x, y - ph.y) - half[h])
      if (off >= Math.abs(Math.hypot(x - p.x, y - p.y) - half[bs])) continue
      ;[bs, s, t, p] = [h, spans[h], th, ph]
      break
    }
    const [dx, dy] = [x - p.x, y - p.y]
    const d = Math.hypot(dx, dy)
    out.span[i] = bs
    out.t[i] = t
    const w2 = half[bs]
    const free = (t <= 0 && s.first) || (t >= 1 && s.last)
    if (free && paths[s.path].cap === 'butt') {
      // A flat end: its face says how far out it lies, its corners nothing.
      const u = endDir(s, t >= 1)
      const along = dx * u.x + dy * u.y
      const across = Math.abs(dx * -u.y + dy * u.x)
      if (across > 0.8 * w2 || e.nx[i] * u.x + e.ny[i] * u.y < 0.7) continue
      out.r[i] = along
      out.ux[i] = u.x
      out.uy[i] = u.y
      continue
    }
    if (d < 0.25 * w2) continue
    const [ux, uy] = [dx / d, dy / d]
    // The ink's edge faces away from the stroke it belongs to.
    if (e.nx[i] * ux + e.ny[i] * uy < 0.5) continue
    out.r[i] = d - w2
    out.ux[i] = ux
    out.uy[i] = uy
  }
  return out
}

/** A circle the fit snapped (four nodes on it, one radius): exact already. */
export function isCircle(p: StrokePath): boolean {
  const { nodes, closed } = p.subPath
  if (!closed || nodes.length !== 4) return false
  const cx = nodes.reduce((s, q) => s + q.x, 0) / 4
  const cy = nodes.reduce((s, q) => s + q.y, 0) / 4
  const rs = nodes.map((q) => Math.hypot(q.x - cx, q.y - cy))
  return Math.max(...rs) - Math.min(...rs) < 0.01
}

export const copy = (p: StrokePath): StrokePath => ({
  ...p,
  subPath: {
    closed: p.subPath.closed,
    nodes: p.subPath.nodes.map((n) => ({
      ...n,
      hIn: n.hIn ? { ...n.hIn } : null,
      hOut: n.hOut ? { ...n.hOut } : null,
    })),
  },
})
