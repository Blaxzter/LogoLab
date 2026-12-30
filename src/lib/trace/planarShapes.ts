// Shapes that outlive the boundary solve (issue #79). Beautify snaps near-circles, near-lines and
// rings to exact shapes; the solve (planarSolve.ts) then moves every point by itself, back onto the
// pixels the snap had moved it away from, and the snap is gone from the output.
//
// So once the solve is done, each snapped shape is put back, fitted to the outline the solve found:
// the best circle the raster has, not the one the snap guessed. The solve itself knows nothing of
// shapes. An edge that shares no junction with one is exactly what the solve made of it, and the
// ones that do keep their curve, cut or lengthened to where the shape now meets it.
//
// The solved outline is also the evidence. It lies on the art's edge to about a tenth of a pixel,
// so what it says about an outline (an unsteady hand, or a letter's o) is the art's own.

import type { PathNode, SharedEdge, Vec, Vertex } from '../path/types'
import {
  anchorSignedArea,
  arcSlice,
  type Circle,
  type Ellipse,
  fitCircle,
  fitEllipse,
  makeCircleSubPath,
  makeEllipseSubPath,
  maxEllipseDev,
  maxEllipseToPolyDev,
  maxRadialDev,
} from './circleFit.ts'
import { edgeCrossings } from './edgeCrossings.ts'
import { cubicAt, segmentControls, segmentCount } from '../path/geometry.ts'

/** What beautify snapped, by edge id. */
export interface SnappedShapes {
  /** Closed edges drawn as one circle. Circles the relation solver gave one centre (one radius)
   *  carry the same number there. */
  circles: { edge: number; centre: number; radius: number }[]
  /** Closed edges drawn as one ellipse. */
  ellipses: number[]
  /** Rings their junctions cut into arcs: the open edges of each. */
  rings: number[][]
  /** Open edges replaced by their chord. */
  lines: number[]
  /** Junctions a ring's snap moved off the raster's frame, and the sides (x, y) they were on. */
  offFrame: { vertex: number; x: number | null; y: number | null }[]
}

export interface KeepShapesInput {
  /** The solved graph, changed in place. */
  vertices: Vertex[]
  edges: SharedEdge[]
  shapes: SnappedShapes
  /** The Fidelity the shapes were snapped with (px). */
  fidelity: number
  width: number
  height: number
}

/** The default Fidelity, at which the limits below were measured; they grow with it. */
const DEFAULT_FIDELITY = 1.5
/** An ellipse has a parameter more to fit with than a circle: most outlines it comes within the
 *  whole Fidelity of are the counter of a letter. It has to come this much closer. */
const ELLIPSE_SHARE = 1 / 3
/** However high Fidelity is, a circle may be at most this share of its radius away from the outline.
 *  An unsteady disc strays by 1 to 2.5 % of it. The counter of a letter's d (8 px) is within 1.5 px
 *  of a circle too, and that is 16 %: its flat side. */
const CIRCLE_REACH = 0.03
/** The same for an ellipse, by its smaller radius: the counter of codebase's "a" is 2.4 % off one. */
const ELLIPSE_REACH = 0.01
/** The solved outline itself is no closer than this (px), so neither limit goes below it. */
const MIN_REACH = 0.25
/** Below this (px, rms) an outline's deviation from a shape is the solve's own and says nothing
 *  about the art. */
const OWN_RMS = 0.1
/** An unsteady outline strays all along the shape. One that strays further than this times its rms
 *  does it in one place: a disc with a flat cut at one side. */
const MAX_PEAK = 2.5
/** How alike (correlation) the deviations on opposite sides of a shape are when it was drawn
 *  that way, read in EVEN_BINS directions. */
const MIN_EVEN = 0.7
const EVEN_BINS = 72
/** The solve places a crisp disc's centre and radius to about this (px). */
const SHARE_FLOOR = 0.1
/** How far a junction may end from where the solve had it, as a share of Fidelity. */
const MAX_MOVE_SHARE = 1.5
/** A junction the art runs smoothly through (a break under SMOOTH, deg) may not gain more than
 *  this, or the shape has put a kink where there was none. */
