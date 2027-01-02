// Where the download menu opens: under its button, or above it on a phone's bottom bar.
//
//   node --test test/dropdown-place.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { placeDropdown } from '../src/components/ui/menuPlace.ts'

const button = (left: number, top: number) => ({ left, top, right: left + 100, bottom: top + 40 })

test('opens under the button, right edges in line', () => {
  assert.deepEqual(placeDropdown(button(1000, 60), 300, 400, 1440, 900), { left: 800, top: 106, maxHeight: 786 })
})

test('opens above a button at the bottom of the screen', () => {
  const p = placeDropdown(button(270, 790), 300, 400, 390, 844)
  assert.equal(p.top + 400, 784, 'its bottom edge sits just over the button')
  assert.ok(p.left >= 8 && p.left + 300 <= 382, 'and inside the screen')
})

test('a menu that fits on neither side takes the roomier one and scrolls there', () => {
  const p = placeDropdown(button(200, 100), 300, 700, 800, 500)
  assert.deepEqual([p.top, p.maxHeight], [146, 346])
  const up = placeDropdown(button(200, 400), 300, 700, 800, 500)
  assert.deepEqual([up.top, up.maxHeight], [8, 386])
})
