// Strokes joined the wrong way round at a crossing, knitted again (solve.ts).
//
// The assembly pairs the arms of a junction from the skeleton, and where several strokes meet inside
// one blob of ink it can pair the wrong two: a long diagonal that turns off into the small arc it
// crosses and comes back. The solve then has to paint the picture with that drawing, and does, by
// running out along a line and back over itself. The error is small and the drawing is nonsense. So
// every place a path comes back to, folds at, or ends beside is tried the other ways it can be
// joined, and the one that turns least wins where the picture is no worse for it.

import type { PathNode, SubPath, Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import { SOLVE_MIN_WIDTH } from './solveNodes.ts'
import { copy, isCircle, turnAt } from './spans.ts'

/** Two places of a path this near to each other (widths) are one a detour starts and ends at. */
const MEET_W = 0.6
/** A path runs straight on past a detour when it turns by no more than this there (degrees). */
const ON_DEG = 35
/** …or this far apart, where the path would run straight from the one to the other (degrees). */
const DETOUR_W = 2.2
const LINE_DEG = 15
/** A turn past this (degrees) beside another stroke may be two strokes' ends. */
const CUT_DEG = 75
/** Two ends this near (widths) may be one stroke. */
const WELD_W = 0.35
/** Two ends this near (widths), with no third, are one corner. */
const CORNER_W = 0.04

export interface Trial {
  paths: StrokePath[]
  key: string
}

const far = (a: Vec, b: Vec): number => Math.hypot(b.x - a.x, b.y - a.y)
/** How far `v` is off the line from `a` to `b`. */
const aside = (a: Vec, b: Vec, v: Vec): number =>
  Math.abs((b.x - a.x) * (v.y - a.y) - (b.y - a.y) * (v.x - a.x)) / (far(a, b) || 1)
const clone = (n: PathNode): PathNode => ({ ...n, hIn: n.hIn && { ...n.hIn }, hOut: n.hOut && { ...n.hOut } })
const end = (ns: PathNode[]): PathNode[] => {
  const out = ns.map(clone)
  if (out.length === 0) return out
  out[0].hIn = null
  out[0].kind = 'corner'
  out[out.length - 1].hOut = null
  out[out.length - 1].kind = 'corner'
  return out
}
const into = (ns: PathNode[], k: number): Vec => ns[k].hIn ?? ns[(k - 1 + ns.length) % ns.length]
const from = (ns: PathNode[], k: number): Vec => ns[k].hOut ?? ns[(k + 1) % ns.length]
const turned = (ns: PathNode[]): PathNode[] => ns.map((n) => ({ ...clone(n), hIn: n.hOut, hOut: n.hIn })).reverse()

/** `a` up to its last node and `b` from its first on, as one run: through a node between the two, or
 *  (`none`) straight from the one before to the one after. */
function joined(a: PathNode[], b: PathNode[], none: boolean): PathNode[] {
  const [x, y] = [a.map(clone), b.map(clone)]
  const l = x.pop()!
  const f = y.shift()!
  if (none && x.length > 0 && y.length > 0) {
    x[x.length - 1].hOut = null
    y[0].hIn = null
    return [...x, ...y]
  }
  const at = { x: (l.x + f.x) / 2, y: (l.y + f.y) / 2 }
  const by = (n: PathNode, h: Vec | null): Vec | null => h && { x: h.x + at.x - n.x, y: h.y + at.y - n.y }
  return [...x, { ...at, hIn: by(l, l.hIn), hOut: by(f, f.hOut), kind: 'smooth' }, ...y]
}

/** A run whose last node and first are one place, as a loop; `none` leaves that place out. */
function looped(ns: PathNode[], none: boolean): SubPath {
  const run = ns.map(clone)
  const l = run.pop()!
  const f = run.shift()!
  if (none && run.length > 2) {
    run[run.length - 1].hOut = null
    run[0].hIn = null
    return { nodes: run, closed: true }
  }
  const at = { x: (l.x + f.x) / 2, y: (l.y + f.y) / 2 }
  const by = (n: PathNode, h: Vec | null): Vec | null => h && { x: h.x + at.x - n.x, y: h.y + at.y - n.y }
  return { nodes: [{ ...at, hIn: by(l, l.hIn), hOut: by(f, f.hOut), kind: 'smooth' }, ...run], closed: true }
}

/** A round end wider than its stroke: the ink's centre and radius there. */
export interface Knob {
  x: number
  y: number
  r: number
}

/** A knob at a stroke's end is a dot over it: a stroke of next to no length, as wide as the knob. */
function dot(c: Knob, like: StrokePath): StrokePath {
  const nodes = [-0.01, 0.01].map((d): PathNode => ({ x: c.x + d, y: c.y, hIn: null, hOut: null, kind: 'corner' }))
  return { ...like, cap: 'round', width: Math.round(200 * c.r) / 100, subPath: { nodes, closed: false } }
}

/** Nothing but a cap. */
const isDot = (p: StrokePath): boolean =>
  !p.subPath.closed && p.subPath.nodes.every((n) => far(n, p.subPath.nodes[0]) < 0.1 * p.width)

/** Every other way the strokes could be joined where one comes back on itself, turns off sharply or
 *  ends at another's end. */
export function reknit(paths: StrokePath[], W: number, knobs: Knob[]): Trial[] {
  const out: Trial[] = []
  const at = (v: Vec): string => `${Math.round(v.x / 2)} ${Math.round(v.y / 2)}`
  const open = (nodes: PathNode[]): SubPath => ({ nodes, closed: false })
  /** The paths with `gone` replaced by `put`. */
  const put = (gone: number[], more: StrokePath[], key: string): void => {
    if (more.some((p) => p.subPath.nodes.length < 2)) return
    out.push({ paths: [...paths.filter((_, k) => !gone.includes(k)).map(copy), ...more], key })
  }
  paths.forEach((p, k) => {
    const { nodes, closed } = p.subPath
    if (isCircle(p) || p.width < SOLVE_MIN_WIDTH) return
    const m = nodes.length
    const as = (ns: PathNode[]): StrokePath => ({ ...p, subPath: open(end(ns)) })
    // A detour: out at one node, back at a later one, and on the way it was going.
    for (let i = closed ? 0 : 1; i < (closed ? m : m - 2); i++)
      for (let n = 1; closed ? n < m - 2 : i + n < m - 1; n++) {
        const j = (i + n) % m
        const [a, b] = [nodes[i], nodes[j]]
        const gap = far(a, b)
        if (gap > DETOUR_W * W) continue
        const shift = { x: from(nodes, j).x + a.x - b.x, y: from(nodes, j).y + a.y - b.y }
        if (turnAt(into(nodes, i), a, shift) > ON_DEG) continue
        const wide = gap > MEET_W * W
        // A wide one only where the straight way from one to the other is the path's own.
        if (wide && (turnAt(into(nodes, i), a, b) > LINE_DEG || turnAt(a, b, from(nodes, j)) > LINE_DEG)) continue
        const loop = Array.from({ length: n + 1 }, (_, q) => nodes[(i + q) % m])
        const off = loop.map((v) => (wide ? aside(a, b, v) : Math.max(far(a, v), far(b, v))))
        const top = off.indexOf(Math.max(...off))
        // Nothing but a knot: the clumps see to it.
        if (wide && off[top] < 0.1 * W) continue
        const ways: StrokePath[][] = [[]]
        if (off[top] > 0.4 * W || wide) {
          ways.unshift([as(loop)], [as(loop.slice(0, top + 1))], [as(loop.slice(top))])
          if (loop.length > 3) ways.unshift([as(loop.slice(1, -1))])
        }
        const key = `loop ${at(a)} ${at(b)} ${n}`
        for (const none of [true, false]) {
          const rest = closed
            ? looped(
                Array.from({ length: m - n + 1 }, (_, q) => nodes[(j + q) % m]),
                none || wide,
              )
            : open(
                wide && !none
                  ? [...end(nodes.slice(0, i + 1)), ...end(nodes.slice(j))]
                  : joined(nodes.slice(0, i + 1), nodes.slice(j), none),
              )
          ways.forEach((w, q) => put([k], [{ ...p, subPath: rest }, ...w], `${key} ${none} ${q}`))
        }
      }
    // A sharp turn beside another stroke: two strokes that end on it.
    const beside = (n: PathNode): boolean =>
      paths.some((o, q) => {
        const ns = o.subPath.nodes
        return ns.some((v, r) => {
          if (q === k && Math.abs(r - nodes.indexOf(n)) < 2) return false
          const w = ns[r + 1] ?? (o.subPath.closed ? ns[0] : null)
          if (!w) return far(v, n) < MEET_W * W
          for (let t = 0; t <= 16; t++) {
            const [u, s] = [1 - t / 16, t / 16]
            const [c, d] = [v.hOut ?? v, w.hIn ?? w]
            const [b0, b1, b2, b3] = [u * u * u, 3 * u * u * s, 3 * u * s * s, s * s * s]
            const x = b0 * v.x + b1 * c.x + b2 * d.x + b3 * w.x
            const y = b0 * v.y + b1 * c.y + b2 * d.y + b3 * w.y
            if (Math.hypot(x - n.x, y - n.y) < MEET_W * W) return true
          }
          return false
        })
      })
    for (let i = closed ? 0 : 1; i < (closed ? m : m - 1); i++) {
      if (turnAt(into(nodes, i), nodes[i], from(nodes, i)) < CUT_DEG || !beside(nodes[i])) continue
      const key = `cut ${at(nodes[i])}`
      if (closed) put([k], [as([...nodes.slice(i), ...nodes.slice(0, i + 1)])], key)
      else put([k], [as(nodes.slice(0, i + 1)), as(nodes.slice(i))], key)
    }
    // A short way out and back, with a corner of its own between: the node it goes out to.
    for (let i = closed ? 0 : 1; m > (closed ? 3 : 2) && i < (closed ? m : m - 1); i++) {
      const [b, n, o] = [nodes[(i - 1 + m) % m], nodes[i], nodes[(i + 1) % m]]
      if (turnAt(into(nodes, i), n, from(nodes, i)) < CUT_DEG || Math.min(far(b, n), far(n, o)) > MEET_W * W) continue
      const ns = nodes.map(clone)
      ns[(i - 1 + m) % m].hOut = null
      ns[(i + 1) % m].hIn = null
      ns.splice(i, 1)
      put([k], [{ ...p, subPath: { nodes: ns, closed } }], `drop ${at(n)} ${at(b)} ${at(o)}`)
    }
    // An end that hooks along the stroke it stops at.
    if (!closed && m > 2)
      for (const last of [false, true]) {
        const [e, n] = last ? [nodes[m - 1], nodes[m - 2]] : [nodes[0], nodes[1]]
        if (far(e, n) > 1.5 * W) continue
        const less = as(last ? nodes.slice(0, -1) : nodes.slice(1))
        // A flat end on the way back may be a round one where it turned.
        for (const cap of p.cap === 'butt' ? (['round', 'butt'] as const) : [p.cap])
          put([k], [{ ...less, cap }], `end ${at(e)} ${at(n)} ${cap}`)
      }
  })
  // Two ends that are one stroke going on.
  const ends = paths.flatMap((p, k) =>
    p.subPath.closed || p.width < SOLVE_MIN_WIDTH || p.subPath.nodes.length < 2
      ? []
      : [false, true].map((last) => ({ k, last, ns: last ? p.subPath.nodes : turned(p.subPath.nodes) })),
  )
  // An end hooked onto the stroke it stops at goes on without the hook, too.
  const tails = ends.flatMap((a) => {
    const m = a.ns.length
    return m > 2 && far(a.ns[m - 1], a.ns[m - 2]) < W
      ? [
          { ...a, meet: MEET_W },
          { ...a, ns: end(a.ns.slice(0, -1)), meet: 1 },
        ]
      : [{ ...a, meet: MEET_W }]
  })
  // An end that goes on as another stroke, which then stops where it was passing.
  for (const a of tails)
    paths.forEach((p, k) => {
      const { closed } = p.subPath
      if (isCircle(p) || Math.abs(paths[a.k].width - p.width) > 0.02 * W) return
      const own = k === a.k
      const ns = own ? a.ns : p.subPath.nodes
      const m = ns.length
      const n = a.ns[a.ns.length - 1]
      for (let i = closed ? 0 : 1; i < (own ? m - 2 : closed ? m : m - 1); i++) {
        const o = ns[i]
        if (far(n, o) > a.meet * W) continue
        for (const back of own ? [false] : [false, true]) {
          const to = back ? into(ns, i) : from(ns, i)
          if (turnAt(into(a.ns, a.ns.length - 1), n, { x: to.x + n.x - o.x, y: to.y + n.y - o.y }) > ON_DEG) continue
          const key = `relink ${at(n)} ${at(o)} ${back} ${i}`
          const as = (q: PathNode[]): StrokePath => ({ ...p, subPath: open(end(q)) })
          if (own) put([k], [{ ...p, subPath: looped(ns.slice(i), false) }, as(ns.slice(0, i + 1))], key)
          else {
            const turn = closed ? [...ns.slice(i), ...ns.slice(0, i + 1)] : back ? ns.slice(0, i + 1) : ns.slice(i)
            const rest = closed ? [] : [as(back ? ns.slice(i) : ns.slice(0, i + 1))]
            const on = joined(a.ns, back ? turned(turn) : turn, false)
            put([a.k, k], [{ ...paths[a.k], cap: 'round', subPath: open(end(on)) }, ...rest], key)
          }
        }
      }
    })
  // A knob at an end.
  for (const a of ends)
    for (const c of knobs) {
      if (isDot(paths[a.k])) continue
      const n = a.ns[a.ns.length - 1]
      if (far(n, c) > 1.3 * c.r || paths.some((p) => isDot(p) && far(p.subPath.nodes[0], c) < c.r)) continue
      const keep = a.ns.slice()
      while (keep.length > 1 && far(keep[keep.length - 1], c) < c.r + 0.2 * W) keep.pop()
      const l = keep[keep.length - 1]
      const stop: PathNode = {
        x: c.x,
        y: c.y,
        hIn: null,
        hOut: null,
        kind: 'corner',
      }
      for (const curved of [true, false]) {
        const ns = end([...keep, stop])
        if (curved && l.hOut) {
          // The curve it came in on, as far as the knob.
          const d = far(l, stop) / 3
          const u = far(l, l.hOut) || 1
          ns[ns.length - 2].hOut = { x: l.x + ((l.hOut.x - l.x) * d) / u, y: l.y + ((l.hOut.y - l.y) * d) / u }
          ns[ns.length - 1].hIn = { x: stop.x + (l.x - stop.x) / 3, y: stop.y + (l.y - stop.y) / 3 }
        }
        put([a.k], [{ ...paths[a.k], subPath: open(ns) }, dot(c, paths[a.k])], `knob ${at(c)} ${at(n)} ${curved}`)
      }
    }
  // Flat ends that leave a wedge open where they meet.
  paths.forEach((p, k) => {
    if (!p.subPath.closed && p.cap === 'butt')
      put([k], [{ ...copy(p), cap: 'round' }], `round ${at(p.subPath.nodes[0])} ${p.subPath.nodes.length}`)
  })
  for (const a of ends)
    for (const b of ends) {
      if (b.k <= a.k || Math.abs(paths[a.k].width - paths[b.k].width) > 0.02 * W) continue
      const [n, o] = [a.ns[a.ns.length - 1], b.ns[b.ns.length - 1]]
      if (far(n, o) > WELD_W * W) continue
      const back = turned(b.ns)
      const on = { x: from(back, 0).x + n.x - o.x, y: from(back, 0).y + n.y - o.y }
      if (turnAt(into(a.ns, a.ns.length - 1), n, on) > ON_DEG) continue
      const cap = paths[a.k].cap === paths[b.k].cap ? paths[a.k].cap : 'round'
      put([a.k, b.k], [{ ...paths[a.k], cap, subPath: open(joined(a.ns, back, false)) }], `weld ${at(n)} ${at(o)}`)
    }
  return out
}

/** Strokes that only end at each other's ends are one stroke with a corner there: same picture, and
 *  the line stays whole. Where three end, none is the other's going on. */
export function whole(paths: StrokePath[], W: number): StrokePath[] {
  const out = paths.slice()
  for (;;) {
    const ends = out.flatMap((p, k) => {
      const { nodes, closed } = p.subPath
      if (closed || nodes.length < 2 || p.cap !== 'round' || p.width < SOLVE_MIN_WIDTH || isDot(p)) return []
      return [false, true].map((last) => ({ k, last, n: last ? nodes[nodes.length - 1] : nodes[0] }))
    })
    const pair = ends.flatMap((a) => {
      const here = ends.filter((b) => far(a.n, b.n) < CORNER_W * W)
      if (here.length !== 2 || here[0] !== a) return []
      const [p, q] = [out[a.k], out[here[1].k]]
      const ring = p === q
      return Math.abs(p.width - q.width) > 0.02 * W || (ring && p.subPath.nodes.length < 4) ? [] : [[a, here[1]]]
    })[0]
    if (!pair) return out
    const [a, b] = pair
    const ns = a.last ? out[a.k].subPath.nodes : turned(out[a.k].subPath.nodes)
    if (a.k === b.k) {
      const sub = looped(ns, false)
      sub.nodes[0].kind = 'corner'
      out[a.k] = { ...out[a.k], subPath: sub }
      continue
    }
    const on = b.last ? turned(out[b.k].subPath.nodes) : out[b.k].subPath.nodes
    const nodes = joined(ns, on, false)
    nodes[ns.length - 1].kind = 'corner'
    out[a.k] = { ...out[a.k], subPath: { nodes, closed: false } }
    out.splice(b.k, 1)
  }
}