const SMOOTH_BREAK = 20
const MAX_BREAK_GAIN = 3
/** A side strays about its chord, and is not bowed, when it lies this evenly on both sides of it
 *  (mean ÷ rms: an arc has 0.9) and changes sides at least this often (an S does once). */
const MAX_BOW = 0.5
const MIN_SIDE_CHANGES = 2
const FRAME = 1e-3
/** An arc may go this much further or less far round than it did (radians). */
const MAX_SWEEP_CHANGE = Math.PI / 2

interface CircleShape extends Circle {
  edges: number[]
  closed: boolean
}

/** One shape to put back; `edges` are the ids it owns. */
type Shape =
  | ({ kind: 'circle' } & CircleShape)
  | { kind: 'ellipse'; edges: number[]; e: Ellipse }
  | { kind: 'line'; edges: number[] }

/**
 * Put the snapped shapes back into the solved graph. A shape the solved outline contradicts, or
 * whose place in the graph would cross an edge or kink a smooth outline, is left as the solve has
 * it. Returns how many were kept.
 */
export function keepShapes(input: KeepShapesInput): number {
  const { edges, vertices, fidelity } = input
  const byId = new Map(edges.map((e) => [e.id, e]))
  const shapes = findShapes(input, byId)
  if (shapes.length === 0) return 0
  const solved = {
    vertices: vertices.map((v) => ({ x: v.x, y: v.y })),
    nodes: edges.map((e) => e.nodes),
  }
  const reset = (): void => {
    vertices.forEach((v, i) => Object.assign(v, solved.vertices[i]))
    edges.forEach((e, i) => (e.nodes = solved.nodes[i].map((n) => ({ ...n }))))
  }
  const were = edgeCrossings(edges)
  const out = new Set<Shape>()
  // Each pass leaves at least one more shape out, or is the last.
  for (;;) {
    reset()
    const kept = shapes.filter((s) => !out.has(s))
    const touched = new Map<number, Shape[]>()
    const failed = place(input, byId, kept, touched, fidelity * MAX_MOVE_SHARE)
    if (failed.size === 0 && kept.length > 0) {
      for (const key of edgeCrossings(edges, new Set(touched.keys()))) {
        if (were.has(key)) continue
        for (const id of key.split(':')) for (const s of touched.get(Number(id)) ?? []) failed.add(s)
      }
    }
    if (failed.size === 0) return kept.length
    for (const s of failed) out.add(s)
  }
}

// ---------------------------------------------------------------------------
// Which shapes the solved outline bears out
// ---------------------------------------------------------------------------

