// The layered paint (src/lib/trace/paintLayers.ts, issue #65): a colour field that runs in
// several directions at once is fitted as a base gradient under translucent one-colour
// gradients, because no single SVG ramp holds it.
//
//   node --test test/paint-layers.test.ts
//
// What is pinned here: the fit recovers a field built that way; it adds NOTHING to a field a
// single ramp already explains (a layer nobody needs is three more paths in the file); what
// it emits is what SVG can paint (one colour per overlay, opacities in range, offsets rising);
// and the caller's veto is final.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitLayers, DEFAULT_LAYER_FIT } from '../src/lib/trace/paintLayers.ts'
import { sampleGlowStack, sampleGradient, type GlowStack, type RegionSamples } from '../src/lib/trace/gradientSample.ts'
import { fitBestGradient, fitPaintLadder } from '../src/lib/trace/gradient.ts'
import { srgbToLab, deltaE76 } from '../src/lib/trace/lab.ts'
import type { GradientFill } from '../src/lib/path/types.ts'

const W = 96

/** Sample a W×W field into RegionSamples, every `step`-th pixel. */
function field(color: (x: number, y: number) => [number, number, number], step = 2): RegionSamples {
  const xs: number[] = []
  const ys: number[] = []
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  for (let y = 0; y < W; y += step) {
    for (let x = 0; x < W; x += step) {
      const [r, g, b] = color(x, y)
      xs.push(x)
      ys.push(y)
      rs.push(r)
      gs.push(g)
      bs.push(b)
    }
  }
  return {
    xs: Float64Array.from(xs),
    ys: Float64Array.from(ys),
    rs: Float64Array.from(rs),
    gs: Float64Array.from(gs),
    bs: Float64Array.from(bs),
    n: xs.length,
  }
}

const meanLab = (s: RegionSamples, ev: (x: number, y: number) => [number, number, number]): number => {
  let sum = 0
  for (let i = 0; i < s.n; i++) {
    const [r, g, b] = ev(s.xs[i], s.ys[i])
    sum += deltaE76(srgbToLab(s.rs[i], s.gs[i], s.bs[i]), srgbToLab(r, g, b))
  }
  return sum / s.n
}

/** The art the fixture `freeform-blend` is: a solid base under three radial layers lit from three sides. */
const AUTHORED: GlowStack = {
  base: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: W,
    y2: 0,
    stops: [
      { offset: 0, color: '#3a30a0' },
      { offset: 1, color: '#3a30a0' },
    ],
  },
  overlays: [
    [20, 22, 66, '#eb3c96', 1],
    [78, 20, 58, '#ffb028', 0.95],
    [56, 90, 50, '#28c8dc', 0.9],
  ].map(([cx, cy, r, color, peak]) => ({
    type: 'radial' as const,
    cx: cx as number,
    cy: cy as number,
    r: r as number,
    stops: [
      [0, 1],
      [0.3, 0.9],
      [0.55, 0.5],
      [0.8, 0.12],
      [1, 0],
    ].map(([offset, a]) => ({ offset, color: color as string, opacity: a * (peak as number) })),
  })),
}
const blend = field((x, y) => sampleGlowStack(AUTHORED, x, y))

test('a blend in three directions is fitted as layers, far closer than any single gradient', () => {
  const single = fitBestGradient(blend)!
  const singleDE = meanLab(blend, (x, y) => sampleGradient(single.gradient, x, y))
  const stack = fitLayers(blend, single.gradient)
  assert.ok(stack, 'the field needs overlays')
  const stackDE = meanLab(blend, (x, y) => sampleGlowStack(stack, x, y))
  assert.ok(singleDE > 8, `the case is only a case while one gradient cannot hold it (${singleDE.toFixed(2)})`)
  assert.ok(stackDE < 4.5, `layered mean ΔE ${stackDE.toFixed(2)} (single gradient ${singleDE.toFixed(2)})`)
  assert.ok(stack.overlays.length <= DEFAULT_LAYER_FIT.maxOverlays)
})

test('what it emits is what SVG paints: one colour per overlay, opacity in range, offsets rising', () => {
  const stack = fitLayers(blend, fitBestGradient(blend)!.gradient)!
  for (const ov of stack.overlays) {
    assert.ok(ov.stops.length >= 2)
    assert.equal(new Set(ov.stops.map((s) => s.color)).size, 1, 'an overlay is one colour')
    for (let i = 0; i < ov.stops.length; i++) {
      const s = ov.stops[i]
      assert.ok(s.opacity !== undefined && s.opacity >= 0 && s.opacity <= 1, `opacity ${s.opacity}`)
      assert.ok(s.offset >= 0 && s.offset <= 1, `offset ${s.offset}`)
      if (i > 0) assert.ok(s.offset > ov.stops[i - 1].offset, 'offsets rise')
    }
    assert.ok(
      ov.stops.some((s) => (s.opacity ?? 1) >= 0.02),
      'an overlay that paints nothing is not emitted',
    )
  }
  for (const s of stack.base.stops) assert.equal(s.opacity, undefined, 'the base stays opaque')
})

