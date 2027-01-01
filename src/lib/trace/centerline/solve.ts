// Stroke solve: after the assembly, move every node, handle and width of the strokes AT ONCE so the
// ink they paint has its edge where the raster has it.
//
// Upstream every stretch of a stroke is placed on its own: the skeleton says where the centre is,
// the profile corrects it, a junction is bridged by a rule. Each is good where the stroke is alone
// and guesses where two run together, and nothing afterwards looks at the picture the strokes make.
// That picture is easy to state: an edge pixel of the ink lies half a stroke's width from the
// centreline NEAREST it, whichever stroke that is, round a join and round a cap alike. So every edge
// pixel gives one equation on the curve it stands beside, a junction needs no rule of its own (its
// edge belongs to whichever stroke is nearer), and what no pixel sees, an end buried in another
// stroke, is tied to the stroke it ends on.
//
// With every curve where the ink has it, a node is only worth keeping where the edge needs it:
// `dropNodes` takes one out, fits the span as a line or one cubic, and keeps that wherever the edge
// is met as well.

import type { PathNode, Vec } from '../../path/types'
import type { StrokePath } from './assemble.ts'
import { type InkComponents, pathComponents } from './confidence.ts'
import { type EdgePoints, edgePoints } from './edge.ts'
import { System } from './leastSquares.ts'
import { type Patch, lower, noWorse, paintError, spot, stepOf, tilesOf } from './paintError.ts'
import type { CoverageField } from './profile.ts'
import { type Knob, reknit, whole } from './reknit.ts'
import {
  SOLVE_MIN_WIDTH,
  addNodes,
  dropNodes,
  folds,
  spare,
  trimHooks,
  turning,
  unclumped,
  uncrowd,
} from './solveNodes.ts'
import {
  type Foot,
  type Joint,
  type Span,
  after,
  before,
  clamp,
  copy,
  dto,
  endDir,
  feet,
  isCircle,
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

/** Rounds of the solve before and after nodes are dropped. */
const SOLVE_ROUNDS = [10, 6]
/** Residuals past this share of the width count for little: at first, and in the end. */
const ROBUST_W = [0.5, 0.06]
/** A picture this much better over all may be a little worse at a spot that is not its worst. */
const MUCH = 0.9
/** How hard a handle is held to its chord's third: next to nothing beside one pixel's say… */
const CHORD_PULL = 0.01
/** …and harder, for strokes that came out tangled without. */
const CHORD_PULL_MORE = 0.05
/** A joint that turns by less than this (degrees) is one tangent. */
const SMOOTH_DEG = 25

/** Rounds of Gauss-Newton on every point of `paths`, in place. */
function iterate(
  paths: StrokePath[],
  e: EdgePoints,
  W: number,
  rounds: number,
  from: number,
  to: number,
  pull: number,
): void {
  const spans = spansOf(paths)
  const joints = jointsOf(paths, spans)
  // By the turn itself: a node can be called smooth and be none.
  for (const j of joints) j.n.kind = turnAt(before(j), j.n, after(j)) < SMOOTH_DEG ? 'smooth' : 'corner'
  const smooth = joints.filter((j) => j.n.kind === 'smooth')
  const ties = tiesOf(paths, spans)
  const held = paths.map((p) => p.width < SOLVE_MIN_WIDTH || isCircle(p))
  // Unknowns: x and y of every anchor and handle.
  const id = new Map<Vec, number>()
  const vars: Vec[] = []
  const know = (p: Vec | null, path: number): void => {
    if (!p || held[path] || id.has(p)) return
    id.set(p, vars.length)
    vars.push(p)
  }
  for (const s of spans) {
    know(s.a, s.path)
    know(s.b, s.path)
    if (!s.line) {
      know(s.a.hOut, s.path)
      know(s.b.hIn, s.path)
    }
  }
  if (vars.length === 0) return
  const of = (p: Vec): number => id.get(p) ?? -1
  /** Terms of `(point at t on s) · u`, times `w`. */
  const terms = (s: Span, t: number, ux: number, uy: number, w: number): [number, number][] => {
    const out: [number, number][] = []
    const put = (p: Vec, b: number): void => {
      const i = of(p)
      if (i >= 0) out.push([2 * i, b * ux * w], [2 * i + 1, b * uy * w])
    }
    const u = 1 - t
    if (s.line) {
      put(s.a, u)
      put(s.b, t)
    } else {
      put(s.a, u * u * u)
      put(s.a.hOut!, 3 * u * u * t)
      put(s.b.hIn!, 3 * u * t * t)
      put(s.b, t * t * t)
    }
    return out
  }
  /** The equations at the points as they stand, and what they leave unmet. */
  const equations = (ft: Foot, c: number): { sys: System; cost: number } => {
    const sys = new System()
    let cost = 0
    for (let i = 0; i < e.n; i++) {
      const r = ft.r[i]
      if (!Number.isFinite(r)) {
        cost += c * c
        continue
      }
      const k = 1 / (1 + (r / c) * (r / c))
      cost += k * r * r
      sys.add(terms(spans[ft.span[i]], ft.t[i], ft.ux[i], ft.uy[i], k), k * r)
    }
    for (const j of smooth) {
      // One tangent: both sides leave the node along the same line.
      const [a, b] = [before(j), after(j)]
      const la = Math.hypot(j.n.x - a.x, j.n.y - a.y)
      const lb = Math.hypot(b.x - j.n.x, b.y - j.n.y)
      if (la < 0.5 || lb < 0.5) continue
      const m = unit((j.n.x - a.x) / la + (b.x - j.n.x) / lb, (j.n.y - a.y) / la + (b.y - j.n.y) / lb)
      const [kx, ky] = [-m.y, m.x]
      const w = 3 * Math.min(la, lb)
      const off = (kx * (b.x - j.n.x) + ky * (b.y - j.n.y)) / lb - (kx * (j.n.x - a.x) + ky * (j.n.y - a.y)) / la
      const [ia, ib, in_] = [of(a), of(b), of(j.n)]
      const eq: [number, number][] = []
      const put = (i: number, v: number): void => {
        if (i >= 0) eq.push([2 * i, v * kx * w], [2 * i + 1, v * ky * w])
      }
      put(ib, 1 / lb)
      put(ia, 1 / la)
      put(in_, -1 / lb - 1 / la)
      sys.add(eq, -off * w)
      cost += off * w * (off * w)
    }
    for (const { n, span } of ties) {
      const cs = sample(span, 2)
      const near = nearestOn(cs, n.x, n.y, Infinity)
      if (!near) continue
      const t = refineFoot(span, n.x, n.y, near.t)
      const p = spanAt(span, t)
      const T = unit(p.dx, p.dy)
      const dirs: Vec[] = [{ x: -T.y, y: T.x }]
      // On another stroke's end: the two points are one.
      if ((t <= 0 && span.first) || (t >= 1 && span.last)) dirs.push(T)
      const w = 3
      for (const u of dirs) {
        const eq = terms(span, t, -u.x, -u.y, w)
        const i = of(n)
        if (i >= 0) eq.push([2 * i, u.x * w], [2 * i + 1, u.y * w])
        const off = w * ((n.x - p.x) * u.x + (n.y - p.y) * u.y)
        sys.add(eq, -off)
        cost += off * off
      }
    }
    // A handle no pixel holds along its own line stays a third of the way.
    for (const s of spans) {
      if (s.line || held[s.path]) continue
      const L = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)
      if (L < 1) continue
      for (const [h, n] of [
        [s.a.hOut!, s.a],
        [s.b.hIn!, s.b],
      ] as [Vec, Vec][]) {
        const l = Math.hypot(h.x - n.x, h.y - n.y)
        if (l < 1e-6) continue
        const u = { x: (h.x - n.x) / l, y: (h.y - n.y) / l }
        const w = 0.05
        const [ih, in_] = [of(h), of(n)]
        // Nor does one no pixel holds sideways leave the chord.
        const far = n === s.a ? s.b : s.a
        const ox = h.x - (2 * n.x + far.x) / 3
        const oy = h.y - (2 * n.y + far.y) / 3
        for (const [k, off] of [
          [0, ox],
          [1, oy],
        ])
          sys.add(
            [
              [2 * ih + k, pull],
              [2 * in_ + k, (-2 / 3) * pull],
              [2 * of(far) + k, (-1 / 3) * pull],
            ],
            -pull * off,
          )
        cost += pull * pull * (ox * ox + oy * oy)
        sys.add(
          [
            [2 * ih, w * u.x],
            [2 * ih + 1, w * u.y],
            [2 * in_, -w * u.x],
            [2 * in_ + 1, -w * u.y],
          ],
          w * (clamp(l, L / 6, L) - l),
        )
      }
    }
    return { sys, cost }
  }
  // A step that leaves the edge less well met is taken back and tried again, shorter.
  let damp = 1
  let ft = feet(paths, spans, e, W, ties)
  for (let round = 0; round < rounds; round++) {
    const q = rounds > 1 ? Math.min(1, round / (rounds - 2)) : 1
    const c = Math.max(0.5, W * (from + (to - from) * q))
    fitWidths(paths, spans, ft, held)
    ft = feet(paths, spans, e, W, ties)
    const now = equations(ft, c)
    let moved = 0
    for (let tries = 0; tries < 6; tries++) {
      const step = now.sys.solve(2 * vars.length, damp)
      const was = vars.map((p) => ({ x: p.x, y: p.y }))
      moved = 0
      vars.forEach((p, i) => {
        const [dx, dy] = [step[2 * i], step[2 * i + 1]]
        const l = Math.hypot(dx, dy)
        const k = l > 0.35 * W ? (0.35 * W) / l : 1
        p.x += k * dx
        p.y += k * dy
        moved = Math.max(moved, k * l)
      })
      const next = feet(paths, spans, e, W, ties)
      if (equations(next, c).cost <= now.cost) {
        ft = next
        damp = Math.max(0.1, damp / 3)
        break
      }
      vars.forEach((p, i) => Object.assign(p, was[i]))
      damp *= 10
      moved = 0
    }
    if (moved < 0.01 && q >= 1) break
  }
  for (const j of smooth) align(j)
}

