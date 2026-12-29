// A stroke of constant width as filled outlines.

import type { PathNode, SubPath, Vec } from '../../path/types'
import { lerp } from './read.ts'

export function bezierAt(a: PathNode, b: PathNode, t: number): { at: Vec; dir: Vec } {
  const line = !a.hOut && !b.hIn
  const c1 = line ? { x: lerp(a.x, b.x, 1 / 3), y: lerp(a.y, b.y, 1 / 3) } : (a.hOut ?? a)
  const c2 = line ? { x: lerp(a.x, b.x, 2 / 3), y: lerp(a.y, b.y, 2 / 3) } : (b.hIn ?? b)
  const u = 1 - t
  const at = {
    x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
    y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
  }
  const dx = u * u * (c1.x - a.x) + 2 * u * t * (c2.x - c1.x) + t * t * (b.x - c2.x)
  const dy = u * u * (c1.y - a.y) + 2 * u * t * (c2.y - c1.y) + t * t * (b.y - c2.y)
  const l = Math.hypot(dx, dy) || 1
  return { at, dir: { x: dx / l, y: dy / l } }
}

/** Points about `step` apart along a sub-path, with the direction there. */
export function samplePath(sp: SubPath, step: number): { at: Vec; dir: Vec }[] {
  const out: { at: Vec; dir: Vec }[] = []
  const n = sp.nodes.length
  for (let s = 0; s < (sp.closed ? n : n - 1); s++) {
    const a = sp.nodes[s]
    const b = sp.nodes[(s + 1) % n]
    const k = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
    for (let i = 0; i < k; i++) out.push(bezierAt(a, b, (i + 0.5) / k))
  }
  return out
}

const signedArea = (sp: SubPath): number => {
  let a = 0
  const pts = samplePath(sp, 1)
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i].at
    const q = pts[(i + 1) % pts.length].at
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

const reversed = (nodes: PathNode[]): PathNode[] =>
  [...nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn }))

/** Farthest a side may lie from its true offset (px) before the piece is halved, and how often. */
const OFFSET_TOL = 0.04
const MAX_HALVINGS = 3

const halves = (a: PathNode, b: PathNode): [PathNode, PathNode, PathNode] => {
  const mix = (p: Vec, q: Vec): Vec => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
  const [h1, h2] = [a.hOut ?? a, b.hIn ?? b]
  const m = mix(h1, h2)
  const [p1, p2] = [mix(a, h1), mix(h2, b)]
  const [q1, q2] = [mix(p1, m), mix(m, p2)]
  return [
    { ...a, hOut: p1 },
    { ...mix(q1, q2), hIn: q1, hOut: q2, kind: 'smooth' },
    { ...b, hIn: p2 },
  ]
}

/**
 * The curve from `p` to `q` that runs `by` beside the curve a to b, and how far off that it stays:
 * the handles keep the directions of that curve's ends, their lengths are fitted to points of the
 * true offset. Scaling them with the chord is right on an arc only. On an S one end needs a longer
 * handle and the other a shorter one, and the two sides closed up on one flank.
 */
function offsetCurve(a: PathNode, b: PathNode, p: Vec, q: Vec, by: number): { hOut: Vec; hIn: Vec; off: number } {
  const u = bezierAt(a, b, 0.001).dir
  const v = bezierAt(a, b, 0.999).dir
  const want = Array.from({ length: 15 }, (_, i) => {
    const t = (i + 1) / 16
    const { at, dir } = bezierAt(a, b, t)
    return { t, x: at.x - dir.y * by, y: at.y + dir.x * by }
  })
  const chord = Math.hypot(q.x - p.x, q.y - p.y)
  const ends = (la: number, lb: number): [PathNode, PathNode] => [
    { ...p, hIn: null, hOut: { x: p.x + u.x * la, y: p.y + u.y * la }, kind: 'smooth' },
    { ...q, hIn: { x: q.x - v.x * lb, y: q.y - v.y * lb }, hOut: null, kind: 'smooth' },
  ]
  let fit = ends(chord / 3, chord / 3)
  let off = Infinity
  for (let round = 0; round < 6; round++) {
    // Least squares in the two lengths with the points' parameters held, then the parameters again.
    let [uu, uv, vv, ur, vr] = [0, 0, 0, 0, 0]
    for (const { t, x, y } of want) {
      const s = 1 - t
      const [b1, b2] = [3 * s * s * t, 3 * s * t * t]
      const [wp, wq] = [s * s * s + b1, b2 + t * t * t]
      const [rx, ry] = [x - wp * p.x - wq * q.x, y - wp * p.y - wq * q.y]
      uu += b1 * b1
      vv += b2 * b2
      uv -= b1 * b2 * (u.x * v.x + u.y * v.y)
      ur += b1 * (u.x * rx + u.y * ry)
      vr -= b2 * (v.x * rx + v.y * ry)
    }
    const det = uu * vv - uv * uv
    const la = (ur * vv - vr * uv) / det
    const lb = (vr * uu - ur * uv) / det
    if (!(la > 0 && lb > 0 && la < 2 * chord && lb < 2 * chord)) break
    fit = ends(la, lb)
    off = 0
    for (const w of want) {
      const { at, dir } = bezierAt(...fit, w.t)
      off = Math.max(off, Math.abs((w.x - at.x) * dir.y - (w.y - at.y) * dir.x))
      const step = (w.x - at.x) * dir.x + (w.y - at.y) * dir.y
      w.t = Math.min(0.999, Math.max(0.001, w.t + step / (2 * chord)))
    }
  }
  return { hOut: fit[0].hOut!, hIn: fit[1].hIn!, off }
}

