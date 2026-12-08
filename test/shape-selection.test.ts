// The Vectorize studio's selection (shapeSelection.ts): whole paths or single
// shapes of them, several at once. A shape is what Separate shapes writes as one
// <path>, so a shape picked on the canvas is exactly one path in the exported file.
//
//   node --test test/shape-selection.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  docWithSelection,
  NO_SELECTION,
  pickItem,
  pickShape,
  primaryPath,
  selectedShapeCount,
  shapeAt,
  shapePieces,
  shapeSeeds,
} from '../src/lib/path/shapeSelection.ts'
import { serializeTrace, svgPathCount } from '../src/lib/path/model.ts'
import { tracePlanar } from '../src/lib/trace/planarAssemble.ts'
import { materializeDoc } from '../src/lib/path/topology.ts'
import { removeRegionAndHeal } from '../src/lib/path/topologyEdit.ts'
import type { EditableDoc, PathItem, PathNode, SubPath } from '../src/lib/path/types.ts'

const corner = (x: number, y: number): PathNode => ({ x, y, hIn: null, hOut: null, kind: 'corner' })

function square(x: number, y: number, s: number, ccw = true): SubPath {
  const pts = [corner(x, y), corner(x + s, y), corner(x + s, y + s), corner(x, y + s)]
  return { closed: true, nodes: ccw ? pts : pts.reverse() }
}

function pathItem(id: string, subPaths: SubPath[], fill = '#123456'): PathItem {
  return { kind: 'path', id, fill, fillRule: 'nonzero', subPaths, visible: true }
}

const VB = [0, 0, 100, 100]

// A blob, a ring (outline + hole) with an island in its hole, another blob.
const ringItem = pathItem('a', [
  square(5, 5, 10),
  square(30, 30, 40),
  square(40, 40, 20, false),
  square(45, 45, 10),
  square(80, 5, 10),
])
const other = pathItem('b', [square(5, 80, 10)], '#ff0000')
const doc: EditableDoc = { viewBox: [0, 0, 100, 100], items: [ringItem, other] } as unknown as EditableDoc

test('shapes are the pieces Separate shapes writes: outline with its holes, island apart', () => {
  assert.deepEqual(shapePieces(ringItem, VB), [[0], [1, 2], [3], [4]])
  assert.deepEqual(shapePieces(other, VB), [[0]])
})

test('shapeAt finds the shape under a point, a hole belongs to nobody', () => {
  assert.equal(shapeAt(ringItem, { x: 10, y: 10 }, VB), 0)
  assert.equal(shapeAt(ringItem, { x: 35, y: 50 }, VB), 1) // the ring's body
  assert.equal(shapeAt(ringItem, { x: 50, y: 50 }, VB), 2) // the island
  assert.equal(shapeAt(ringItem, { x: 42, y: 50 }, VB, false), -1) // in the hole
  // A click on the rim (just outside) goes to the nearest shape.
  assert.equal(shapeAt(ringItem, { x: 90.4, y: 10 }, VB), 3)
})

test('a plain click replaces, an additive one toggles', () => {
  let sel = pickShape(NO_SELECTION, 'a', 0, false)
  sel = pickShape(sel, 'a', 3, true)
  sel = pickShape(sel, 'b', 0, true)
  assert.deepEqual([...(sel.get('a') as Set<number>)], [0, 3])
  assert.equal(primaryPath(sel), null)
  assert.equal(selectedShapeCount(doc, sel), 3)
  sel = pickShape(sel, 'a', 0, true)
  sel = pickShape(sel, 'b', 0, true)
  assert.deepEqual([...(sel.get('a') as Set<number>)], [3])
  assert.equal(primaryPath(sel), 'a')
  sel = pickShape(sel, 'a', 1, false)
  assert.deepEqual([...(sel.get('a') as Set<number>)], [1])
})