/** The strokes' widths from their own edges: one for all that share the picture's width. */
function fitWidths(paths: StrokePath[], spans: Span[], ft: Foot, held: boolean[]): void {
  const groups = new Map<number, number[]>()
  for (let i = 0; i < ft.r.length; i++) {
    const s = spans[ft.span[i]]
    if (!s || !Number.isFinite(ft.r[i]) || held[s.path] || ft.t[i] <= 0 || ft.t[i] >= 1) continue
    const w = paths[s.path].width
    if (Math.abs(ft.r[i]) > 0.1 * w) continue
    const g = groups.get(w) ?? []
    if (g.length === 0) groups.set(w, g)
    g.push(ft.r[i])
  }
  const next = new Map<number, number>()
  for (const [w, rs] of groups) {
    if (rs.length < 40) continue
    rs.sort((a, b) => a - b)
    next.set(w, Math.round((w + 2 * rs[rs.length >> 1]) * 100) / 100)
  }
  paths.forEach((p, k) => {
    if (!held[k]) p.width = next.get(p.width) ?? p.width
  })
}

/** Put a smooth joint's handles on one line exactly: a straight side's own, else the mean. */
function align(j: Joint): void {
  const [a, b] = [before(j), after(j)]
  const { n } = j
  const u = unit(n.x - a.x, n.y - a.y)
  const v = unit(b.x - n.x, b.y - n.y)
  if (u.x * v.x + u.y * v.y < 0.8) {
    n.kind = 'corner'
    return
  }
  const t = j.prev.line ? (j.next.line ? null : u) : j.next.line ? v : unit(u.x + v.x, u.y + v.y)
  if (!t) return
  if (!j.prev.line) {
    const l = Math.hypot(n.x - a.x, n.y - a.y)
    j.prev.b.hIn = { x: n.x - t.x * l, y: n.y - t.y * l }
  }
  if (!j.next.line) {
    const l = Math.hypot(b.x - n.x, b.y - n.y)
    j.next.a.hOut = { x: n.x + t.x * l, y: n.y + t.y * l }
  }
}

