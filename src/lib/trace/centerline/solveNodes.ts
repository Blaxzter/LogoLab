// Nodes of a solved stroke: one goes where the edge is met as well without it, one comes where the
// edge is still off (solve.ts).

import type { PathNode, Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import type { EdgePoints } from './edge.ts'
import { System } from './leastSquares.ts'
import { drawnLine } from './lostInk.ts'
import {
  type Span,
  after,
  before,
  clamp,
  feet,
  isCircle,
  copy,
  jointsOf,
  nearestOn,
  refineFoot,
  sample,
  spanAt,
  spansOf,
  tiesOf,
  turnAt,
  unit,
} from './spans.ts'

/** Strokes thinner than this (px) are left alone: both their edges fall in the same pixel. */
export const SOLVE_MIN_WIDTH = 3
/** A stroke whose second node is this close too has no use for its last one. */
const HOOK_R = 0.6
/** The edge is met without a node when it is off by at most this (px, and share of the width)… */
const DROP_TOL_PX = 0.3
const DROP_TOL_W = 0.004
/** …or by no more than this many times what it was with the node, up to this share of the width. */
const DROP_WORSE = 1.1
const DROP_MOST_W = 0.02
/** The misfit is read over stretches this many widths long: a mean over a whole side hides a corner. */
const STRETCH_W = 0.25
/** What a node is added for: an edge off by this much (px, and share of the width) over a stretch. */
const ADD_TOL_PX = 0.5
const ADD_TOL_W = 0.015
/** A stroke this many widths long at most goes when the edge is off by no more than this without it
 *  (px, the mean along the edge). */
const SPARE_W = 1.5
const SPARE_PX = 0.01

/** Drop the last node of an end that is already on its host one node earlier; how many went. */
export function trimHooks(paths: StrokePath[], W: number): number {
  let gone = 0
  for (let again = true; again; ) {
    again = false
    const spans = spansOf(paths)
    for (const { at, on } of tiesOf(paths, spans)) {
      const s = spans[at]
      const { nodes } = paths[s.path].subPath
      if (nodes.length < 3) continue
      const last = s.last
      const next = last ? s.a : s.b
      if (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > 1.5 * W) continue
      const reach = HOOK_R * (paths[spans[on].path].width / 2)
      const host = spans.filter((o) => o.path === spans[on].path && (o.path !== s.path || o === spans[on]))
      if (!host.some((o) => nearestOn(sample(o, 2), next.x, next.y, reach * reach))) continue
      if (last) nodes.pop()
      else nodes.shift()
      if (last) next.hOut = null
      else next.hIn = null
      next.kind = 'corner'
      again = true
      gone++
      break
    }
  }
  return gone
}

/** Leave out inner nodes nearer than `d` to the one before; false when there are none. */
export function uncrowd(paths: StrokePath[], d: number): boolean {
  let any = false
  for (const p of paths) {
    if (isCircle(p)) continue
    const { nodes, closed } = p.subPath
    for (let k = nodes.length - (closed ? 1 : 2); k >= 1 && nodes.length > (closed ? 3 : 2); k--) {
      const [a, n, b] = [nodes[k - 1], nodes[k], nodes[(k + 1) % nodes.length]]
      const near = Math.min(Math.hypot(n.x - a.x, n.y - a.y), Math.hypot(b.x - n.x, b.y - n.y))
      if (near >= d) continue
      a.hOut = null
      b.hIn = null
      nodes.splice(k, 1)
      any = true
    }
  }
  return any
}

/** A handle this far off its chord (radians, a little over a right angle) folds its curve. */
const FOLD_AT = 1.7
/** Nodes this near to the one before (widths), this many in a row, are a clump… */
const CLUMP_W = 0.6
const CLUMP_LEAST = 3
/** …two do when they all but touch. */
const TWIN_W = 0.15
/** …when it all stays this near to its first node: a tight arc runs on. */
const CLUMP_REACH_W = 0.8

/** All the turning the strokes do, corners too, in radians. */
export function turning(paths: StrokePath[]): number {
  let sum = 0
  for (const p of paths) {
    if (isCircle(p)) continue
    let [ux, uy] = [0, 0]
    drawnLine(p).forEach((q, k, pts) => {
      if (k === 0) return
      const [dx, dy] = [q.x - pts[k - 1].x, q.y - pts[k - 1].y]
      const l = Math.hypot(dx, dy)
      if (l < 1e-3) return
      if (ux || uy) sum += Math.abs(Math.atan2(ux * dy - uy * dx, ux * dx + uy * dy))
      ;[ux, uy] = [dx / l, dy / l]
    })
  }
  return sum
}

/** By how much (radians) handles point back behind their own node. */
export function folds(paths: StrokePath[]): number {
  let sum = 0
  for (const p of paths) {
    if (isCircle(p)) continue
    const { nodes, closed } = p.subPath
    nodes.forEach((a, k) => {
      if (!closed && k === nodes.length - 1) return
      const b = nodes[(k + 1) % nodes.length]
      if (!a.hOut || !b.hIn) return
      for (const [h, n, o] of [
        [a.hOut, a, b],
        [b.hIn, b, a],
      ] as [Vec, PathNode, PathNode][]) {
        const [hx, hy, cx, cy] = [h.x - n.x, h.y - n.y, o.x - n.x, o.y - n.y]
        if (Math.hypot(hx, hy) < 0.5) continue
        sum += Math.max(0, Math.abs(Math.atan2(hx * cy - hy * cx, hx * cx + hy * cy)) - FOLD_AT)
      }
    })
  }
  return sum
}

/** The clumps of inner nodes, as the paths would be with one corner in a clump's place, or none;
 *  `key` tells one trial from another. */
export function unclumped(paths: StrokePath[], W: number): { paths: StrokePath[]; key: string }[] {
  const out: { paths: StrokePath[]; key: string }[] = []
  paths.forEach((p, at) => {
    const { nodes, closed } = p.subPath
    if (isCircle(p) || p.width < SOLVE_MIN_WIDTH) return
    const far = (a: PathNode, b: PathNode): number => Math.hypot(b.x - a.x, b.y - a.y)
    const last = closed ? nodes.length - 1 : nodes.length - 2
    for (let i = 1; i <= last; i++) {
      let j = i
      while (j < last && far(nodes[j], nodes[j + 1]) < CLUMP_W * W && far(nodes[i], nodes[j + 1]) < CLUMP_REACH_W * W)
        j++
      const m = j - i + 1
      if (m < 2 || (m < CLUMP_LEAST && far(nodes[i], nodes[j]) > TWIN_W * W)) continue
      const run = nodes.slice(i, j + 1)
      const x = run.reduce((v, n) => v + n.x, 0) / m
      const y = run.reduce((v, n) => v + n.y, 0) / m
      // Nothing, a corner between straight sides, or one the curves beside the clump still run into.
      const corner: PathNode = { x, y, hIn: null, hOut: null, kind: 'corner' }
      const by = (n: PathNode, h: Vec | null): Vec | null => h && { x: h.x + x - n.x, y: h.y + y - n.y }
      const [f, l] = [run[0], run[m - 1]]
      const trials: [PathNode[], boolean][] = [
        [[], false],
        [[corner], false],
      ]
      if (f.hIn || l.hOut) trials.unshift([[{ ...corner, hIn: by(f, f.hIn), hOut: by(l, l.hOut) }], true])
      trials.forEach(([put, curved], k) => {
        const next = paths.map(copy)
        const ns = next[at].subPath.nodes
        ns.splice(i, m, ...put.map((n) => ({ ...n })))
        if (!curved) {
          ns[i - 1].hOut = null
          ns[(i + put.length) % ns.length].hIn = null
        }
        const key = `${at} ${Math.round(x)} ${Math.round(y)} ${trials.length - k}`
        if (ns.length >= (closed ? 3 : 2)) out.push({ paths: next, key })
      })
      i = j
    }
  })
  return out
}

/**
 * Take out every node the edge does not need. The two spans beside it are fitted as one line, or
 * one cubic that leaves the outer nodes the way the spans did, to the edge points they had.
 */
export function dropNodes(paths: StrokePath[], e: EdgePoints, W: number): number {
  let dropped = 0
  const spans = spansOf(paths)
  const ft = feet(paths, spans, e, W, tiesOf(paths, spans))
  // Each span's edge points; a merged span inherits both lists.
  const own = new Map<PathNode, number[]>() // by the span's first node
  spans.forEach((s) => own.set(s.a, []))
  for (let i = 0; i < e.n; i++) if (ft.span[i] >= 0 && Number.isFinite(ft.r[i])) own.get(spans[ft.span[i]].a)!.push(i)
  paths.forEach((p) => {
    if (p.width < SOLVE_MIN_WIDTH || isCircle(p)) return
    const { closed } = p.subPath
    const nodes = p.subPath.nodes
    const refused = new Set<PathNode>()
    for (;;) {
      const m = nodes.length
      if (m <= (closed ? 3 : 2)) return
      // Shortest neighbouring span first: that is where nodes crowd.
      let at = -1
      let len = Infinity
      for (let k = closed ? 0 : 1; k < (closed ? m : m - 1); k++) {
        if (refused.has(nodes[k])) continue
        const [a, n, b] = [nodes[(k - 1 + m) % m], nodes[k], nodes[(k + 1) % m]]
        const l = Math.min(Math.hypot(n.x - a.x, n.y - a.y), Math.hypot(b.x - n.x, b.y - n.y))
        if (l < len) {
          len = l
          at = k
        }
      }
      if (at < 0) return
      const [a, n, b] = [nodes[(at - 1 + m) % m], nodes[at], nodes[(at + 1) % m]]
      const pts = [...own.get(a)!, ...own.get(n)!]
      const merged = mergeSpans(a, n, b, pts, e, p, W)
      if (!merged) {
        refused.add(n)
        continue
      }
      a.hOut = merged.h1
      b.hIn = merged.h2
      own.set(a, pts)
      nodes.splice(at, 1)
      refused.delete(a)
      refused.delete(b)
      dropped++
    }
  })
  return dropped
}

/** The two spans around `n` as one, or null when the edge is worse for it. */
function mergeSpans(
  a: PathNode,
  n: PathNode,
  b: PathNode,
  pts: number[],
  e: EdgePoints,
  p: StrokePath,
  W: number,
): { h1: Vec | null; h2: Vec | null } | null {
  const w2 = p.width / 2
  const span = (h1: Vec | null, h2: Vec | null, q: PathNode, r: PathNode): Span => ({
    path: 0,
    a: { ...q, hOut: h1 },
    b: { ...r, hIn: h2 },
    line: !h1 || !h2,
    first: false,
    last: false,
  })
  /** Misfit of every point to `ss`; points beyond an end are the neighbour's. */
  const misfit = (ss: Span[]): { i: number; s: Span; t: number; r: number }[] => {
    const cs = ss.map((s) => sample(s, Math.max(2, 0.1 * W)))
    const out: { i: number; s: Span; t: number; r: number }[] = []
    for (const i of pts) {
      let best = Infinity
      let bs = -1
      let bt = 0
      cs.forEach((c, j) => {
        const q = nearestOn(c, e.x[i], e.y[i], best)
        if (q) {
          best = q.d2
          bs = j
          bt = q.t
        }
      })
      if (bs < 0) continue
      const t = refineFoot(ss[bs], e.x[i], e.y[i], bt)
      if ((bs === 0 && t <= 0) || (bs === ss.length - 1 && t >= 1)) continue
      const f = spanAt(ss[bs], t)
      out.push({ i, s: ss[bs], t, r: Math.hypot(e.x[i] - f.x, e.y[i] - f.y) - w2 })
    }
    return out
  }
  /** The worst stretch of an edge's mean misfit, each side of the stroke on its own. */
  const worst = (ms: { i: number; s: Span; t: number; r: number }[], ss: Span[]): number => {
    const at = ss.map((s) => {
      const c = sample(s, Math.max(2, 0.1 * W))
      const l = [0]
      for (let k = 1; k <= c.k; k++) l.push(l[k - 1] + Math.hypot(c.x[k] - c.x[k - 1], c.y[k] - c.y[k - 1]))
      return l
    })
    const bins = new Map<number, [number, number]>()
    for (const m of ms) {
      const k = ss.indexOf(m.s)
      const l = at[k]
      const u = m.t * (l.length - 1)
      const lo = Math.min(l.length - 2, Math.floor(u))
      const arc = (k ? at[0][at[0].length - 1] : 0) + l[lo] + (u - lo) * (l[lo + 1] - l[lo])
      const f = spanAt(m.s, m.t)
      const side = (e.x[m.i] - f.x) * f.dy - (e.y[m.i] - f.y) * f.dx > 0 ? 1 : 0
      const key = 2 * Math.floor(arc / (STRETCH_W * W)) + side
      const b = bins.get(key) ?? [0, 0]
      bins.set(key, [b[0] + Math.abs(m.r), b[1] + 1])
    }
    let out = 0
    for (const [sum, count] of bins.values()) if (count >= 3) out = Math.max(out, sum / count)
    return out
  }
  const old = [span(a.hOut, n.hIn, a, n), span(n.hOut, b.hIn, n, b)]
  const had = misfit(old)
  const was = worst(had, old)
  const tol = Math.max(DROP_TOL_PX, DROP_TOL_W * W, Math.min(DROP_WORSE * was, DROP_MOST_W * W))
  const met = (s: Span): boolean => {
    const ms = misfit([s])
    return ms.length >= 0.9 * had.length && worst(ms, [s]) <= tol && !strays(s)
  }
  // Without a word from the edge (inside a junction) the new span must stay by the old one.
  const strays = (s: Span): boolean => {
    const cs = sample(s, Math.max(1, 0.05 * W))
    const most = Math.max(1, 0.03 * W)
    for (const o of old)
      for (let k = 0; k <= 8; k++) {
        const q = spanAt(o, k / 8)
        const near = nearestOn(cs, q.x, q.y, Infinity)!
        // Past an end only sideways counts: a bridge may have doubled back along the stroke.
        const p = spanAt(s, near.t)
        const T = unit(p.dx, p.dy)
        const past = (near.t <= 0 || near.t >= 1) && near.d2 < 0.04 * W * W
        const off = past ? Math.abs((q.x - p.x) * T.y - (q.y - p.y) * T.x) : Math.sqrt(near.d2)
        if (off > most) return true
      }
    return false
  }
  // Tangents the outer nodes keep: a smooth node's own, a corner's is free to turn.
  const chord = Math.hypot(b.x - a.x, b.y - a.y)
  if (chord < 1e-6) return null
  const L = Math.hypot(n.x - a.x, n.y - a.y) + Math.hypot(b.x - n.x, b.y - n.y)
  const t1 = a.hOut ? unit(a.hOut.x - a.x, a.hOut.y - a.y) : unit(n.x - a.x, n.y - a.y)
  const t2 = b.hIn ? unit(b.hIn.x - b.x, b.hIn.y - b.y) : unit(n.x - b.x, n.y - b.y)
  const along = unit(b.x - a.x, b.y - a.y)
  const near = Math.cos((3 * Math.PI) / 180)
  const lineOk =
    (a.kind !== 'smooth' || t1.x * along.x + t1.y * along.y > near) &&
    (b.kind !== 'smooth' || -(t2.x * along.x + t2.y * along.y) > near)
  if (lineOk) {
    const s = span(null, null, a, b)
    if (met(s)) return { h1: null, h2: null }
  }
  // Two lengths, and at a corner the tangent's angle too.
  const h1 = { x: a.x + (t1.x * L) / 3, y: a.y + (t1.y * L) / 3 }
  const h2 = { x: b.x + (t2.x * L) / 3, y: b.y + (t2.y * L) / 3 }
  const free1 = a.kind !== 'smooth'
  const free2 = b.kind !== 'smooth'
  for (let round = 0; round < 6; round++) {
    const s = span(h1, h2, a, b)
    const c = Math.max(0.5, 0.06 * W)
    const sys = new System()
    for (const q of misfit([s])) {
      const f = spanAt(s, q.t)
      const u = unit(e.x[q.i] - f.x, e.y[q.i] - f.y)
      const k = 1 / (1 + (q.r / c) * (q.r / c))
      const v = 1 - q.t
      const [b1, b2] = [3 * v * v * q.t * k, 3 * v * q.t * q.t * k]
      sys.add(
        [
          [0, b1 * u.x],
          [1, b1 * u.y],
          [2, b2 * u.x],
          [3, b2 * u.y],
        ],
        k * q.r,
      )
    }
    // Off the tangent only as far as a corner's node lets it.
    for (const [o, t, h, n0, w] of [
      [0, t1, h1, a, free1 ? 0.1 : 50],
      [2, t2, h2, b, free2 ? 0.1 : 50],
    ] as [number, Vec, Vec, Vec, number][])
      sys.add(
        [
          [o, -t.y * w],
          [o + 1, t.x * w],
        ],
        -w * ((h.x - n0.x) * -t.y + (h.y - n0.y) * t.x),
      )
    const d = sys.solve(4, 0.05)
    h1.x += d[0]
    h1.y += d[1]
    h2.x += d[2]
    h2.y += d[3]
  }
  // Each handle ahead of its node and short of the other's.
  const l1 = (h1.x - a.x) * t1.x + (h1.y - a.y) * t1.y
  const l2 = (h2.x - b.x) * t2.x + (h2.y - b.y) * t2.y
  if (l1 < 0.05 * chord || l2 < 0.05 * chord || l1 > 1.2 * L || l2 > 1.2 * L) return null
  const s = span(h1, h2, a, b)
  return met(s) ? { h1, h2 } : null
}

/**
 * Give the strokes a node where the edge is still off: a corner whose tip the ink does not reach
 * becomes an arc, a line whose edges both bow becomes a curve, a curve is split in two. Returns how
 * many places it touched.
 */
export function addNodes(paths: StrokePath[], e: EdgePoints, W: number): number {
  const spans = spansOf(paths)
  const ft = feet(paths, spans, e, W, tiesOf(paths, spans))
  const tol = Math.max(ADD_TOL_PX, ADD_TOL_W * W)
  let added = 0
  // Points past a corner have the node itself as their foot.
  const tips = new Map<PathNode, number[]>()
  const bins: { r: number; x: number; y: number; k: number }[][] = spans.map(() => [])
  const BINS = 8
  spans.forEach((_, j) => {
    bins[j] = Array.from({ length: BINS }, () => ({ r: 0, x: 0, y: 0, k: 0 }))
  })
  for (let i = 0; i < e.n; i++) {
    const s = spans[ft.span[i]]
    if (!s || !Number.isFinite(ft.r[i])) continue
    const t = ft.t[i]
    if (t <= 0 || t >= 1) {
      const n = t <= 0 ? s.a : s.b
      if (!(t <= 0 ? s.first : s.last)) tips.set(n, [...(tips.get(n) ?? []), ft.r[i]])
      continue
    }
    const b = bins[ft.span[i]][Math.min(BINS - 1, Math.floor(t * BINS))]
    b.r += Math.abs(ft.r[i])
    b.x += ft.r[i] * ft.ux[i]
    b.y += ft.r[i] * ft.uy[i]
    b.k++
  }
  const joints = jointsOf(paths, spans)
  const touched = new Set<PathNode>()
  for (const j of joints) {
    const rs = tips.get(j.n)
    const p = paths[j.prev.path]
    if (!rs || rs.length < 4 || p.width < SOLVE_MIN_WIDTH || isCircle(p)) continue
    const off = -rs.reduce((s, v) => s + v, 0) / rs.length
    if (off < tol) continue
    const [a, b] = [before(j), after(j)]
    const turn = (turnAt(a, j.n, b) * Math.PI) / 180
    if (turn < 0.35 || touched.has(j.prev.a) || touched.has(j.next.b)) continue
    // The arc whose middle stands `off` (a mean over the tip: twice that at its deepest) inside.
    const half = Math.min(turn / 2, 1.4)
    const back = ((1.5 * off) / (1 / Math.cos(half) - 1)) * Math.tan(half)
    const { nodes } = p.subPath
    const at = nodes.indexOf(j.n)
    const u = unit(a.x - j.n.x, a.y - j.n.y)
    const v = unit(b.x - j.n.x, b.y - j.n.y)
    const la = Math.hypot(j.prev.a.x - j.n.x, j.prev.a.y - j.n.y)
    const lb = Math.hypot(j.next.b.x - j.n.x, j.next.b.y - j.n.y)
    const d = Math.min(back, 0.4 * la, 0.4 * lb)
    if (d < 1) continue
    const { x, y } = j.n
    const n2: PathNode = {
      x: x + v.x * d,
      y: y + v.y * d,
      hIn: { x: x + v.x * 0.45 * d, y: y + v.y * 0.45 * d },
      hOut: j.n.hOut && { x: j.n.hOut.x + v.x * 0.6 * d, y: j.n.hOut.y + v.y * 0.6 * d },
      kind: 'smooth',
    }
    j.n.hIn &&= { x: j.n.hIn.x + u.x * 0.6 * d, y: j.n.hIn.y + u.y * 0.6 * d }
    j.n.hOut = { x: x + u.x * 0.45 * d, y: y + u.y * 0.45 * d }
    j.n.x = x + u.x * d
    j.n.y = y + u.y * d
    j.n.kind = 'smooth'
    nodes.splice(at + 1, 0, n2)
    touched.add(j.n).add(j.prev.a).add(j.next.b)
    added++
  }
  spans.forEach((s, j) => {
    const p = paths[s.path]
    if (p.width < SOLVE_MIN_WIDTH || isCircle(p) || touched.has(s.a) || touched.has(s.b)) return
    let at = -1
    let most = tol
    bins[j].forEach((b, k) => {
      if (b.k >= 4 && b.r / b.k > most) {
        most = b.r / b.k
        at = k
      }
    })
    if (at < 0) return
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)
    if (len < 0.5 * W) return
    if (s.line) {
      const b = bins[j][at]
      const by = { x: (b.x / b.k) * (4 / 3), y: (b.y / b.k) * (4 / 3) }
      if (Math.hypot(by.x, by.y) < 0.5 * tol) return
      s.a.hOut = { x: s.a.x + (s.b.x - s.a.x) / 3 + by.x, y: s.a.y + (s.b.y - s.a.y) / 3 + by.y }
      s.b.hIn = { x: s.b.x + (s.a.x - s.b.x) / 3 + by.x, y: s.b.y + (s.a.y - s.b.y) / 3 + by.y }
    } else {
      const t = clamp((at + 0.5) / BINS, 0.25, 0.75)
      const mix = (q: Vec, r: Vec): Vec => ({ x: q.x + (r.x - q.x) * t, y: q.y + (r.y - q.y) * t })
      const [p1, p2] = [s.a.hOut!, s.b.hIn!]
      const [q1, m, q2] = [mix(s.a, p1), mix(p1, p2), mix(p2, s.b)]
      const [h1, h2] = [mix(q1, m), mix(m, q2)]
      s.a.hOut = q1
      s.b.hIn = q2
      const { nodes } = p.subPath
      nodes.splice(nodes.indexOf(s.a) + 1, 0, { ...mix(h1, h2), hIn: h1, hOut: h2, kind: 'smooth' })
    }
    added++
  })
  return added
}

/** Null for every short stroke the picture does not miss: another one paints it all. */
export function spare(
  paths: StrokePath[],
  e: EdgePoints,
  W: number,
  err: (paths: StrokePath[]) => number,
): (StrokePath | null)[] {
  let least = err(paths)
  const out: (StrokePath | null)[] = [...paths]
  const length = (p: StrokePath): number =>
    drawnLine(p).reduce((s, q, k, pts) => s + (k ? Math.hypot(q.x - pts[k - 1].x, q.y - pts[k - 1].y) : 0), 0)
  const short = paths.map((p, k) => ({ k, l: length(p) })).filter(({ l }) => l < SPARE_W * W)
  for (const { k } of short.sort((a, b) => a.l - b.l)) {
    const rest = out.filter((p, i): p is StrokePath => p !== null && i !== k)
    if (rest.length === 0) break
    const without = err(rest)
    if (without > least + SPARE_PX * e.n) continue
    out[k] = null
    least = without
  }
  return out
}