/** An edge as points about a pixel apart, so every stretch of it counts by its length. */
function outlineOf(e: SharedEdge): Vec[] {
  const pts: Vec[] = []
  const count = segmentCount(e)
  for (let seg = 0; seg < count; seg++) {
    const { p0, c1, c2, p3 } = segmentControls(e, seg)
    const len =
      Math.hypot(c1.x - p0.x, c1.y - p0.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(p3.x - c2.x, p3.y - c2.y)
    const n = Math.max(4, Math.min(512, Math.ceil(len)))
    for (let k = 0; k < n; k++) pts.push(cubicAt(p0, c1, c2, p3, k / n))
  }
  if (!e.closed) pts.push({ x: e.nodes[e.nodes.length - 1].x, y: e.nodes[e.nodes.length - 1].y })
  return pts
}

/** The circle nearest the points: the algebraic fit, then Gauss-Newton on the radial distances
 *  (on an arc the algebraic fit reads the radius small). */
function nearestCircle(pts: Vec[]): Circle | null {
  let c = fitCircle(pts)
  for (let it = 0; c && it < 8; it++) {
    const m = [0, 0, 0, 0, 0, 0]
    const b = [0, 0, 0]
    for (const p of pts) {
      const d = Math.hypot(p.x - c.cx, p.y - c.cy) || 1e-9
      const ux = (p.x - c.cx) / d
      const uy = (p.y - c.cy) / d
      const res = d - c.r
      m[0] += ux * ux
      m[1] += ux * uy
      m[2] += ux
      m[3] += uy * uy
      m[4] += uy
      m[5] += 1
      b[0] += ux * res
      b[1] += uy * res
      b[2] += res
    }
    const c0 = m[3] * m[5] - m[4] * m[4]
    const c1 = m[2] * m[4] - m[1] * m[5]
    const c2 = m[1] * m[4] - m[2] * m[3]
    const det = m[0] * c0 + m[1] * c1 + m[2] * c2
    if (!(Math.abs(det) > 1e-9)) break
    const dx = (c0 * b[0] + c1 * b[1] + c2 * b[2]) / det
    const dy = (c1 * b[0] + (m[0] * m[5] - m[2] * m[2]) * b[1] + (m[1] * m[2] - m[0] * m[4]) * b[2]) / det
    const dr = (c2 * b[0] + (m[1] * m[2] - m[0] * m[4]) * b[1] + (m[0] * m[3] - m[1] * m[1]) * b[2]) / det
    c = { cx: c.cx + dx, cy: c.cy + dy, r: c.r + dr }
    if (!(c.r > 0)) return null
    if (Math.hypot(dx, dy, dr) < 1e-6) break
  }
  return c
}

function findShapes(input: KeepShapesInput, byId: ReadonlyMap<number, SharedEdge>): Shape[] {
  const { shapes, fidelity, width, height } = input
  const out: Shape[] = []
  const own = (OWN_RMS * fidelity) / DEFAULT_FIDELITY
  const isCircle = (lines: Vec[][], c: Circle): boolean =>
    lines.every((l) => maxRadialDev(l, c) <= reach(fidelity, CIRCLE_REACH * c.r)) &&
    bearsOut(lines, { ...c, rx: c.r, ry: c.r }, own)

  const discs: { shape: CircleShape; dev: number; centre: number; radius: number }[] = []
  for (const { edge, centre, radius } of shapes.circles) {
    const e = byId.get(edge)
    if (!e?.closed || e.nodes.length < 3) continue
    const pts = outlineOf(e)
    const c = nearestCircle(pts)
    if (!c || !isCircle([pts], c)) continue
    discs.push({ shape: { ...c, edges: [edge], closed: true }, dev: maxRadialDev(pts, c), centre, radius })
  }
  shareWithin(
    discs,
    (d) => d.centre,
    (d) => [d.shape.cx, d.shape.cy],
    (d, [cx, cy]) => Object.assign(d.shape, { cx, cy }),
  )
  shareWithin(
    discs,
    (d) => d.radius,
    (d) => [d.shape.r],
    (d, [r]) => Object.assign(d.shape, { r }),
  )
  for (const d of discs) out.push({ kind: 'circle', ...d.shape })

  for (const id of shapes.ellipses) {
    const e = byId.get(id)
    if (!e?.closed || e.nodes.length < 3) continue
    const pts = outlineOf(e)
    const ell = fitEllipse(pts)
    if (!ell) continue
    const near = reach(fidelity * ELLIPSE_SHARE, ELLIPSE_REACH * Math.min(ell.rx, ell.ry))
    if (maxEllipseDev(pts, ell) > near || maxEllipseToPolyDev(pts, ell) > near) continue
    if (!bearsOut([pts], ell, own)) continue
    out.push({ kind: 'ellipse', edges: [id], e: ell })
  }

  for (const ring of shapes.rings) {
    const arcs = ring.map((id) => byId.get(id)).filter((e) => e !== undefined && !e.closed && e.nodes.length > 1)
    if (arcs.length === 0) continue
    // Within a pixel of the frame the outline is where the frame cuts it off, not where it was drawn.
    const inside = (p: Vec): boolean => Math.min(p.x, p.y, width - p.x, height - p.y) > 1
    const lines = arcs.map((e) => outlineOf(e!).filter(inside))
    const c = nearestCircle(lines.flat())
    if (!c || !isCircle(lines, c)) continue
    out.push({ kind: 'circle', ...c, edges: arcs.map((e) => e!.id), closed: false })
  }

  for (const id of shapes.lines) {
    const e = byId.get(id)
    if (!e || e.closed || e.nodes.length < 2 || isLine(e)) continue
    if (isStraight(outlineOf(e), fidelity, own)) out.push({ kind: 'line', edges: [id] })
  }
  return out
}

/** How far an outline may be from a shape: what Fidelity allows, but no more than the shape's size does. */
const reach = (allowed: number, bySize: number): number => Math.min(allowed, Math.max(MIN_REACH, bySize))

const isLine = (e: SharedEdge): boolean => e.nodes.length === 2 && !e.nodes[0].hOut && !e.nodes[1].hIn

/**
 * Circles beautify gave one value (a centre, a radius) keep one, their mean by size, when none is
 * further from it than its own outline is unsteady: the solve reads a crisp disc's centre to a
 * tenth of a pixel, and a hole half a pixel off centre was drawn there.
 */
function shareWithin<T extends { dev: number; shape: Circle }>(
  items: T[],
  key: (t: T) => number,
  get: (t: T) => number[],
  set: (t: T, v: number[]) => void,
): void {
  const groups = new Map<number, T[]>()
  for (const t of items) groups.set(key(t), [...(groups.get(key(t)) ?? []), t])
  for (const g of groups.values()) {
    if (g.length < 2) continue
    let weight = 0
    const mean = get(g[0]).map(() => 0)
    for (const t of g) {
      weight += t.shape.r
      get(t).forEach((v, i) => (mean[i] += v * t.shape.r))
    }
    for (let i = 0; i < mean.length; i++) mean[i] /= weight
    const off = (t: T): number => Math.hypot(...get(t).map((v, i) => v - mean[i]))
    if (g.every((t) => off(t) <= Math.max(SHARE_FLOOR, t.dev))) for (const t of g) set(t, mean)
  }
}

const rms = (d: number[]): number => Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length)

