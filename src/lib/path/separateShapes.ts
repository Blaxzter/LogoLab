// One compound path → one path per SHAPE, for an SVG someone will open in an editor.
//
// The tracer writes one `<path>` per colour, so every blob of that colour, however
// far apart, is a subpath of the same element: click one in Illustrator / Inkscape /
// Figma and the whole colour comes with it. `separateShapes` splits it into one path
// per outline, each carrying the holes directly inside it, so the drawing does not
// change and each shape selects on its own.
//
// The split must not change the picture, and it only splits when it can show that:
//
//  * every loop is closed (a fill closes an open one, and where is its hole then?);
//  * no two loops cross: nesting is read from sample points ON each loop, and a
//    loop with samples on both sides of another is a crossing — the path is left
//    whole;
//  * under nonzero, a hole winds AGAINST the outline around it. A same-way inner
//    loop is filled under nonzero, and split off as a "hole" it would still be
//    filled — but an island inside it would not be (the trace always winds holes
//    against their outline; an imported SVG may not).
//
// With those, a point inside loops S0 ⊃ S1 ⊃ … ⊃ Sk is filled iff k is even, in the
// compound path and in the pieces alike.
//
// And shapes that TOUCH stay together (`touch`, a distance). One path is filled with
// one coverage, so where an island lies against the rim of its hole the edge between
// them is solid; drawn as two paths each edge is anti-aliased on its own and a light
// line shows through (conflation). The boundary solve presses a sliver between two
// same-colour faces to nothing often enough that this lit up 100 px of a 512 render
// (v9 `yarn`, up to 51/255) before pieces closer than `touch` were joined. The split
// is for shapes that are APART; that is what an editor's user wants to pick alone.

import { cubicAt, segmentControls, segmentCount } from './geometry.ts'
import type { SubPath, Vec } from './types'

/** Flattening density: points per cubic. Nesting needs the hull, not a render. */
const FLAT = 8
/** Sample points per loop for the nesting test, spread round it, never on an anchor. */
const SAMPLES = 64

interface Loop {
  sp: SubPath
  poly: Vec[]
  area: number
  box: { x0: number; y0: number; x1: number; y1: number }
  /** Points on the loop, away from its anchors (where two loops of a region may touch). */
  samples: Vec[]
}

/**
 * The pieces a filled path splits into — each an outline followed by its own holes,
 * in the order the subpaths came — or null when it is one piece or cannot be split
 * without changing what it paints (see the header).
 *
 * `fill` 'none' (a stroke-only path) splits into its subpaths, open ones included:
 * there is no fill to keep holes for.
 */
export function separateShapes(
  subPaths: readonly SubPath[],
  fillRule: 'nonzero' | 'evenodd',
  fill: string,
  /** Shapes whose outlines come closer than this (viewBox units) stay one piece. */
  touch = 0,
): SubPath[][] | null {
  const drawn = subPaths.filter((sp) => sp.nodes.length >= 2)
  if (drawn.length < 2) return null
  if (fill.trim().toLowerCase() === 'none') return drawn.map((sp) => [sp])
  if (drawn.some((sp) => !sp.closed)) return null

  const loops = drawn.map(toLoop)
  const n = loops.length
  // inside[i][j]: loop i lies inside loop j.
  const inside: boolean[][] = loops.map(() => new Array<boolean>(n).fill(false))
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (!boxesOverlap(loops[i].box, loops[j].box)) continue
      const ij = nesting(loops[i], loops[j])
      const ji = nesting(loops[j], loops[i])
      if (ij === null || ji === null) return null // they cross
      if (ij && ji) return null // coincident
      inside[i][j] = ij
      inside[j][i] = ji
    }
  }

  const depth = inside.map((row) => row.filter(Boolean).length)
  // A loop's parent: the container one level up (the smallest one around it).
  const parent = loops.map((_, i) => {
    let best = -1
    for (let j = 0; j < n; j++) {
      if (inside[i][j] && depth[j] === depth[i] - 1) {
        if (best >= 0) return -2 // two containers at one level: not a nesting tree
        best = j
      }
    }
    return best
  })
  if (parent.some((p, i) => p === -2 || (depth[i] > 0 && p < 0))) return null

  if (fillRule === 'nonzero') {
    for (let i = 0; i < n; i++) {
      if (depth[i] % 2 === 1 && Math.sign(loops[i].area) === Math.sign(loops[parent[i]].area)) return null
    }
  }

  // Union-find over loops: a hole joins its outline, and touching loops join each other.
  const root = loops.map((_, i) => i)
  const find = (i: number): number => {
    while (root[i] !== i) {
      root[i] = root[root[i]]
      i = root[i]
    }
    return i
  }
  const join = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) root[Math.max(ra, rb)] = Math.min(ra, rb)
  }
  for (let i = 0; i < n; i++) if (depth[i] % 2 === 1) join(i, parent[i])
  if (touch > 0) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (find(i) === find(j) || !boxesOverlap(loops[i].box, loops[j].box, touch)) continue
        if (loopsTouch(loops[i], loops[j], touch)) join(i, j)
      }
    }
  }

  // Pieces in the order their first subpath came; each keeps the original order inside.
  const pieces: SubPath[][] = []
  const pieceOf = new Map<number, SubPath[]>()
  for (let i = 0; i < n; i++) {
    const r = find(i)
    let piece = pieceOf.get(r)
    if (!piece) {
      piece = []
      pieceOf.set(r, piece)
      pieces.push(piece)
    }
    piece.push(loops[i].sp)
  }
  return pieces.length >= 2 ? pieces : null
}

