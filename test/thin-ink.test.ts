// THIN INK (src/lib/trace/thinInk.ts, benchmarks §50, issue #67): lines about a pixel wide in
// colour art. Both segmenters lose them, so they are read off the raster, taken out before the
// regions are traced and drawn over them as ribbons. Two halves: the lines come back, and what
// only looks like a thin line (an anti-aliased rim, a renderer's seam, JPEG ringing) does not.
//
//   node --test test/thin-ink.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { decodePng } from '../src/lib/png/decode.ts'
import { ribbon } from '../src/lib/trace/thinInk.ts'
import { keepRegions } from '../src/lib/trace/keptRegions.ts'
import { DEFAULT_PALETTE_SEGMENT } from '../src/lib/trace/paletteSegment.ts'
import { DEFAULT_VECTORIZE_OPTIONS, traceImage } from '../src/lib/trace/index.ts'
import { serializeDoc } from '../src/lib/path/model.ts'
import type { EditableDoc, PathItem, SubPath } from '../src/lib/path/types.ts'
import type { VectorizeOptions } from '../src/types.ts'

const raster = (svg: string, width: number): ImageData =>
  decodePng(new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng()) as unknown as ImageData
const GRID = readFileSync(new URL('../public/examples/edge-cases/thin-grid.svg', import.meta.url), 'utf8')
const flat = (patch: Partial<VectorizeOptions> = {}): VectorizeOptions => ({
  ...DEFAULT_VECTORIZE_OPTIONS,
  gradients: false,
  ...patch,
})
const lines = (doc: EditableDoc): PathItem[] =>
  doc.items.filter((it): it is PathItem => it.kind === 'path' && it.id.startsWith('line-'))
const nodes = (doc: EditableDoc): number =>
  doc.items.reduce((n, it) => n + (it.kind === 'path' ? it.subPaths.reduce((m, s) => m + s.nodes.length, 0) : 0), 0)

/** Points on the authored grid at 512 px, by line, clear of the wedges and of the other lines. */
function gridPoints(): { name: string; at: [number, number][] }[] {
  const C = 256
  const on = (r: number, deg: number): [number, number] => {
    const a = (deg * Math.PI) / 180
    return [C + r * Math.cos(a), C - r * Math.sin(a)]
  }
  const wedges = [
    [212, 102, 130],
    [180, 155, 190],
    [160, 52, 70],
    [132, 258, 281],
    [56, 0, 18],
  ]
  const clear = (r: number, deg: number): boolean =>
    !wedges.some(([reach, a0, a1]) => r < reach + 6 && deg > a0 - 400 / r && deg < a1 + 400 / r)
  const out: { name: string; at: [number, number][] }[] = []
  for (const r of [84, 140, 196]) {
    const at: [number, number][] = []
    for (let a = 0; a < 360; a += 2) if (clear(r, a) && a % 45 > 4 && a % 45 < 41) at.push(on(r, a))
    out.push({ name: `ring r=${r}`, at })
  }
  for (const a of [0, 45, 90, 135, 225, 270, 315]) {
    const at: [number, number][] = []
    for (let r = 60; r < 230; r += 3)
      if (clear(r, a) && [84, 140, 196].every((ring) => Math.abs(ring - r) > 5)) at.push(on(r, a))
    out.push({ name: `radius ${a}`, at })
  }
  return out
}

/** Share of the points that have ink within a pixel of them in the rendered trace. */
function drawn(svg: string, points: readonly [number, number][]): number {
  const img = raster(svg, 512)
  const ink = points.filter(([x, y]) => {
    for (let Y = Math.floor(y) - 1; Y <= Math.floor(y) + 1; Y++)
      for (let X = Math.floor(x) - 1; X <= Math.floor(x) + 1; X++)
        if (img.data[(Y * img.width + X) * 4] < 200) return true
    return false
  })
  return ink.length / points.length
}

const grid = raster(GRID, 512)

for (const gradients of [false, true])
  test(`thin-grid: every grid line is in the trace, gradients ${gradients ? 'on' : 'off'}`, async () => {
    const doc = await traceImage(grid, flat({ gradients }))
    const svg = serializeDoc(doc)
    for (const { name, at } of gridPoints()) {
      assert.ok(at.length > 10, `${name}: the test has points to look at`)
      const share = drawn(svg, at)
      assert.ok(share >= 0.95, `${name}: ${(100 * share).toFixed(0)}% of it drawn`)
    }
    assert.equal(lines(doc).length, 1, 'one grid, one ink, one path')
    assert.ok(nodes(doc) < 400, `${nodes(doc)} nodes`)
  })

test('thin-grid: the small blue wedge keeps its blue', async () => {
  const doc = await traceImage(grid, flat())
  assert.ok(
    doc.items.some((it) => it.kind === 'path' && it.fill?.toLowerCase() === '#709bff'),
    doc.items.map((it) => (it.kind === 'path' ? it.fill : '')).join(' '),
  )
})