/**
 * Do these outlines say they are this circle or ellipse? Yes when they lie on it (to `own`, rms),
 * or stray from it as an unsteady hand does: all along it, and not the same way on opposite sides
 * of the centre. One that does was drawn so: an oval, a letter's o, a rounded square. Where fewer
 * than half the directions have a far side to compare with (an arc on one side of its circle)
 * there is no telling, and only lying on it counts: a rounded rectangle half behind something
 * reads as such an arc.
 */
function bearsOut(lines: readonly Vec[][], e: Ellipse, own: number): boolean {
  const radius = Math.min(e.rx, e.ry)
  const sum = new Float64Array(EVEN_BINS)
  const count = new Uint32Array(EVEN_BINS)
  const off: number[] = []
  for (const p of lines.flat()) {
    const x = (p.x - e.cx) / e.rx
    const y = (p.y - e.cy) / e.ry
    const d = (Math.hypot(x, y) - 1) * radius
    const b = Math.floor((Math.atan2(y, x) / (2 * Math.PI) + 1) * EVEN_BINS) % EVEN_BINS
    sum[b] += d
    count[b]++
    off.push(d)
  }
  const spread = rms(off)
  if (spread <= own) return true
  if (off.some((d) => Math.abs(d) > MAX_PEAK * spread)) return false
  const half = EVEN_BINS / 2
  const pairs: [number, number][] = []
  for (let b = 0; b < half; b++)
    if (count[b] && count[b + half]) pairs.push([sum[b] / count[b], sum[b + half] / count[b + half]])
  if (pairs.length < half / 2) return false
  let mean = 0
  for (const [a, b] of pairs) mean += (a + b) / (2 * pairs.length)
  let power = 0
  let even = 0
  for (const [a, b] of pairs) {
    power += (a - mean) ** 2 + (b - mean) ** 2
    even += 2 * (a - mean) * (b - mean)
  }
  return even <= MIN_EVEN * power
}

