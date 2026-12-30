// Arc length along a sub-path: cutting a piece out of it, and the pieces a dash pattern leaves.

import type { PathNode, SubPath, Vec } from './types'

const STEPS = 32

type Cubic = [Vec, Vec, Vec, Vec]

const mix = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** A cubic halved at `t`. */
function split([p0, c1, c2, p3]: Cubic, t: number): [Cubic, Cubic] {
  const a = mix(p0, c1, t)
  const m = mix(c1, c2, t)
  const b = mix(c2, p3, t)
  const l = mix(a, m, t)
  const r = mix(m, b, t)
  const q = mix(l, r, t)
  return [
    [p0, a, l, q],
    [q, r, b, p3],
  ]
}

interface Segment {
  cubic: Cubic
  straight: boolean
  /** Length up to t = k / STEPS. */
  table: number[]
}

export interface MeasuredPath {
  segments: Segment[]
  length: number
  closed: boolean
}

export function measurePath(sp: SubPath): MeasuredPath {
  const n = sp.nodes.length
  const segments: Segment[] = []
  let length = 0
  for (let i = 0; i < (sp.closed ? n : n - 1); i++) {
    const a = sp.nodes[i]
    const b = sp.nodes[(i + 1) % n]
    const straight = !a.hOut && !b.hIn
    const cubic: Cubic = [a, a.hOut ?? (straight ? mix(a, b, 1 / 3) : a), b.hIn ?? (straight ? mix(a, b, 2 / 3) : b), b]
    const table = [0]
    let last: Vec = a
    for (let k = 1; k <= STEPS; k++) {
      const p = split(cubic, k / STEPS)[0][3]
      table.push(table[k - 1] + Math.hypot(p.x - last.x, p.y - last.y))
      last = p
    }
    if (table[STEPS] < 1e-9) continue
    segments.push({ cubic, straight, table })
    length += table[STEPS]
  }
  return { segments, length, closed: sp.closed }
}

/** The parameter `s` along a segment. */
function parameter({ table }: Segment, s: number): number {
  if (s <= 0) return 0
  if (s >= table[STEPS]) return 1
  let k = 1
  while (table[k] < s) k++
  return (k - 1 + (s - table[k - 1]) / (table[k] - table[k - 1])) / STEPS
}

/** The point `s` along the path, and the direction there. */
export function pointAt(path: MeasuredPath, s: number): { at: Vec; dir: Vec } {
  let left = path.closed ? ((s % path.length) + path.length) % path.length : s
  let seg = path.segments[path.segments.length - 1]
  for (const x of path.segments) {
    seg = x
    if (left <= x.table[STEPS]) break
    left -= x.table[STEPS]
  }
  const t = Math.min(0.9999, Math.max(0.0001, parameter(seg, left)))
  const [l, r] = split(seg.cubic, t)
  const d = { x: r[1].x - l[2].x, y: r[1].y - l[2].y }
  const n = Math.hypot(d.x, d.y) || 1
  return { at: l[3], dir: { x: d.x / n, y: d.y / n } }
}

/** The stretch of a path between two lengths along it, open. On a closed path it may run past the start. */
export function slicePath(path: MeasuredPath, from: number, to: number): SubPath | null {
  const nodes: PathNode[] = []
  const end = path.closed ? to : Math.min(to, path.length)
  let s = 0
  const laps = path.closed ? Math.max(1, Math.ceil(end / path.length)) : 1
  for (let lap = 0; lap < laps; lap++)
    for (const seg of path.segments) {
      const l = seg.table[STEPS]
      const [a, b] = [Math.max(from, s) - s, Math.min(end, s + l) - s]
      s += l
      if (b - a < 1e-6) continue
      const [ta, tb] = [parameter(seg, a), parameter(seg, b)]
      const head = split(seg.cubic, tb)[0]
      const [p, c1, c2, q] = ta > 0 ? split(head, ta / tb)[1] : head
      if (nodes.length === 0) nodes.push({ x: p.x, y: p.y, hIn: null, hOut: null, kind: 'corner' })
      if (!seg.straight) nodes[nodes.length - 1].hOut = { x: c1.x, y: c1.y }
      nodes.push({ x: q.x, y: q.y, hIn: seg.straight ? null : { x: c2.x, y: c2.y }, hOut: null, kind: 'smooth' })
    }
  if (nodes.length < 2) return null
  nodes[nodes.length - 1].kind = 'corner'
  return { nodes, closed: false }
}

/** Dashes on one sub-path before the pattern is given up on. */
const MAX_DASHES = 4000

/**
 * What a dash pattern leaves of a sub-path, by SVG's rules: an odd pattern runs twice, one of
 * negatives or of no length draws solid, and a closed path starts at its first node.
 */
export function dashRuns(sp: SubPath, dash: readonly number[] | undefined): SubPath[] {
  if (!dash || dash.length === 0) return [sp]
  const pattern = dash.length % 2 === 1 ? [...dash, ...dash] : dash
  const total = pattern.reduce((a, b) => a + b, 0)
  if (!(total > 0) || pattern.some((d) => !(d >= 0))) return [sp]
  const path = measurePath(sp)
  if ((path.length / total) * (pattern.length / 2) > MAX_DASHES) return [sp]
  const out: SubPath[] = []
  let s = 0
  for (let i = 0; s < path.length; i = (i + 1) % pattern.length) {
    if (i % 2 === 0) {
      const run = slicePath(path, s, Math.min(path.length, s + pattern[i]))
      if (run) out.push(run)
    }
    s += pattern[i]
  }
  return out
}
