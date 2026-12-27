// Snapped shapes in the boundary solve: an edge beautify turned into a circle, an ellipse or an
// arc of a ring moves in the solve as that shape, by its centre and radii, not point by point.
//
// Free, the solve pulls every node of a snapped circle back onto the pixels it was snapped away
// from, and the snap is gone from the output (issue #79). Held where the snap put it, the edge
// keeps an error the raster shows plainly. As a shape it goes to the best circle the raster has.
//
// The solve's unknowns are a flat vector of point coordinates. A tied point is not one of them:
// its two coordinates are functions of a few shape unknowns appended behind the points (a centre
// coordinate, a radius, a junction's place along its circle). `linearise` tabulates the
// derivatives of those functions, so the solver's Jacobian passes run on points as before and
// `push` / `pull` carry a step out to them and a gradient back.
//
// Circles the relation solver reconciled name the same unknown for a shared centre or radius,
// so they still share it afterwards.

import type { SharedEdge, Vec, Vertex } from '../path/types'

/** What beautify snapped. `params` holds the shape parameters (px); shapes name them by index. */
export interface SnappedShapes {
  params: number[]
  /** Closed edges drawn as one ellipse; a circle names one radius twice. */
  discs: { edge: number; cx: number; cy: number; rx: number; ry: number }[]
  /** Open edges drawn as an arc of a circle (a ring its junctions cut into pieces). */
  arcs: { edge: number; cx: number; cy: number; r: number }[]
  /** Open edges replaced by their chord. */
  lines: number[]
}

/** The point indices of one node, -1 = no such handle. */
export interface NodeRefs {
  anchor: number
  hIn: number
  hOut: number
}

export interface ShapeBinding {
  /** Unknowns appended behind the points' coordinates. */
  extra: number
  /** Indices (into `edges`) of the edges that move as their shape. */
  edges: ReadonlySet<number>
  /** 1 = the point is a function of the shape unknowns. */
  tied: Uint8Array
  /** The appended unknowns' current values and the values the fit gave them. */
  start: Float64Array
  origin: Float64Array
  /** Pairs / singles of appended unknowns limited together: a centre, a radius, a slide. */
  groups: number[][]
  /** The unknowns a tied point depends on. */
  deps: (point: number) => readonly number[]
  placeVertices: (z: Float64Array) => void
  placeEdges: (z: Float64Array) => void
  linearise: (z: Float64Array) => void
  /** Carry a step in the unknowns out to the tied points. */
  push: (dz: Float64Array) => void
  /** Carry the tied points' gradient back to the unknowns. */
  pull: (g: Float64Array) => void
  /** Add `k` × the derivative of one tied coordinate to `add`, unknown by unknown. */
  row: (coordinate: number, k: number, add: (unknown: number, v: number) => void) => void
  /** Write the solved parameters back into `shapes.params`. */
  save: (z: Float64Array) => void
}

interface BindInput {
  shapes: SnappedShapes
  edges: readonly SharedEdge[]
  vertices: readonly Vertex[]
  nodeRefs: readonly NodeRefs[][]
  vertexPoint: ReadonlyMap<number, number>
  /** Points in the solve; their coordinates come first in the unknowns. */
  points: number
  /** The raster: a junction on its frame stays on it. */
  width: number
  height: number
  /** The parameters and the junctions as the fit placed them, and how far one may move. */
  originParams: readonly number[]
  originVertices: ReadonlyMap<number, Vec>
  maxMove: number
}

/** An edge further than this (px) from the shape it was reported as is no longer that shape
 *  (the weld moved its junction, say) and solves freely. */
const SHAPE_TOL = 0.5
/** An arc's end may stand off more: a disc touching the frame meets it in half a pixel row. */
const END_TOL = 1
const FRAME = 1e-3
/** Sine of the smallest angle at which a circle cuts the frame rather than touching it. */
const FRAME_CROSS_MIN = 1 / 3
/** Step of the central differences (px). */
const H = 1e-4
const TWO_PI = Math.PI * 2
const wrap = (a: number): number => a - TWO_PI * Math.round(a / TWO_PI)