/** The same for a side and its chord: on it, or straying to both sides of it all along. */
function isStraight(pts: Vec[], fidelity: number, own: number): boolean {
  const a = pts[0]
  const b = pts[pts.length - 1]
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  if (!(len > 0)) return false
  const off = pts.map((p) => ((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / len)
  const spread = rms(off)
  if (off.some((d) => Math.abs(d) > fidelity)) return false
  if (spread <= own) return true
  const mean = off.reduce((s, d) => s + d, 0) / off.length
  const sides = off.filter((d) => Math.abs(d) > own).map(Math.sign)
  const changes = sides.filter((s, i) => i > 0 && s !== sides[i - 1]).length
  return Math.abs(mean) <= MAX_BOW * spread && changes >= MIN_SIDE_CHANGES
}

// ---------------------------------------------------------------------------
// Putting them back
// ---------------------------------------------------------------------------

/** One end of an edge at a junction. */
interface Arm {
  e: SharedEdge
  start: boolean
}

/** Every junction's arms. */
function armsByVertex(edges: readonly SharedEdge[]): Map<number, Arm[]> {
  const out = new Map<number, Arm[]>()
  const add = (v: number | null | undefined, arm: Arm): void => {
    if (v == null) return
    const list = out.get(v)
    if (list) list.push(arm)
    else out.set(v, [arm])
  }
  for (const e of edges) {
    if (e.closed) continue
    add(e.startVertex, { e, start: true })
    add(e.endVertex, { e, start: false })
  }
  return out
}

/** Draw `shapes` into the graph. Returns the ones that do not fit in it; `touched` receives every
 *  edge that changed, with the shapes that changed it. */
function place(
  input: KeepShapesInput,
  byId: ReadonlyMap<number, SharedEdge>,
  shapes: readonly Shape[],
  touched: Map<number, Shape[]>,
  maxMove: number,
): Set<Shape> {
  const { edges, vertices, width, height } = input
  const failed = new Set<Shape>()
  const touch = (id: number, s: Shape): void => void touched.set(id, [...(touched.get(id) ?? []), s])
  const owner = new Map<number, Shape>()
  for (const s of shapes) {
    for (const id of s.edges) {
      owner.set(id, s)
      touch(id, s)
    }
  }
  const armsAt = armsByVertex(edges)
  // How far round each arc went, before its junctions move.
  const sweeps = new Map<number, number>()
  for (const s of shapes) {
    if (s.kind !== 'circle' || s.closed) continue
    for (const id of s.edges) sweeps.set(id, sweepOf(outlineOf(byId.get(id)!), s))
  }

  const sideOf = new Map(input.shapes.offFrame.map((o) => [o.vertex, o]))
  const checks: { arms: Arm[]; was: Vec[]; by: Shape[] }[] = []
  for (const v of vertices) {
    const arms = armsAt.get(v.id) ?? []
    const by = [...new Set(arms.map((a) => owner.get(a.e.id)).filter((s) => s !== undefined))]
    if (by.length === 0) continue
    const rings = by.filter((s) => s.kind === 'circle')
    // The snap took a junction on the raster's frame radially onto its circle, up to half a pixel
    // inside, where the page shows through beside it. A kept ring's goes back.
    const { x = null, y = null } = (rings.length > 0 && sideOf.get(v.id)) || {}
    const on = { x: x ?? v.x, y: y ?? v.y }
    const frameX = Math.abs(on.x) < FRAME || Math.abs(on.x - width) < FRAME
    const frameY = Math.abs(on.y) < FRAME || Math.abs(on.y - height) < FRAME
    // What an outline does where the picture ends is no kink in it.
    if (!frameX && !frameY) checks.push({ arms, was: arms.map(leaving), by })
    if (rings.length === 0) continue
    // Whatever is no ring here keeps its curve, up to the ring.
    const others = arms.filter((a) => owner.get(a.e.id)?.kind !== 'circle')
    let at: Vec | null = null
    if (frameX || frameY) {
      const alongIt = others.filter((a) => alongFrame(a, on, frameX, frameY))
      for (const a of alongIt) straighten(a)
      // Only the frame's own stretch gives way: an outline that ends here (the line between two
      // colours of a disc) was drawn to this place.
      if (alongIt.length === others.length && !(frameX && frameY))
        at = onFrame(rings[0], { id: v.id, ...on }, frameX, maxMove, vertices)
      else if ((frameX && frameY) || offCircle(rings[0], on) <= MAX_OFF) at = on
    } else if (rings.length > 1) {
      at = crossing(rings, v)
    } else {
      const hits = others.map((a) => trimTo(a, rings[0], maxMove)).filter((p) => p !== null)
      if (hits.length > 0) {
        at = { x: 0, y: 0 }
        for (const p of hits) at = { x: at.x + p.x / hits.length, y: at.y + p.y / hits.length }
      } else {
        at = radially(rings[0], v)
      }
    }
    if (!at || (!frameX && !frameY && Math.hypot(at.x - v.x, at.y - v.y) > maxMove)) {
      for (const s of rings) failed.add(s)
      continue
    }
    for (const a of others) {
      moveEnd(a, at)
      for (const s of rings) touch(a.e.id, s)
    }
    for (const a of arms) if (!others.includes(a)) moveEnd(a, at)
    v.x = at.x
    v.y = at.y
  }

  for (const s of shapes) {
    for (const id of s.edges) {
      const e = byId.get(id)!
      const n = e.nodes
      if (s.kind === 'ellipse') {
        e.nodes = makeEllipseSubPath(s.e.cx, s.e.cy, s.e.rx, s.e.ry, anchorSignedArea(n) > 0).nodes
      } else if (s.kind === 'line') {
        e.nodes = [n[0], n[n.length - 1]].map((p) => ({ x: p.x, y: p.y, hIn: null, hOut: null, kind: 'corner' }))
      } else if (s.closed) {
        e.nodes = makeCircleSubPath(s.cx, s.cy, s.r, anchorSignedArea(n) > 0).nodes
      } else {
        // Drawn between places on the circle: an end that stays on the frame, a little off it,
        // does not carry its handle along.
        const [a, b] = [n[0], n[n.length - 1]]
        const was = sweeps.get(id)!
        const from = Math.atan2(a.y - s.cy, a.x - s.cx)
        const turn = Math.atan2(b.y - s.cy, b.x - s.cx) - from
        const now = was < 0 ? -wrap(-turn) : wrap(turn)
        // Its ends have changed places: the arc would go all the way round.
        if (Math.abs(now - was) > MAX_SWEEP_CHANGE) failed.add(s)
        const mid = { x: s.cx + s.r * Math.cos(from + now / 2), y: s.cy + s.r * Math.sin(from + now / 2) }
        e.nodes = arcSlice(s.cx, s.cy, s.r, radially(s, a), radially(s, b), mid)
        Object.assign(e.nodes[0], { x: a.x, y: a.y })
        Object.assign(e.nodes[e.nodes.length - 1], { x: b.x, y: b.y })
      }
    }
  }

  // An outline that ran smoothly through a junction still does.
  for (const { arms, was, by } of checks) {
    const now = arms.map(leaving)
    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) {
        const before = breakOf(was[i], was[j])
        if (before < SMOOTH_BREAK && breakOf(now[i], now[j]) > before + MAX_BREAK_GAIN)
          for (const s of by) failed.add(s)
      }
    }
  }
  return failed
}

