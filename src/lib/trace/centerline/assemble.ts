// From stroke runs to stroked paths: what happens at a junction, and where a path ends.
//
// A junction is where the output matters most: an X should be two lines that cross,
// not four that meet. So each run's approach to a node is read as an ARM — its
// direction just outside the junction zone, a line where the arm is straight and a
// circle's tangent where it curves (fit.ts's `armLineOf`) — and the arms are paired by
// how straight the stroke would run through: a rank, like planarThread's through-
// chains, where the straightest continuations win and nothing past a 35° turn is one.
// A paired run continues through the node, keeping its own points (the skeleton is
// right along a symmetric crossing, and on a curve a chord across a cut would kink
// it); an unpaired one is cut back to the junction zone — the medial axis bends
// toward the bisector where an arm STOPS — and ends at the least-squares meet of the
// arm lines (a T's stem, a Y's arms). Exactly two leftover arms are a corner and join
// at that meet; a third arm that is only thinning's branch toward a corner's tip is
// dropped first. Where two split-crossing nodes were welded into one the skeleton in
// between is not the stroke, so every arm there is cut back and re-joined at the meet.
//
// Three readings go past one node's arms (§39.8). Two arms that lie along the ring a
// round HOLE implies are one stroke, bridged along that circle, and what else meets there
// ends on it (a windmill's sails on its hub). A through pair at a junction where other
// arms end is cut back and re-joined along its own tangents, not along the skeleton,
// which bends toward the stem. And junctions joined by runs that never leave their zones
// are read as ONE junction, its outer arms paired into lines through it (a putter's
// double-line shaft crossing a cup), where the bridges cover every link they replace.
//
// Free ends are read by ends.ts (cap and true end); the paths are then fitted (fit.ts)
// and given their width: the median of the run's readable point widths, snapped to the
// picture's stroke width when within 15% of it — a monoline icon comes out as one
// width, not eleven that differ in the second decimal.

import type { PathItem, SubPath, Vec } from '../../path/types'
import type { PlanarFitOptions } from '../planarFit/options.ts'
import type { StrokeRun } from './blobs.ts'
import { applyEnd, dropEndHook, outwardTangent, readEnd, type CapKind, type EndRead } from './ends.ts'
import {
  armLineOf,
  fitClosedCentreline,
  fitOpenCentreline,
  lineMeet,
  settledArm,
  tightArcArm,
  type FitContext,
} from './fit.ts'
import type { SkeletonGraph } from './graph.ts'
import type { Hole } from './holes.ts'
import { dtBilinear, gaussSmooth, refineChain, type CoverageField } from './profile.ts'
import type { DroppedStub } from './stubInk.ts'

/** A run end continues into another when the stroke turns no more than this through the node. */
export const THROUGH_DEG = 35
/** Widths within this fraction of the picture's stroke width snap to it. */
export const WIDTH_SNAP = 0.15
/** A free-ending third arm within this angle of a corner's bisector is the corner's tip spur. */
export const TIP_SPUR_DEG = 25
/** A free-ending arm no wider than this share of the strokes it hangs off… */
export const STUB_WIDTH_K = 0.4
/** …and no longer than this many of their widths is a stub of texture, not a stroke. */
export const STUB_LEN_K = 3
/** Two runs are one stroke when their widths differ by no more than this (share of the wider, px). */
const WIDTH_STEP = 0.12
const WIDTH_STEP_PX = 1.2
/** …read on runs of one width only: four fifths of it this close together. */
const WIDTH_STEADY = 0.06
/** …and, along one line, over stretches this long (widths) on both sides of the step. */
const STEP_RUN_W = 1.5

export interface StrokePath {
  subPath: SubPath
  width: number
  cap: CapKind
  /** Points the path was fitted from (for diagnostics). */
  polyline: Vec[]
}

interface End {
  run: number
  side: 'a' | 'b'
  node: number
  /** Unit direction INTO the node along the arm. */
  dir: Vec
  /** A point on the arm's line. */
  at: Vec
  /** Unit direction toward the node at the trim point itself: `dir`, but for a curved arm. */
  tan: Vec
  /** The arm read as the one tight arc it starts on (`tightArcArm`); null when it is none. */
  arc: ReturnType<typeof tightArcArm>
  /** Index of the first point outside the junction zone (from the run's far end) — the trim point. */
  keep: number
  ok: boolean
  /** The arm's own points between the two junction zones (at most 3 W of them), nearest
   *  the node first — what `ringPair` holds against a ring's circle. */
  ringPts: Vec[]
  /** The run's arc length, and whether its OTHER end is free (a candidate tip spur). */
  len: number
  freeOther: boolean
}

const nodePos = (g: SkeletonGraph, id: number): Vec => ({ x: g.nodes[id].x + 0.5, y: g.nodes[id].y + 0.5 })
const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y)
const dtAt = (dt: Float32Array, f: CoverageField, p: Vec): number => dtBilinear(dt, f.width, f.height, p)
/** Distance of `p` from the line through `at` along unit `dir`. */
const lineDist = (p: Vec, at: Vec, dir: Vec): number => Math.abs((p.x - at.x) * dir.y - (p.y - at.y) * dir.x)

/**
 * An arm's width reads clean within this share of its run's own width. Measured on 160 open icons
 * @512: 0.03 makes 33 worse and 2 better (the arm is still beside the other stroke), 0.02 is even
 * there and puts lucide-git-branch @2048 over its p95 limit.
 */
export const CLEAN_WIDTH = 0.025
/** …for this many widths of arc, no further out than CLEAN_REACH_W widths past the zone (1 and 2
 *  trace the same 160 icons alike). */
export const CLEAN_RUN_W = 0.1
export const CLEAN_REACH_W = 1.5
/** An arm that turns by more than this on the way there has gone round a corner of its own (20°
 *  moves one of the 160 icons, 50° none). */
const CLEAN_TURN_COS = Math.cos((35 * Math.PI) / 180)

/**
 * Where an arm's own ink begins. Outside the junction's zone a second stroke's ink still
 * lies along one side of the arm as far as the two run together (a V ending on a side at 58°
 * covers 1.2 widths of it): the profile there reads another width, and its centre is not
 * the stroke's. The first point, counted from the node, from which the width stays the
 * run's own; `start` when there is none within reach or before the run's middle.
 */
function cleanStart(run: StrokeRun, side: 'a' | 'b', start: number, W: number, freeOther: boolean): number {
  const n = run.pts.length
  const at = (k: number): number => (side === 'a' ? k : n - 1 - k)
  const own = widthOfRun(run, W)
  const tol = Math.max(0.75, CLEAN_WIDTH * own)
  const need = Math.max(3, Math.round(CLEAN_RUN_W * own))
  let arc = 0
  let good = 0
  // A stroke that ends free is read almost to its end; one between two junctions, to its middle.
  let last = n >> 1
  if (freeOther) {
    last = n - 1
    for (let left = 0; last > start && left < 0.75 * own; last--) left += dist(run.pts[at(last)], run.pts[at(last - 1)])
  }
  const chord = (k: number): Vec => {
    const p = run.pts[at(k)]
    const q = run.pts[at(Math.min(n - 1, k + Math.max(3, Math.round(0.25 * own))))]
    const l = dist(p, q) || 1
    return { x: (q.x - p.x) / l, y: (q.y - p.y) / l }
  }
  const from = chord(start)
  // Only the clean stretch's START has to lie before `last`: an arrowhead's arm two widths long
  // has just a few points between the stem's ink and there.
  for (let k = start; k < n && k - good < last; k++) {
    if (k > start) arc += dist(run.pts[at(k)], run.pts[at(k - 1)])
    if (arc > CLEAN_REACH_W * own) break
    good = Math.abs(run.w[at(k)] - own) <= tol ? good + 1 : 0
    if (good >= need) {
      const to = chord(k - need + 1)
      return from.x * to.x + from.y * to.y >= CLEAN_TURN_COS ? k - need + 1 : start
    }
  }
  return start
}

/** The arm of run `r` at `side`. */
function readArm(g: SkeletonGraph, runs: StrokeRun[], r: number, side: 'a' | 'b', W: number): End {
  const run = runs[r]
  const nodeId = side === 'a' ? run.a : run.b
  const J = nodePos(g, nodeId)
  const zone = Math.max(g.nodes[nodeId].r + 1, 0.6 * W)
  const seq = side === 'a' ? run.pts : run.pts.slice().reverse() // seq[0] nearest the node
  let start = 0
  while (start < seq.length - 1 && dist(seq[start], J) < zone) start++
  start = cleanStart(run, side, start, W, (side === 'a' ? run.b : run.a) < 0)
  let len = 0
  for (let i = 1; i < run.pts.length; i++) len += dist(run.pts[i], run.pts[i - 1])
  const otherNode = side === 'a' ? run.b : run.a
  const otherFill = side === 'a' ? run.blobAtB : run.blobAtA
  const keep = side === 'a' ? start : run.pts.length - 1 - start
  // The arm short of the FAR junction's zone too: there the skeleton bends toward the
  // strokes meeting that node, off any circle the arm is on.
  const ringPts: Vec[] = []
  const farJ = otherNode >= 0 ? nodePos(g, otherNode) : null
  const farZone = otherNode >= 0 ? Math.max(g.nodes[otherNode].r + 1, 0.6 * W) : 0
  for (let k = start, arc = 0; k < seq.length && arc <= 3 * W; k++) {
    if (farJ && dist(seq[k], farJ) < farZone) break
    if (k > start) arc += dist(seq[k], seq[k - 1])
    ringPts.push(seq[k])
  }
  // A ring with four strokes ending on it can leave no point between two junction zones
  // (the windmill's hub: 23 px arcs between welded nodes); then the arm is read up to the
  // far node itself, its bend within the ring test's tolerance.
  if (ringPts.length < 3) {
    ringPts.length = 0
    for (let k = start, arc = 0; k < seq.length && arc <= 3 * W; k++) {
      if (k > start) arc += dist(seq[k], seq[k - 1])
      ringPts.push(seq[k])
    }
  }
  const base = { run: r, side, node: nodeId, keep, len, freeOther: otherNode < 0 && !otherFill, ringPts }
  const tol = Math.max(0.5, 0.06 * W)
  const line = settledArm(seq.slice(start), W, tol) ?? armLineOf(seq.slice(start), W, tol, J)
  if (line)
    return {
      ...base,
      dir: line.dir,
      at: line.at,
      tan: line.here ?? line.dir,
      arc: tightArcArm(seq.slice(start), W, tol, J),
      ok: true,
    }
  const far = seq[seq.length - 1]
  const dx = J.x - far.x
  const dy = J.y - far.y
  const l = Math.hypot(dx, dy) || 1
  const d = { x: dx / l, y: dy / l }
  return { ...base, dir: d, at: seq[start], tan: d, arc: null, ok: false }
}

/** An arm by the one tight arc it starts on, where it starts on one. */
const onItsArc = (e: End): End =>
  e.ok && e.arc ? { ...e, dir: e.arc.dir, at: e.arc.at, tan: e.arc.here ?? e.arc.dir } : e

/** Reach of another stroke's line, in widths, within which an arm's skeleton is bent. */
export const WELD_REACH_W = 1
/** At most this many widths of an arm are cut back at a welded crossing. */
export const WELD_CUT_MAX_W = 4

/** Cut a welded crossing's arm back past every point within `WELD_REACH_W` widths of
 *  another through stroke's line (never more than `WELD_CUT_MAX_W` widths, never past
 *  the run's middle) and re-read its line from there. Mutates `e`. */
