// Splitting a sheet again must not cost the user their work (lib/sheet/resplit).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canRetrace, carryOver, needsTrace, outOfDate, type TileWork } from '../src/lib/sheet/resplit.ts'

const tile = (id: string, x: number, more: Partial<TileWork> = {}): TileWork => ({
  id,
  name: id,
  rect: { x, y: 0, w: 100, h: 100 },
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
/** A tile traced from the box it has. */
const traced = (id: string, x: number, more: Partial<TileWork> = {}): TileWork =>
  tile(id, x, { doc: `doc ${id}`, tracedRect: { x, y: 0, w: 100, h: 100 }, ...more })

test('an unchanged box keeps its trace, and it is still up to date', () => {
  const { tiles, lost } = carryOver([traced('a', 0), traced('b', 200)], [tile('a', 0), tile('b', 200)])
  assert.deepEqual(
    tiles.map((t) => [t.id, t.doc, outOfDate(t)]),
    [
      ['a', 'doc a', false],
      ['b', 'doc b', false],
    ],
  )
  assert.equal(lost.length, 0)
})

test('a box that only grew keeps its trace, out of date', () => {
  const grown = tile('a', 0, { rect: { x: -10, y: -10, w: 120, h: 120 } })
  const { tiles } = carryOver([traced('a', 0)], [grown])
  assert.equal(tiles[0].doc, 'doc a')
  assert.deepEqual(tiles[0].rect, grown.rect)
  assert.equal(outOfDate(tiles[0]), true)
  assert.equal(needsTrace(tiles[0]), true)
})

test('traces follow the icon, not the id', () => {
  const { tiles } = carryOver([traced('a', 0), traced('b', 200)], [tile('a', 200), tile('b', 400)])
  assert.deepEqual(
    tiles.map((t) => t.doc),
    ['doc b', null],
  )
  assert.equal(new Set(tiles.map((t) => t.id)).size, 2)
})

test('a drawn box and an edited icon stay where they are', () => {
  const before = [
    traced('a', 0, { edited: true }),
    tile('b', 200),
    tile('drawn', 1000, { manual: true, rect: { x: 1000, y: 0, w: 40, h: 40 } }),
  ]
  const { tiles, lost } = carryOver(before, [
    tile('a', 0, { rect: { x: -20, y: -20, w: 140, h: 140 } }),
    tile('b', 200),
  ])
  assert.deepEqual(
    tiles.map((t) => t.id),
    ['a', 'b', 'drawn'],
  )
  assert.deepEqual(tiles[0].rect, before[0].rect)
  assert.equal(lost.length, 0)
})

test('what finds no box is reported, and comes back with its box', () => {
  const before = [traced('a', 0), traced('b', 200)]
  const merged = tile('a', 0, { rect: { x: 0, y: 0, w: 300, h: 100 } })
  const first = carryOver(before, [merged])
  assert.equal(first.lost.length, 2)
  assert.equal(first.tiles[0].doc, null)

  const second = carryOver([...first.tiles, ...before], [tile('a', 0), tile('b', 200)])
  assert.deepEqual(
    second.tiles.map((t) => t.doc),
    ['doc a', 'doc b'],
  )
  assert.equal(second.lost.length, 0)
})

test('a tile listed twice is neither doubled nor reported lost', () => {
  const live = [traced('a', 0, { manual: true }), traced('b', 200)]
  const { tiles, lost } = carryOver([...live, ...live], [tile('a', 0), tile('b', 200)])
  assert.equal(tiles.length, 2)
  assert.equal(lost.length, 0)
})

test('a left-out icon stays left out, and an empty box is nothing to lose', () => {
  const { tiles, lost } = carryOver([tile('a', 0, { included: false }), tile('b', 500)], [tile('a', 0)])
  assert.equal(tiles[0].included, false)
  assert.equal(lost.length, 0)
})

test('Re-trace all leaves an edited icon alone until its box moves', () => {
  const edited = traced('a', 0, { edited: true })
  assert.equal(canRetrace(edited), false)
  assert.equal(canRetrace({ ...edited, rect: { x: 5, y: 0, w: 100, h: 100 } }), true)
  assert.equal(canRetrace(traced('b', 0)), true)
  assert.equal(canRetrace(traced('c', 0, { included: false })), false)
})
