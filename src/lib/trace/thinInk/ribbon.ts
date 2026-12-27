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

/** One side of a stroke: its nodes moved `by` along their normals, handles scaled with the chord. */
function offsetSide(sp: SubPath, by: number): PathNode[] {
  const n = sp.nodes.length
  const segs = sp.closed ? n : n - 1
  const dirs = (i: number): { into: Vec | null; out: Vec | null } => ({
    into: i > 0 || sp.closed ? bezierAt(sp.nodes[(i - 1 + n) % n], sp.nodes[i], 0.999).dir : null,
    out: i < segs ? bezierAt(sp.nodes[i], sp.nodes[(i + 1) % n], 0.001).dir : null,
  })
  const moved = sp.nodes.map((p, i): Vec => {
    const { into, out } = dirs(i)
    const a = into ?? out!
    const b = out ?? into!
    const m = { x: -(a.y + b.y), y: a.x + b.x }
    const l = Math.hypot(m.x, m.y)
    // The mitre: the two sides' normals meet at |m| / 2 = cos of half the turn.
    const k = l < 0.7 ? by : (2 * by) / l
    const u = l < 0.7 ? { x: -b.y, y: b.x } : { x: m.x / l, y: m.y / l }
    return { x: p.x + u.x * k, y: p.y + u.y * k }
  })
  return sp.nodes.map((p, i): PathNode => {
    const at = moved[i]
    const handle = (h: Vec | null, j: number): Vec | null => {
      if (!h) return null
      const q = sp.nodes[j]
      const chord = Math.hypot(q.x - p.x, q.y - p.y) || 1
      const k = Math.hypot(moved[j].x - at.x, moved[j].y - at.y) / chord
      return { x: at.x + (h.x - p.x) * k, y: at.y + (h.y - p.y) * k }
    }
    const kind = i === 0 || i === n - 1 ? (sp.closed ? p.kind : 'corner') : p.kind
    return { x: at.x, y: at.y, hIn: handle(p.hIn, (i - 1 + n) % n), hOut: handle(p.hOut, (i + 1) % n), kind }
  })
}

/** A stroke of constant width as filled outlines, wound so that crossing ribbons union (nonzero). */
export function ribbon(sp: SubPath, width: number): SubPath[] {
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