function recutWelded(e: End, others: End[], runs: StrokeRun[], W: number): void {
  const pts = runs[e.run].pts
  const n = pts.length
  const step = e.side === 'a' ? 1 : -1
  const reach = WELD_REACH_W * W
  const near = (p: Vec): boolean => others.some((o) => lineDist(p, o.at, o.dir) < reach)
  const mid = n >> 1
  let k = e.keep
  let arc = 0
  while (near(pts[k]) && arc < WELD_CUT_MAX_W * W) {
    const nk = k + step
    if (step > 0 ? nk > mid : nk < mid) break
    arc += dist(pts[nk], pts[k])
    k = nk
  }
  if (k === e.keep) return
  const seq: Vec[] = []
  for (let q = k; q >= 0 && q < n; q += step) seq.push(pts[q])
  const line = armLineOf(seq, W, Math.max(0.5, 0.06 * W))
  e.keep = k
  if (line) {
    e.at = line.at
    e.dir = line.dir
    e.tan = line.here ?? line.dir
  }
}

/** Least-squares point nearest all the given lines (exact intersection for two). */
function meetLines(lines: { at: Vec; dir: Vec }[], fallback: Vec): Vec {
  let a = 0
  let b = 0
  let d = 0
  let rx = 0
  let ry = 0
  for (const l of lines) {
    const nxx = 1 - l.dir.x * l.dir.x
    const nxy = -l.dir.x * l.dir.y
    const nyy = 1 - l.dir.y * l.dir.y
    a += nxx
    b += nxy
    d += nyy
    rx += nxx * l.at.x + nxy * l.at.y
    ry += nxy * l.at.x + nyy * l.at.y
  }
  const det = a * d - b * b
  if (Math.abs(det) < 1e-9) return fallback
  return { x: (d * rx - b * ry) / det, y: (a * ry - b * rx) / det }
}

interface Circle {
  cx: number
  cy: number
  r: number
}

/** Every point of both arms within this share of the stroke width (or 1.5 px) of the
 *  ring's centreline circle. The skeleton of a ring that strokes end on runs as chords
 *  between the junctions; the two windmills' sit up to 0.11 W and 0.155 W off it. */
export const RING_ARM_TOL_W = 0.2

/**
 * Two arms of ONE ring meeting at a junction from either side: a ring with strokes ending
 * on it. The arms cannot say so themselves. Read a zone's length back around a ring of
 * 1.4 W (a windmill's hub) the two halves' tangents turn 60° through the junction and
 * never pair, and each pairs with a stroke ending there instead; and where the strokes'
 * ink merges with the ring's, the skeleton between junctions is a chord, so no circle can
 * be read from it either (two chords at a junction ARE a corner, to the skeleton). The
 * round HOLE the ring encloses says it (holes.ts): its centreline is the hole's edge
 * grown by half the width. Two arms that lie along that circle, coming at the junction
 * from opposite sides, are one stroke. Returns the centreline circle, or null.
 */
function ringPair(A: End, B: End, J: Vec, W: number, holes: Hole[]): (Circle & { fit: number }) | null {
  if (!A.ok || !B.ok || A.ringPts.length < 3 || B.ringPts.length < 3) return null
  const pts = [...A.ringPts, ...B.ringPts]
  const tol = Math.max(1.5, RING_ARM_TOL_W * W)
  for (const h of holes) {
    // The centreline radius, read from the arms themselves (the ring's own width), and
    // checked against the hole's edge plus half the picture's width.
    const ds = pts.map((p) => Math.hypot(p.x - h.cx, p.y - h.cy)).sort((p, q) => p - q)
    const r = ds[ds.length >> 1]
    if (Math.abs(r - (h.r + W / 2)) > 0.25 * W + 1) continue
    if (ds[0] < r - tol || ds[ds.length - 1] > r + tol) continue
    // How well, as a share of the tolerance: the best-fitting pair at a node wins.
    const c = { cx: h.cx, cy: h.cy, r, fit: Math.max(r - ds[0], ds[ds.length - 1] - r) / tol }
    // The junction sits on the circle, and the arms come at it from OPPOSITE sides.
    if (Math.abs(Math.hypot(J.x - c.cx, J.y - c.cy) - r) > Math.max(2, 0.5 * W)) continue
    const ang = (p: Vec): number => Math.atan2(p.y - c.cy, p.x - c.cx)
    const wrap = (t: number): number => Math.atan2(Math.sin(t), Math.cos(t))
    const tJ = ang(J)
    const dA = wrap(tJ - ang(A.ringPts[0]))
    const dB = wrap(tJ - ang(B.ringPts[0]))
    if (dA * dB >= 0 || Math.abs(dA) > Math.PI / 2 || Math.abs(dB) > Math.PI / 2) continue
    return c
  }
  return null
}

/** Points along `c` strictly between `p` and `q` (the short way), every `step` px of arc;
 *  the radius runs from p's to q's so the bridge meets both ends exactly. */
function arcBridge(c: Circle, p: Vec, q: Vec, step: number): Vec[] {
  const tp = Math.atan2(p.y - c.cy, p.x - c.cx)
  let dt = Math.atan2(q.y - c.cy, q.x - c.cx) - tp
  dt = Math.atan2(Math.sin(dt), Math.cos(dt))
  const rp = Math.hypot(p.x - c.cx, p.y - c.cy)
  const rq = Math.hypot(q.x - c.cx, q.y - c.cy)
  const n = Math.max(1, Math.ceil((Math.abs(dt) * c.r) / step))
  const out: Vec[] = []
  for (let k = 1; k < n; k++) {
    const t = k / n
    const rr = rp + (rq - rp) * t
    out.push({ x: c.cx + rr * Math.cos(tp + dt * t), y: c.cy + rr * Math.sin(tp + dt * t) })
  }
  return out
}

/** Points strictly between `p` (heading `t0`) and `q` (arriving heading `t1`) on the
 *  cubic Hermite curve between them, every `step` px of chord: a straight line when the
 *  two tangents lie along the chord, a smooth bend when they turn. */
function hermiteBridge(p: Vec, t0: Vec, q: Vec, t1: Vec, step: number): Vec[] {
  const m = dist(p, q)
  const n = Math.max(1, Math.ceil(m / step))
  const out: Vec[] = []
  for (let k = 1; k < n; k++) {
    const s = k / n
    const s2 = s * s
    const s3 = s2 * s
    const h00 = 2 * s3 - 3 * s2 + 1
    const h10 = s3 - 2 * s2 + s
    const h01 = -2 * s3 + 3 * s2
    const h11 = s3 - s2
    out.push({
      x: h00 * p.x + h10 * m * t0.x + h01 * q.x + h11 * m * t1.x,
      y: h00 * p.y + h10 * m * t0.y + h01 * q.y + h11 * m * t1.y,
    })
  }
  return out
}

/** Points strictly between `p` and `q` on the segment, about one pixel apart. */
function lineBridge(p: Vec, q: Vec): Vec[] {
  const n = Math.ceil(dist(p, q))
  const out: Vec[] = []
  for (let k = 1; k < n; k++) out.push({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n })
  return out
}

/** Where a line meets a circle, the crossing nearest `near`; null when it misses. */
function ringMeet(c: Circle, l: { at: Vec; dir: Vec }, near: Vec): Vec | null {
  const fx = l.at.x - c.cx
  const fy = l.at.y - c.cy
  const b = fx * l.dir.x + fy * l.dir.y
  const disc = b * b - (fx * fx + fy * fy - c.r * c.r)
  if (disc < 0) return null
  const sq = Math.sqrt(disc)
  const p1 = { x: l.at.x + (-b - sq) * l.dir.x, y: l.at.y + (-b - sq) * l.dir.y }
  const p2 = { x: l.at.x + (-b + sq) * l.dir.x, y: l.at.y + (-b + sq) * l.dir.y }
  return dist(p1, near) <= dist(p2, near) ? p1 : p2
}

/** Junctions read as one at most: a crossing of two double lines is four. */
export const CLUSTER_MAX_NODES = 6
/** Cluster readings tried per picture, splits included. */
export const CLUSTER_TRIES = 256
/** A run between two junctions no longer than this many of its own widths can be a link. */
export const CLUSTER_LINK_W = 3
/** A link's points must lie within this share of its width of some pair's bridge. */
export const CLUSTER_COVER_W = 0.5

/** An arc runs into a side when the side's line touches its circle, within this share of W… */
export const TANGENT_TOL_W = 0.06
/** …and the stroke still turns by no more than this on the way there. */
export const TANGENT_TURN_DEG = 75

/**
 * Arm `A` is an arc that runs tangentially into the straight arm `B`: a rounded corner and the
 * side it belongs to, met by a third stroke somewhere on the arc. The two directions, read a
 * junction's width apart, differ by the piece of arc between them, so no bar on the turn can
 * tell it from a corner; that the side touches the arc's own circle does.
 */
function runsInto(A: End, B: End, W: number): boolean {
  const c = A.arc?.circle
  if (!c || B.arc) return false
  if (Math.abs(lineDist({ x: c.cx, y: c.cy }, B.at, B.dir) - c.r) > Math.max(1, TANGENT_TOL_W * W)) return false
  const cos = -(A.dir.x * B.dir.x + A.dir.y * B.dir.y)
  if (cos < Math.cos((TANGENT_TURN_DEG * Math.PI) / 180)) return false
  // The arc bends TOWARD the side: walking on along it, its tangent turns into the side's.
  const turnArc = A.dir.x * (c.cy - A.at.y) - A.dir.y * (c.cx - A.at.x)
  const turnTo = A.dir.x * -B.dir.y - A.dir.y * -B.dir.x
  return turnArc * turnTo > 0
}

/** The two arms a third one meets at a bend: they turn by no more than this. A page's fold is
 *  45° (at 40° 33 of the 160 icons fail a limit they pass here), a rounded rect's corner with a
 *  stroke landing in the middle of it 90° (at 60° it came back square)… */
export const BENT_DEG = 100
/** …and by this much less than either does with the third (a Y's three arms are alike). */
export const BENT_CLEAR_DEG = 20

/** How far the ink's depth along a bend may differ from the stroke's half-width, as a share of it
 *  (0.2 moves none of the 160 icons by 0.01 ΔE). */
export const BEND_DT_TOL = 0.12

interface Bend {
  i: number
  j: number
  /** The bend's points between the two arms' cuts. */
  pts: Vec[]
  /** Set when it is a corner. */
  apex: Vec | null
}

/**
 * Three arms, none in line: the two that are nearly so, when they are clearly nearer than the
 * third is to either. A page's outline turns 45° where the fold starts, and it is one stroke
 * whether the artist rounded that bend or not. Which it is, the raster says: along the stroke's
 * own centre the ink is one half-width deep on the side the third stroke is not on. A corner, the
 * arc that stands off it by the depth missing at the apex, and, where an arm curves, one curve
 * along both tangents are held against that; null when none of them fits, or no pair stands out.
 */
