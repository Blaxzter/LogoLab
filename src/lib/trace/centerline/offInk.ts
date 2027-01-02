// A stroke's centre lies half a width deep in the ink, so a stretch of one that runs over paper was
// drawn by a rule and not by the picture: two ends paired across a gap, or a ring's two ends under
// one fill closed by a chord. The stretch is cut out and the ends it leaves are ends of their own.
// (`tuckUnderFills` is the other half: an end that stops at a fill goes under it.)

import type { PathNode, SubPath, Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import { drawnLine } from './lostInk.ts'
import { SOLVE_MIN_WIDTH } from './solveNodes.ts'

/** A stretch over paper at least this many widths (and px) long is cut out. */
const OFF_W = 0.25
const OFF_PX = 2

/** Every path without its stretches over paper; `ink` holds the fills' ink too. */
export function cutOffInk(paths: StrokePath[], ink: Uint8Array, width: number, height: number): StrokePath[] {
  const onInk = (p: Vec): boolean => {
    const [x, y] = [Math.floor(p.x), Math.floor(p.y)]
    return x < 0 || y < 0 || x >= width || y >= height || ink[y * width + x] === 1
  }
  return paths.flatMap((p) => cutOne(p, onInk))
}

function cutOne(p: StrokePath, onInk: (p: Vec) => boolean): StrokePath[] {
  const { nodes, closed } = p.subPath
  // A hairline's centre can lie on pixels less than half covered: nothing to read there.
  if (p.width < SOLVE_MIN_WIDTH) return [p]
  const least = Math.max(OFF_PX, OFF_W * p.width)
  const segs = closed ? nodes.length : nodes.length - 1
  const pieces: PathNode[][] = []
  let now: PathNode[] = nodes.length ? [{ ...nodes[0], hIn: null }] : []
  let cut = false
  for (let s = 0; s < segs; s++) {
    const [a, b] = [nodes[s], nodes[(s + 1) % nodes.length]]
    const curve: Curve = [a, a.hOut ?? a, b.hIn ?? b, b]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const steps = Math.max(8, Math.min(1024, Math.ceil(len)))
    let from = -1
    let to = -1
    let run = 0
    let last = at(curve, 0)
    for (let k = 1; k <= steps; k++) {
      const q = at(curve, k / steps)
      const d = Math.hypot(q.x - last.x, q.y - last.y)
      last = q
      if (onInk(q)) {
        run = 0
        continue
      }
      run += d
      if (run < least) continue
      if (from < 0) {
        from = k
        while (from > 0 && !onInk(at(curve, from / steps))) from--
      }
      to = k
    }
    if (from < 0) {
      now[now.length - 1].hOut = a.hOut
      now.push({ ...b, hOut: null })
      continue
    }
    while (to < steps && !onInk(at(curve, to / steps))) to++
    cut = true
    const line = !a.hOut && !b.hIn
    const head = part(curve, 0, from / steps)
    now[now.length - 1].hOut = line ? null : head[1]
    now.push(end(head[3], line ? null : head[2], null))
    pieces.push(now)
    const tail = part(curve, to / steps, 1)
    now = [end(tail[0], null, line ? null : tail[1]), { ...b, hIn: line ? null : tail[2], hOut: null }]
  }
  if (!cut) return [p]
  // A closed path's last piece runs on into its first.
  if (closed) {
    const first = pieces.shift()!
    now[now.length - 1] = { ...now[now.length - 1], hOut: first[0].hOut, kind: nodes[0].kind }
    now.push(...first.slice(1))
  }
  pieces.push(now)
  return pieces.map((ns) => asPath(p, { nodes: ns, closed: false })).filter((q) => length(q.polyline) >= least)
}

type Curve = [Vec, Vec, Vec, Vec]

const mix = (p: Vec, q: Vec, t: number): Vec => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })

/** The curve up to `t`, and from there. */
function split([a, b, c, d]: Curve, t: number): [Curve, Curve] {
  const [p, q, r] = [mix(a, b, t), mix(b, c, t), mix(c, d, t)]
  const [u, v] = [mix(p, q, t), mix(q, r, t)]
  const m = mix(u, v, t)
  return [
    [a, p, u, m],
    [m, v, r, d],
  ]
}

const at = (c: Curve, t: number): Vec => split(c, t)[0][3]

const part = (c: Curve, t0: number, t1: number): Curve => split(split(c, t1)[0], t1 > 0 ? t0 / t1 : 0)[1]

const end = (p: Vec, hIn: Vec | null, hOut: Vec | null): PathNode => ({ x: p.x, y: p.y, hIn, hOut, kind: 'corner' })

function asPath(p: StrokePath, subPath: SubPath): StrokePath {
  const q = { ...p, subPath }
  return { ...q, polyline: drawnLine(q) }
}