type Get = (i: number) => number

/** One function of the unknowns: `eval` writes the coordinates in `out` order of `coords`. */
interface Block {
  coords: number[]
  deps: number[]
  eval: (get: Get, out: number[]) => void
  /** deps.length values per coordinate. */
  m: Float64Array
}

interface CircleRef {
  cx: number
  cy: number
  r: number
}

/**
 * Tie the solve's points to the shapes, or return null when there is nothing to tie. The graph
 * is read as it lies: a shape's parameters are `shapes.params`, a junction's place on its circle
 * is wherever it is now.
 */
export function bindShapes(input: BindInput): ShapeBinding | null {
  const { shapes, edges, vertices, nodeRefs, vertexPoint, width, height, maxMove } = input
  const base = input.points * 2
  const at = new Map(edges.map((e, i) => [e.id, i]))
  const P = shapes.params
  const start: number[] = [...P]
  const origin: number[] = [...input.originParams]
  const groups: number[][] = []
  const seen = new Set<number>()
  const group = (...ps: number[]): void => {
    const fresh = ps.filter((p) => !seen.has(p))
    for (const p of fresh) seen.add(p)
    if (fresh.length) groups.push(fresh)
  }
  const tied = new Uint8Array(input.points)
  const tiedEdges = new Set<number>()
  const vertexBlocks: Block[] = []
  const edgeBlocks: Block[] = []
  const block = (coords: number[], deps: number[], ev: Block['eval']): Block => {
    for (const c of coords) tied[c >> 1] = 1
    return { coords, deps, eval: ev, m: new Float64Array(coords.length * deps.length) }
  }

  // --- whole ellipses: every point is centre + radius × a fixed direction ---
  for (const d of shapes.discs) {
    const ei = at.get(d.edge)
    if (ei === undefined || !edges[ei].closed) continue
    const coords: number[] = []
    const unit: number[] = []
    let ok = P[d.rx] > 0 && P[d.ry] > 0
    edges[ei].nodes.forEach((n, i) => {
      const r = nodeRefs[ei][i]
      const ux = (n.x - P[d.cx]) / P[d.rx]
      const uy = (n.y - P[d.cy]) / P[d.ry]
      if (Math.abs(Math.hypot(ux, uy) - 1) * Math.max(P[d.rx], P[d.ry]) > SHAPE_TOL) ok = false
      for (const [p, v] of [
        [r.anchor, n],
        [r.hIn, n.hIn],
        [r.hOut, n.hOut],
      ] as [number, Vec | null][]) {
        if (p < 0 || !v) continue
        coords.push(p * 2, p * 2 + 1)
        unit.push((v.x - P[d.cx]) / P[d.rx], (v.y - P[d.cy]) / P[d.ry])
      }
    })
    if (!ok) continue
    const [cx, cy, rx, ry] = [base + d.cx, base + d.cy, base + d.rx, base + d.ry]
    const deps = rx === ry ? [cx, cy, rx] : [cx, cy, rx, ry]
    edgeBlocks.push(
      block(coords, deps, (get, out) => {
        for (let i = 0; i < unit.length; i += 2) {
          out[i] = get(cx) + get(rx) * unit[i]
          out[i + 1] = get(cy) + get(ry) * unit[i + 1]
        }
      }),
    )
    tiedEdges.add(ei)
    group(d.cx, d.cy)
    group(d.rx)
    group(d.ry)
  }

  // --- arcs: the ones that still lie on their circle ---
  interface Arc {
    ei: number
    c: CircleRef
    dir: number
    total: number
  }
  const arcs: Arc[] = []
  for (const a of shapes.arcs) {
    const ei = at.get(a.edge)
    if (ei === undefined) continue
    const e = edges[ei]
    const first = e.nodes[0]
    const last = e.nodes[e.nodes.length - 1]
    if (e.closed || e.nodes.length < 2 || !first.hOut || e.startVertex == null || e.endVertex == null) continue
    if (!vertexPoint.has(e.startVertex) || !vertexPoint.has(e.endVertex)) continue
    const [cx, cy, r] = [P[a.cx], P[a.cy], P[a.r]]
    const off = (n: Vec): number => Math.abs(Math.hypot(n.x - cx, n.y - cy) - r)
    if (e.nodes.some((n) => off(n) > (n === first || n === last ? END_TOL : SHAPE_TOL))) continue
    const dir = (first.x - cx) * (first.hOut.y - first.y) - (first.y - cy) * (first.hOut.x - first.x) >= 0 ? 1 : -1
    const sweep = (Math.atan2(last.y - cy, last.x - cx) - Math.atan2(first.y - cy, first.x - cx)) * dir
    const total = ((sweep % TWO_PI) + TWO_PI) % TWO_PI || TWO_PI
    if (total / (e.nodes.length - 1) > Math.PI * 0.75) continue
    arcs.push({ ei, c: { cx: base + a.cx, cy: base + a.cy, r: base + a.r }, dir, total })
  }

  // --- junctions on those arcs ---
  const circlesAt = new Map<number, CircleRef[]>()
  for (const a of arcs) {
    for (const vid of [edges[a.ei].startVertex!, edges[a.ei].endVertex!]) {
      const list = circlesAt.get(vid) ?? []
      if (!list.some((c) => c.cx === a.c.cx)) list.push(a.c)
      circlesAt.set(vid, list)
    }
  }
  const vertexBlock = new Map<number, Block>()
  for (const v of vertices) {
    const list = circlesAt.get(v.id)
    const p = vertexPoint.get(v.id)
    if (!list || p === undefined) continue
    const now: Get = (i) => start[i - base]
    const o = input.originVertices.get(v.id) ?? v
    const frameX = Math.abs(v.x) < FRAME || Math.abs(v.x - width) < FRAME
    const frameY = Math.abs(v.y) < FRAME || Math.abs(v.y - height) < FRAME
    let deps: number[]
    let raw: (get: Get) => Vec
    if (frameX || frameY) {
      // On the frame: where the circle cuts it, on the side the junction is on. A circle that
      // only touches the frame cuts it anywhere along a stretch: there the junction slides along
      // the frame by itself, as any other does, and is as good as on the circle wherever it is.
      const { cx, cy, r } = list[0]
      const fixed = frameX ? v.x : v.y
      const [along, across] = frameX ? [cy, cx] : [cx, cy]
      if ((frameX && frameY) || Math.abs((frameX ? v.y : v.x) - now(along)) < FRAME_CROSS_MIN * now(r)) continue
      deps = [cx, cy, r]
      const side = (frameX ? v.y : v.x) >= now(along) ? 1 : -1
      raw = (get) => {
        const h = get(along) + side * Math.sqrt(Math.max(0, get(r) ** 2 - (fixed - get(across)) ** 2))
        return frameX ? { x: fixed, y: h } : { x: h, y: fixed }
      }
    } else if (list.length > 1) {
      // Where two rings cross. Of several pairs, the crossing the junction is nearest to.
      const near: Vec = { x: v.x, y: v.y }
      let best: { a: CircleRef; b: CircleRef; d: number } | null = null
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const x = crossing(now, list[i], list[j], near)
          const d = Math.hypot(x.x - v.x, x.y - v.y)
          if (!best || d < best.d) best = { a: list[i], b: list[j], d }
        }
      }
      const { a, b } = best!
      deps = [a.cx, a.cy, a.r, b.cx, b.cy, b.r]
      raw = (get) => crossing(get, a, b, near)
    } else {
      // On one ring: free to slide along it, since the edge that ends there has a place.
      const { cx, cy, r } = list[0]
      const [ox, oy, r0] = [input.originParams[cx - base], input.originParams[cy - base], input.originParams[r - base]]
      const th0 = Math.atan2(o.y - oy, o.x - ox)
      const slide = base + start.length
      start.push(r0 * wrap(Math.atan2(v.y - now(cy), v.x - now(cx)) - th0))
      origin.push(0)
      groups.push([slide - base])
      deps = [cx, cy, r, slide]
      raw = (get) => {
        const th = th0 + get(slide) / r0
        return { x: get(cx) + get(r) * Math.cos(th), y: get(cy) + get(r) * Math.sin(th) }
      }
    }
    // A junction the weld left a little off its circle keeps that offset. Two rings that nearly
    // touch cross at a point that runs away from any small move of them: it stops at the limit.
    const r0 = raw((i) => start[i - base])
    const [dx, dy] = [v.x - r0.x, v.y - r0.y]
    const limit = Math.max(maxMove, Math.hypot(v.x - o.x, v.y - o.y))
    const b = block([p * 2, p * 2 + 1], deps, (get, out) => {
      const q = raw(get)
      const mx = q.x + dx - o.x
      const my = q.y + dy - o.y
      const l = Math.hypot(mx, my)
      const k = l > limit ? limit / l : 1
      out[0] = o.x + mx * k
      out[1] = o.y + my * k
    })
    vertexBlocks.push(b)
    vertexBlock.set(v.id, b)
  }

  for (const { ei, c, dir, total } of arcs) {
    const e = edges[ei]
    const end = (vid: number): Pick<Block, 'deps' | 'eval'> => {
      const b = vertexBlock.get(vid)
      if (b) return b
      const p = vertexPoint.get(vid)! * 2
      return {
        deps: [p, p + 1],
        eval: (get, out) => {
          out[0] = get(p)
          out[1] = get(p + 1)
        },
      }
    }
    const from = end(e.startVertex!)
    const to = end(e.endVertex!)
    const refs = nodeRefs[ei]
    const pieces = e.nodes.length - 1
    const coords: number[] = []
    // Per coordinate pair: the piece's angle it sits at, and which of the node's points it is.
    const parts: { i: number; side: number }[] = []
    refs.forEach((r, i) => {
      for (const [p, side] of [
        [i > 0 && i < pieces ? r.anchor : -1, 0],
        [r.hIn, -1],
        [r.hOut, 1],
      ]) {
        if (p < 0) continue
        coords.push(p * 2, p * 2 + 1)
        parts.push({ i, side })
      }
    })
    const a: number[] = [0, 0]
    const b: number[] = [0, 0]
    edgeBlocks.push(
      block(coords, [...new Set([c.cx, c.cy, c.r, ...from.deps, ...to.deps])], (get, out) => {
        from.eval(get, a)
        to.eval(get, b)
        const [cx, cy, r] = [get(c.cx), get(c.cy), get(c.r)]
        const a0 = Math.atan2(a[1] - cy, a[0] - cx)
        const sweep = total + wrap((Math.atan2(b[1] - cy, b[0] - cx) - a0) * dir - total)
        const step = sweep / pieces
        const h = (4 / 3) * Math.tan(step / 4) * r
        parts.forEach(({ i, side }, k) => {
          const th = a0 + dir * step * i
          out[k * 2] = cx + r * Math.cos(th) - side * h * dir * Math.sin(th)
          out[k * 2 + 1] = cy + r * Math.sin(th) + side * h * dir * Math.cos(th)
        })
      }),
    )
    tiedEdges.add(ei)
    group(c.cx - base, c.cy - base)
    group(c.r - base)
  }
  if (tiedEdges.size === 0) return null

  const blocks = [...vertexBlocks, ...edgeBlocks]
  /** Coordinate → its block and its row there. */
  const rowAt = new Map<number, { b: Block; i: number }>()
  for (const b of blocks) b.coords.forEach((c, i) => rowAt.set(c, { b, i }))
  const place = (list: Block[], z: Float64Array): void => {
    const out: number[] = []
    for (const b of list) {
      b.eval((i) => z[i], out)
      for (let i = 0; i < b.coords.length; i++) z[b.coords[i]] = out[i]
    }
  }
  return {
    extra: start.length,
    edges: tiedEdges,
    tied,
    start: Float64Array.from(start),
    origin: Float64Array.from(origin),
    groups,
    deps: (point) => rowAt.get(point * 2)?.b.deps ?? [],
    placeVertices: (z) => place(vertexBlocks, z),
    placeEdges: (z) => place(edgeBlocks, z),
    linearise: (z) => {
      const lo: number[] = []
      const hi: number[] = []
      for (const b of blocks) {
        const n = b.deps.length
        for (let j = 0; j < n; j++) {
          const d = b.deps[j]
          b.eval((i) => (i === d ? z[i] - H : z[i]), lo)
          b.eval((i) => (i === d ? z[i] + H : z[i]), hi)
          for (let i = 0; i < b.coords.length; i++) b.m[i * n + j] = (hi[i] - lo[i]) / (2 * H)
        }
      }
    },
    push: (dz) => {
      for (const b of blocks) {
        const n = b.deps.length
        for (let i = 0; i < b.coords.length; i++) {
          let s = 0
          for (let j = 0; j < n; j++) s += b.m[i * n + j] * dz[b.deps[j]]
          dz[b.coords[i]] = s
        }
      }
    },
    pull: (g) => {
      for (const b of blocks) {
        const n = b.deps.length
        for (let i = 0; i < b.coords.length; i++) {
          const v = g[b.coords[i]]
          if (v === 0) continue
          for (let j = 0; j < n; j++) g[b.deps[j]] += b.m[i * n + j] * v
          g[b.coords[i]] = 0
        }
      }
    },
    row: (c, k, add) => {
      const at = rowAt.get(c)!
      const n = at.b.deps.length
      for (let j = 0; j < n; j++) add(at.b.deps[j], k * at.b.m[at.i * n + j])
    },
    save: (z) => {
      for (let i = 0; i < P.length; i++) P[i] = z[base + i]
    },
  }
}

