// What the Vectorize studio has selected: whole paths (a colour each) or single
// SHAPES of them, several at once.
//
// A traced path is one colour, every blob of it a subpath. A "shape" here is what
// the download menu's Separate shapes writes as one `<path>`: an outline with its
// own holes, with shapes that touch kept together (`separateShapes`, the same
// `touch` the serializer uses). So a shape picked on the canvas is exactly one
// path in the exported file, and "Selected only" writes the shapes that were picked.
//
// A shape is named by its index into `shapePieces(item)`. That index is stable
// under node edits and moves (they keep the subpath list); a structural edit
// (remove & heal, a re-trace) clears the selection.

import { docWithOnly, isGroup, withChildren } from './docTree.ts'
import { cubicAt, segmentControls, segmentCount } from './geometry.ts'
import { separateShapes } from './separateShapes.ts'
import { removeRegionAndHeal } from './topologyEdit.ts'
import type { DocItem, EditableDoc, PathItem, SubPath, Vec } from './types.ts'

/** One path's part of the selection: all of it, or the shapes (indices into `shapePieces`). */
export type ItemPick = 'all' | ReadonlySet<number>
/** Path id → what of it is selected. Empty = nothing. */
export type ShapeSelection = ReadonlyMap<string, ItemPick>

export const NO_SELECTION: ShapeSelection = new Map()

/** Points per cubic when flattening for a hit test. */
const FLAT = 8

/** The `touch` distance the serializer splits with (model.ts serializeItems). */
function touchFor(viewBox: readonly number[]): number {
  return Math.max(Math.abs(viewBox[2]), Math.abs(viewBox[3])) / 512
}

const piecesCache = new WeakMap<PathItem, { touch: number; pieces: number[][] }>()

/**
 * The shapes of a path as subpath indices, one array per shape — the pieces
 * Separate shapes writes. A path that does not split is ONE shape of every subpath.
 */
export function shapePieces(item: PathItem, viewBox: readonly number[]): number[][] {
  const touch = touchFor(viewBox)
  const hit = piecesCache.get(item)
  if (hit && hit.touch === touch) return hit.pieces
  const split = separateShapes(item.subPaths, item.fillRule, item.fill, touch)
  let pieces: number[][]
  if (split) {
    const index = new Map<SubPath, number>(item.subPaths.map((sp, i) => [sp, i]))
    pieces = split.map((piece) => piece.map((sp) => index.get(sp) ?? -1).filter((i) => i >= 0))
  } else {
    pieces = [item.subPaths.map((_, i) => i)]
  }
  piecesCache.set(item, { touch, pieces })
  return pieces
}