/**
 * Flat or round, read from the edge around each free end: the centre of a round one is as far from
 * every edge point ahead of it, a flat one has them on one line across. Moves the end to where the
 * better reading has it. A path has one cap, so its free ends decide together.
 */
function readCaps(paths: StrokePath[], e: EdgePoints, W: number): void {
  const spans = spansOf(paths)
  const tied = new Set(tiesOf(paths, spans).map((t) => t.n))
  const cs = spans.map((s) => sample(s, Math.max(2, 0.15 * W)))
  const reads = paths.map(() => ({
    round: 0,
    butt: 0,
    ends: [] as { n: PathNode; u: Vec; round: number; butt: number }[],
  }))
  for (const s of spans)
    for (const last of [false, true]) {
      const n = last ? s.b : s.a
      if (!(last ? s.last : s.first) || tied.has(n) || paths[s.path].width < SOLVE_MIN_WIDTH) continue
      const u = endDir(s, last)
      const r = paths[s.path].width / 2
      const near: [number, number][] = []
      for (let i = 0; i < e.n; i++) {
        const [dx, dy] = [e.x[i] - n.x, e.y[i] - n.y]
        if (dx * dx + dy * dy > 5 * r * r) continue
        const along = dx * u.x + dy * u.y
        const across = -dx * u.y + dy * u.x
        if (Math.abs(across) > 1.2 * r || along < -r) continue
        // Another stroke's edge says nothing about this end.
        const mine = Math.hypot(dx, dy) - r
        if (spans.some((o, j) => o.path !== s.path && dto(cs[j], e.x[i], e.y[i]) - paths[o.path].width / 2 < mine - 1))
          continue
        near.push([along, across])
      }
      if (near.length < 6) continue
      const cost = (at: number, flat: boolean): number => {
        let c = 0
        for (const [a, b] of near) {
          const x = a - at
          const side = Math.abs(Math.abs(b) - r)
          const m = flat
            ? Math.min(Math.abs(x), x <= 0 ? side : Infinity)
            : x > 0
              ? Math.abs(Math.hypot(x, b) - r)
              : side
          c += Math.min(m, 0.3 * r)
        }
        return c / near.length
      }
      const best = (flat: boolean): { at: number; c: number } => {
        let out = { at: 0, c: Infinity }
        for (let k = -40; k <= 40; k++) {
          const at = (k / 20) * r
          const c = cost(at, flat)
          if (c < out.c) out = { at, c }
        }
        return out
      }
      const [round, butt] = [best(false), best(true)]
      const read = reads[s.path]
      read.round += round.c
      read.butt += butt.c
      read.ends.push({ n, u, round: round.at, butt: butt.at })
    }
  paths.forEach((p, k) => {
    const { round, butt, ends } = reads[k]
    if (ends.length === 0) return
    p.cap = butt < round ? 'butt' : 'round'
    for (const q of ends) {
      const by = p.cap === 'butt' ? q.butt : q.round
      q.n.x += by * q.u.x
      q.n.y += by * q.u.y
    }
  })
}

