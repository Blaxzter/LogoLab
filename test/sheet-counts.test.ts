// What the sheet's buttons say (components/sheet/counts).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { downloadLabel, sheetCounts, traceLabel, traceLabelShort } from '../src/components/sheet/counts.ts'
import type { TileWork } from '../src/lib/sheet/resplit.ts'

const rect = { x: 0, y: 0, w: 10, h: 10 }
const tile = (more: Partial<TileWork> = {}): TileWork => ({
  id: 't',
  name: 't',
  rect,
  kind: 'icon',
  included: true,
  doc: null,
  stale: false,
  tracedRect: null,
  edited: false,
  manual: false,
  renamed: false,
  caption: null,
  ...more,
})
const done = (more: Partial<TileWork> = {}) => tile({ doc: {}, tracedRect: rect, ...more })
const svg = { svg: true, png: false }

test('the trace button names what a press would run', () => {
  const label = (tiles: TileWork[]) => traceLabel(sheetCounts(tiles, svg))
  assert.equal(label([]), 'No icons to trace')
  assert.equal(label([tile({ included: false })]), 'No icons to trace')
  assert.equal(label([tile()]), 'Trace 1 icon')
  assert.equal(label([tile(), tile()]), 'Trace 2 icons')
  assert.equal(label([done(), tile(), tile()]), 'Trace the remaining 2')
  assert.equal(label([done(), done({ stale: true })]), 'Re-trace 1 out of date')
  assert.equal(label([done({ stale: true }), tile()]), 'Trace 2 icons')
  assert.equal(label([done(), done()]), 'Re-trace all')
  assert.equal(traceLabelShort(sheetCounts([done(), tile()], svg)), 'Trace 1')
})

test('the download says how many files, and when the set is incomplete', () => {
  const label = (tiles: TileWork[], e = svg) => downloadLabel(sheetCounts(tiles, e), e)
  assert.equal(label([done(), done()]), 'Download zip (2)')
  assert.equal(label([done(), tile(), tile()]), 'Download zip (1 of 3)')
  assert.equal(label([done(), done()], { svg: true, png: true }), 'Download zip (4)')
  assert.equal(label([tile()]), 'Download zip')
})

test('icons edited by hand are not in "Re-trace all"', () => {
  const c = sheetCounts([done({ edited: true }), done()], svg)
  assert.equal(c.pending, 0)
  assert.equal(c.retraceable, 1)
})