/** Where two circles cross, on `near`'s side of the line through their centres; where they do not
 *  meet, the point between them on it. */
function crossing(get: Get, a: CircleRef, b: CircleRef, near: Vec): Vec {
  const [ax, ay, ar] = [get(a.cx), get(a.cy), get(a.r)]
  const dx = get(b.cx) - ax
  const dy = get(b.cy) - ay
  const d = Math.hypot(dx, dy) || 1e-9
  const t = (ar * ar - get(b.r) ** 2 + d * d) / (2 * d)
  const h = Math.sqrt(Math.max(0, ar * ar - t * t))
  const side = (near.x - ax) * -dy + (near.y - ay) * dx >= 0 ? 1 : -1
  return { x: ax + (t * dx - side * h * dy) / d, y: ay + (t * dy + side * h * dx) / d }
}

/** Edge id → every edge id that moves with it: they share a centre, a radius or a junction. */
export function shapeKin(shapes: SnappedShapes, edges: readonly SharedEdge[]): Map<number, number[]> {
  const parent = new Map<string, string>()
  const find = (k: string): string => {
    let p = parent.get(k) ?? k
    while (p !== (parent.get(p) ?? p)) p = parent.get(p)!
    parent.set(k, p)
    return p
  }
  const join = (a: string, b: string): void => void parent.set(find(a), find(b))
  const byId = new Map(edges.map((e) => [e.id, e]))
  for (const d of shapes.discs) for (const p of [d.cx, d.cy, d.rx, d.ry]) join(`e${d.edge}`, `p${p}`)
  for (const a of shapes.arcs) {
    for (const p of [a.cx, a.cy, a.r]) join(`e${a.edge}`, `p${p}`)
    const e = byId.get(a.edge)
    for (const v of [e?.startVertex, e?.endVertex]) if (v != null) join(`e${a.edge}`, `v${v}`)
  }
  const ids = [...shapes.discs, ...shapes.arcs].map((s) => s.edge)
  const groups = new Map<string, number[]>()
  for (const id of ids) {
    const k = find(`e${id}`)
    const g = groups.get(k)
    if (g) g.push(id)
    else groups.set(k, [id])
  }
  return new Map(ids.map((id) => [id, groups.get(find(`e${id}`))!]))
}
