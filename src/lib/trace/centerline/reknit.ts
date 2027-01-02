// Strokes joined the wrong way round at a crossing, knitted again (solve.ts).
//
// The assembly pairs the arms of a junction from the skeleton, and where several strokes meet inside
// one blob of ink it can pair the wrong two: a long diagonal that turns off into the small arc it
// crosses and comes back. The solve then has to paint the picture with that drawing, and does, by
// running out along a line and back over itself. The error is small and the drawing is nonsense. So
// every place a path comes back to, folds at, or ends beside is tried the other ways it can be
// joined, and the one that turns least wins where the picture is no worse for it.

import { splitSegmentAt } from '../../path/geometry.ts'
import type { PathNode, SubPath, Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import { SOLVE_MIN_WIDTH } from './solveNodes.ts'
import { copy, isCircle, turnAt } from './spans.ts'

/** A curve that turns back on itself is found in this many steps. */
const FOLD_STEPS = 64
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

/** Ends of strokes of different widths this near (the wider one's width) meet at one corner… */
const MEET_ENDS_W = 1
/** …where a last bit shorter than this (the wider one's width) is the way the skeleton went there. */
const TAIL_W = 1.6
/** …unless they run along one line (degrees). */
const CROSS_DEG = 20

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

interface End {
  k: number
  last: boolean
  n: PathNode
}

/**
 * Strokes of different widths that end at one corner, each straight on to where their lines cross.
 * One stroke turns a corner by itself; two of different widths stay two, and the skeleton leads each
 * off its own line to a point between them. `past` runs flat ends on to the corner's outer edge, as
 * square caps are. Null when the ends do not cross there.
 */
function squared(paths: StrokePath[], corner: End[], cap: 'butt' | 'past' | 'round' | null): StrokePath[] | null {
  const w = Math.max(...corner.map((a) => paths[a.k].width))
  const out = paths.map(copy)
  const arms = corner.map(({ k, last }) => {
    const all = out[k].subPath.nodes
    const ns = last ? all.map(clone) : turned(all)
    const tip = ns[ns.length - 1]
    while (ns.length > 2 && far(ns[ns.length - 2], tip) < TAIL_W * w) ns.pop()
    const n = ns[ns.length - 1]
    const from = into(ns, ns.length - 1)
    const l = far(from, n) || 1
    return { k, last, ns: end(ns), tip, n, u: { x: (n.x - from.x) / l, y: (n.y - from.y) / l } }
  })
  // The point nearest all their lines.
  let [xx, xy, yy, bx, by] = [0, 0, 0, 0, 0]
  for (const { n, u } of arms) {
    const c = u.x * n.y - u.y * n.x
    xx += u.y * u.y
    xy -= u.x * u.y
    yy += u.x * u.x
    bx -= u.y * c
    by += u.x * c
  }
  const det = xx * yy - xy * xy
  if (det < Math.sin((CROSS_DEG * Math.PI) / 180) ** 2) return null
  const x = { x: (yy * bx - xy * by) / det, y: (xx * by - xy * bx) / det }
  for (const { k, last, ns, tip, n, u } of arms) {
    if (far(x, tip) > 1.5 * w) return null
    const t = (x.x - n.x) * u.x + (x.y - n.y) * u.y + (cap === 'past' ? out[k].width / 2 : 0)
    const to = { x: n.x + t * u.x, y: n.y + t * u.y }
    const e = ns[ns.length - 1]
    if (e.hIn && Math.abs(t) > 0.5 * w) {
      if (t < 0) return null
      ns.push({ ...to, hIn: null, hOut: null, kind: 'corner' })
    } else {
      if (e.hIn) e.hIn = { x: e.hIn.x + to.x - e.x, y: e.hIn.y + to.y - e.y }
      Object.assign(e, to)
    }
    out[k] = {
      ...out[k],
      cap: cap === 'past' ? 'butt' : (cap ?? out[k].cap),
      subPath: { nodes: last ? ns : turned(ns), closed: false },
    }
  }
  return out
}

/** The corners where strokes of different widths end. */
function corners(paths: StrokePath[]): End[][] {
  const ends = paths.flatMap((p, k): End[] => {
    const { nodes, closed } = p.subPath
    if (closed || nodes.length < 2 || p.width < SOLVE_MIN_WIDTH || stub(p)) return []
    return [false, true].map((last) => ({ k, last, n: last ? nodes[nodes.length - 1] : nodes[0] }))
  })
  const taken = new Set<End>()
  return ends.flatMap((a) => {
    if (taken.has(a)) return []
    const near = ends.filter(
      (b) => b === a || (b.k !== a.k && far(a.n, b.n) < MEET_ENDS_W * Math.max(paths[a.k].width, paths[b.k].width)),
    )
    const ws = near.map((b) => paths[b.k].width)
    if (near.length < 2 || near.some((b) => taken.has(b)) || Math.max(...ws) < 1.02 * Math.min(...ws)) return []
    for (const b of near) taken.add(b)
    return [near]
  })
}

/** The nodes up to where the last curve turns back on itself, or null where it does not. */
function unfolded(ns: PathNode[]): PathNode[] | null {
  const [a, b] = [ns[ns.length - 2], ns[ns.length - 1]]
  if (!b.hIn || far(b.hIn, b) < 0.5 || turnAt(b.hIn, b, a) > CUT_DEG) return null
  const pts = Array.from({ length: FOLD_STEPS + 1 }, (_, k) => splitSegmentAt(a, b, k / FOLD_STEPS).mid)
  for (let k = 4; k < FOLD_STEPS; k++) {
    const [p, q, r, s] = [pts[k - 4], pts[k - 3], pts[k], pts[k + 1]]
    if ((q.x - p.x) * (s.x - r.x) + (q.y - p.y) * (s.y - r.y) >= 0) continue
    const cut = splitSegmentAt(a, b, (k - 2) / FOLD_STEPS)
    return [...ns.slice(0, -2), { ...a, hOut: cut.aHOut }, { ...cut.mid, hOut: null }]
  }
  return null
}

/** The nodes with the last one this much further on, the way it was going. */
function further(ns: PathNode[], by: number): PathNode[] {
  const out = ns.map(clone)
  const [a, b] = [out[out.length - 2], out[out.length - 1]]
  const back = b.hIn && far(b.hIn, b) > 1e-6 ? b.hIn : (a.hOut ?? a)
  const l = far(back, b)
  if (l < 1e-6) return out
  const [dx, dy] = [((b.x - back.x) / l) * by, ((b.y - back.y) / l) * by]
  if (b.hIn) b.hIn = { x: b.hIn.x + dx, y: b.hIn.y + dy }
  b.x += dx
  b.y += dy
  return out
}

/** The corners in sets that strokes connect. */
function chained(sharp: End[][]): End[][][] {
  const left = new Set(sharp)
  return sharp.flatMap((first) => {
    if (!left.delete(first)) return []
    const set = [first]
    for (const c of set)
      for (const o of [...left])
        if (o.some((a) => c.some((b) => a.k === b.k))) {
          left.delete(o)
          set.push(o)
        }
    return [set]
  })
}

/** A place, as coarse as a key has to be to tell it from others and not from itself. */
const at = (v: Vec): string => `${Math.round(v.x / 2)} ${Math.round(v.y / 2)}`
const keyOf = (c: End[]): string => c.map((a) => at(a.n)).join(' ')

/** A stroke shorter than it is wide: what fills the corner the others were led away from. */
const stub = (p: StrokePath): boolean =>
  !p.subPath.closed && p.subPath.nodes.every((n) => far(n, p.subPath.nodes[0]) < 0.8 * p.width)

/** Every other way the strokes could be joined where one comes back on itself, turns off sharply or
 *  ends at another's end. */
export function reknit(paths: StrokePath[], W: number, knobs: Knob[]): Trial[] {
  const out: Trial[] = []
  const open = (nodes: PathNode[]): SubPath => ({ nodes, closed: false })
  /** The paths with `gone` replaced by `put`. */
  const put = (gone: number[], more: StrokePath[], key: string): void => {
    if (more.some((p) => p.subPath.nodes.length < 2)) return
    out.push({ paths: [...paths.filter((_, k) => !gone.includes(k)).map(copy), ...more], key })
  }
  // Corners between strokes of different widths: all of them at once, those that strokes lead from
  // one to the next (a stroke has one cap for both its ends), then each.
  const sharp = corners(paths)
  const sets = new Map([sharp, ...chained(sharp), ...sharp.map((c) => [c])].map((cs) => [cs.map(keyOf).join(' '), cs]))
  for (const [key, cs] of sharp.length ? sets : []) {
    const caps = new Set(cs.flat().map((a) => paths[a.k].cap))
    for (const cap of ['butt', 'past', 'round', ...(caps.size > 1 ? [null] : [])] as const) {
      let made: StrokePath[] | null = paths
      for (const c of cs) made = made && squared(made, c, cap)
      if (!made) continue
      const near = cs.map((c) => ({ n: c[0].n, r: 1.5 * paths[c[0].k].width }))
      const rest = made.filter((p) => !stub(p) || !near.some((c) => far(p.subPath.nodes[0], c.n) < c.r))
      out.push({ paths: rest, key: `corners ${key} ${cap}` })
    }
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
    // An end that hooks along the stroke it stops at, or runs back on itself.
    for (const last of closed ? [] : [false, true]) {
      const ns = last ? nodes : turned(nodes)
      const [e, n] = [ns[m - 1], ns[m - 2]]
      const hook = m > 2 && far(e, n) <= 1.5 * W
      const less = hook ? ns.slice(0, -1) : unfolded(ns)
      if (!less) continue
      const ended = (to: PathNode[], cap: StrokePath['cap'], key: string): void =>
        put([k], [{ ...as(last ? to : turned(to)), cap }], `end ${at(e)} ${at(n)} ${key}`)
      // A flat end on the way back may be a round one where it turned.
      for (const cap of p.cap === 'butt' ? (['round', 'butt'] as const) : [p.cap]) ended(less, cap, cap)
      // The round join where it turns can stand in for a flat end half a width further on.
      if (p.cap === 'butt') ended(further(less, p.width / 2), 'butt', 'past')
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