function flatten(sp: SubPath): Vec[] {
  const out: Vec[] = []
  const count = segmentCount(sp)
  for (let seg = 0; seg < count; seg++) {
    const { p0, c1, c2, p3 } = segmentControls(sp, seg)
    for (let k = 0; k < FLAT; k++) out.push(cubicAt(p0, c1, c2, p3, k / FLAT))
  }
  if (count === 0 && sp.nodes.length > 0) out.push({ x: sp.nodes[0].x, y: sp.nodes[0].y })
  return out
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

function dist2ToPolyline(p: Vec, poly: readonly Vec[], closed: boolean): number {
  let best = Infinity
  const n = poly.length
  if (n === 1) return (poly[0].x - p.x) ** 2 + (poly[0].y - p.y) ** 2
  for (let i = 0; i < n - (closed ? 0 : 1); i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0
    const d = (a.x + t * dx - p.x) ** 2 + (a.y + t * dy - p.y) ** 2
    if (d < best) best = d
  }
  return best
}

/**
 * The shape of `item` under `pt`: the piece whose fill contains it (even-odd over
 * the piece's own loops, which is its fill: a piece is an outline with its holes).
 * With `nearest`, a point in no shape (a click on the anti-aliased rim, a stroke)
 * goes to the closest one; without, it is -1.
 */
export function shapeAt(item: PathItem, pt: Vec, viewBox: readonly number[], nearest = true): number {
  const pieces = shapePieces(item, viewBox)
  if (pieces.length === 1 && nearest) return 0
  const polys = item.subPaths.map(flatten)
  const strokeOnly = item.fill.trim().toLowerCase() === 'none'
  if (!strokeOnly) {
    for (let k = 0; k < pieces.length; k++) {
      let inside = false
      for (const i of pieces[k]) if (item.subPaths[i].closed && pointInPolygon(pt, polys[i])) inside = !inside
      if (inside) return k
    }
  }
  if (!nearest) return -1
  let best = -1
  let bestD = Infinity
  for (let k = 0; k < pieces.length; k++) {
    for (const i of pieces[k]) {
      if (polys[i].length === 0) continue
      const d = dist2ToPolyline(pt, polys[i], item.subPaths[i].closed)
      if (d < bestD) {
        bestD = d
        best = k
      }
    }
  }
  return best
}

/**
 * The topmost shape under `pt` in the whole document, for a click that did not land
 * on a path element (the Pan tool clicks through the drawing). A filled shape must
 * contain the point; a stroke counts within half its width, or `tol`.
 */
export function shapeUnder(doc: EditableDoc, pt: Vec, tol: number): { id: string; shape: number } | null {
  for (let i = doc.items.length - 1; i >= 0; i--) {
    const item = doc.items[i]
    if (item.kind !== 'path' || !item.visible) continue
    const strokeOnly = item.fill.trim().toLowerCase() === 'none'
    if (!strokeOnly) {
      const shape = shapeAt(item, pt, doc.viewBox, false)
      if (shape >= 0) return { id: item.id, shape }
    }
    const reach = Math.max(tol, (item.stroke?.width ?? 0) / 2)
    if (!item.stroke && !strokeOnly) continue
    const pieces = shapePieces(item, doc.viewBox)
    for (let k = pieces.length - 1; k >= 0; k--) {
      for (const s of pieces[k]) {
        const poly = flatten(item.subPaths[s])
        if (poly.length > 0 && dist2ToPolyline(pt, poly, item.subPaths[s].closed) <= reach * reach) {
          return { id: item.id, shape: k }
        }
      }
    }
  }
  return null
}

/**
 * The selection after a click on shape `shape` of path `id`. A plain click selects
 * that shape alone; an additive one (Shift / Ctrl / ⌘) toggles it — and on a path
 * selected whole, takes the whole path out (a single shape of a whole colour cannot
 * be "un-picked" without naming every other one).
 */
export function pickShape(sel: ShapeSelection, id: string, shape: number, additive: boolean): ShapeSelection {
  if (!additive) return new Map([[id, new Set([shape])]])
  const next = new Map(sel)
  const cur = sel.get(id)
  if (cur === 'all') next.delete(id)
  else if (cur?.has(shape)) {
    const rest = new Set(cur)
    rest.delete(shape)
    if (rest.size > 0) next.set(id, rest)
    else next.delete(id)
  } else next.set(id, new Set([...(cur ?? []), shape]))
  return next
}

/** The selection after picking a whole path (a row in the paths list). Additive toggles it. */
export function pickItem(sel: ShapeSelection, id: string | null, additive = false): ShapeSelection {
  if (id === null) return NO_SELECTION
  if (!additive) return new Map([[id, 'all']])
  const next = new Map(sel)
  if (sel.get(id) === 'all') next.delete(id)
  else next.set(id, 'all')
  return next
}

/** The one path selected, when only one is — the one node editing works on. */
export function primaryPath(sel: ShapeSelection): string | null {
  return sel.size === 1 ? (sel.keys().next().value ?? null) : null
}

/** How many shapes the selection covers (a whole path counts its shapes). */
export function selectedShapeCount(doc: EditableDoc, sel: ShapeSelection): number {
  let n = 0
  for (const [id, pick] of sel) {
    if (pick !== 'all') {
      n += pick.size
      continue
    }
    const item = findPath(doc.items, id)
    n += item ? shapePieces(item, doc.viewBox).length : 0
  }
  return n
}

function findPath(items: readonly DocItem[], id: string): PathItem | null {
  for (const it of items) {
    if (it.kind === 'path' && it.id === id) return it
    if (isGroup(it)) {
      const hit = findPath(it.children, id)
      if (hit) return hit
    }
  }
  return null
}

/** `item` cut down to the picked shapes, or null when none of them still exists. */
export function pathWithShapes(
  item: PathItem,
  shapes: ReadonlySet<number>,
  viewBox: readonly number[],
): PathItem | null {
  const pieces = shapePieces(item, viewBox)
  const keep = new Set<number>()
  for (const k of shapes) for (const i of pieces[k] ?? []) keep.add(i)
  if (keep.size === 0) return null
  if (keep.size === item.subPaths.length) return item
  // `loops` describes every subpath; a part of them is a plain path.
  const { loops: _loops, ...rest } = item
  return { ...rest, subPaths: item.subPaths.filter((_, i) => keep.has(i)) }
}

/**
 * The document with only the selection in it, for "Selected only": whole paths
 * kept, picked shapes cut out of theirs, viewBox unchanged so the part lands where
 * it was. Null when nothing selected is in the document.
 */
export function docWithSelection(doc: EditableDoc, sel: ShapeSelection): EditableDoc | null {
  if (sel.size === 0) return null
  const ids = new Set<string>()
  const trim = (list: readonly DocItem[]): DocItem[] =>
    list.map((it) => {
      if (isGroup(it)) return withChildren(it, trim(it.children))
      const pick = sel.get(it.id)
      if (!pick || it.kind !== 'path') {
        if (pick) ids.add(it.id)
        return it
      }
      if (pick === 'all') {
        ids.add(it.id)
        return it
      }
      const part = pathWithShapes(it, pick, doc.viewBox)
      if (!part) return it
      ids.add(it.id)
      return part
    })
  const items = trim(doc.items)
  if (ids.size === 0) return null
  return docWithOnly({ ...doc, items }, ids)
}

/**
 * Delete what is selected. A whole path goes (as its trash button does); a picked
 * shape of a planar region is dissolved and healed into its neighbour (remove &
 * heal, seeded inside each of its outlines), so the tiling stays closed; a picked
 * shape of a plain path is cut out of it. A shape the heal cannot remove stays.
 */
export function deleteSelection(doc: EditableDoc, sel: ShapeSelection): EditableDoc {
  let next = doc
  for (const [id, pick] of sel) {
    const item = doc.items.find((it): it is PathItem => it.kind === 'path' && it.id === id)
    if (pick !== 'all' && item) {
      const pieces = shapePieces(item, doc.viewBox)
      if (pick.size < pieces.length) {
        if (item.loops && doc.topology) {
          for (const k of pick)
            for (const seed of shapeSeeds(item, pieces[k] ?? [])) next = removeRegionAndHeal(next, id, seed)
        } else {
          const drop = new Set<number>()
          for (const k of pick) for (const i of pieces[k] ?? []) drop.add(i)
          const subPaths = item.subPaths.filter((_, i) => !drop.has(i))
          next = { ...next, items: next.items.map((it) => (it.id === id ? { ...item, subPaths } : it)) }
        }
        continue
      }
    }
    if (next.items.some((it) => it.id === id)) next = { ...next, items: next.items.filter((it) => it.id !== id) }
  }
  return next
}

/**
 * Points that each pick ONE outline of a shape for remove & heal: inside the
 * outline and inside no smaller loop of the path (a hole, or an island in a hole).
 * `findSection` dissolves the smallest outer ring containing its seed, so a point
 * in an island would remove the island instead. One point per outline of the
 * shape (shapes that touch are one shape of several outlines).
 */
export function shapeSeeds(item: PathItem, piece: readonly number[]): Vec[] {
  const polys = item.subPaths.map(flatten)
  const area = polys.map((poly) => {
    let a = 0
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k]
      const q = poly[(k + 1) % poly.length]
      a += p.x * q.y - q.x * p.y
    }
    return Math.abs(a / 2)
  })
  const sample = (i: number): Vec | null => {
    const poly = polys[i]
    if (poly.length < 2) return null
    const a = poly[0]
    const b = poly[1]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  const seeds: Vec[] = []
  for (const o of piece) {
    if (!item.subPaths[o].closed || polys[o].length < 3) continue
    // An outline lies inside an even number of the shape's other loops.
    const s = sample(o)
    if (!s) continue
    let depth = 0
    for (const j of piece) if (j !== o && polys[j].length >= 3 && pointInPolygon(s, polys[j])) depth++
    if (depth % 2 === 1) continue
    const seed = interiorPoint(o, polys, area)
    if (seed) seeds.push(seed)
  }
  return seeds
}