/** An angle in [0, 2π). */
const wrap = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)

/** The angle an outline goes round the circle's centre, with its sign. */
function sweepOf(pts: readonly Vec[], c: Circle): number {
  let sum = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = [pts[i - 1].x - c.cx, pts[i - 1].y - c.cy]
    const [bx, by] = [pts[i].x - c.cx, pts[i].y - c.cy]
    sum += Math.atan2(ax * by - ay * bx, ax * bx + ay * by)
  }
  return sum
}

/** Is this arm the frame itself, as opposed to an outline that ends there? */
function alongFrame({ e, start }: Arm, at: Vec, frameX: boolean, frameY: boolean): boolean {
  const far = e.nodes[start ? 1 : e.nodes.length - 2]
  return (frameX && Math.abs(far.x - at.x) < 1) || (frameY && Math.abs(far.y - at.y) < 1)
}

/** The frame is straight; with an end inside the picture the solve may have bent it. */
function straighten({ e, start }: Arm): void {
  const n = e.nodes
  const [end, far] = start ? [n[0], n[1]] : [n[n.length - 1], n[n.length - 2]]
  if (start) end.hOut = far.hIn = null
  else end.hIn = far.hOut = null
}

/** The direction an arm leaves its junction in. */
function leaving({ e, start }: Arm): Vec {
  const n = e.nodes
  const [a, b] = start ? [n[0], n[1]] : [n[n.length - 1], n[n.length - 2]]
  const near = start ? a.hOut : a.hIn
  const far = start ? b.hIn : b.hOut
  for (const p of [near, far, b])
    if (p && Math.hypot(p.x - a.x, p.y - a.y) > 1e-3) return { x: p.x - a.x, y: p.y - a.y }
  return { x: 0, y: 0 }
}