test('a whole path: picked from the list, toggled additively, counted by its shapes', () => {
  let sel = pickItem(NO_SELECTION, 'a')
  assert.equal(sel.get('a'), 'all')
  assert.equal(selectedShapeCount(doc, sel), 4)
  sel = pickItem(sel, 'b', true)
  assert.equal(sel.size, 2)
  sel = pickItem(sel, 'a', true)
  assert.deepEqual([...sel.keys()], ['b'])
  // An additive shape click on a whole path takes the path out.
  assert.equal(pickShape(pickItem(NO_SELECTION, 'a'), 'a', 1, true).size, 0)
  assert.equal(pickItem(sel, null).size, 0)
})

test('the export writes exactly the picked shapes, in place', () => {
  const sel = pickShape(pickShape(NO_SELECTION, 'a', 1, false), 'b', 0, true)
  const part = docWithSelection(doc, sel)
  assert.ok(part)
  assert.deepEqual(part.viewBox, doc.viewBox)
  const a = part.items.find((it) => it.id === 'a') as PathItem
  assert.equal(a.subPaths.length, 2) // the ring: outline + hole, no island
  assert.equal(a.subPaths[0], ringItem.subPaths[1])
  assert.ok(part.items.some((it) => it.id === 'b'))
  // Separate shapes on: one <path> per picked shape.
  assert.equal(svgPathCount(serializeTrace(part, { separateShapes: true })), 2)
  // Only the island: the item without `loops`, one subpath.
  const island = docWithSelection(doc, pickShape(NO_SELECTION, 'a', 2, false))
  assert.ok(island)
  assert.equal((island.items[0] as PathItem).subPaths.length, 1)
  assert.equal(docWithSelection(doc, NO_SELECTION), null)
  assert.equal(docWithSelection(doc, pickItem(NO_SELECTION, 'gone')), null)
})

test('a seed for remove & heal sits in the outline, not in its hole or the island', () => {
  const [seed] = shapeSeeds(ringItem, shapePieces(ringItem, VB)[1])
  assert.ok(seed)
  assert.equal(shapeAt(ringItem, seed, VB, false), 1)
  assert.deepEqual(shapeSeeds(ringItem, [3]).length, 1)
})

test('deleting one picked shape heals that blob and leaves the other', () => {
  // Two blobs of label 1 on a label-0 ground.
  const w = 16
  const h = 8
  const labels = new Int32Array(w * h)
  for (let y = 2; y < 6; y++) {
    for (let x = 2; x < 6; x++) labels[y * w + x] = 1
    for (let x = 10; x < 14; x++) labels[y * w + x] = 1
  }
  const trace = tracePlanar(labels, w, h)
  const items: PathItem[] = [...trace.loopsByLabel.keys()]
    .filter((l) => l >= 0)
    .sort((a, b) => a - b)
    .map((l) => ({
      kind: 'path',
      id: `r${l}`,
      fill: l ? '#000000' : '#ffffff',
      fillRule: 'nonzero',
      loops: trace.loopsByLabel.get(l)!,
      subPaths: [],
      visible: true,
    }))
  const d = materializeDoc({
    viewBox: [0, 0, w, h],
    items,
    topology: { vertices: trace.vertices, edges: trace.edges },
  })
  const blobs = d.items.find((it) => it.id === 'r1') as PathItem
  const pieces = shapePieces(blobs, d.viewBox)
  assert.equal(pieces.length, 2)
  const right = shapeAt(blobs, { x: 12, y: 4 }, d.viewBox)
  let next = d
  for (const seed of shapeSeeds(blobs, pieces[right])) next = removeRegionAndHeal(next, 'r1', seed)
  assert.notEqual(next, d)
  const left = next.items.find((it) => it.id === 'r1') as PathItem
  assert.equal(left.subPaths.length, 1)
  assert.equal(shapeAt(left, { x: 4, y: 4 }, next.viewBox, false), 0)
  assert.equal(shapeAt(left, { x: 12, y: 4 }, next.viewBox, false), -1)
})
