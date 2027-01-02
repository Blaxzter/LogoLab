// The palette sliders follow an undo of an opacity edit.
//
//   node --test test/palette-step.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paletteAfterStep } from '../src/components/vectorize/studio/paletteStep.ts'
import type { EditableDoc } from '../src/lib/path/types.ts'

const doc = (...fills: [string, number?][]): EditableDoc => ({
  viewBox: [0, 0, 10, 10],
  items: fills.map(([fill, fillOpacity], i) => ({
    kind: 'path',
    id: `p${i}`,
    fill,
    fillOpacity,
    fillRule: 'nonzero',
    subPaths: [],
    visible: true,
  })),
})
const red = { r: 255, g: 0, b: 0 }
const blue = { r: 0, g: 0, b: 255 }

test('undoing an opacity edit puts the swatch back, redoing applies it again', () => {
  const opaque = doc(['#ff0000'], ['#0000ff'])
  const faded = doc(['#ff0000', 60 / 255], ['#0000ff'])
  assert.deepEqual(paletteAfterStep([{ ...red, a: 60 }, blue], faded, opaque), [red, blue])
  assert.deepEqual(paletteAfterStep([red, blue], opaque, faded), [{ ...red, a: 60 }, blue])
})

test('any other step leaves the palette alone, and its identity with it', () => {
  // A palette the artwork does not show yet (a changed hue waiting for its trace) stays the user's.
  const palette = [
    { r: 1, g: 2, b: 3 },
    { ...blue, a: 128 },
  ]
  const before = doc(['#ff0000'], ['#0000ff', 128 / 255])
  assert.equal(paletteAfterStep(palette, before, doc(['#0000ff', 128 / 255])), palette)
})

test('the opacity of a stroked line counts like a fill', () => {
  const dashed = (opacity?: number): EditableDoc => {
    const d = doc(['none'])
    const [line] = d.items
    if (line.kind === 'path') line.stroke = { color: '#808080', width: 1, dash: [3, 2], opacity }
    return d
  }
  const grey = { r: 128, g: 128, b: 128 }
  assert.deepEqual(paletteAfterStep([grey], dashed(), dashed(0.4)), [{ ...grey, a: 102 }])
})