/** Rounds of adding, and how much of the error one must take away to stay. */
const ADD_ROUNDS = 3
const ADD_GAIN = 0.9
/** Where a solve can start: how far off an edge still pulls (widths), wide first, and last with the
 *  nodes that crowd left out: the skeleton puts several where one junction bends it. */
const STARTS = [
  { from: 0.5, crowd: 0, round: false },
  { from: 0.15, crowd: 0, round: false },
  { from: 0.5, crowd: 0.7, round: false },
  { from: 0.5, crowd: 0, round: true },
  { from: 0.15, crowd: 0, round: true },
]

/** A clump goes when the mean error along the edge grows by less than this (px). */
const CLUMP_ERR = 0.01
const CLUMP_ROUNDS = [3, 7]
const CLUMP_HOPE = 3
const CLUMP_TRIES = 40
/** A handle shorter than this (widths) that points backwards is none. */
const STUB_HANDLE_W = 0.02
/** Strokes that leave a spot this far off (a share of it), or fold, are solved again, held harder… */
const AGAIN_SPOT = 0.1
/** …and of the two the cheaper is kept, a spot all off costing this much (the width squared). */
const SPOT_PRICE = 0.5
/** What a spot counts for with nothing excused, the tips of corners neither. */
const SPOT_SHARE = 0.65
/** What a radian of turning is worth, in px of paint (a share of the width squared): a line that runs
 *  out and back, or wiggles, can have the smaller error and is no drawing. */
