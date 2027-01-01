// CENTRELINE ground-truth gate: trace every line-art fixture as strokes and score it
// against THE STROKES THAT MADE THE PIXELS (bench/lineArtGround.ts + centerlineScore.ts).
//
//   node --test test/centerline-gate.test.ts
//
// The same contract as test/truth-gate.test.ts: every number is an absolute distance
// from correct — centreline chamfer, width error, topology deltas, fill IoU, and the
// trace RENDERED against the source in ΔE — so an improvement moves further inside a
// limit and nothing is ever re-blessed. `KNOWN_DEFECTS` is a boolean list: a case not on
// it must pass every gate; a case on it must still fail, or the entry is stale and the
// build says so. The list can only shrink.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { ensureImageData } from '../bench/nodeHarness.ts'
import { decodePng } from '../src/lib/png/decode.ts'
import { traceImage, DEFAULT_VECTORIZE_OPTIONS } from '../src/lib/trace/index.ts'
import { decideInkMode } from '../src/lib/traceInput/ink.ts'
import { AB_LINE_ART_CASES } from '../bench/abCorpus.ts'
import { scoreCenterline, centerlineTol } from '../bench/centerlineScore.ts'

ensureImageData()
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The gate's resolutions. 2048 is the A/B line lane's and the app's (an upload traces at
 * its own size times the mono upscale, up to the flat cap); 512 is where the fixtures'
 * widths span 2–18 px — the regime a small icon reaches after that upscale — and where
 * the engine was first measured. The pixel limits scale with the raster (`centerlineTol`).
 */
const RESOLUTIONS = [512, 2048]

/**
 * Cases that FAIL a gate today, and why. Each is a real, understood limit of the engine —
 * measured in docs/vectorization-benchmarks.md §39 — not a fault in the answer sheet.
 * Delete an entry the moment its case passes; the test will tell you when.
 */
const KNOWN_DEFECTS: Record<string, string> = {
  // All three came with the `spot` and `wiggle` gates (§51.5), which nothing had been held to before.
  'la-caps@2048': 'spot: a bevelled point (a miter past its limit) comes back round, half a width short of its corners',
  'la-score@2048': 'wiggle: 1–2 px hooks where a thin staff line starts on the corner of a thicker bar line',
  'la-cup@2048': 'wiggle: the two sides of the straw are one line that turns back at its tip',
}

for (const RES of RESOLUTIONS)
  for (const c of AB_LINE_ART_CASES) {
    test(`centreline gate: ${c.id} @${RES}`, async () => {
      const svg = readFileSync(join(root, c.path), 'utf8')
      const img = decodePng(
        new Resvg(svg, { fitTo: { mode: 'width', value: RES }, background: 'white' }).render().asPng(),
      )
      const plan = decideInkMode(img, 128, { colorMode: 'mono' })
      const doc = await traceImage(img as unknown as ImageData, {
        ...DEFAULT_VECTORIZE_OPTIONS,
        mode: 'mono',
        centerline: true,
        threshold: plan.threshold,
        invert: plan.invert,
      })
      const s = scoreCenterline(svg, doc, img, centerlineTol(RES))
      const line = `centre ${s.centreMean.toFixed(2)}/${s.centreP95.toFixed(2)} missed ${s.missedMean.toFixed(2)} width ${(s.widthErr * 100).toFixed(0)}% ends ${s.endsDelta} paths ${s.pathsDelta} turns ${s.turns} fills ${Number.isFinite(s.fillIoU) ? s.fillIoU.toFixed(2) : '—'} spot ${s.spot.toFixed(2)} at ${Math.round(s.spotAt.x)},${Math.round(s.spotAt.y)} wiggle ${s.wiggle.toFixed(0)}° ΔE ${s.deltaE.toFixed(2)}`
      const known = KNOWN_DEFECTS[`${c.id}@${RES}`]
      if (known) {
        assert.ok(
          s.failures.length > 0,
          `${c.id} @${RES} PASSES every gate now (${line}) — delete its KNOWN_DEFECTS entry: "${known}"`,
        )
        // An entry names the gates it fails ("missed: …", "centre, turns: …"); failing
        // any OTHER gate is a new defect hiding behind the old one. la-cup@2048 was listed
        // for `turns` when a weld cut away a third of its shaft, and nothing said so.
        const listed = known
          .slice(0, known.indexOf(':'))
          .split(',')
          .map((g) => g.trim())
        const fresh = s.failures.filter((g) => !listed.includes(g))
        assert.deepEqual(fresh, [], `${c.id} @${RES} fails [${fresh.join(', ')}] beyond its entry "${known}": ${line}`)
        return
      }
      assert.deepEqual(s.failures, [], `${c.id} @${RES} fails [${s.failures.join(', ')}]: ${line}`)
      // Every stroked path carries a width the stroke rasterizer can paint.
      for (const it of doc.items)
        if (it.kind === 'path' && it.stroke)
          assert.ok(it.stroke.width > 0 && it.fill === 'none', `${c.id}: ${it.id} is not a stroke-only path`)
    })
  }