function bentPair(ends: End[], runs: StrokeRun[], W: number, dt: Float32Array, f: CoverageField): Bend | null {
  if (ends.length !== 3 || !ends.every((e) => e.ok)) return null
  const turn = (i: number, j: number): number =>
    (Math.acos(Math.max(-1, Math.min(1, -(ends[i].dir.x * ends[j].dir.x + ends[i].dir.y * ends[j].dir.y)))) * 180) /
    Math.PI
  const t = (
    [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as [number, number][]
  )
    .map(([i, j]) => ({ i, j, turn: turn(i, j) }))
    .sort((p, q) => p.turn - q.turn)
  const { i, j } = t[0]
  if (t[0].turn > BENT_DEG || t[1].turn < t[0].turn + BENT_CLEAR_DEG) return null
  const [A, B] = [ends[i], ends[j]]
  const curved = A.dir !== A.tan || B.dir !== B.tan
  const kA = A.dir === A.tan ? ontoLine(A, runs[A.run].pts, W) : A.keep
  const kB = B.dir === B.tan ? ontoLine(B, runs[B.run].pts, W) : B.keep
  const [pA, pB] = [runs[A.run].pts[kA], runs[B.run].pts[kB]]
  const full = Math.min(dtAt(dt, f, pA), dtAt(dt, f, pB))
  const options: { pts: Vec[]; apex: Vec | null; off: number; keep: [number, number] }[] = []
  const apex = lineMeet(A, B)
  if (apex && dist(apex, pA) + dist(apex, pB) <= 4 * W) {
    const pts = [...lineBridge(pA, apex), apex, ...lineBridge(apex, pB)]
    options.push({ pts, apex, off: misfit(pts, full, dt, f), keep: [kA, kB] })
    if (!curved) {
      const off = standOff(apex, A.dir, B.dir, full, dt, f)
      const L = filletReach(A.dir, B.dir, off)
      const [cA, cB] = [backTo(A, kA, runs[A.run].pts, apex, L, W), backTo(B, kB, runs[B.run].pts, apex, L, W)]
      const arc = filletBridge(runs[A.run].pts[cA], A.dir, runs[B.run].pts[cB], B.dir, apex, off)
      options.push({ pts: arc, apex: null, off: misfit(arc, full, dt, f), keep: [cA, cB] })
    }
  }
  if (curved) {
    const pts = hermiteBridge(pA, A.tan, pB, { x: -B.tan.x, y: -B.tan.y }, 1)
    options.push({ pts, apex: null, off: misfit(pts, full, dt, f), keep: [kA, kB] })
  }
  options.sort((p, q) => p.off - q.off)
  if (options.length === 0 || options[0].off > BEND_DT_TOL * full + 0.5) return null
  ;[A.keep, B.keep] = options[0].keep
  return { i, j, pts: options[0].pts, apex: options[0].apex }
}

/**
 * The apex of a corner whose tip spur was dropped, when the ink bears it out: no further past the
 * spur's end than a stroke is wide, and a stroke's half-width deep all the way there but the last
 * half-width (a tip past the miter limit is cut off square at the apex). Cuts both arms back to
 * their own lines. Null leaves the corner to the fit's rebuild.
 */
function tipCorner(
  ends: End[],
  runs: StrokeRun[],
  tip: End,
  W: number,
  dt: Float32Array,
  f: CoverageField,
): Vec | null {
  const [A, B] = ends
  if (!A.ok || !B.ok || A.dir !== A.tan || B.dir !== B.tan) return null
  const apex = lineMeet(A, B)
  const own = Math.min(widthOfRun(runs[A.run], W), widthOfRun(runs[B.run], W))
  if (!apex) return null
  const pts = runs[tip.run].pts
  const [from, to] = tip.side === 'a' ? [pts[0], pts[pts.length - 1]] : [pts[pts.length - 1], pts[0]]
  const len = dist(from, apex)
  if (
    len < own / 2 ||
    len > dist(from, to) + own ||
    (apex.x - from.x) * (to.x - from.x) + (apex.y - from.y) * (to.y - from.y) <= 0
  )
    return null
  for (const q of lineBridge(from, apex)) if (dist(q, apex) > own / 2 && dtAt(dt, f, q) < 0.9 * (own / 2)) return null
  A.keep = ontoLine(A, runs[A.run].pts, W)
  B.keep = ontoLine(B, runs[B.run].pts, W)
  return apex
}

/**
 * How far inside the two lines' apex the ink is `full` deep: the stand-off of the rounded corner.
 * That is the depth missing at the apex, unless the radius is so large that the apex is out of the
 * ink, where the depth is 0 however far out: then the depth still missing at the guess is added.
 */
function standOff(apex: Vec, dA: Vec, dB: Vec, full: number, dt: Float32Array, f: CoverageField): number {
  const l = Math.hypot(dA.x + dB.x, dA.y + dB.y) || 1
  const u = { x: -(dA.x + dB.x) / l, y: -(dA.y + dB.y) / l }
  let off = Math.max(0, full - dtAt(dt, f, apex))
  if (off < full - 2) return off
  for (let k = 0; k < 3; k++) off += Math.max(0, full - dtAt(dt, f, { x: apex.x + u.x * off, y: apex.y + u.y * off }))
  return off
}

/** How far down each arm a round corner that stands `off` inside the apex begins. */
function filletReach(dA: Vec, dB: Vec, off: number): number {
  const half = Math.acos(Math.max(-1, Math.min(1, -(dA.x * dB.x + dA.y * dB.y)))) / 2
  return (off / (1 / Math.cos(half) - 1)) * Math.tan(half)
}

/**
 * The arm cut back until it is `L` from the apex. A gentle arc leaves its line so slowly that the
 * arm still reads on it well inside the corner, and cut there the corner's radius comes out small.
 */
function backTo(e: End, k: number, pts: Vec[], apex: Vec, L: number, W: number): number {
  const step = e.side === 'a' ? 1 : -1
  let arc = 0
  let i = k
  while (dist(pts[i], apex) < L && pts[i + 2 * step] && arc < W) {
    arc += dist(pts[i + step], pts[i])
    i += step
  }
  return i
}

/**
 * The bend between two arms cut back at `p` (heading `dA` into the node) and `q` (heading `dB`):
 * straight on along both lines, rounded where they meet by the arc that stands `off` px
 * inside their apex. The raster gives `off`: on the apex of a sharp corner the ink is a full
 * half-width deep, on that of a rounded one shallower by just the stand-off.
 */
function filletBridge(p: Vec, dA: Vec, q: Vec, dB: Vec, apex: Vec, off: number): Vec[] {
  const half = Math.acos(Math.max(-1, Math.min(1, -(dA.x * dB.x + dA.y * dB.y)))) / 2
  const room = Math.min(dist(p, apex), dist(q, apex))
  const R = Math.min(off / (1 / Math.cos(half) - 1), room / Math.tan(half))
  const L = R * Math.tan(half)
  const t1 = { x: apex.x - dA.x * L, y: apex.y - dA.y * L }
  const t2 = { x: apex.x - dB.x * L, y: apex.y - dB.y * L }
  if (L < 1) return [...lineBridge(p, apex), apex, ...lineBridge(apex, q)]
  const s = dA.x * -dB.y - dA.y * -dB.x > 0 ? 1 : -1
  const c = { cx: t1.x - s * dA.y * R, cy: t1.y + s * dA.x * R, r: R }
  return [...lineBridge(p, t1), t1, ...arcBridge(c, t1, t2, 1), t2, ...lineBridge(t2, q)]
}

/** The first point of a straight arm, from its trim point on, that lies on the arm's own line. */
function ontoLine(e: End, pts: Vec[], W: number): number {
  const step = e.side === 'a' ? 1 : -1
  const tol = Math.max(0.35, 0.01 * W)
  let k = e.keep
  let arc = 0
  while (lineDist(pts[k], e.at, e.dir) > tol && pts[k + 2 * step] && arc < W) {
    arc += dist(pts[k + step], pts[k])
    k += step
  }
  return lineDist(pts[k], e.at, e.dir) <= tol ? k : e.keep
}

/**
 * The points that join two arms as ONE stroke, when the ink bears it out: along a stroke's own
 * centre the ink is one half-width deep on the side a third stroke is not on. Two arms in line are
 * joined along their tangents, two corner arcs by the side between them (`sideBridge`), whichever
 * the ink agrees with better. Null where it agrees with neither.
 */
function throughBridge(
  A: End,
  B: End,
  runs: StrokeRun[],
  cosThrough: number,
  dt: Float32Array,
  f: CoverageField,
): Vec[] | null {
  const [pA, pB] = [runs[A.run].pts[A.keep], runs[B.run].pts[B.keep]]
  const full = Math.min(dtAt(dt, f, pA), dtAt(dt, f, pB))
  let best: Vec[] | null = null
  let off = BEND_DT_TOL * full + 0.5
  for (const pts of [
    -(A.dir.x * B.dir.x + A.dir.y * B.dir.y) >= cosThrough
      ? hermiteBridge(pA, A.tan, pB, { x: -B.tan.x, y: -B.tan.y }, 1)
      : null,
    sideBridge(pA, A, pB, B),
  ]) {
    const m = pts ? misfit(pts, full, dt, f) : Infinity
    if (m > off) continue
    off = m
    best = pts
  }
  return best
}

/** How far the ink's depth along `pts` strays from `full`, at most. */
function misfit(pts: Vec[], full: number, dt: Float32Array, f: CoverageField): number {
  return pts.reduce((m, p) => Math.max(m, Math.abs(dtAt(dt, f, p) - full)), 0)
}

/**
 * The short side between two corner arcs, cut back at `p` and `q`: round each arm's own circle to
 * the line that touches both, and along it. Null where an arm is no arc, the two bend
 * opposite ways, or the line touches a circle behind its arm.
 */
function sideBridge(p: Vec, A: End, q: Vec, B: End): Vec[] | null {
  const [a, b] = [A.arc?.circle, B.arc?.circle]
  if (!a || !b || !A.arc || !B.arc) return null
  // Walked from p to q: the heading at each cut, and the side each circle's centre lies on.
  const hp = A.arc.here ?? A.arc.dir
  const back = B.arc.here ?? B.arc.dir
  const hq = { x: -back.x, y: -back.y }
  const sideOf = (c: Circle, at: Vec, h: Vec): number => Math.sign(h.x * (c.cy - at.y) - h.y * (c.cx - at.x))
  const s = sideOf(a, p, hp)
  const d = Math.hypot(b.cx - a.cx, b.cy - a.cy)
  if (s === 0 || s !== sideOf(b, q, hq) || d < 1 || Math.abs(a.r - b.r) >= d) return null
  const h = Math.atan2(b.cy - a.cy, b.cx - a.cx) - s * Math.asin((a.r - b.r) / d)
  const u = { x: Math.cos(h), y: Math.sin(h) }
  const touch = (c: Circle): Vec => ({ x: c.cx + s * u.y * c.r, y: c.cy - s * u.x * c.r })
  const [t1, t2] = [touch(a), touch(b)]
  const ahead = (from: Vec, to: Vec, dir: Vec): boolean => (to.x - from.x) * dir.x + (to.y - from.y) * dir.y >= 0
  if (!ahead(p, t1, hp) || !ahead(t2, q, hq) || u.x * hp.x + u.y * hp.y <= 0 || u.x * hq.x + u.y * hq.y <= 0)
    return null
  return [...arcBridge(a, p, t1, 1), t1, ...lineBridge(t1, t2), t2, ...arcBridge(b, t2, q, 1)]
}

/** Every point near the ring a hole's edge implies: within the ring pairing's tolerance
 *  and a quarter width more, since a link is read through its junctions' zones. */
function onRing(pts: Vec[], h: Hole, W: number): boolean {
  if (pts.length === 0) return false
  const r = h.r + W / 2
  const tol = Math.max(1.5, RING_ARM_TOL_W * W) + 0.25 * W
  return pts.every((p) => Math.abs(Math.hypot(p.x - h.cx, p.y - h.cy) - r) <= tol)
}

/** A run with readable widths along at least half a width of its points, their median
 *  at least 0.75 of the given arms' — a stroke, however short. */
function readsAsStroke(run: StrokeRun, armWidths: number[]): boolean {
  const ws = Array.from(run.w).filter((w) => Number.isFinite(w) && w > 0)
  const wArm = Math.min(...armWidths)
  if (ws.length < Math.max(3, 0.5 * wArm)) return false
  ws.sort((a, b) => a - b)
  return ws[ws.length >> 1] >= 0.75 * wArm
}

/** How much of a half-width a stroke's free end still has around it. */
export const END_INK_R = 0.85

/**
 * The run's far end lies half a width or more from the node and the ink around it is still a full
 * stroke wide: a short stroke's own round end. A tip spur has run into the point of a
 * corner by then, where the ink closes in on it, or, where the corner is round, to the apex
 * the two arms make. At an acute corner that apex is misread by up to a width, so a run on the
 * arms' bisector must also show the stroke's own width along it.
 */
function endsInInk(
  run: StrokeRun,
  side: 'a' | 'b',
  node: Vec,
  A: End,
  B: End,
  W: number,
  dt: Float32Array,
  width: number,
): boolean {
  const p = side === 'a' ? run.pts[run.pts.length - 1] : run.pts[0]
  const d = dt[Math.floor(p.y) * width + Math.floor(p.x)]
  const len = dist(p, node)
  if (len < W / 2 || dist(p, meetLines([A, B], node)) < W / 2 || d - 0.5 < END_INK_R * (W / 2)) return false
  if (readsAsStroke(run, [W])) return true
  const bx = A.dir.x + B.dir.x
  const by = A.dir.y + B.dir.y
  const along = Math.abs((p.x - node.x) * bx + (p.y - node.y) * by) / (len * (Math.hypot(bx, by) || 1))
  return along < Math.cos((TIP_SPUR_DEG * Math.PI) / 180)
}

/** The one width of a stretch; 0 when it grows all along, as the point of a wedge does. */
function steadyWidth(widths: number[]): number {
  const ws = widths.slice().sort((a, b) => a - b)
  const mid = ws[ws.length >> 1]
  const spread = ws[Math.floor(0.8 * ws.length)] - ws[Math.floor(0.2 * ws.length)]
  return spread <= Math.max(1, WIDTH_STEADY * mid) ? mid : 0
}

const isStep = (a: number, b: number): boolean => Math.abs(a - b) > Math.max(WIDTH_STEP_PX, WIDTH_STEP * Math.max(a, b))

/** Where along a line its width steps from one to another: a staff line that turns into a bar line
 *  has no junction at the corner. Two stretches as long as it takes to tell, one width each. Round a
 *  corner the reading climbs from the one to the other, so up to half the wider width on either side
 *  of the step has no say. */
function widthSteps(ws: number[], W: number, closed: boolean): number[] {
  const at = ws.map((_, i) => i).filter((i) => Number.isFinite(ws[i]) && ws[i] > 0)
  const n = at.length
  const m = Math.max(8, Math.ceil(STEP_RUN_W * W))
  const cuts: number[] = []
  if (n < 2 * m) return cuts
  const w = (i: number): number => ws[at[((i % n) + n) % n]]
  const inside = (k: number, z: number): boolean => closed || (k - z - m >= 0 && k + z + m <= n)
  const step = (k: number, z: number): number => {
    if (!inside(k, z) || !isStep(w(k - z - 1 - (m >> 1)), w(k + z + (m >> 1)))) return 0
    const [a, b] = [k - z - m, k + z].map((from) => steadyWidth(Array.from({ length: m }, (_, i) => w(from + i))))
    return a && b && isStep(a, b) && z <= Math.ceil(Math.max(a, b) / 2) ? Math.abs(a - b) : 0
  }
  const gap = (k: number): number => {
    const near = step(k, 0)
    if (near) return near
    for (const r of [4, 2]) {
      const z = Math.ceil(Math.max(w(k - m), w(k + m - 1)) / r)
      const wide = step(k, z)
      if (wide) return wide
    }
    return 0
  }
  for (let k = closed ? 0 : m; k <= (closed ? n - 1 : n - m); k++) {
    if (gap(k) === 0) continue
    // The windows see the step for a while: the middle of that while.
    let to = k
    while (to + 1 <= (closed ? n - 1 : n - m) && gap(to + 1) > 0) to++
    const mid = (k + to + 1) >> 1
    const [a, b] = [at[(mid - 1 + n) % n], at[mid % n]]
    cuts.push(a < b ? (a + b) >> 1 : b)
    k = to + 1
  }
  return cuts
}

/** Median readable width of a run, or `W`. */
function widthOfRun(run: StrokeRun, W: number): number {
  const ws = Array.from(run.w)
    .filter((w) => Number.isFinite(w) && w > 0)
    .sort((a, b) => a - b)
  return ws.length ? ws[ws.length >> 1] : W
}

/**
 * Groups of two or more junctions joined by LINKS — runs between two different nodes that
 * never leave the junctions' own zones, or are no longer than three of their own widths
 * (a shallow crossing's split) — and not an arc of a ring.
 */
function junctionClusters(
  g: SkeletonGraph,
  runs: StrokeRun[],
  endsAt: Map<number, End[]>,
  W: number,
  holes: Hole[],
): { nodes: number[]; links: Set<number> }[] {
  const zone = (id: number): number => Math.max(g.nodes[id].r + 1, 0.6 * W)
  const parent = new Map<number, number>()
  const find = (i: number): number => {
    let r = i
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  for (const id of endsAt.keys()) parent.set(id, id)
  const linkRuns: number[] = []
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]
    if (run.closed || run.a < 0 || run.b < 0 || run.a === run.b) continue
    if (run.blobAtA || run.blobAtB || !parent.has(run.a) || !parent.has(run.b)) continue
    let len = 0
    for (let k = 1; k < run.pts.length; k++) len += dist(run.pts[k], run.pts[k - 1])
    // Inside both zones — or within three of its OWN widths: a crossing at a shallow
    // angle splits into junctions w / sin θ apart (84 px for 32 px strokes at 36°), and
    // the zones are sized by the picture's width, which on mixed widths is another's.
    if (len > Math.max(zone(run.a) + zone(run.b) + 0.5 * W, CLUSTER_LINK_W * widthOfRun(run, W))) continue
    // An arc of a ring around a round hole is the ring, however short (holes.ts).
    if (holes.some((h) => onRing(run.pts, h, W))) continue
    linkRuns.push(r)
    parent.set(find(run.a), find(run.b))
  }
  const groups = new Map<number, { nodes: number[]; links: Set<number> }>()
  for (const id of endsAt.keys()) {
    const root = find(id)
    const gr = groups.get(root) ?? { nodes: [], links: new Set<number>() }
    gr.nodes.push(id)
    groups.set(root, gr)
  }
  for (const r of linkRuns) groups.get(find(runs[r].a))!.links.add(r)
  return [...groups.values()].filter((gr) => gr.nodes.length >= 2)
}