const TURN_PX = 0.04
/** A stroke more is worth this much turning (radians). A point sharper than that is cut, and put back
 *  together at the end (`whole`). */
const PATH_TURN = 2.2
/** A drawing dearer than this (the width squared) is not tried: no better picture would pay for it. */
const HOPE = 0.25
const CLUMP_ROBUST_W = 0.15

/** A mean error along the edge this small (px, and share of the width) needs no other start. */
const GOOD_PX = 0.12
const GOOD_W = 0.0015
/** The nodes taken out may leave the edge this much further off (share of the width, the mean). */
const DROP_ERR_W = 0.0025
/** The strokes as assembled stay unless the solved ones are at most this many times as far off. */
const WORSE = 1.02

/** One ink component's strokes as its edge has them, or as given where that is no better. */
function solveStrokes(
  given: StrokePath[],
  e: EdgePoints,
  W: number,
  err: (paths: StrokePath[]) => number,
  look: (paths: StrokePath[]) => Map<number, number>,
  knobs: Knob[],
  pull: number,
): (StrokePath | null)[] {
  const fine = ROBUST_W[1]
  let best = given
  let least = err(given) * WORSE
  for (const { from, crowd, round } of STARTS) {
    let paths = given.map(copy)
    if (crowd > 0 && !uncrowd(paths, crowd * W)) continue
    if (round && !roundEnds(paths)) continue
    trimHooks(paths, W)
    iterate(paths, e, W, SOLVE_ROUNDS[0], from, fine, pull)
    readCaps(paths, e, W)
    trimHooks(paths, W)
    iterate(paths, e, W, SOLVE_ROUNDS[1], fine, fine, pull)
    let now = err(paths)
    for (let k = 0; k < ADD_ROUNDS; k++) {
      const more = paths.map(copy)
      if (addNodes(more, e, W) === 0) break
      iterate(more, e, W, SOLVE_ROUNDS[1], fine, fine, pull)
      const then = err(more)
      if (then > ADD_GAIN * now) break
      paths = more
      now = then
    }
    if (now < least) {
      best = paths
      least = now
    }
    if (now < Math.max(GOOD_PX, GOOD_W * W) * e.n) break
  }
  const paths = best.map(copy)
  for (let k = 0; k < 3; k++) {
    if (trimHooks(paths, W) + dropNodes(paths, e, W) === 0) break
    iterate(paths, e, W, SOLVE_ROUNDS[1], fine, fine, pull)
  }
  const out = err(paths) <= Math.max(least * 1.25, least + (0.05 + DROP_ERR_W * W) * e.n) ? paths : best
  const knit = untie(out, e, W, err, look, knobs, pull)
  // Joined the right way round, a stroke needs fewer nodes than it took to fold.
  const fewer = knit.map(copy)
  if (knit !== out && dropNodes(fewer, e, W) > 0) {
    iterate(fewer, e, W, SOLVE_ROUNDS[1], fine, fine, pull)
    if (err(fewer) <= err(knit) + CLUMP_ERR * e.n && noWorse(look(fewer), look(knit)))
      return spare(whole(fewer, W), e, W, err)
  }
  return spare(whole(knit, W), e, W, err)
}

/** Every `step`-th point of the edge. */
function every(e: EdgePoints, step: number): EdgePoints {
  if (step < 2) return e
  const on = Array.from({ length: e.n }, (_, i) => i).filter(
    (i) => (Math.floor(e.x[i]) + Math.floor(e.y[i])) % step === 0,
  )
  const pick = (v: Float64Array): Float64Array => Float64Array.from(on, (i) => v[i])
  return { n: on.length, x: pick(e.x), y: pick(e.y), nx: pick(e.nx), ny: pick(e.ny) }
}