/** Degrees by which two arms miss running straight through. */
const breakOf = (a: Vec, b: Vec): number => {
  const l = Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)
  return l > 0 ? (Math.acos(Math.max(-1, Math.min(1, -(a.x * b.x + a.y * b.y) / l))) * 180) / Math.PI : 180
}

const offCircle = (c: Circle, v: Vec): number => Math.abs(Math.hypot(v.x - c.cx, v.y - c.cy) - c.r)

function radially(c: Circle, v: Vec): Vec {
  const d = Math.hypot(v.x - c.cx, v.y - c.cy) || 1
  return { x: c.cx + ((v.x - c.cx) * c.r) / d, y: c.cy + ((v.y - c.cy) * c.r) / d }
}

/** Half of the shortest stretch of frame a circle that touches it is given, so that its two
 *  junctions there do not fall together (px). */
const MIN_TOUCH = 2

/** How far off its circle a junction may stay on the frame (px). */
const MAX_OFF = 0.5

/**
 * Where the circle cuts the frame line `v` lies on, on `v`'s side. A circle that only touches the
 * frame runs close to it for a long way, and the junction may come that long way too, as long as it
 * passes no other. Where it may not it stays, if that is near enough to the circle; else null.
 */
function onFrame(c: Circle, v: Vertex, vertical: boolean, maxMove: number, vertices: readonly Vertex[]): Vec | null {
  const off = vertical ? v.x - c.cx : v.y - c.cy
  const [was, mid] = vertical ? [v.y, c.cy] : [v.x, c.cx]
  const h = Math.max(MIN_TOUCH, Math.sqrt(Math.max(0, c.r * c.r - off * off)))
  const is = was >= mid ? mid + h : mid - h
  const from = offCircle(c, v)
  const passed = vertices.some((o) => {
    if (o.id === v.id || Math.abs(vertical ? o.x - v.x : o.y - v.y) > FRAME) return false
    const at = vertical ? o.y : o.x
    return (was - at) * (is - at) <= 0
  })
  if (Math.abs(off) <= c.r + MAX_OFF && from <= maxMove && !passed)
    return vertical ? { x: v.x, y: is } : { x: is, y: v.y }
  return from <= MAX_OFF ? { x: v.x, y: v.y } : null
}

/** The crossing of two of the circles nearest `v`, or null where none cross. */
function crossing(circles: readonly Circle[], v: Vec): Vec | null {
  let best: Vec | null = null
  let bestD = Infinity
  for (let i = 0; i < circles.length; i++) {
    for (let j = i + 1; j < circles.length; j++) {
      const [a, b] = [circles[i], circles[j]]
      const dx = b.cx - a.cx
      const dy = b.cy - a.cy
      const d = Math.hypot(dx, dy)
      const t = (a.r * a.r - b.r * b.r + d * d) / (2 * d)
      const h2 = a.r * a.r - t * t
      if (!(h2 >= 0)) continue
      for (const h of [Math.sqrt(h2), -Math.sqrt(h2)]) {
        const p = { x: a.cx + (t * dx - h * dy) / d, y: a.cy + (t * dy + h * dx) / d }
        const q = Math.hypot(p.x - v.x, p.y - v.y)
        if (q < bestD) {
          bestD = q
          best = p
        }
      }
    }
  }
  return best
}

/** Steps an arm is searched in for its crossing with a circle (px). */
const HIT_STEP = 0.1

/**
 * Cut an arm back, or lengthen it along the way it ends, to where it meets the circle: the nearest
 * such place within `reach` of its end. Null, and the arm as it was, where there is none.
 */
