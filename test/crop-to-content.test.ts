// Cleanup's "Crop to content" download (cleanupOps.ts cropToContent): the cutout's
// alpha box plus the trim padding — and a crop only ever makes the image smaller.
//
//   node --test test/crop-to-content.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureImageData } from '../src/mcp/runtime.ts'
import { cropToContent } from '../src/lib/cleanup/cleanupOps.ts'

ensureImageData()

/** A w×h transparent image with an opaque rectangle. */
function image(w: number, h: number, box: { x: number; y: number; w: number; h: number }): ImageData {
  const img = new ImageData(w, h)
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) img.data[(y * w + x) * 4 + 3] = 255
  }
  return img
}

test('crops to the cutout plus the padding', () => {
  const out = cropToContent(image(100, 80, { x: 30, y: 20, w: 10, h: 5 }), 4)
  assert.equal(out.width, 18)
  assert.equal(out.height, 13)
})

test('never pads past the image edges', () => {
  // The cutout touches the left and top edges: the margin there is what the image has.
  const out = cropToContent(image(100, 80, { x: 0, y: 2, w: 10, h: 5 }), 4)
  assert.equal(out.width, 14)
  assert.equal(out.height, 11)
})

test('a crop that cuts nothing returns the image as it is, not a bigger one', () => {
  const full = image(64, 64, { x: 0, y: 0, w: 64, h: 64 })
  assert.equal(cropToContent(full, 16), full)
  const nearlyFull = image(64, 64, { x: 2, y: 2, w: 60, h: 60 })
  assert.equal(cropToContent(nearlyFull, 4), nearlyFull)
  const empty = new ImageData(8, 8)
  assert.equal(cropToContent(empty, 4), empty)
})