/** What a drawing costs, in pixels of the picture it has to be better by. */
const drawing = (paths: StrokePath[], W: number): number =>
  TURN_PX * W * W * (turning(paths) + folds(paths) + PATH_TURN * paths.length)

const most = (t: Map<number, number>): number => Math.max(0, ...t.values())

/** A knot of nodes is one corner, or nothing at all, and strokes joined the wrong way round are
 *  joined the right one, wherever the picture is as good for it. */
function untie(
  given: StrokePath[],
  e: EdgePoints,
  W: number,
  err: (paths: StrokePath[]) => number,
  look: (paths: StrokePath[]) => Map<number, number>,
  knobs: Knob[],
  pull: number,
): StrokePath[] {
  const count = (paths: StrokePath[]): number => paths.reduce((s, p) => s + p.subPath.nodes.length, 0)
  let best = given
  let least = err(given)
  let price = drawing(given, W)
  let seenAs = look(given)
  const some = every(e, stepOf(W))
  const seen = new Set<string>()
  for (let tries = 0; tries < CLUMP_TRIES; ) {
    // The simplest drawing first.
    const next = [...unclumped(best, W), ...reknit(best, W, knobs)]
      .filter((c) => !seen.has(c.key))
      .map((c) => ({ ...c, price: drawing(c.paths, W) + count(c.paths) }))
      .filter((c) => c.price < price + count(best) + HOPE * W * W)
      .sort((a, b) => a.price - b.price)[0]
    if (!next) break
    seen.add(next.key)
    tries++
    // What the drawing gains says how much worse the picture may get.
    const room = (): number =>
      least + price - drawing(next.paths, W) + (count(next.paths) < count(best) ? CLUMP_ERR * e.n : 0)
    iterate(next.paths, some, W, CLUMP_ROUNDS[0], CLUMP_ROBUST_W, CLUMP_ROBUST_W, pull)
    // Far off after the first rounds: more would not bring it back.
    if (err(next.paths) > CLUMP_HOPE * Math.max(least, room()) + e.n) continue
    iterate(next.paths, some, W, CLUMP_ROUNDS[1], CLUMP_ROBUST_W, ROBUST_W[1], pull)
    const then = err(next.paths)
    if (then >= room()) continue
    const now = look(next.paths)
    if (!noWorse(now, seenAs) && (then > MUCH * least || most(now) > most(seenAs))) continue
    best = next.paths
    const before = least
    least = Math.min(least, then)
    price = drawing(best, W)
    // Against the best each place has been, or small losses would add up.
    seenAs = then > MUCH * before ? lower(seenAs, now) : now
  }
  // Tried on a share of the edge, settled on all of it.
  if (some !== e && best !== given) {
    const all = best.map(copy)
    iterate(all, e, W, SOLVE_ROUNDS[1], ROBUST_W[1], ROBUST_W[1], pull)
    if (err(all) < least && noWorse(look(all), seenAs)) return all
  }
  return best
}

/** How much wider than the stroke a round end is a knob, and how much of its rim must be free. */
const KNOB_R = 1.12
const KNOB_FREE = 0.65

/** The round ends wider than the strokes: every disc of ink with paper most of the way round. */
function knobsOf(
  dt: Float32Array,
  comp: Int32Array,
  width: number,
  height: number,
  W: number,
  skip: Uint8Array | null,
): (Knob & { comp: number })[] {
  const out: (Knob & { comp: number })[] = []
  const least = KNOB_R * (W / 2)
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const r = dt[i] - 0.5
      if (r < least || skip?.[i] || dt[i] < dt[i - 1] || dt[i] < dt[i + 1]) continue
      if (dt[i] < dt[i - width] || dt[i] < dt[i + width]) continue
      let free = 0
      for (let k = 0; k < 32; k++) {
        const a = (k * Math.PI) / 16
        const [u, v] = [
          Math.floor(x + 0.5 + (r + 0.12 * W) * Math.cos(a)),
          Math.floor(y + 0.5 + (r + 0.12 * W) * Math.sin(a)),
        ]
        if (u < 0 || v < 0 || u >= width || v >= height || dt[v * width + u] === 0) free++
      }
      if (free < KNOB_FREE * 32) continue
      const near = out.find((k) => Math.hypot(k.x - x - 0.5, k.y - y - 0.5) < k.r)
      if (!near) out.push({ x: x + 0.5, y: y + 0.5, r, comp: comp[i] })
      else if (r > near.r) Object.assign(near, { x: x + 0.5, y: y + 0.5, r })
    }
  return out
}