/** The connected parts of a set of nodes under the given links. */
function splitCluster(
  nodes: number[],
  links: Set<number>,
  runs: StrokeRun[],
): { nodes: number[]; links: Set<number> }[] {
  const parent = new Map<number, number>(nodes.map((id) => [id, id]))
  const find = (i: number): number => {
    let r = i
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  for (const r of links) parent.set(find(runs[r].a), find(runs[r].b))
  const parts = new Map<number, { nodes: number[]; links: Set<number> }>()
  for (const id of nodes) {
    const root = find(id)
    const part = parts.get(root) ?? { nodes: [], links: new Set<number>() }
    part.nodes.push(id)
    parts.set(root, part)
  }
  for (const r of links) parts.get(find(runs[r].a))!.links.add(r)
  return [...parts.values()]
}

/**
 * Pair a cluster's outer arms into lines through it: a pair turns no more than the
 * through bar AND lies on one line — each arm's point within half its width (plus a
 * tenth of the way across) of the other's line, and each ahead of the other, as the
 * pairing across a fill reads it. Ranked by that line fit. Null unless at least two lines
 * go through and at most one arm is left to end inside.
 */
function clusterPairs(
  outer: End[],
  runs: StrokeRun[],
  W: number,
  cosThrough: number,
): { pairs: [number, number][]; unpaired: number[] } | null {
  if (outer.length < 4) return null
  const lateral = (p: Vec, at: Vec, dir: Vec): number => Math.abs((p.x - at.x) * dir.y - (p.y - at.y) * dir.x)
  const cands: { i: number; j: number; off: number }[] = []
  for (let i = 0; i < outer.length; i++) {
    const A = outer[i]
    if (!A.ok) continue
    for (let j = i + 1; j < outer.length; j++) {
      const B = outer[j]
      if (!B.ok || A.run === B.run) continue
      const cos = -(A.dir.x * B.dir.x + A.dir.y * B.dir.y)
      if (cos < cosThrough) continue
      const ab = { x: B.at.x - A.at.x, y: B.at.y - A.at.y }
      if (ab.x * A.dir.x + ab.y * A.dir.y <= 0 || -(ab.x * B.dir.x + ab.y * B.dir.y) <= 0) continue
      const tol =
        Math.max(1.5, 0.25 * (widthOfRun(runs[A.run], W) + widthOfRun(runs[B.run], W))) + 0.1 * Math.hypot(ab.x, ab.y)
      const off = Math.max(lateral(B.at, A.at, A.dir), lateral(A.at, B.at, B.dir)) / tol
      if (off > 1) continue
      cands.push({ i, j, off })
    }
  }
  // Best on ONE line first: two parallel strokes a gap apart are equally straight with
  // their own continuation and with the other's, and only the line tells them apart.
  cands.sort((p, q) => p.off - q.off)
  const used = new Set<number>()
  const pairs: [number, number][] = []
  for (const c of cands) {
    if (used.has(c.i) || used.has(c.j)) continue
    used.add(c.i)
    used.add(c.j)
    pairs.push([c.i, c.j])
  }
  const unpaired = outer.map((_, i) => i).filter((i) => !used.has(i))
  if (pairs.length < 2 || unpaired.length > 1) return null
  return { pairs, unpaired }
}

export interface AssembleResult {
  paths: StrokePath[]
  junctions: number
  /** Micro-stubs dropped as texture; their ink goes to the fills (stubInk.ts). */
  stubs: DroppedStub[]
}

/** One junction's record (bench/centerlineDiag.ts prints these). */
export interface JunctionDiag {
  /** Skeleton centroid, and where the arms' lines meet. */
  at: Vec
  meet: Vec
  welded: boolean
  arms: { run: number; side: 'a' | 'b'; dir: Vec; at: Vec; ok: boolean; len: number }[]
  /** Indices into `arms` paired as continuations, and the corner pair if any. */
  through: [number, number][]
  corner: [number, number] | null
  /** Runs dropped as a corner's tip spur. */
  dropped: number[]
}

export function assembleStrokes(
  g: SkeletonGraph,
  strokes: StrokeRun[],
  W: number,
  f: CoverageField,
  blobMask: Uint8Array | null,
  dt: Float32Array,
  holes: Hole[],
  opts: PlanarFitOptions,
  fidelity: number,
  onCorner?: FitContext['onCorner'],
  onJunction?: (r: JunctionDiag) => void,
): AssembleResult {
  const runs = strokes.slice() // a run is read again where the ink refuses its pairing (`secondLook`)
  const cosThrough = Math.cos((THROUGH_DEG * Math.PI) / 180)
  const cosTip = Math.cos((TIP_SPUR_DEG * Math.PI) / 180)
  // Two arms are a corner when the stroke turns by at least the fitter's sharp bar
  // between them: the angle between the arms' INTO-node directions is then at most
  // 180° − cornerTurnDeg, so their dot product is at least cos of that.
  const cosCorner = Math.cos(((180 - opts.cornerTurnDeg) * Math.PI) / 180)
  // Every run end at a node.
  const endsAt = new Map<number, End[]>()
  const endOf = new Map<string, End>()
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]
    if (run.closed) continue
    for (const side of ['a', 'b'] as const) {
      const nodeId = side === 'a' ? run.a : run.b
      if (nodeId < 0 || !g.nodes[nodeId].alive) continue
      const e = readArm(g, runs, r, side, W)
      endOf.set(`${r}${side}`, e)
      const list = endsAt.get(nodeId) ?? []
      list.push(e)
      endsAt.set(nodeId, list)
    }
  }

  // Pair arms per node; place the junction.
  const partner = new Map<string, string>()
  const junctionAt = new Map<number, Vec>()
  const clustered = new Set<number>()
  /** Run ends paired as two arcs of one circle, and that circle. */
  const ringOf = new Map<string, Circle>()
  /** Run ends paired THROUGH a junction where other arms end: re-joined by a bridge along
   *  the two arms' own tangents, not by the skeleton between them. */
  const bridged = new Set<string>()
  /** Run ends paired as one stroke that BENDS at the node: the points between their cuts. */
  const bends = new Map<string, Vec[]>()
  /** …and the bends that are corners, however shallow. */
  const sharp: Vec[] = []
  /** Junctions two arcs run through by the side between them: no corner, however tight. */
  const smooth: Vec[] = []
  /** Run ends paired as a CORNER (not a through continuation). */
  const cornerJoin = new Set<string>()
  /** Run ends paired across a fill, bridged by a straight chord under it. */
  const acrossFill = new Set<string>()
  const dead = new Set<number>()
  const stubs: DroppedStub[] = []
  let junctions = 0

  // Micro-stubs (§39.8). Faint texture touching a stroke — the dimples of a golf ball
  // drawn against its outline — thins into a branch off the stroke that pruning keeps
  // (it reaches past the junction's radius), and the profile reads its partial coverage
  // as a stroke a quarter as wide: a 6 px path at 2.66 beside 8.5 px strokes. Measured
  // on the field report's sheets those run 0.22–0.31 of the width of the strokes they
  // hang off and 1.8–2.4 of those widths long; the thinner strokes an icon really draws
  // read 0.53–0.6 and run many widths, a dash or a dot touches nothing, and "shorter than
  // the neighbour's width" (the first guess) catches none of the stubs. Dropped before
  // any pairing, so the stroke they hung off pairs through as if they were never there.
  for (const [, ends] of endsAt) {
    if (ends.length < 2) continue
    for (const S of ends) {
      if (!S.freeOther) continue
      const others = ends.filter((e) => e !== S && e.run !== S.run).map((e) => widthOfRun(runs[e.run], W))
      if (others.length === 0) continue
      others.sort((a, b) => a - b)
      const wN = others[others.length >> 1]
      if (widthOfRun(runs[S.run], W) > STUB_WIDTH_K * wN || S.len > STUB_LEN_K * wN) continue
      dead.add(S.run)
      // Not a stroke — but its ink is still in the picture, and goes to the fills (stubInk.ts).
      stubs.push({ pts: runs[S.run].pts, neighbourWidth: wN })
    }
  }
  for (const [id, ends] of endsAt)
    endsAt.set(
      id,
      ends.filter((e) => !dead.has(e.run)),
    )

  // Junction CLUSTERS first: several junctions joined by runs too short to leave their
  // zones (a stroke crossing two others a gap apart — a putter's double-line shaft — or
  // a split crossing beside a third arm). Read node by node, those links are taken for
  // arms and the strokes swap lines through them; read as ONE junction, only its outer
  // arms count, and lines through it pair by direction AND by lying on one line, so
  // two parallel strokes a gap apart cannot swap (`clusterPairs`). Accepted only where
  // the bridges of the pairs cover every link — the junction then loses no ink — else
  // its nodes pair one by one as before. A ring's arcs between the strokes ending on it
  // are never links (`onRing`): straight strokes ending on a small ring pass within half
  // a width of its quarter arcs, and would take the ring for their own crossing.
  const queue = junctionClusters(g, runs, endsAt, W, holes)
  // A cluster that does not read as lines through it is split — each of its links
  // dropped in turn, each part tried again: a shallow crossing's two junctions may sit
  // one link from an unrelated one (a club head's foot below the crossing). Clusters are
  // a handful of nodes, so the splits are few.
  const tried = new Set<string>()
  // Bounded: a pathological skeleton (a QR block's lattice of junctions) has as many
  // connected node subsets as it likes; clusters are only ever worth a few nodes.
  let budget = CLUSTER_TRIES
  const reject = (cl: { nodes: number[]; links: Set<number> }): void => {
    if (cl.nodes.length > CLUSTER_MAX_NODES) return
    for (const drop of cl.links) {
      const links = new Set([...cl.links].filter((r) => r !== drop))
      for (const part of splitCluster(cl.nodes, links, runs)) {
        if (part.nodes.length < 2) continue
        const key = part.nodes
          .slice()
          .sort((a, b) => a - b)
          .join(',')
        if (tried.has(key)) continue
        tried.add(key)
        queue.push(part)
      }
    }
  }
  for (const cl of queue)
    tried.add(
      cl.nodes
        .slice()
        .sort((a, b) => a - b)
        .join(','),
    )
  while (queue.length && budget-- > 0) {
    const cl = queue.shift()!
    if (cl.nodes.length > CLUSTER_MAX_NODES) {
      reject(cl)
      continue
    }
    if (cl.nodes.some((id) => clustered.has(id))) continue
    const outer: End[] = []
    for (const id of cl.nodes) for (const e of endsAt.get(id)!) if (!cl.links.has(e.run)) outer.push(e)
    const res = clusterPairs(outer, runs, W, cosThrough)
    if (!res) {
      reject(cl)
      continue
    }
    // Each outer arm is cut back out of EVERY junction zone in the cluster, not only its
    // own: a neighbouring junction bends its last points as much as its own does.
    const zones = cl.nodes.map((id) => ({ at: nodePos(g, id), r: Math.max(g.nodes[id].r + 1, 0.6 * W) }))
    const cutKeep = new Map<End, number>()
    for (const e of outer) {
      const pts = runs[e.run].pts
      const n = pts.length
      let k = e.keep
      const step = e.side === 'a' ? 1 : -1
      while (k + step >= 0 && k + step < n && zones.some((z) => dist(pts[k], z.at) < z.r)) k += step
      cutKeep.set(e, k)
    }
    // Coverage: every point of every link within reach of some pair's bridge.
    const bridges: Vec[] = []
    for (const [i, j] of res.pairs) {
      const A = outer[i]
      const B = outer[j]
      const pA = runs[A.run].pts[cutKeep.get(A)!]
      const pB = runs[B.run].pts[cutKeep.get(B)!]
      bridges.push(pA, ...hermiteBridge(pA, A.dir, pB, { x: -B.dir.x, y: -B.dir.y }, 1), pB)
    }
    let covered = true
    for (const r of cl.links) {
      // A bridge that replaces a link runs along it, within half the link's width.
      const reach = Math.max(1.5, CLUSTER_COVER_W * widthOfRun(runs[r], W))
      for (const p of runs[r].pts)
        if (!bridges.some((q) => dist(p, q) <= reach)) {
          covered = false
          break
        }
      if (!covered) break
    }
    if (!covered) {
      reject(cl)
      continue
    }
    for (const [e, k] of cutKeep) e.keep = k
    for (const r of cl.links) dead.add(r)
    for (const [i, j] of res.pairs) {
      const ka = `${outer[i].run}${outer[i].side}`
      const kb = `${outer[j].run}${outer[j].side}`
      partner.set(ka, kb)
      partner.set(kb, ka)
      bridged.add(ka)
      bridged.add(kb)
    }
    // A stroke ending in the cluster ends where its line meets the nearest pair's chord.
    for (const id of cl.nodes) {
      clustered.add(id)
      junctionAt.set(id, nodePos(g, id))
    }
    for (const u of res.unpaired) {
      const e = outer[u]
      let best: Vec | null = null
      let bd = Infinity
      for (const [i, j] of res.pairs) {
        const pA = runs[outer[i].run].pts[outer[i].keep]
        const pB = runs[outer[j].run].pts[outer[j].keep]
        const l = dist(pA, pB)
        if (l < 1e-6) continue
        const m = meetLines(
          [
            { at: e.at, dir: e.dir },
            { at: pA, dir: { x: (pB.x - pA.x) / l, y: (pB.y - pA.y) / l } },
          ],
          e.at,
        )
        const d = dist(m, nodePos(g, e.node))
        if (d < bd) {
          bd = d
          best = m
        }
      }
      if (best && bd <= Math.max(2, 1.5 * g.nodes[e.node].r + 1)) junctionAt.set(e.node, best)
    }
    junctions++
    onJunction?.({
      at: nodePos(g, cl.nodes[0]),
      meet: nodePos(g, cl.nodes[0]),
      welded: true,
      arms: outer.map((e) => ({ run: e.run, side: e.side, dir: e.dir, at: e.at, ok: e.ok, len: e.len })),
      through: res.pairs,
      corner: null,
      dropped: [...cl.links],
    })
  }

  /**
   * The pair the ink accepts at a junction where it refused `not`, on arms read right up to the
   * nodes (`refineChain`'s `close`): the arcs start inside the stretch the first reading leaves
   * alone. The straightest one; null, and nothing touched, when there is none.
   */
  const secondLook = (nodeId: number, ends: End[], not: { i: number; j: number }): Bend | null => {
    const before = ends.map((e) => runs[e.run])
    for (const r of new Set(ends.map((e) => e.run))) {
      const run = runs[r]
      if (run.pts !== run.source.pts) continue // cut back at a fill
      const line = refineChain(g, run.source.chain, f, dt, (id) => g.nodes[id].r, true)
      runs[r] = { ...run, pts: line.pts, w: line.w, source: line }
    }
    const read = ends.map((e) => onItsArc(readArm(g, runs, e.run, e.side, W)))
    let bend: Bend | null = null
    let top = -1
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) {
        const [A, B] = [read[i], read[j]]
        const cos = -(A.dir.x * B.dir.x + A.dir.y * B.dir.y)
        if ((i === not.i && j === not.j) || !A.ok || !B.ok || cos <= top) continue
        const pts = throughBridge(A, B, runs, cosThrough, dt, f)
        if (!pts) continue
        top = cos
        bend = { i, j, pts, apex: null }
      }
    if (bend) read.forEach((e, i) => Object.assign(ends[i], e))
    else ends.forEach((e, i) => (runs[e.run] = before[i]))
    return bend
  }

  for (const [nodeId, endsAll] of endsAt) {
    if (clustered.has(nodeId)) continue
    junctions++
    const node = g.nodes[nodeId]
    const centroid = nodePos(g, nodeId)
    let ends = endsAll
    let tip: End | null = null
    // Tip spur: three arms, one a free-ending run lying along the bisector of the
    // other two (outward, toward a miter tip; or inward, toward the concave corner —
    // the medial axis has a branch to every reflex vertex), no longer than the way
    // to that corner.
    if (ends.length === 3) {
      for (let si = 0; si < 3; si++) {
        const S = ends[si]
        if (!S.freeOther) continue
        const [A, B] = ends.filter((_, i) => i !== si)
        if (!A.ok || !B.ok) continue
        if (endsInInk(runs[S.run], S.side, centroid, A, B, W, dt, f.width)) continue
        // Two arcs of one circle are no corner, so the third arm is no corner's tip.
        if (ringPair(A, B, centroid, W, holes)) continue
        // Only a CORNER has a tip: the two arms must turn by at least the sharp bar
        // (an arc's two halves meeting at its top read as a 150° pair, and the nub on
        // an umbrella is a real stroke, not that pair's spur).
        const cosI = A.dir.x * B.dir.x + A.dir.y * B.dir.y
        if (cosI < cosCorner) continue
        // Shorter than a stroke is wide: thinning's branch toward the join, whatever
        // direction its two pixels happen to read (a run that short is unreadable) —
        // unless it READS as a stroke, its own width measured along it as wide as the
        // corner's arms: where an arrowhead's arms meet its stem at one tip, an arm two
        // widths long sits under this bar and was dropped as the tip of the corner the
        // other arm and the stem make (§39.8).
        const stub =
          S.len <= 2 * node.r + 2 &&
          !readsAsStroke(
            runs[S.run],
            [A, B].map((e) => widthOfRun(runs[e.run], W)),
          )
        if (!stub) {
          if (!S.ok) continue
          const bx = A.dir.x + B.dir.x
          const by = A.dir.y + B.dir.y
          const bl = Math.hypot(bx, by)
          if (bl < 1e-6) continue
          if (Math.abs((S.dir.x * bx + S.dir.y * by) / bl) < cosTip) continue
          const apex = meetLines([A, B], centroid)
          const half = Math.max(0.05, Math.acos(Math.max(-1, Math.min(1, cosI))) / 2)
          const bound = node.r / Math.sin(half) + dist(apex, centroid) + 2 * node.r + 2
          if (S.len > bound) continue
        }
        dead.add(S.run)
        ends = [A, B]
        tip = S
        break
      }
    }
    // Through pairs by rank — a ring's two ends may pair with each other (that is how a
    // stroked circle with a stem stays one circle).
    // An arm too short to read (`ok` false — a two-pixel stub) has a guessed direction and
    // never pairs: it ends at the meet on its own. Paired, a stub at a zigzag's tip took
    // one arm as its continuation and left the other to end there, splitting the stroke.
    // Two arcs of one ring rank above any tangent (2 less their misfit, a share of the
    // tolerance), so they take their pair before any straight continuation is weighed.
    const cands: { i: number; j: number; cos: number; ring?: Circle }[] = []
    for (let i = 0; i < ends.length; i++) {
      if (!ends[i].ok) continue
      for (let j = i + 1; j < ends.length; j++) {
        if (!ends[j].ok) continue
        const ring = ringPair(ends[i], ends[j], centroid, W, holes)
        if (ring) {
          cands.push({ i, j, cos: 2 - ring.fit, ring })
          continue
        }
        const cos = -(ends[i].dir.x * ends[j].dir.x + ends[i].dir.y * ends[j].dir.y)
        if (cos >= cosThrough) cands.push({ i, j, cos })
      }
    }
    // Three arms and nothing runs through: before the node is read as three strokes that end
    // there, the curved arms are read again as the tight arc each one starts on. A V
    // meeting a rect just where its rounded corner begins has a side and an arc that are one
    // stroke, and the arc's first reading, blended with the side beyond it, hides that.
    if (cands.length === 0 && ends.length === 3) {
      const read = ends.map(onItsArc)
      for (let i = 0; i < 3; i++)
        for (let j = i + 1; j < 3; j++) {
          const [A, B] = [read[i], read[j]]
          if (!A.ok || !B.ok || (A === ends[i] && B === ends[j])) continue
          const cos = -(A.dir.x * B.dir.x + A.dir.y * B.dir.y)
          if (cos >= cosThrough || runsInto(A, B, W) || runsInto(B, A, W)) cands.push({ i, j, cos })
        }
      if (cands.length > 0) read.forEach((e, i) => Object.assign(ends[i], e))
    }
    // Three arms and a pair in line: the ink has the last word on it. A stroke that ends on the
    // short side of a small rounded rect (a clipboard's clip) meets two corner arcs, and stands as
    // well in line with either one as they do with each other. The way from the stroke into an arc
    // cuts across paper; the side between the two arcs is ink all along. Only a pair the ink refuses
    // is given up, and only for one it accepts.
    let bend: Bend | null = null
    if (cands.length > 0 && ends.length === 3 && !node.welded && !cands.some((c) => c.ring)) {
      const best = cands.reduce((b, c) => (c.cos > b.cos ? c : b))
      if (!throughBridge(ends[best.i], ends[best.j], runs, cosThrough, dt, f)) bend = secondLook(nodeId, ends, best)
    }
    const side = bend !== null
    if (side) cands.length = 0
    // Still nothing: a stroke that bends at the node, and a third that ends on the bend.
    if (!bend && cands.length === 0 && !node.welded) bend = bentPair(ends, runs, W, dt, f)
    if (bend) cands.push({ i: bend.i, j: bend.j, cos: 1 })
    cands.sort((p, q) => q.cos - p.cos)
    const used = new Set<number>()
    const pairUp = (i: number, j: number): void => {
      used.add(i)
      used.add(j)
      partner.set(`${ends[i].run}${ends[i].side}`, `${ends[j].run}${ends[j].side}`)
      partner.set(`${ends[j].run}${ends[j].side}`, `${ends[i].run}${ends[i].side}`)
    }
    const through: [number, number][] = []
    let ring: Circle | null = null
    const inRing = new Set<number>()
    for (const c of cands) {
      if (used.has(c.i) || used.has(c.j)) continue
      pairUp(c.i, c.j)
      through.push([c.i, c.j])
      if (c.ring) {
        ringOf.set(`${ends[c.i].run}${ends[c.i].side}`, c.ring)
        ringOf.set(`${ends[c.j].run}${ends[c.j].side}`, c.ring)
        if (!ring) {
          ring = c.ring
          inRing.add(c.i)
          inRing.add(c.j)
        }
      }
    }
    // A corner: exactly two arms left over (a K's two strokes off one point, a V) —
    // unless the node sits on a fill, where two leftover arms are two strokes that
    // each END in the fill (a stem and a staff line meeting inside a note head), not
    // a corner of one another.
    const left = ends.map((_, i) => i).filter((i) => !used.has(i))
    let cornerPair: [number, number] | null = null
    const onFill =
      blobMask !== null &&
      node.pixels.some(
        (px) => blobMask[px] === 1 || blobMask[Math.floor(centroid.y) * f.width + Math.floor(centroid.x)] === 1,
      )
    // An arrowhead or a Y: three arms left, ONE on the bisector of the other two, which
    // turn by at least the sharp bar. The two are a V and the third ends at its apex —
    // the reading the tip-spur rule above makes before it drops a short bisector arm,
    // here for one long enough to keep (an arrow's stem). Read as three ends, an
    // arrowhead came back as three strokes meeting at a point. A symmetric Y, where
    // every arm qualifies, stays three.
    let corner2 = left.length === 2 ? left : null
    if (left.length === 3) {
      const vs: number[][] = []
      for (let si = 0; si < 3; si++) {
        const S = ends[left[si]]
        const [ia, ib] = left.filter((_, k) => k !== si)
        const A = ends[ia]
        const B = ends[ib]
        if (!S.ok || !A.ok || !B.ok) continue
        if (A.dir.x * B.dir.x + A.dir.y * B.dir.y < cosCorner) continue
        const bx = A.dir.x + B.dir.x
        const by = A.dir.y + B.dir.y
        const bl = Math.hypot(bx, by)
        if (bl < 1e-6 || Math.abs((S.dir.x * bx + S.dir.y * by) / bl) < cosTip) continue
        vs.push([ia, ib])
      }
      if (vs.length === 1) corner2 = vs[0]
    }
    if (corner2 && !onFill) {
      pairUp(corner2[0], corner2[1])
      cornerJoin.add(`${ends[corner2[0]].run}${ends[corner2[0]].side}`)
      cornerJoin.add(`${ends[corner2[1]].run}${ends[corner2[1]].side}`)
      cornerPair = [corner2[0], corner2[1]]
    }
    // A through pair where other arms END (a T's bar, a sail edge passing the top of a
    // wall) is not a symmetric crossing: the medial axis of the bar bends toward the stem
    // across the zone, and kept, that bend is drawn — a notch in a straight edge. Its
    // ends are cut back and joined along their own tangents instead.
    if (left.length > 0 && !node.welded)
      for (const [i, j] of through) {
        if (inRing.has(i)) continue
        bridged.add(`${ends[i].run}${ends[i].side}`)
        bridged.add(`${ends[j].run}${ends[j].side}`)
      }
    // A welded crossing: each through pair is one stroke passing under the others, and
    // its skeleton bends toward theirs as long as their ink is within reach — at a 33° X
    // that is nearly two widths out, far past the node's zone. Cut each arm back to where no
    // other pair's line comes within a width of it, re-read its line there, and join the
    // pair along those lines. Through the meet instead, the bent arms were kept and
    // chorded to the junction point: two strokes kinking toward each other (§39.8).
    if (node.welded && through.length >= 2)
      for (const [i, j] of through) {
        if (inRing.has(i)) continue
        const others = through
          .filter(([a]) => a !== i)
          .flatMap(([a, b]) => [ends[a], ends[b]])
          .filter((e) => e.ok)
        if (others.length === 0) continue
        for (const k of [i, j]) recutWelded(ends[k], others, runs, W)
        bridged.add(`${ends[i].run}${ends[i].side}`)
        bridged.add(`${ends[j].run}${ends[j].side}`)
      }
    // Junction point: the least-squares meet of every arm's own line. On a ring, the
    // ring's tangents (read a zone back round the circle) would drag that meet into the
    // hole: the other arms' meet is placed ON the ring instead, where they end.
    const lines = ends.filter((e, i) => e.ok && !inRing.has(i)).map((e) => ({ at: e.at, dir: e.dir }))
    let J = ring
      ? lines.length >= 2
        ? meetLines(lines, centroid)
        : lines.length === 1
          ? (ringMeet(ring, lines[0], centroid) ?? centroid)
          : centroid
      : lines.length >= 2
        ? meetLines(lines, centroid)
        : centroid
    // A meet far outside the junction's own zone is an ill-conditioned set of near-
    // parallel lines; the centroid is the honest answer then.
    if (dist(J, centroid) > Math.max(2, 1.5 * node.r + 1)) J = centroid
    if (ring) {
      const d = Math.hypot(J.x - ring.cx, J.y - ring.cy) || 1
      J = { x: ring.cx + ((J.x - ring.cx) / d) * ring.r, y: ring.cy + ((J.y - ring.cy) / d) * ring.r }
    }
    // A corner sharper than the zone is long: its spur ran on into the point, and the point is
    // where the arms' own lines meet, as far out as the ink the spur stands in.
    const point = tip && cornerPair && ends.length === 2 ? tipCorner(ends, runs, tip, W, dt, f) : null
    if (point) {
      const [pA, pB] = ends.map((e) => runs[e.run].pts[e.keep])
      bends.set(`${ends[0].run}${ends[0].side}`, [...lineBridge(pA, point), point, ...lineBridge(point, pB)])
      bends.set(`${ends[1].run}${ends[1].side}`, [...lineBridge(pB, point), point, ...lineBridge(point, pA)])
      sharp.push(point)
      J = point
    }
    if (bend) {
      for (const [k, pts] of [
        [bend.i, bend.pts],
        [bend.j, bend.pts.slice().reverse()],
      ] as [number, Vec[]][])
        bends.set(`${ends[k].run}${ends[k].side}`, pts)
      if (bend.apex) sharp.push(bend.apex)
      // The third stroke ends on the bend, where its own line crosses it.
      const S = ends[3 - bend.i - bend.j]
      // …or nearest the node, where that stroke is an arc and its line there a guess (a clipboard's
      // board turns its own corner half a width before it).
      const byNode = side && S.arc !== null
      const off = (p: Vec): number => (byNode ? dist(p, centroid) : lineDist(p, S.at, S.dir))
      J = bend.pts.reduce((b, p) => (off(p) < off(b) ? p : b), bend.pts[0] ?? J)
      if (side) smooth.push(J)
    }
    junctionAt.set(nodeId, J)
    onJunction?.({
      at: centroid,
      meet: J,
      welded: node.welded === true,
      arms: ends.map((e) => ({ run: e.run, side: e.side, dir: e.dir, at: e.at, ok: e.ok, len: e.len })),
      through,
      corner: cornerPair,
      dropped: endsAll.filter((e) => dead.has(e.run)).map((e) => e.run),
    })
  }
  for (const r of dead) {
    partner.delete(`${r}a`)
    partner.delete(`${r}b`)
  }

  // Through a FILL: a stroke that runs into a fill and one that leaves it on the far
  // side, collinear, are one stroke drawn under the fill — a staff line through a note
  // head. Inside the fill the skeleton is the fill's own (a thicket with junctions), so
  // the chain-level bridging in `strokeRuns` cannot see across it; this pairs the cut
  // ends instead, by the same through bar as a junction, plus a lateral bar: the two
  // ends must lie on one line, or a stem coming down into the head at 27° would take
  // the staff line as its continuation (it did, through the junction inside the head,
  // before the head's mask reached its rim).
  if (blobMask) {
    const comp = fillComponents(blobMask, f.width, f.height)
    type FillEnd = { key: string; at: Vec; dir: Vec; comp: number }
    const fillEnds: FillEnd[] = []
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r]
      if (run.closed || dead.has(r) || run.pts.length < 2) continue
      for (const side of ['a', 'b'] as const) {
        const key = `${r}${side}`
        if (partner.has(key)) continue
        const at = side === 'a' ? run.pts[0] : run.pts[run.pts.length - 1]
        // Read over three widths: the last two points before a cut are the skeleton
        // bending into the fill's own axis, and over 2 W that read 8° off on a 2 px
        // staff line — enough to fail the lateral bar below at 14 px.
        const dir = outwardTangent(run.pts, side, Math.max(6, 3 * W))
        if (!dir) continue
        // The fill this end runs into: the first fill pixel along its outward direction
        // within a stroke width (the run was cut at the fill's edge, or ends at a
        // junction just inside it).
        let c = 0
        for (let step = 0; step <= W + 1 && c === 0; step += 0.5) {
          const px = Math.floor(at.x + dir.x * step)
          const py = Math.floor(at.y + dir.y * step)
          if (px < 0 || py < 0 || px >= f.width || py >= f.height) break
          c = comp[py * f.width + px]
        }
        if (c === 0) continue
        fillEnds.push({ key, at, dir, comp: c })
      }
    }
    const lateral = (p: Vec, at: Vec, dir: Vec): number => Math.abs((p.x - at.x) * dir.y - (p.y - at.y) * dir.x)
    // Half a width, plus a tenth of the way across the fill (a 6° read of the end's
    // direction): a stem coming into a head at 27° is 5 px off the staff line's line
    // over 20 px and stays out; the staff line's other half is 0.4 px off and pairs.
    const tolAt = (across: number): number => Math.max(1.5, 0.5 * W) + 0.1 * across
    const cands: { i: number; j: number; cos: number }[] = []
    for (let i = 0; i < fillEnds.length; i++) {
      for (let j = i + 1; j < fillEnds.length; j++) {
        const A = fillEnds[i]
        const B = fillEnds[j]
        if (A.comp !== B.comp) continue
        const cos = -(A.dir.x * B.dir.x + A.dir.y * B.dir.y)
        if (cos < cosThrough) continue
        // Each end must lie AHEAD of the other, across the fill, and on its line.
        const ab = { x: B.at.x - A.at.x, y: B.at.y - A.at.y }
        if (ab.x * A.dir.x + ab.y * A.dir.y <= 0 || -(ab.x * B.dir.x + ab.y * B.dir.y) <= 0) continue
        const tol = tolAt(Math.hypot(ab.x, ab.y))
        if (lateral(B.at, A.at, A.dir) > tol || lateral(A.at, B.at, B.dir) > tol) continue
        cands.push({ i, j, cos })
      }
    }
    cands.sort((p, q) => q.cos - p.cos)
    const usedFill = new Set<number>()
    for (const c of cands) {
      if (usedFill.has(c.i) || usedFill.has(c.j)) continue
      usedFill.add(c.i)
      usedFill.add(c.j)
      partner.set(fillEnds[c.i].key, fillEnds[c.j].key)
      partner.set(fillEnds[c.j].key, fillEnds[c.i].key)
      acrossFill.add(fillEnds[c.i].key)
      acrossFill.add(fillEnds[c.j].key)
    }
  }

  // A run's points as they enter a path. An end that CONTINUES straight through a
  // plain junction keeps every point — along a symmetric crossing the skeleton is the
  // stroke, and on a curve (a ring, the gear) cutting it back and bridging the gap
  // with a chord would kink it. Every other end is cut back to its zone and re-joined
  // at the junction point: an arm that STOPS at a node bends toward the bisector over
  // its last half-width (the medial axis of an acute T), a corner's two arms both do,
  // and at a welded node the skeleton in between runs along the overlap.
  const cutBack = (key: string): boolean => {
    const e = endOf.get(key)
    if (!e) return false
    if (g.nodes[e.node].welded) return true
    if (!partner.has(key)) return true
    // Inside the zone a ring's skeleton bends toward the strokes ending on it, and a
    // bar's toward the stem.
    if (ringOf.has(key) || bridged.has(key)) return true
    return cornerJoin.has(key)
  }
  const trimmed = (r: number): { pts: Vec[]; w: number[] } => {
    const run = runs[r]
    const ea = endOf.get(`${r}a`)
    const eb = endOf.get(`${r}b`)
    let lo = ea && cutBack(`${r}a`) ? ea.keep : 0
    let hi = eb && cutBack(`${r}b`) ? eb.keep : run.pts.length - 1
    if (hi - lo < 1) {
      lo = Math.min(lo, Math.max(0, (run.pts.length >> 1) - 1))
      hi = Math.max(hi, Math.min(run.pts.length - 1, (run.pts.length >> 1) + 1))
    }
    const pts: Vec[] = []
    const w: number[] = []
    // A run paired along the SAME ring at both ends is an arc of that ring: between the
    // junctions on it the skeleton runs as a chord (the strokes' ink merged with the
    // ring's), and the points go onto the circle, as the arc bridges at its ends do.
    const ra = ringOf.get(`${r}a`)
    const rb = ringOf.get(`${r}b`)
    const arc = ra && rb && ra.cx === rb.cx && ra.cy === rb.cy ? { ...ra, r: (ra.r + rb.r) / 2 } : null
    for (let k = lo; k <= hi; k++) {
      const p = run.pts[k]
      if (arc) {
        const d = Math.hypot(p.x - arc.cx, p.y - arc.cy) || 1
        pts.push({ x: arc.cx + ((p.x - arc.cx) / d) * arc.r, y: arc.cy + ((p.y - arc.cy) / d) * arc.r })
      } else pts.push(p)
      w.push(run.w[k])
    }
    return { pts, w }
  }

  const visited = new Set<number>()
  const paths: StrokePath[] = []
  const widthOf = (ws: number[]): number => {
    const fin = ws.filter((w) => Number.isFinite(w) && w > 0).sort((p, q) => p - q)
    if (fin.length === 0) return W
    const med = fin[fin.length >> 1]
    return Math.abs(med - W) <= WIDTH_SNAP * W ? W : med
  }

  const emit = (pts: Vec[], ws: number[], closed: boolean, capA: CapKind, capB: CapKind): void => {
    if (pts.length < 2) return
    const cuts = widthSteps(ws, W, closed)
    if (cuts.length > 0) {
      // Each part with the point it was cut at, and round there: the solve reads the ends again.
      const [p, w] = closed
        ? [
            [...pts.slice(cuts[0]), ...pts.slice(0, cuts[0] + 1)],
            [...ws.slice(cuts[0]), ...ws.slice(0, cuts[0] + 1)],
          ]
        : [pts, ws]
      const at = closed ? [...cuts.map((k) => k - cuts[0]), pts.length] : [0, ...cuts, pts.length - 1]
      for (let k = 0; k + 1 < at.length; k++)
        one(
          p.slice(at[k], at[k + 1] + 1),
          w.slice(at[k], at[k + 1] + 1),
          false,
          closed || k > 0 ? 'round' : capA,
          closed || k + 2 < at.length ? 'round' : capB,
        )
      return
    }
    one(pts, ws, closed, capA, capB)
  }
  const one = (pts: Vec[], ws: number[], closed: boolean, capA: CapKind, capB: CapKind): void => {
    if (pts.length < 2) return
    const width = Math.round(widthOf(ws) * 100) / 100
    if (!(width > 0)) return
    // Smooth the staircase residue (±0.5 px) at a scale well below the stroke width;
    // corners survive because the detector reads turns over ±max(4, W) points, past σ,
    // and the apex rebuild's zone clears 3σ (fit.ts).
    const sigma = Math.max(0.6, Math.min(2, 0.15 * width))
    const sm = gaussSmooth(pts, sigma, closed)
    const cap: CapKind = capA === capB ? capA : 'round'
    const ctx: FitContext = { width, dt, rasterWidth: f.width, rasterHeight: f.height, sigma, sharp, smooth, onCorner }
    if (closed) {
      const sp = fitClosedCentreline(sm, width, opts, ctx, fidelity)
      if (sp) paths.push({ subPath: sp, width, cap, polyline: sm })
      return
    }
    const nodes = fitOpenCentreline(sm, width, opts, ctx)
    if (nodes.length >= 2) paths.push({ subPath: { nodes, closed: false }, width, cap, polyline: sm })
  }

  // Closed runs (rings with no node) go straight through.
  for (let r = 0; r < runs.length; r++) {
    if (!runs[r].closed) continue
    visited.add(r)
    emit(runs[r].pts, Array.from(runs[r].w), true, 'round', 'round')
  }

  const pushPoints = (pts: Vec[], ws: number[], seqP: Vec[], seqW: number[]): void => {
    let k = 0
    // Drop a duplicate of the last point.
    if (pts.length && seqP.length && dist(pts[pts.length - 1], seqP[0]) < 1e-6) k = 1
    for (; k < seqP.length; k++) {
      pts.push(seqP[k])
      ws.push(seqW[k])
    }
  }

  // One stroke has one width: where a thick line runs on as a thin one, the two are two strokes.
  // Read at the end that meets the other: round a plain corner the same run may be another line.
  const ownAt = (key: string): number => {
    const ws = Array.from(runs[Number.parseInt(key, 10)].w).filter((w) => Number.isFinite(w) && w > 0)
    const m = Math.max(8, Math.ceil(STEP_RUN_W * W))
    return ws.length >= Math.max(8, W) ? steadyWidth(key.endsWith('a') ? ws.slice(0, m) : ws.slice(-m)) : 0
  }
  for (const [key, other] of [...partner]) {
    const [a, b] = [ownAt(key), ownAt(other)]
    if (!a || !b || ringOf.has(key) || !isStep(a, b)) continue
    partner.delete(key)
  }

  // Nodes some paired stroke passes THROUGH (both of the pair's ends on that node).
  const crossed = new Set<number>()
  for (const [key, other] of partner) {
    const node = endNode(key)
    if (node >= 0 && node === endNode(other)) crossed.add(node)
  }
  function endNode(key: string): number {
    const run = runs[Number(key.slice(0, -1))]
    return key.endsWith('a') ? run.a : run.b
  }
  const crossedAt = (node: number): boolean => crossed.has(node)

  const follow = (startRun: number, startSide: 'a' | 'b'): void => {
    // Walk from an end: enter the run at `startSide`, leave at the other side, hop to
    // the partner run, until an unpaired end (or the start again, for a loop).
    const pts: Vec[] = []
    const ws: number[] = []
    const run0 = runs[startRun]
    const enterNode0 = startSide === 'a' ? run0.a : run0.b
    const startAtJunction = enterNode0 >= 0 && junctionAt.has(enterNode0)
    if (startAtJunction) {
      pts.push(junctionAt.get(enterNode0)!)
      ws.push(NaN)
    }
    let r = startRun
    let side = startSide
    let closed = false
    let endRun = r
    let endSide: 'a' | 'b' = side
    let endAtJunction = false
    for (;;) {
      visited.add(r)
      const run = runs[r]
      const t = trimmed(r)
      const seqP = side === 'a' ? t.pts : t.pts.slice().reverse()
      const seqW = side === 'a' ? t.w : t.w.slice().reverse()
      pushPoints(pts, ws, seqP, seqW)
      const leaveSide: 'a' | 'b' = side === 'a' ? 'b' : 'a'
      const leaveNode = leaveSide === 'a' ? run.a : run.b
      const next = partner.get(`${r}${leaveSide}`)
      if (next) {
        // Through a junction: where the arms were cut back (a welded node, a corner
        // join) the junction point bridges them; a through pair's own points already
        // touch.
        const nr = Number.parseInt(next.slice(0, -1), 10)
        const ns = next.slice(-1) as 'a' | 'b'
        const ringC = ringOf.get(`${r}${leaveSide}`)
        if (ringC && pts.length) {
          // Two arcs of one circle: bridged along it, end to end.
          const t = trimmed(nr)
          const q = ns === 'a' ? t.pts[0] : t.pts[t.pts.length - 1]
          for (const p of arcBridge(ringC, pts[pts.length - 1], q, 1)) {
            pts.push(p)
            ws.push(NaN)
          }
        } else if (bends.has(`${r}${leaveSide}`) && pts.length) {
          for (const p of bends.get(`${r}${leaveSide}`)!) {
            pts.push(p)
            ws.push(NaN)
          }
        } else if (bridged.has(`${r}${leaveSide}`) && pts.length) {
          const t = trimmed(nr)
          const q = ns === 'a' ? t.pts[0] : t.pts[t.pts.length - 1]
          const eA = endOf.get(`${r}${leaveSide}`)!
          const eB = endOf.get(next)!
          for (const p of hermiteBridge(pts[pts.length - 1], eA.tan, q, { x: -eB.tan.x, y: -eB.tan.y }, 1)) {
            pts.push(p)
            ws.push(NaN)
          }
        } else if (acrossFill.has(`${r}${leaveSide}`) && pts.length) {
          // Across a fill: a straight chord under it, never through a junction inside the
          // fill (the head's own thicket), whose meet is off the stroke's line.
          const t = trimmed(nr)
          const q = ns === 'a' ? t.pts[0] : t.pts[t.pts.length - 1]
          for (const p of lineBridge(pts[pts.length - 1], q)) {
            pts.push(p)
            ws.push(NaN)
          }
        } else if (leaveNode >= 0 && cutBack(`${r}${leaveSide}`)) {
          // Through the meet, sampled every pixel on both chords: the smoothing before the
          // fit counts its σ in POINTS, and a lone meet between two arms cut back a zone
          // apart was averaged into the chord — an arrowhead's V came back a smile.
          const J = junctionAt.get(leaveNode)!
          const t = trimmed(nr)
          const q = ns === 'a' ? t.pts[0] : t.pts[t.pts.length - 1]
          for (const p of [...lineBridge(pts[pts.length - 1], J), J, ...lineBridge(J, q)]) {
            pts.push(p)
            ws.push(NaN)
          }
        }
        if (nr === startRun && ns === startSide) {
          closed = true
          break
        }
        if (visited.has(nr)) break // defensive: never loop forever
        r = nr
        side = ns
        continue
      }
      endRun = r
      endSide = leaveSide
      if (leaveNode >= 0 && junctionAt.has(leaveNode)) {
        pts.push(junctionAt.get(leaveNode)!)
        ws.push(NaN)
        endAtJunction = true
      }
      break
    }
    if (closed) {
      // A loop came back through the junction it was started from: what joins its last run to its
      // first is already there, and the junction point in front of them would be a step back.
      if (startAtJunction) {
        pts.shift()
        ws.shift()
      }
      if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-6) {
        pts.pop()
        ws.pop()
      }
      emit(pts, ws, true, 'round', 'round')
      return
    }
    let capA: CapKind = 'butt'
    let capB: CapKind = 'butt'
    // A free end's hook (its corner pixels kept by thinning) goes before the end is read.
    // Only a FLAT end has corners to curl into, so the hook is cut only when the end it
    // leaves reads flat; a round end, or a curve's end, keeps every point.
    let body = pts
    const unhook = (side: 'a' | 'b', r: number): void => {
      const cut = dropEndHook(body, side, r)
      if (cut !== body && readEnd(cut, side, r, f, blobMask, false).cap === 'butt') body = cut
    }
    if (!startAtJunction && !(startSide === 'a' ? run0.blobAtA : run0.blobAtB)) unhook('a', halfWidthNear(ws, W))
    if (!endAtJunction && !(endSide === 'a' ? runs[endRun].blobAtA : runs[endRun].blobAtB))
      unhook('b', halfWidthNear(ws.slice().reverse(), W))
    let P = body
    // A free flat end, kept so it can be re-placed if the path goes out round (below).
    type FlatEnd = { read: EndRead; t: Vec; r: number }
    let readA: EndRead | null = null
    let readB: EndRead | null = null
    let flatA: FlatEnd | null = null
    let flatB: FlatEnd | null = null
    const flatEnd = (src: Vec[], side: 'a' | 'b', read: EndRead, r: number, intoFill: boolean): FlatEnd | null => {
      if (intoFill || read.cap !== 'butt') return null
      const t = outwardTangent(src, side, Math.max(3, 3 * r))
      return t ? { read, t, r } : null
    }
    if (!startAtJunction) {
      const intoFill = startSide === 'a' ? run0.blobAtA : run0.blobAtB
      const r = halfWidthNear(ws, W)
      const read = readEnd(P, 'a', r, f, blobMask, intoFill)
      flatA = flatEnd(P, 'a', read, r, intoFill)
      P = applyEnd(P, 'a', read)
      capA = read.cap
      readA = read
    }
    if (!endAtJunction) {
      const runE = runs[endRun]
      const intoFill = endSide === 'a' ? runE.blobAtA : runE.blobAtB
      const r = halfWidthNear(ws.slice().reverse(), W)
      const read = readEnd(P, 'b', r, f, blobMask, intoFill)
      flatB = flatEnd(P, 'b', read, r, intoFill)
      P = applyEnd(P, 'b', read)
      capB = read.cap
      readB = read
    }
    // A path carries ONE linecap and mixed ends go out round (emit). readEnd placed a free
    // flat end AT the ink's end, so drawn round it would paint a half-width of ink past the
    // source: pull it back by r, where readEnd puts a round end. (An into-fill end is butt
    // by construction and overlaps its fill on purpose, so it stays.)
    if (capA !== capB && (flatA || flatB)) {
      const pulled = (e: FlatEnd): EndRead => ({
        end: { x: e.read.end.x - e.r * e.t.x, y: e.read.end.y - e.r * e.t.y },
        cap: 'round',
        advance: e.read.advance - e.r,
      })
      P = body
      if (readA) P = applyEnd(P, 'a', flatA ? pulled(flatA) : readA)
      if (readB) P = applyEnd(P, 'b', flatB ? pulled(flatB) : readB)
    }
    // Both ends on junctions and neither is crossed by a stroke running through it (a Y:
    // a V meeting a rect ON its rounded corner, no two arms in line). Nothing there
    // covers a butt end, so the arms leave wedges between them; round fills the meet.
    // Where a pair DOES run through, it buries the butt end, and a round one would bulge
    // past it wherever the node sits off the through-stroke's centre.
    if (startAtJunction && endAtJunction && !crossedAt(enterNode0) && !crossedAt(runs[endRun][endSide])) {
      capA = capB = 'round'
    }
    emit(P, ws, false, capA, capB)
  }

  // Unpaired ends first (open paths), then anything left is a loop through junctions.
  for (const r of dead) visited.add(r)
  for (let r = 0; r < runs.length; r++) {
    if (visited.has(r) || runs[r].closed) continue
    const aFree = !partner.has(`${r}a`)
    const bFree = !partner.has(`${r}b`)
    if (aFree) follow(r, 'a')
    else if (bFree) follow(r, 'b')
  }
  for (let r = 0; r < runs.length; r++) {
    if (visited.has(r) || runs[r].closed) continue
    follow(r, 'a')
  }
  return { paths, junctions, stubs }
}