function trimTo(arm: Arm, c: Circle, reach: number): Vec | null {
  const f = (p: Vec): number => Math.hypot(p.x - c.cx, p.y - c.cy) - c.r
  const { e, start } = arm
  const nodes = start ? reversed(e.nodes) : e.nodes
  const last = nodes[nodes.length - 1]
  const side = f(last) >= 0
  if (Math.abs(f(last)) < 1e-6) return { x: last.x, y: last.y }
  const dir = leaving({ e, start })
  const l = Math.hypot(dir.x, dir.y)
  const out = (d: number): Vec => ({ x: last.x - (dir.x / l) * d, y: last.y - (dir.y / l) * d })
  let ahead = Infinity
  for (let d = HIT_STEP; l > 0 && d <= reach; d += HIT_STEP) {
    if (f(out(d)) >= 0 === side) continue
    ahead = bisect(d - HIT_STEP, d, (u) => f(out(u)) >= 0 === side)
    break
  }
  // Back along the curves, one after the other.
  let behind = Infinity
  let cut: { seg: number; t: number } | null = null
  let walked = 0
  for (let seg = nodes.length - 2; seg >= 0 && walked < Math.min(reach, ahead) && !cut; seg--) {
    const { p0, c1, c2, p3 } = segmentControls({ nodes, closed: false }, seg)
    const len =
      Math.hypot(c1.x - p0.x, c1.y - p0.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(p3.x - c2.x, p3.y - c2.y)
    const n = Math.max(1, Math.ceil(len / HIT_STEP))
    let prev: Vec = p3
    for (let k = n - 1; k >= 0 && walked < Math.min(reach, ahead); k--) {
      const p = cubicAt(p0, c1, c2, p3, k / n)
      walked += Math.hypot(p.x - prev.x, p.y - prev.y)
      prev = p
      if (f(p) >= 0 === side) continue
      cut = { seg, t: bisect((k + 1) / n, k / n, (t) => f(cubicAt(p0, c1, c2, p3, t)) >= 0 === side) }
      behind = walked
      break
    }
  }
  if (cut && behind <= ahead) {
    const kept = cutAt(nodes, cut.seg, cut.t)
    e.nodes = start ? reversed(kept) : kept
  } else if (ahead < Infinity) {
    // The handle stays, so the arm still ends in its own direction.
    const p = out(ahead)
    const end = e.nodes[start ? 0 : e.nodes.length - 1]
    end.x = p.x
    end.y = p.y
  } else {
    return null
  }
  const end = e.nodes[start ? 0 : e.nodes.length - 1]
  return { x: end.x, y: end.y }
}

/** The place between `lo` (where `same` holds) and `hi` (where it does not) at which it stops. */
function bisect(lo: number, hi: number, same: (u: number) => boolean): number {
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2
    if (same(m)) lo = m
    else hi = m
  }
  return (lo + hi) / 2
}

const reversed = (nodes: readonly PathNode[]): PathNode[] =>
  [...nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn }))

/** An open chain up to `t` on its curve `seg`, by de Casteljau: what is left does not move. */
function cutAt(nodes: readonly PathNode[], seg: number, t: number): PathNode[] {
  const { p0, c1, c2, p3 } = segmentControls({ nodes: nodes as PathNode[], closed: false }, seg)
  const mix = (p: Vec, q: Vec): Vec => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
  const [a, b, c] = [mix(p0, c1), mix(c1, c2), mix(c2, p3)]
  const [d, g] = [mix(a, b), mix(b, c)]
  const end = mix(d, g)
  const straight = !nodes[seg].hOut && !nodes[seg + 1].hIn
  const out = nodes.slice(0, seg + 1).map((n) => ({ ...n }))
  const last = nodes[nodes.length - 1]
  if (straight) return [...out, { ...last, x: end.x, y: end.y, hIn: null, hOut: null }]
  out[seg].hOut = a
  return [...out, { ...last, x: end.x, y: end.y, hIn: d, hOut: null }]
}

/** Move an arm's end to `p`, its handle with it. */
function moveEnd({ e, start }: Arm, p: Vec): void {
  const n = e.nodes[start ? 0 : e.nodes.length - 1]
  const dx = p.x - n.x
  const dy = p.y - n.y
  n.x = p.x
  n.y = p.y
  if (n.hIn) n.hIn = { x: n.hIn.x + dx, y: n.hIn.y + dy }
  if (n.hOut) n.hOut = { x: n.hOut.x + dx, y: n.hOut.y + dy }
}
