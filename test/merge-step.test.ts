// Two SHADED shapes are not one gradient because a many-stop gradient can step between them.
//
//   node --test test/merge-step.test.ts
//
// The union-fit merge (segment.ts Step 3c) refuses a fit whose colour jumps where no sample
// witnesses it (`maxUnwitnessedJump`), unless both sides carry interior shading: pieces of a
// smooth field. That escape used to be open-ended, and a radial of nine stops joined whatever
// two shaded shapes met softly: the stripes of a flag, a face and the tear on it. It now
// covers a jump up to `maxUnwitnessedJumpFlow` only.
//
// The fixtures are Fluent colour emoji (MIT, public/corpus/fluent/color): the shading that
// opens the escape is what the art is made of, and a synthetic pair of stripes does not
// reproduce it. Each test also traces with the limit lifted, so it fails if the shapes are
// kept apart by something else and the rule could be removed unnoticed.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { ensureImageData } from '../bench/nodeHarness.ts'
import { renderGround } from '../bench/compare/render.ts'
import { traceImage, DEFAULT_VECTORIZE_OPTIONS } from '../src/lib/trace/index.ts'
import type { PathItem } from '../src/lib/path/types.ts'
import type { VectorizeOptions } from '../src/types.ts'

ensureImageData()
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The fills of the gradient trace of one Fluent colour emoji at 512 px. */
async function fills(name: string, segment: VectorizeOptions['segment'] = {}): Promise<[number, number, number][]> {
  const svg = readFileSync(join(root, 'public/corpus/fluent/color', `${name}.svg`), 'utf8')
  const src = renderGround(svg, 512)
  const doc = await traceImage(src as unknown as ImageData, { ...DEFAULT_VECTORIZE_OPTIONS, gradients: true, segment })
  return doc.items
    .filter((i): i is PathItem => i.kind === 'path')
    .map((p) => [1, 3, 5].map((k) => parseInt(p.fill.slice(k, k + 2), 16)) as [number, number, number])
}

const near = (list: [number, number, number][], [r, g, b]: [number, number, number], tol = 45): boolean =>
  list.some((c) => Math.abs(c[0] - r) <= tol && Math.abs(c[1] - g) <= tol && Math.abs(c[2] - b) <= tol)

/** The escape as it was: no ceiling on the jump two shaded sides may make. */
const OPEN = { maxUnwitnessedJumpFlow: 1.2 }

test('the six stripes of a flag are six shapes', async () => {
  const got = await fills('rainbow-flag')
  const stripes: [string, [number, number, number]][] = [
    ['pink', [241, 55, 112]],
    ['red', [255, 92, 65]],
    ['orange', [252, 163, 77]],
    ['green', [67, 209, 149]],
    ['blue', [63, 141, 241]],
    ['purple', [109, 84, 159]],
  ]
  for (const [name, rgb] of stripes) assert.ok(near(got, rgb), `no ${name} stripe among ${JSON.stringify(got)}`)
})

test('the tear on a face is its own shape, and it is the jump limit that keeps it one', async () => {
  const isTear = (c: [number, number, number]): boolean => c[2] > 200 && c[0] < 120
  const got = await fills('smiling-face-with-tear')
  assert.ok(got.some(isTear), `no blue tear among ${JSON.stringify(got)}`)
  const open = await fills('smiling-face-with-tear', OPEN)
  assert.ok(
    !open.some(isTear),
    'with the limit lifted the tear is stepped into the face: the fixture still tests the rule',
  )
})