/** 4-connected components of the fill mask, labelled from 1; 0 where there is no fill. */
function fillComponents(mask: Uint8Array, width: number, height: number): Int32Array {
  const comp = new Int32Array(width * height)
  const stack: number[] = []
  let next = 0
  for (let s = 0; s < comp.length; s++) {
    if (!mask[s] || comp[s]) continue
    next++
    comp[s] = next
    stack.length = 0
    stack.push(s)
    while (stack.length) {
      const p = stack.pop()!
      const x = p % width
      const y = (p / width) | 0
      const nb = [
        x > 0 ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        y > 0 ? p - width : -1,
        y < height - 1 ? p + width : -1,
      ]
      for (const q of nb) {
        if (q < 0 || !mask[q] || comp[q]) continue
        comp[q] = next
        stack.push(q)
      }
    }
  }
  return comp
}

/** Half-width near the head of a width sequence (first finite entries), else W/2. */
function halfWidthNear(ws: number[], W: number): number {
  const take: number[] = []
  for (let k = 0; k < ws.length && take.length < 6; k++) if (Number.isFinite(ws[k])) take.push(ws[k])
  if (take.length === 0) return W / 2
  take.sort((a, b) => a - b)
  return take[take.length >> 1] / 2
}

/** The stroked PathItems of an assembly, in order. */
export function strokeItems(paths: StrokePath[], color: string): PathItem[] {
  return paths.map((p, i) => ({
    kind: 'path',
    id: `stroke-${i}`,
    fill: 'none',
    fillRule: 'nonzero',
    subPaths: [p.subPath],
    stroke: { color, width: p.width, cap: p.cap, join: 'round' },
    visible: true,
  }))
}