test('a field one ramp explains gets no overlay', () => {
  const ramp = field((x, y) => [40 + (x + y) * 0.9, 90, 200 - (x + y) * 0.7])
  const base = fitBestGradient(ramp)!.gradient
  assert.ok(meanLab(ramp, (x, y) => sampleGradient(base, x, y)) < 1)
  assert.equal(fitLayers(ramp, base), null)
  // Noise is not a second direction either.
  let seed = 7
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff - 0.5
  }
  const noisy = field((x, y) => [40 + (x + y) * 0.9 + rnd() * 8, 90 + rnd() * 8, 200 - (x + y) * 0.7 + rnd() * 8])
  assert.equal(fitLayers(noisy, fitBestGradient(noisy)!.gradient), null)
})

test("the caller's veto takes the overlay back out", () => {
  const base = fitBestGradient(blend)!.gradient
  assert.equal(
    fitLayers(blend, base, DEFAULT_LAYER_FIT, () => false),
    null,
  )
  // Refusing the second overlay keeps the first: the stack the caller last said yes to.
  let calls = 0
  const one = fitLayers(blend, base, DEFAULT_LAYER_FIT, () => ++calls === 1)
  assert.equal(one?.overlays.length, 1)
})

test('the fit is deterministic', () => {
  const base = fitBestGradient(blend)!.gradient
  assert.deepEqual(fitLayers(blend, base), fitLayers(blend, base))
})

test('a linear overlay is found where the second direction is a line', () => {
  // A horizontal ramp, darkened toward the bottom by a vertical veil: two crossed ramps.
  const crossed: GlowStack = {
    base: {
      type: 'linear',
      x1: 0,
      y1: 0,
      x2: W,
      y2: 0,
      stops: [
        { offset: 0, color: '#ff5a3c' },
        { offset: 1, color: '#ffd23c' },
      ],
    },
    overlays: [
      {
        type: 'linear',
        x1: 0,
        y1: 0,
        x2: 0,
        y2: W,
        stops: [
          { offset: 0, color: '#281e78', opacity: 0 },
          { offset: 1, color: '#281e78', opacity: 0.9 },
        ],
      },
    ],
  }
  const s = field((x, y) => sampleGlowStack(crossed, x, y))
  const single: GradientFill = fitBestGradient(s)!.gradient
  const stack = fitLayers(s, single)
  assert.ok(stack)
  assert.ok(
    meanLab(s, (x, y) => sampleGlowStack(stack, x, y)) < 1.5,
    `crossed ramps: ${meanLab(s, (x, y) => sampleGlowStack(stack, x, y)).toFixed(2)}`,
  )
})

test('the paint ladder takes the layers for a 2-D field and leaves a ramp a ramp', () => {
  const paint = fitPaintLadder(blend)
  assert.equal(paint.model, 'glow')
  assert.ok(paint.glow && paint.glow.overlays.length >= 2)
  const ladderDE = meanLab(blend, (x, y) => sampleGlowStack(paint.glow!, x, y))
  assert.ok(ladderDE < 4.5, `ladder's layers: ${ladderDE.toFixed(2)}`)
  const ramp = fitPaintLadder(field((x, y) => [40 + (x + y) * 0.9, 90, 200 - (x + y) * 0.7]))
  assert.equal(ramp.model, 'linear')
})

test('a small region keeps the layers that pay, not none of them', () => {
  // The price of a layer is its gain over the PICTURE, so the same field affords fewer layers
  // the smaller its share of the image. Asked once of the finished stack the price was all or
  // nothing: the fourth overlay did not pay, and the field came out as one ramp.
  const whole = fitPaintLadder(blend, undefined, blend, 1)
  const small = fitPaintLadder(blend, undefined, blend, 0.015)
  assert.equal(small.model, 'glow', 'a shorter stack still pays')
  const count = small.glow!.overlays.length
  assert.ok(count >= 1 && count < whole.glow!.overlays.length, `overlays ${count} of ${whole.glow!.overlays.length}`)
  const single = fitBestGradient(blend)!.gradient
  const singleDE = meanLab(blend, (x, y) => sampleGradient(single, x, y))
  const smallDE = meanLab(blend, (x, y) => sampleGlowStack(small.glow!, x, y))
  assert.ok(smallDE < singleDE / 3, `shorter stack ${smallDE.toFixed(2)} against one gradient ${singleDE.toFixed(2)}`)
  // Under the share floor a region is never layered.
  assert.notEqual(fitPaintLadder(blend, undefined, blend, 0.005).model, 'glow')
})