/** The same disc through the edge points around it. */
function onEdge(k: Knob, e: EdgePoints, W: number): Knob {
  let { x, y, r } = k
  for (let round = 0; round < 4; round++) {
    const sys = new System()
    for (let i = 0; i < e.n; i++) {
      const [dx, dy] = [e.x[i] - x, e.y[i] - y]
      const d = Math.hypot(dx, dy)
      if (Math.abs(d - r) > (round ? 0.06 : 0.12) * W) continue
      sys.add(
        [
          [0, dx / d],
          [1, dy / d],
          [2, 1],
        ],
        d - r,
      )
    }
    const s = sys.solve(3, 0.1)
    x += s[0]
    y += s[1]
    r += s[2]
  }
  return Math.hypot(x - k.x, y - k.y) < 0.2 * W && Math.abs(r - k.r) < 0.2 * W ? { x, y, r } : k
}

/** Flat ends taken for round ones, their caps' centres half a width back. False when there are none. */
function roundEnds(paths: StrokePath[]): boolean {
  let any = false
  for (const p of paths) {
    const { nodes, closed } = p.subPath
    if (closed || p.cap !== 'butt') continue
    const back = (n: PathNode, o: PathNode, h: Vec | null): void => {
      const to = h ?? o
      const l = Math.hypot(to.x - n.x, to.y - n.y)
      if (l < 1e-6 || Math.hypot(o.x - n.x, o.y - n.y) < p.width) return
      const d = p.width / 2 / l
      const [dx, dy] = [d * (to.x - n.x), d * (to.y - n.y)]
      n.x += dx
      n.y += dy
      if (n.hIn) n.hIn = { x: n.hIn.x + dx, y: n.hIn.y + dy }
      if (n.hOut) n.hOut = { x: n.hOut.x + dx, y: n.hOut.y + dy }
      any = true
    }
    const m = nodes.length
    if (m < 2) continue
    back(nodes[0], nodes[1], nodes[0].hOut)
    back(nodes[m - 1], nodes[m - 2], nodes[m - 1].hIn)
    p.cap = 'round'
  }
  return any
}

/**
 * Every stroke where the ink's edge has it, one ink component at a time: what is not connected has
 * no say in it. `skip` marks the ink the fills paint. The paths given are not touched. `off` is
 * each component's worst spot: what no solve could mend.
 */
