// A shape with several fills (PathItem.overlays): the layered paint's translucent layers
// on the ONE outline they paint (issue #65). The SVG half (one outline, a `<use>` per fill,
// folded back on import) is in svg-import.test.ts, which carries the DOM it needs; this is
// everything else that paints or edits a path.
//
//   node --test test/path-overlays.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { EditableDoc, GradientFill, PathItem } from '../src/lib/path/types.ts'
import { rasterizeDoc } from '../src/lib/render/raster.ts'
import { docToPdf } from '../src/lib/export/vectorFormats.ts'
import { transformItem, translation } from '../src/lib/editor/transform.ts'
import { withAppearance } from '../src/lib/editor/appearance.ts'
import { sameFill } from '../src/lib/editor/paintMatch.ts'
import { setFill } from '../src/components/editor/editorDoc.ts'
import { forceColorDoc } from '../src/components/vectorize/studio/forceColorDoc.ts'

const ramp = (color: string, a0: number, a1: number, x2 = 40): GradientFill => ({
  type: 'linear',
  x1: 0,
  y1: 0,
  x2,
  y2: 0,
  stops: [
    { offset: 0, color, opacity: a0 },
    { offset: 1, color, opacity: a1 },
  ],
})
const square = (x: number, size: number) => [
  {
    closed: true,
    nodes: [
      { x, y: x, hIn: null, hOut: null, kind: 'corner' as const },
      { x: x + size, y: x, hIn: null, hOut: null, kind: 'corner' as const },
      { x: x + size, y: x + size, hIn: null, hOut: null, kind: 'corner' as const },
      { x, y: x + size, hIn: null, hOut: null, kind: 'corner' as const },
    ],
  },
]
const shape = (extra: Partial<PathItem> = {}): PathItem => ({
  kind: 'path',
  id: 'face',
  fill: '#336699',
  fillRule: 'nonzero',
  subPaths: square(4.3, 30),
  visible: true,
  overlays: [ramp('#ff0000', 0.6, 0), ramp('#ffff00', 0, 0.5)],
  ...extra,
})
const doc = (...items: PathItem[]): EditableDoc => ({ viewBox: [0, 0, 40, 40], items })
/** The form before PathItem.overlays: every overlay its own path with a copy of the outline. */
const copies = (p: PathItem): PathItem[] => [
  { ...p, overlays: undefined },
  ...(p.overlays ?? []).map((g, k) => ({ ...p, id: `${p.id}-glow-${k}`, overlays: undefined, gradient: g })),
]

test('a shape with fills renders as its copies did, anti-aliased rim included', () => {
  const p = shape()
  const a = rasterizeDoc(doc(p), 40, 40)
  const b = rasterizeDoc(doc(...copies(p)), 40, 40)
  assert.deepEqual(a, b)
  // And the fills are there: the red layer warms the left edge.
  const plain = rasterizeDoc(doc({ ...p, overlays: undefined }), 40, 40)
  const at = (px: Uint8ClampedArray, x: number, y: number) => px[(y * 40 + x) * 4]
  assert.ok(at(a, 6, 20) > at(plain, 6, 20) + 40, `red ${at(a, 6, 20)} over ${at(plain, 6, 20)}`)
})

test('the PDF paints every fill on the outline, then the stroke over them', () => {
  const stroke = { color: '#000000', width: 1, cap: 'butt' as const, join: 'miter' as const }
  const pdf = new TextDecoder('latin1').decode(docToPdf(doc(shape({ stroke }))))
  // Three fills (one flat, two patterns with a soft mask each), one stroke after them.
  assert.equal((pdf.match(/\/Pattern cs/g) ?? []).length, 2)
  assert.equal((pdf.match(/\/SM\d+ gs/g) ?? []).length, 2)
  const ops = pdf.split('\n')
  const lastFill = ops.lastIndexOf('f')
  const strokeAt = ops.indexOf('S')
  assert.ok(lastFill > 0 && strokeAt > lastFill, `stroke at ${strokeAt}, last fill at ${lastFill}`)
  assert.equal(ops.filter((o) => o === 'f').length, 3)
})

test('moving a shape moves its fills with it', () => {
  const moved = transformItem(shape(), translation(10, 5)) as PathItem
  const g = moved.overlays![0]
  assert.equal(g.type === 'linear' && g.x1, 10)
  assert.equal(g.type === 'linear' && g.y2, 5)
  assert.equal(moved.overlays!.length, 2)
})

test('the eyedropper copies the fills, refitted to the target', () => {
  const target: PathItem = { ...shape(), id: 't', overlays: undefined, subPaths: square(0, 15) }
  const painted = withAppearance(target, shape())
  assert.equal(painted.overlays?.length, 2)
  const g = painted.overlays![0]
  // The source's 30px square mapped onto the target's 15px one.
  assert.ok(g.type === 'linear' && Math.abs(g.x2 - (40 - 4.3) * 0.5) < 1e-9, JSON.stringify(g))
  assert.ok(sameFill(painted, shape()), 'same paint, placed elsewhere')
  assert.ok(!sameFill(target, shape()), 'no fills over it is a different paint')
  // A shape that already looks like the source is not a change.
  const same = shape()
  assert.equal(withAppearance(same, shape({ id: 'twin' })), same)
})

test('recolouring to a solid drops the fills with the gradient', () => {
  const d = setFill(doc(shape({ gradient: ramp('#0000ff', 1, 1) })), new Set(['face']), '#123456')
  const p = d.items[0] as PathItem
  assert.equal(p.fill, '#123456')
  assert.equal(p.gradient, undefined)
  assert.equal(p.overlays, undefined)
  const forced = forceColorDoc(doc(shape()), '#000000').items[0] as PathItem
  assert.equal(forced.overlays, undefined)
})
