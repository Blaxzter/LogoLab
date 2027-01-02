// The small rules and messages behind the Cleanup tab (src/lib/cleanup/cleanupOps.ts):
//
//   node --test test/cleanup-ops.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureImageData } from '../bench/nodeHarness.ts'
import { cropPad } from '../src/lib/cleanup/bgRemove.ts'
import {
  aiProgressLabel,
  clickToolStatus,
  isFormField,
  trimBounds,
  workingSize,
} from '../src/lib/cleanup/cleanupOps.ts'

ensureImageData()

test('only fields that take text keep Space and Ctrl+Z: a slider does not', () => {
  class El {
    tagName: string
    type?: string
    isContentEditable = false
    constructor(tagName: string, type?: string) {
      this.tagName = tagName
      this.type = type
    }
  }
  const had = Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement')
  Object.defineProperty(globalThis, 'HTMLElement', { value: El, configurable: true })
  try {
    const field = (tag: string, type?: string) => isFormField(new El(tag, type) as unknown as EventTarget)
    for (const type of ['range', 'checkbox', 'color', 'file']) assert.equal(field('INPUT', type), false, type)
    for (const type of ['text', 'number', 'search']) assert.equal(field('INPUT', type), true, type)
    assert.equal(field('TEXTAREA'), true)
    assert.equal(field('BUTTON'), false)
    assert.equal(isFormField(null), false)
  } finally {
    if (had) Object.defineProperty(globalThis, 'HTMLElement', had)
    else delete (globalThis as { HTMLElement?: unknown }).HTMLElement
  }
})

test('an SVG is worked on at 1024 px or more, a raster never above its own size', () => {
  assert.deepEqual(workingSize(24, 24, true), { w: 1024, h: 1024 })
  assert.deepEqual(workingSize(48, 24, true), { w: 1024, h: 512 })
  assert.deepEqual(workingSize(1600, 800, true), { w: 1600, h: 800 })
  assert.deepEqual(workingSize(5000, 2500, true), { w: 2048, h: 1024 })
  assert.deepEqual(workingSize(24, 24, false), { w: 24, h: 24 })
  assert.deepEqual(workingSize(4096, 1024, false), { w: 2048, h: 512 })
})

test('a trim that is already padded as asked is tight, at any padding', () => {
  const img = new ImageData(20, 20)
  for (let y = 5; y < 12; y++) for (let x = 3; x < 14; x++) img.data[(y * 20 + x) * 4 + 3] = 255
  for (const pad of [0, 8]) {
    const bounds = trimBounds(img, pad)
    if (typeof bounds === 'string') assert.fail(`pad ${pad}: ${bounds}`)
    const trimmed = cropPad(img, bounds, pad)
    assert.equal(trimBounds(trimmed, pad), 'tight')
    assert.notEqual(trimBounds(trimmed, pad + 1), 'tight')
  }
  assert.equal(trimBounds(new ImageData(4, 4), 0), 'empty')
})

test('a click that removed nothing says why', () => {
  assert.match(clickToolStatus('magic', 0, true), /already transparent/)
  assert.match(clickToolStatus('magic', 0, false), /tolerance/)
})

test('the AI progress line names the model only once the model is what is loading', () => {
  // The config files finish first: 100% of a few kB.
  assert.equal(aiProgressLabel({ phase: 'download', percent: 100, total: 2000 }), 'Downloading AI model…')
  assert.equal(aiProgressLabel({ phase: 'download', percent: 34, total: 176e6 }), 'Downloading AI model (34%)')
  assert.match(aiProgressLabel({ phase: 'download', percent: 100, total: 176e6 }), /^Preparing/)
  assert.match(aiProgressLabel({ phase: 'process' }), /^Removing/)
})