const length = (pts: Vec[]): number =>
  pts.reduce((s, q, k) => s + (k ? Math.hypot(q.x - pts[k - 1].x, q.y - pts[k - 1].y) : 0), 0)

/** An end is led off its line when it ends this far beside it (widths). */
const LED_OFF_W = 0.05

/**
 * Where a stroke goes under a fill nothing says how it runs on, and the skeleton leads it to the
 * fill's middle: a stem that bends off inside its note head. Hidden, but there when the fill is
 * moved. It goes straight on instead, as far as the fill covers it. Changes the paths in place.
 */
export function straightUnderFills(paths: StrokePath[], fills: Uint8Array, width: number, height: number): void {
  const inFill = (x: number, y: number): boolean => {
    const [i, j] = [Math.floor(x), Math.floor(y)]
    return i >= 0 && j >= 0 && i < width && j < height && fills[j * width + i] === 1
  }
  for (const p of paths) {
    const { nodes, closed } = p.subPath
    if (closed || p.width < SOLVE_MIN_WIDTH) continue
    for (const last of [false, true]) {
      const m = nodes.length
      if (m < 3) break
      const [e, o, b] = last ? [nodes[m - 1], nodes[m - 2], nodes[m - 3]] : [nodes[0], nodes[1], nodes[2]]
      const inner = (last ? o.hIn : o.hOut) ?? b
      const l = Math.hypot(o.x - inner.x, o.y - inner.y)
      if (l < 1e-6) continue
      const u = { x: (o.x - inner.x) / l, y: (o.y - inner.y) / l }
      const aside = (q: Vec): number => Math.abs((q.x - o.x) * u.y - (q.y - o.y) * u.x)
      const curve: Curve = [o, (last ? o.hOut : o.hIn) ?? o, (last ? e.hIn : e.hOut) ?? e, e]
      const bent = Array.from({ length: 33 }, (_, k) => at(curve, k / 32)).filter((q) => aside(q) > LED_OFF_W * p.width)
      if (bent.length === 0 || !bent.every((q) => inFill(q.x, q.y))) continue
      const reach = (e.x - o.x) * u.x + (e.y - o.y) * u.y
      const r = p.width / 2
      const face = (d: number): boolean =>
        [-FACE_R, 0, FACE_R].every((k) => inFill(o.x + d * u.x - k * r * u.y, o.y + d * u.y + k * r * u.x))
      let d = reach
      while (d > 0 && !face(d)) d--
      if (d <= 0) continue
      const to = { x: o.x + d * u.x, y: o.y + d * u.y }
      const stop = end(to, null, null)
      const rest = last ? nodes.slice(0, -1) : nodes.slice(1)
      if (last ? o.hIn : o.hOut) {
        // A curve up to there, a line from there on.
        const on: PathNode = last ? { ...o, hOut: null } : { ...o, hIn: null }
        rest[last ? rest.length - 1 : 0] = on
        if (last) rest.push(stop)
        else rest.unshift(stop)
      } else rest[last ? rest.length - 1 : 0] = stop
      nodes.splice(0, m, ...rest)
    }
  }
}

/** How far across its face an end is looked at (half-widths). */
const FACE_R = 0.85

/**
 * Push every flat end that stops at a fill under it, until its whole face is in the fill: up to
 * half a width, or a wedge of paper shows between the two. Moves the nodes in place.
 */
export function tuckUnderFills(paths: StrokePath[], fills: Uint8Array, width: number, height: number): void {
  const inFill = (x: number, y: number): boolean => {
    const [i, j] = [Math.floor(x), Math.floor(y)]
    return i >= 0 && j >= 0 && i < width && j < height && fills[j * width + i] === 1
  }
  for (const p of paths) {
    const { nodes, closed } = p.subPath
    if (closed || p.cap !== 'butt' || nodes.length < 2) continue
    const r = p.width / 2
    for (const last of [false, true]) {
      const n = last ? nodes[nodes.length - 1] : nodes[0]
      const o = last ? nodes[nodes.length - 2] : nodes[1]
      const h = (last ? n.hIn : n.hOut) ?? o
      const l = Math.hypot(n.x - h.x, n.y - h.y)
      if (l < 1e-6) continue
      const u = { x: (n.x - h.x) / l, y: (n.y - h.y) / l }
      const face = (d: number): number =>
        [-FACE_R, 0, FACE_R].filter((k) => inFill(n.x + d * u.x - k * r * u.y, n.y + d * u.y + k * r * u.x)).length
      if (face(0) === 3) continue
      let d = 1
      while (d <= r && face(d) < 3) d++
      if (d > r) continue
      n.x += d * u.x
      n.y += d * u.y
      if (last && n.hIn) n.hIn = { x: n.hIn.x + d * u.x, y: n.hIn.y + d * u.y }
      if (!last && n.hOut) n.hOut = { x: n.hOut.x + d * u.x, y: n.hOut.y + d * u.y }
    }
  }
}