test('a glow on a ramp is one radial overlay, centred on the glow', () => {
  // The older Gaussian glow stack's case: a grey ramp with one localized warm glow.
  const cx = 40
  const cy = 56
  const s = field((x, y) => {
    const g = 32 + x
    const amt = 90 * Math.exp(-((x - cx) * (x - cx) + (y - cy) * (y - cy)) / (2 * 14 * 14))
    return [Math.min(255, g + amt), g, g]
  })
  const base = fitBestGradient(s)!.gradient
  const stack = fitLayers(s, base)
  assert.ok(stack, 'the glow needs an overlay')
  const top = stack.overlays[0]
  assert.equal(top.type, 'radial')
  if (top.type === 'radial') {
    assert.ok(Math.abs(top.cx - cx) < 8 && Math.abs(top.cy - cy) < 8, `overlay at [${top.cx}, ${top.cy}]`)
  }
  const before = meanLab(s, (x, y) => sampleGradient(base, x, y))
  const after = meanLab(s, (x, y) => sampleGlowStack(stack, x, y))
  assert.ok(after < before - 1 && after < 1.5, `glow ${before.toFixed(2)} → ${after.toFixed(2)}`)
})

test('sampleGlowStack composites base then overlay with straight alpha-over', () => {
  const stack: GlowStack = {
    base: {
      type: 'linear',
      x1: 0,
      y1: 0,
      x2: 100,
      y2: 0,
      stops: [
        { offset: 0, color: '#000000' },
        { offset: 1, color: '#000000' },
      ],
    },
    overlays: [
      {
        type: 'radial',
        cx: 50,
        cy: 50,
        r: 50,
        stops: [
          { offset: 0, color: '#ffffff', opacity: 0.5 },
          { offset: 1, color: '#ffffff', opacity: 0 },
        ],
      },
    ],
  }
  // At the centre the overlay alpha is 0.5 over black → mid grey.
  const [r, g, b] = sampleGlowStack(stack, 50, 50)
  assert.ok(Math.abs(r - 127.5) < 1 && Math.abs(g - 127.5) < 1 && Math.abs(b - 127.5) < 1, `centre [${r},${g},${b}]`)
  // At the rim alpha is 0 → pure base (black).
  const rim = sampleGlowStack(stack, 100, 50)
  assert.ok(rim[0] < 1 && rim[1] < 1 && rim[2] < 1, `rim should be base colour, got [${rim}]`)
})

// --- end to end: the fixture, through the tracer and the renderer -------------------------

test('freeform-blend traces as ONE shape under layers, closer than bands or a ramp', async () => {
  const { readFileSync } = await import('node:fs')
  const { Resvg } = await import('@resvg/resvg-js')
  const { decodePng } = await import('../src/lib/png/decode.ts')
  const { ensureImageData } = await import('../bench/nodeHarness.ts')
  const { traceImage, DEFAULT_VECTORIZE_OPTIONS } = await import('../src/lib/trace/index.ts')
  const { rasterizeDoc } = await import('../src/lib/render/raster.ts')
  const { fidelity } = await import('../src/lib/render/fidelity.ts')
  ensureImageData()
  const svg = readFileSync(new URL('../public/examples/edge-cases/freeform-blend.svg', import.meta.url), 'utf8')
  const img = decodePng(new Resvg(svg, { fitTo: { mode: 'width', value: 512 }, background: 'white' }).render().asPng())
  const score = async (gradients: boolean) => {
    const doc = await traceImage(img as unknown as ImageData, { ...DEFAULT_VECTORIZE_OPTIONS, gradients })
    const px = rasterizeDoc(doc, img.width, img.height)
    return { doc, de: fidelity(img.data, px, img.width, img.height).meanDeltaE }
  }
  const grad = await score(true)
  const paths = grad.doc.items.filter((i) => i.kind === 'path')
  const overlays = paths.flatMap((i) => i.overlays ?? [])
  // The page and the shape: Step 3d joined the pieces the single-gradient merge left apart
  // (it was two regions with a ragged seam between them), and the paint is layered — as
  // fills on the shape's ONE path, not as copies of it.
  assert.equal(paths.length, 2, `regions: ${paths.map((i) => i.id).join(' ')}`)
  assert.ok(overlays.length >= 2, `${overlays.length} overlays`)
  for (const ov of overlays) {
    assert.ok(
      ov.stops.some((s) => (s.opacity ?? 1) < 1),
      'an overlay is translucent',
    )
  }
  // 6.19 before the layered paint (two ramps and a seam), 2.29 with it; flat bands read 3.19.
  assert.ok(grad.de < 3, `gradients on: mean ΔE ${grad.de.toFixed(2)}`)
  const flat = await score(false)
  assert.ok(grad.de < flat.de, `layers ${grad.de.toFixed(2)} must beat bands ${flat.de.toFixed(2)}`)
})