/** Whether any point of either loop's outline comes within `tol` of the other's. */
function loopsTouch(a: Loop, b: Loop, tol: number): boolean {
  const tol2 = tol * tol
  for (const p of a.poly) if (nearBoundary(p, b.poly, tol2)) return true
  for (const p of b.poly) if (nearBoundary(p, a.poly, tol2)) return true
  return false
}

function toLoop(sp: SubPath): Loop {
  const poly: Vec[] = []
  // Every flattened point but the anchors (two loops of one region may touch there).
  const between: Vec[] = []
  const count = segmentCount(sp)
  for (let seg = 0; seg < count; seg++) {
    const { p0, c1, c2, p3 } = segmentControls(sp, seg)
    for (let k = 0; k < FLAT; k++) {
      const pt = cubicAt(p0, c1, c2, p3, k / FLAT)
      poly.push(pt)
      if (k > 0) between.push(pt)
    }
  }
  let area = 0
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k]
    const q = poly[(k + 1) % poly.length]
    area += p.x * q.y - q.x * p.y
    if (p.x < x0) x0 = p.x
    if (p.x > x1) x1 = p.x
    if (p.y < y0) y0 = p.y
    if (p.y > y1) y1 = p.y
  }
  const step = Math.max(1, between.length / SAMPLES)
  const samples: Vec[] = []
  for (let s = 0; s < between.length; s += step) samples.push(between[Math.floor(s)])
  return { sp, poly, area: area / 2, box: { x0, y0, x1, y1 }, samples }
}

function boxesOverlap(a: Loop['box'], b: Loop['box'], pad = 0): boolean {
  return a.x0 <= b.x1 + pad && b.x0 <= a.x1 + pad && a.y0 <= b.y1 + pad && b.y0 <= a.y1 + pad
}

/**
 * Whether loop `a` lies inside loop `b`: true / false when every sample clear of
 * b's boundary agrees, null when they disagree (the loops cross) or none is clear.
 */
function nesting(a: Loop, b: Loop): boolean | null {
  const size = Math.max(b.box.x1 - b.box.x0, b.box.y1 - b.box.y0)
  const tol2 = (size * 1e-6) ** 2
  let inCount = 0
  let outCount = 0
  for (const p of a.samples) {
    if (nearBoundary(p, b.poly, tol2)) continue
    if (pointInPolygon(p, b.poly)) inCount++
    else outCount++
  }
  if (inCount > 0 && outCount > 0) return null
  if (inCount === 0 && outCount === 0) return null
  return inCount > 0
}

function pointInPolygon(p: Vec, poly: readonly Vec[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function nearBoundary(p: Vec, poly: readonly Vec[], tol2: number): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]
    const b = poly[i]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0
    const ex = a.x + t * dx - p.x
    const ey = a.y + t * dy - p.y
    if (ex * ex + ey * ey <= tol2) return true
  }
  return false
}