/** A point inside loop `o` and inside no loop smaller than it: the widest such run on a few scanlines. */
function interiorPoint(o: number, polys: readonly Vec[][], area: readonly number[]): Vec | null {
  const outline = polys[o]
  let y0 = Infinity
  let y1 = -Infinity
  for (const p of outline) {
    if (p.y < y0) y0 = p.y
    if (p.y > y1) y1 = p.y
  }
  const inner = polys.map((_, j) => j).filter((j) => j !== o && area[j] < area[o] && polys[j].length >= 3)
  for (const f of [0.5, 0.37, 0.63, 0.25, 0.75, 0.13, 0.87]) {
    // Off the exact fraction, so the scanline does not run through a row of vertices.
    const y = y0 + (y1 - y0) * f + (y1 - y0) * 1e-4
    const xs: number[] = []
    for (const j of [o, ...inner]) {
      const poly = polys[j]
      for (let i = 0, k = poly.length - 1; i < poly.length; k = i++) {
        const a = poly[i]
        const b = poly[k]
        if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
      }
    }
    xs.sort((a, b) => a - b)
    let best: Vec | null = null
    let bestW = 0
    for (let i = 0; i + 1 < xs.length; i++) {
      const w = xs[i + 1] - xs[i]
      if (w <= bestW) continue
      const m = { x: (xs[i] + xs[i + 1]) / 2, y }
      if (!pointInPolygon(m, outline)) continue
      if (inner.some((j) => pointInPolygon(m, polys[j]))) continue
      best = m
      bestW = w
    }
    if (best) return best
  }
  return null
}