/** `sp` with every curve halved until both sides of a stroke `width` wide can follow it. */
function followable(sp: SubPath, width: number): SubPath {
  const n = sp.nodes.length
  const nodes: PathNode[] = [{ ...sp.nodes[0] }]
  const add = (a: PathNode, b: PathNode, deep: number): void => {
    const [d, e] = [bezierAt(a, b, 0.001).dir, bezierAt(a, b, 0.999).dir]
    const off = (by: number): number =>
      offsetCurve(a, b, { x: a.x - d.y * by, y: a.y + d.x * by }, { x: b.x - e.y * by, y: b.y + e.x * by }, by).off
    if (deep > 0 && (a.hOut || b.hIn) && Math.max(off(width / 2), off(-width / 2)) > OFFSET_TOL) {
      const [l, m, r] = halves(a, b)
      add(l, m, deep - 1)
      add(m, r, deep - 1)
      return
    }
    nodes[nodes.length - 1].hOut = a.hOut
    nodes.push({ ...b })
  }
  for (let i = 0; i < (sp.closed ? n : n - 1); i++) add(sp.nodes[i], sp.nodes[(i + 1) % n], MAX_HALVINGS)
  if (sp.closed) nodes[0].hIn = nodes.pop()!.hIn
  return { closed: sp.closed, nodes }
}

/** One side of a stroke: its nodes moved `by` along their normals, its curves fitted anew. */
function offsetSide(sp: SubPath, by: number): PathNode[] {
  const n = sp.nodes.length
  const segs = sp.closed ? n : n - 1
  const side = sp.nodes.map((p, i): PathNode => {
    const into = i > 0 || sp.closed ? bezierAt(sp.nodes[(i - 1 + n) % n], p, 0.999).dir : null
    const out = i < segs ? bezierAt(p, sp.nodes[(i + 1) % n], 0.001).dir : null
    const a = into ?? out!
    const b = out ?? into!
    const m = { x: -(a.y + b.y), y: a.x + b.x }
    const l = Math.hypot(m.x, m.y)
    // The mitre: the two sides' normals meet at |m| / 2 = cos of half the turn.
    const k = l < 0.7 ? by : (2 * by) / l
    const u = l < 0.7 ? { x: -b.y, y: b.x } : { x: m.x / l, y: m.y / l }
    const kind = i === 0 || i === n - 1 ? (sp.closed ? p.kind : 'corner') : p.kind
    return { x: p.x + u.x * k, y: p.y + u.y * k, hIn: null, hOut: null, kind }
  })
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n
    if (!sp.nodes[i].hOut && !sp.nodes[j].hIn) continue
    const { hOut, hIn } = offsetCurve(sp.nodes[i], sp.nodes[j], side[i], side[j], by)
    side[i].hOut = hOut
    side[j].hIn = hIn
  }
  return side
}

/** A stroke of constant width as filled outlines, wound so that crossing ribbons union (nonzero). */
export function ribbon(path: SubPath, width: number): SubPath[] {
  const sp = followable(path, width)
  const left = offsetSide(sp, width / 2)
  const right = offsetSide(sp, -width / 2)
  const wound = (nodes: PathNode[], positive: boolean): SubPath => {
    const s: SubPath = { nodes, closed: true }
    return signedArea(s) > 0 === positive ? s : { nodes: reversed(nodes), closed: true }
  }
  if (!sp.closed) {
    const back = reversed(right)
    left[0].hIn = null
    left[left.length - 1].hOut = null
    back[0].hIn = null
    back[back.length - 1].hOut = null
    return [wound([...left, ...back], true)]
  }
  const outerIsLeft =
    Math.abs(signedArea({ nodes: left, closed: true })) > Math.abs(signedArea({ nodes: right, closed: true }))
  return [wound(outerIsLeft ? left : right, true), wound(outerIsLeft ? right : left, false)]
}
