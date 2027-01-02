// The cleanup canvas's undo/redo (src/components/cleanup/cleanupHistory.ts):
// the pins travel with the pixels they were placed on.
//
//   node --test test/cleanup-history.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureImageData } from '../bench/nodeHarness.ts'
import {
  dropPins,
  emptyHistory,
  HISTORY_LIMIT,
  record,
  step,
  type Snapshot,
} from '../src/components/cleanup/cleanupHistory.ts'
import type { KeepRemoveMarker } from '../src/lib/cleanup/cleanupOps.ts'

ensureImageData()

const pin = (x: number): KeepRemoveMarker => ({ x, y: 0, kind: 'remove' })
const state = (pins: KeepRemoveMarker[] = [], ox = 0): Snapshot => ({
  img: new ImageData(1, 1),
  origin: { ox, oy: 0 },
  pins,
})

test('undoing a marker takes its pin along, and redo brings it back', () => {
  const h = emptyHistory()
  const before = state()
  const after = state([pin(0.5)])
  record(h, before)
  assert.equal(step(h, 'undo', after), before)
  assert.equal(step(h, 'undo', before), null, 'nothing further back')
  assert.equal(step(h, 'redo', before), after)
  assert.deepEqual([h.undo.length, h.redo.length], [1, 0])
})

test('undoing a trim restores the pins and the origin it had', () => {
  const h = emptyHistory()
  record(h, state([pin(0.2)], 3))
  const back = step(h, 'undo', state([], 9))
  assert.deepEqual(back?.pins, [pin(0.2)])
  assert.equal(back?.origin.ox, 3)
})

test('a new change drops the redo steps, and the stack is capped', () => {
  const h = emptyHistory()
  for (let i = 0; i < HISTORY_LIMIT + 5; i++) record(h, state([], i))
  assert.equal(h.undo.length, HISTORY_LIMIT)
  assert.equal(h.undo[0].origin.ox, 5, 'the oldest went first')
  step(h, 'undo', state())
  assert.equal(h.redo.length, 1)
  record(h, state())
  assert.equal(h.redo.length, 0)
})

test('cleared pins do not come back with an undo or a redo', () => {
  const h = emptyHistory()
  record(h, state([pin(0.1)]))
  record(h, state([pin(0.1), pin(0.2)]))
  step(h, 'undo', state([pin(0.3)]))
  dropPins(h)
  assert.ok([...h.undo, ...h.redo].every((s) => s.pins.length === 0))
})
