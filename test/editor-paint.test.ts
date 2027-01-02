// What the editor says about paint and outlines: the document palette (which the
// status bar counts), a gradient's swatch, and where a click counts as being ON
// an outline rather than inside a shape.
//
//   node --test test/editor-paint.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { EditableDoc, PathItem } from '../src/lib/path/types.ts'
import { docPalette, gradientCss } from '../src/components/editor/editorDoc.ts'
import { itemHitBy, onOutline } from '../src/lib/editor/hitTest.ts'

const square = (id: string, extra: Partial<PathItem> = {}): PathItem => ({
  kind: 'path',
  id,
  fill: '#ff0000',
  fillRule: 'nonzero',
  visible: true,
  subPaths: [
    {
      closed: true,
      nodes: [
        { x: 0, y: 0, type: 'corner' },
        { x: 100, y: 0, type: 'corner' },
        { x: 100, y: 100, type: 'corner' },
        { x: 0, y: 100, type: 'corner' },
      ],
    },
  ],
  ...extra,
})

const doc = (...items: PathItem[]): EditableDoc => ({ viewBox: { x: 0, y: 0, w: 100, h: 100 }, items }) as EditableDoc

const gradient: NonNullable<PathItem['gradient']> = {
  type: 'linear',
  x1: 0,
  y1: 0,
  x2: 100,
  y2: 0,
  stops: [
    { offset: 0, color: '#0000ff' },
    { offset: 1, color: '#00ff00', opacity: 0.5 },
  ],
}

test('the palette holds fills, strokes and gradient stops, each path counted once per color', () => {
  const stroke = { color: '#FF0000', width: 2 } as PathItem['stroke']
  const palette = docPalette(
    doc(
      square('a', { stroke }),
      square('b'),
      square('c', { fill: 'none', stroke: { ...stroke!, color: '#111111' } }),
      // The fill under a gradient is only its fallback: nobody sees that color.
      square('d', { fill: '#abcdef', gradient }),
    ),
  )
  assert.deepEqual(palette[0], { color: '#ff0000', count: 2 })
  assert.deepEqual(palette.map((p) => p.color).sort(), ['#0000ff', '#00ff00', '#111111', '#ff0000'])
})

test("a gradient's swatch runs the way the gradient does", () => {
  assert.match(gradientCss(gradient), /^linear-gradient\(90deg, .*#0000ff 100%.* 0%, .*#00ff00 50%.* 100%\)$/)
  assert.match(gradientCss({ ...gradient, x2: 0, y2: 100 }), /^linear-gradient\(180deg/)
})

test('the outline is not the inside of a filled shape', () => {
  const item = square('a')
  assert.equal(onOutline(item, { x: 50, y: 50 }, 5), false)
  assert.equal(itemHitBy(item, { x: 50, y: 50 }, 5), true)
  assert.equal(onOutline(item, { x: 50, y: 4 }, 5), true)
  assert.equal(onOutline(item, { x: 50, y: 8 }, 5), false)
  // The ink of a wide stroke counts as the outline.
  assert.equal(
    onOutline({ ...item, stroke: { color: '#000', width: 10 } as PathItem['stroke'] }, { x: 50, y: 8 }, 5),
    true,
  )
})