export function solvePicture(
  given: StrokePath[],
  f: CoverageField,
  { comp, count }: InkComponents,
  skip: Uint8Array | null,
  W: number,
  dt: Float32Array,
): { paths: StrokePath[]; off: Float64Array } {
  const off = new Float64Array(count)
  if (W < SOLVE_MIN_WIDTH || given.length === 0) return { paths: given, off }
  const { width, height, cov } = f
  const owner = pathComponents(given, comp, width, height)
  const all = edgePoints(f, skip)
  // The ink a point of the edge belongs to lies behind it.
  const pts: number[][] = Array.from({ length: count }, () => [])
  for (let i = 0; i < all.n; i++)
    for (const back of [0.6, 1.2, 0]) {
      const x = clamp(Math.floor(all.x[i] - back * all.nx[i]), 0, width - 1)
      const y = clamp(Math.floor(all.y[i] - back * all.ny[i]), 0, height - 1)
      const c = comp[y * width + x]
      if (c < 0) continue
      pts[c].push(i)
      break
    }
  const round = knobsOf(dt, comp, width, height, W, skip)
  const out: (StrokePath | null)[] = given.slice()
  // By the width the assembly read: the solved strokes of every component that had it.
  const groups = new Map<number, { k: number; n: number }[]>()
  for (let c = 0; c < count; c++) {
    const mine = given.map((_, k) => k).filter((k) => owner[k] === c)
    if (mine.length === 0 || pts[c].length < 8) continue
    const pick = (v: Float64Array): Float64Array => Float64Array.from(pts[c], (i) => v[i])
    const e: EdgePoints = { n: pts[c].length, x: pick(all.x), y: pick(all.y), nx: pick(all.nx), ny: pick(all.ny) }
    const m = Math.ceil(W) + 2
    const x0 = Math.max(0, Math.floor(e.x.reduce((a, b) => Math.min(a, b))) - m)
    const y0 = Math.max(0, Math.floor(e.y.reduce((a, b) => Math.min(a, b))) - m)
    const w = Math.min(width, Math.ceil(e.x.reduce((a, b) => Math.max(a, b))) + m) - x0
    const h = Math.min(height, Math.ceil(e.y.reduce((a, b) => Math.max(a, b))) + m) - y0
    const patch: Patch = { x0, y0, w, h, want: new Float32Array(w * h), step: stepOf(W) }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y + y0) * width + x + x0
        patch.want[y * w + x] = skip?.[i] ? NaN : comp[i] === c || comp[i] < 0 ? cov[i] : 0
      }
    const err = (paths: StrokePath[]): number => paintError(paths, patch)
    const look = (paths: StrokePath[]): Map<number, number> => tilesOf(paths, patch, W)
    const balls = round.filter((k) => k.comp === c).map((k) => onEdge(k, e, W))
    const from = mine.map((k) => given[k])
    let solved = solveStrokes(from, e, W, err, look, balls, CHORD_PULL)
    let kept = solved.filter((p) => p !== null)
    let worst = most(look(kept))
    if (worst > AGAIN_SPOT || folds(kept) > 0) {
      const again = solveStrokes(from, e, W, err, look, balls, CHORD_PULL_MORE)
      const paths = again.filter((p) => p !== null)
      const then = most(look(paths))
      const all = (ps: StrokePath[], at: number): number => err(ps) + drawing(ps, W) + SPOT_PRICE * W * W * at
      if (all(paths, then) < all(kept, worst)) [solved, kept, worst] = [again, paths, then]
    }
    off[c] = Math.max(spot(kept, patch, W), SPOT_SHARE * worst)
    // Joined another way there may be more strokes, or fewer.
    for (const k of mine) out[k] = null
    solved.forEach((p, i) => {
      if (!p) return
      const k = i < mine.length ? mine[i] : out.length
      out[k] = p
      const was = mine
        .map((q) => given[q].width)
        .reduce((a, b) => (Math.abs(b - p.width) < Math.abs(a - p.width) ? b : a))
      groups.set(was, [...(groups.get(was) ?? []), { k, n: e.n }])
    })
  }
  // One width where the assembly read one: the components' readings, each by its edge.
  for (const ks of groups.values()) {
    const sum = ks.reduce((s, q) => s + q.n, 0)
    const mean = Math.round((100 * ks.reduce((s, q) => s + q.n * out[q.k]!.width, 0)) / sum) / 100
    for (const { k } of ks) {
      const p = out[k]!
      if (Math.abs(p.width - mean) < Math.max(0.5, 0.02 * mean)) out[k] = { ...p, width: mean }
    }
  }
  const paths = out.filter((p) => p !== null)
  // A handle of next to no length can point back along its own curve. One that points ahead stays:
  // on a tiny rounded corner it is what makes the corner round.
  for (const p of paths) {
    const { nodes, closed } = p.subPath
    const least = STUB_HANDLE_W * p.width
    const back = (n: PathNode, h: Vec | null, to: PathNode | undefined): boolean =>
      !!h &&
      !!to &&
      Math.hypot(h.x - n.x, h.y - n.y) < least &&
      (h.x - n.x) * (to.x - n.x) + (h.y - n.y) * (to.y - n.y) < 0
    nodes.forEach((n, i) => {
      if (back(n, n.hIn, nodes[i - 1] ?? (closed ? nodes[nodes.length - 1] : undefined))) n.hIn = null
      if (back(n, n.hOut, nodes[i + 1] ?? (closed ? nodes[0] : undefined))) n.hOut = null
    })
  }
  return { paths, off }
}