test('a shape filed under another colour gets its own back, and the rest of the regions stay', () => {
  // A palette crowded with greys: the blue square is in the grey region, next to a square
  // that really is grey. The two touch, so the region is one piece.
  const w = 60
  const rgb = (x: number, y: number): [number, number, number] =>
    y >= 20 && y < 40 && x >= 10 && x < 30
      ? [112, 155, 255]
      : y >= 20 && y < 40 && x >= 30 && x < 50
        ? [163, 163, 163]
        : [255, 255, 255]
  const picture = (line: boolean) => {
    const data = new Uint8ClampedArray(w * w * 4)
    for (let i = 0; i < w * w; i++)
      data.set([...(line && ((i / w) | 0) === 5 ? [136, 136, 136] : rgb(i % w, (i / w) | 0)), 255], i * 4)
    return { width: w, height: w, data }
  }
  const labels = Int32Array.from({ length: w * w }, (_, i) => (rgb(i % w, (i / w) | 0)[0] === 255 ? 0 : 1))
  const grey = labels.reduce((n, l) => n + l, 0)
  const palette = [
    { r: 255, g: 255, b: 255 },
    { r: 163, g: 163, b: 163 },
  ]
  const kept = keepRegions(
    { palette, labels, counts: [w * w - grey, grey] },
    DEFAULT_PALETTE_SEGMENT,
    picture(true),
    picture(false),
  )
  assert.deepEqual(kept.palette, [...palette, { r: 112, g: 155, b: 255 }])
  assert.deepEqual(kept.counts, [w * w - 800, 400, 400])
  assert.equal(kept.labels[30 * w + 15], 2)
  assert.equal(kept.labels[30 * w + 40], 1)
})

// Flat shapes with everything that is thin without being a line: rims on every angle, two
// colours that abut (where the renderer lets a hairline of the page through), a sharp taper.
const SHAPES = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <rect width="256" height="256" fill="#fff"/>
  <circle cx="76" cy="76" r="52" fill="#11557c"/>
  <path d="M150 20h40v90h-40z" fill="#ffaa70"/><path d="M190 20h40v90h-40z" fill="#c03020"/>
  <path d="M20 150l90 30-90 30z" fill="#207a40"/><path d="M110 180l-90 30h90z" fill="#e0b020"/>
  <path d="M150 150a45 45 0 0 1 90 0z" fill="#000"/><path d="M150 150a45 45 0 0 0 90 0z" fill="#709bff"/>
</svg>`

test('rims, seams and tapers are no lines, and the trace is the one without the feature', async () => {
  for (const width of [256, 512, 700])
    for (const gradients of [false, true]) {
      const img = raster(SHAPES, width)
      const doc = await traceImage(img, flat({ gradients }))
      assert.equal(lines(doc).length, 0, `${width} gradients ${gradients}`)
      const off = await traceImage(img, flat({ gradients, thinLines: false }))
      assert.equal(serializeDoc(doc), serializeDoc(off))
    }
})

test('JPEG ringing beside an edge is no line', async () => {
  const img = raster(SHAPES, 512)
  for (const quality of [40, 60, 75, 90]) {
    const { width, height } = img
    const jpeg = await sharp(Buffer.from(img.data), { raw: { width, height, channels: 4 } })
      .flatten({ background: '#fff' })
      .jpeg({ quality })
      .toBuffer()
    const data = new Uint8ClampedArray(await sharp(jpeg).ensureAlpha().raw().toBuffer())
    const doc = await traceImage({ width, height, data, colorSpace: 'srgb' } as ImageData, flat())
    assert.equal(lines(doc).length, 0, `quality ${quality}`)
  }
})

test('a locked palette paints the lines in its own colours', async () => {
  const palette = ['ffffff', '11557c', '000000', 'ffaa70', 'ffde70', 'e4ff87', 'b6ffb4', '709bff', '808080'].map(
    (h) => ({
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    }),
  )
  const doc = await traceImage(grid, flat({ palette }))
  assert.deepEqual(
    lines(doc).map((l) => l.fill),
    ['#808080'],
  )
})

test('a remove marker on a line takes that line and leaves the ground', async () => {
  const all = await traceImage(grid, flat())
  // On the lower right radius, between the middle ring and the outer one.
  const at = 256 + 168 * Math.SQRT1_2
  const doc = await traceImage(grid, flat({ markers: [{ x: at / 512, y: at / 512, remove: true }] }))
  const subs = (d: EditableDoc): number => lines(d).reduce((n, l) => n + l.subPaths.length, 0)
  assert.ok(subs(doc) < subs(all), `${subs(all)} ribbons, then ${subs(doc)}`)
  const points: [number, number][] = [[at, at]]
  assert.equal(drawn(serializeDoc(all), points), 1)
  assert.equal(drawn(serializeDoc(doc), points), 0)
  assert.equal(doc.items.length, all.items.length, 'the page under it is not dissolved')
})

test('a ribbon has the width it is asked for, and a closed one a hole', () => {
  const open: SubPath = {
    closed: false,
    nodes: [
      { x: 0, y: 0, hIn: null, hOut: null, kind: 'corner' },
      { x: 30, y: 40, hIn: null, hOut: null, kind: 'corner' },
    ],
  }
  const [r] = ribbon(open, 2)
  assert.equal(r.nodes.length, 4)
  const d = r.nodes.map((n) => Math.abs(n.x * 0.8 - n.y * 0.6))
  for (const v of d) assert.ok(Math.abs(v - 1) < 1e-9, `${v} from the line`)
  const k = 10 * 0.5523
  const circle: SubPath = {
    closed: true,
    nodes: [
      { x: 10, y: 0, hIn: { x: 10, y: -k }, hOut: { x: 10, y: k }, kind: 'smooth' },
      { x: 0, y: 10, hIn: { x: k, y: 10 }, hOut: { x: -k, y: 10 }, kind: 'smooth' },
      { x: -10, y: 0, hIn: { x: -10, y: k }, hOut: { x: -10, y: -k }, kind: 'smooth' },
      { x: 0, y: -10, hIn: { x: -k, y: -10 }, hOut: { x: k, y: -10 }, kind: 'smooth' },
    ],
  }
  const radii = ribbon(circle, 1).map((s) => Math.hypot(s.nodes[0].x, s.nodes[0].y))
  assert.ok(Math.abs(Math.max(...radii) - 10.5) < 1e-3 && Math.abs(Math.min(...radii) - 9.5) < 1e-3, radii.join(' '))
})
