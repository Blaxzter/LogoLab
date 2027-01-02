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
import { ribbon, samplePath } from '../src/lib/trace/thinInk/ribbon.ts'
import { carryLabels, keepRegions } from '../src/lib/trace/keptRegions.ts'
import { DEFAULT_PALETTE_SEGMENT } from '../src/lib/trace/paletteSegment.ts'
import { DEFAULT_VECTORIZE_OPTIONS, traceImage } from '../src/lib/trace/index.ts'
import { paintOpacity, serializeDoc } from '../src/lib/path/model.ts'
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
    // Its radii at 45° and its middle ring are drawn through, the rest is dashed 2.6 on, 1.8 off.
    const [solid, dashed, ...more] = lines(doc)
    assert.equal(more.length, 0, 'one ink: a path for the solid lines and one for the dashed')
    assert.ok(!solid.stroke && dashed.stroke, 'the solid lines are outlines, the dashed ones a stroke')
    const [on, off] = dashed.stroke!.dash!
    assert.ok(Math.abs(on - 2.6) < 0.2 && Math.abs(off - 1.8) < 0.2, `dashes ${on} on, ${off} off`)
    assert.ok(nodes(doc) < 400, `${nodes(doc)} nodes`)
  })

/** The colour a trace shows at a point of the 512 px picture. */
const shown = (img: ImageData, x: number, y: number): [number, number, number] => {
  const i = (Math.floor(y) * img.width + Math.floor(x)) * 4
  return [img.data[i], img.data[i + 1], img.data[i + 2]]
}
const apart = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

test('thin-grid: the small blue wedge keeps its blue and its outline, tiled and stacked', async () => {
  for (const layering of ['tiled', 'stacked'] as const) {
    const out = raster(serializeDoc(await traceImage(grid, flat({ layering }))), 512)
    assert.ok(apart(shown(out, 256 + 42, 256 - 7), [112, 155, 255]) < 12, `${layering}: blue inside`)
    // The arc of its outline, 1.3 px inside r = 56 and 2.6 px wide, at 9 degrees. Stacked, the
    // page was once painted over it: the wedge's tip stood 2 px past the page's corner.
    const a = (9 * Math.PI) / 180
    const [r, g, b] = shown(out, 256 + 54.7 * Math.cos(a), 256 - 54.7 * Math.sin(a))
    assert.ok(r + g + b < 200, `${layering}: outline ${[r, g, b].join(' ')}`)
  }
})

/** How far a ribbon's side strays from one straight line (px), its two ends aside. */
function bend(s: SubPath): number {
  const long = s.nodes.map((n, i) => ({ a: n, b: s.nodes[(i + 1) % s.nodes.length] }))
  let worst = 0
  for (const { a, b } of long) {
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 20) continue
    for (const h of [a.hOut, b.hIn])
      if (h) worst = Math.max(worst, Math.abs((h.x - a.x) * (b.y - a.y) - (h.y - a.y) * (b.x - a.x)) / len)
  }
  return worst
}

const page = (body: string, size = 256): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="#fff"/>${body}</svg>`
const stroke = (x1: number, y1: number, x2: number, y2: number, colour: string, width: number): string =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${colour}" stroke-width="${width}"/>`

// Black beside a grey grid: to the palette the grey is that black's anti-aliasing. The first
// version took each line's colour from its label and drew the grid black, in wavy pieces.
for (const [colour, offset] of [
  ['#888888', 0.5],
  ['#888888', 0],
  ['#888888', 0.25],
  ['#cccccc', 0.5],
  ['#cccccc', 0],
] as const)
  test(`a one-pixel ${colour} grid, ${offset} px off the pixels, comes back straight and in its ink`, async () => {
    const at = [1, 2, 3, 4, 5, 6, 7].map((i) => 32 * i + offset)
    const body = at.map((p) => stroke(0, p, 256, p, colour, 1) + stroke(p, 0, p, 256, colour, 1)).join('')
    const svg = page(`${body}<circle cx="176" cy="80" r="14" fill="#000"/>`)
    const img = raster(svg, 256)
    const doc = await traceImage(img, flat())
    const drawnLines = lines(doc).flatMap((l) => l.subPaths)
    assert.equal(lines(doc).length, 1, 'one ink')
    for (const s of drawnLines) {
      assert.ok(bend(s) < 0.05, `a side bends by ${bend(s)}`)
      const xs = s.nodes.map((n) => n.x)
      const ys = s.nodes.map((n) => n.y)
      const upright = Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs)
      const across = upright ? xs : ys
      const middle = (Math.max(...across) + Math.min(...across)) / 2
      assert.ok(
        at.some((p) => Math.abs(p - middle) < 0.1),
        `a line at ${middle}`,
      )
    }
    // Every line, on its own colour: the ink across it is the ink that was drawn.
    const out = raster(serializeDoc(doc), 256)
    const ink = (from: ImageData, p: number, q: number, upright: boolean): number => {
      let sum = 0
      for (let d = -3; d <= 3; d++) sum += 255 - (upright ? shown(from, p + d, q) : shown(from, q, p + d))[1]
      return sum
    }
    for (const p of at)
      for (const upright of [true, false])
        for (const q of [16, 48, 240]) {
          const [want, got] = [ink(img, p, q, upright), ink(out, p, q, upright)]
          assert.ok(Math.abs(got - want) < 0.15 * want, `${upright ? 'x' : 'y'} ${p}: ${got} for ${want}`)
        }
    // On the pixels a line shows its colour itself; between two rows it cannot.
    if (offset === 0.5) assert.deepEqual([...new Set(lines(doc).map((l) => l.fill))], [colour])
  })

test('a cross with both diagonals is four straight lines through one point', async () => {
  const c = '#888888'
  const body =
    stroke(128, 10, 128, 246, c, 1.2) +
    stroke(10, 128, 246, 128, c, 1.2) +
    stroke(40, 40, 216, 216, c, 1.2) +
    stroke(216, 40, 40, 216, c, 1.2)
  for (const width of [256, 512])
    for (const gradients of [false, true]) {
      const img = raster(page(`${body}<circle cx="30" cy="30" r="12" fill="#000"/>`), width)
      const doc = await traceImage(img, flat({ gradients }))
      const subs = lines(doc).flatMap((l) => l.subPaths)
      assert.equal(subs.length, 4, `${width} gradients ${gradients}: ${subs.length} lines`)
      for (const s of subs) {
        assert.equal(s.nodes.length, 4)
        assert.ok(bend(s) < 0.05)
      }
      const fill = lines(doc)[0].fill!
      const rgb = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16))
      assert.ok(apart(rgb, [136, 136, 136]) < 20, fill)
    }
})

const TABLE = decodePng(
  readFileSync(new URL('../public/examples/edge-cases/thin-table.png', import.meta.url)),
) as unknown as ImageData

for (const gradients of [false, true])
  test(`thin-table: lines in their colours, letters left alone, gradients ${gradients ? 'on' : 'off'}`, async () => {
    const doc = await traceImage(TABLE, flat({ gradients }))
    const out = raster(serializeDoc(doc), 512)
    const subs = lines(doc).flatMap((l) => l.subPaths)
    assert.deepEqual(
      lines(doc).map((l) => l.fill),
      ['#888888', '#e5e5e5'],
    )
    for (const s of subs) assert.ok(bend(s) < 0.05)
    // The rows of letters are x 288 to 480, y 290 to 380. No line is one of them.
    for (const s of subs)
      assert.ok(!s.nodes.some((n) => n.x > 280 && n.y > 280 && n.y < 400), 'a line among the letters')
    // The table, cell by cell: the lines around it, and clean paper in it.
    for (let row = 0; row < 5; row++)
      for (let col = 0; col < 4; col++) {
        const [x, y] = [32 + 48 * col, 32 + 32 * row]
        assert.ok(apart(shown(out, x + 24, y), [136, 136, 136]) < 12, `over cell ${row} ${col}`)
        assert.ok(apart(shown(out, x, y + 16), [136, 136, 136]) < 12, `left of cell ${row} ${col}`)
        assert.ok(apart(shown(out, x + 24, y + 16), [255, 255, 255]) < 4, `in cell ${row} ${col}`)
      }
  })

test('a checkerboard has no diagonals, and one letter of a word is not drawn', async () => {
  const cells = Array.from({ length: 32 * 32 }, (_, i) => [i % 32, (i / 32) | 0]).filter(([x, y]) => (x + y) % 2)
  const board = cells.map(([x, y]) => `<rect x="${x * 8}" y="${y * 8}" width="8" height="8" fill="#1a1a22"/>`).join('')
  // Letters 28 px high in strokes a line's width: o and c, two of a word that has more.
  const word = [40, 76]
    .map((x) => `<circle cx="${x}" cy="128" r="14" fill="none" stroke="#672f90" stroke-width="1.6"/>`)
    .concat('<path d="M122 118a14 14 0 1 0 0 20" fill="none" stroke="#672f90" stroke-width="1.6"/>')
    .join('')
  for (const body of [board, `${word}<rect x="20" y="20" width="200" height="60" fill="#672f90"/>`])
    for (const gradients of [false, true]) {
      const img = raster(page(body), 256)
      const doc = await traceImage(img, flat({ gradients }))
      assert.equal(lines(doc).length, 0)
      assert.equal(serializeDoc(doc), serializeDoc(await traceImage(img, flat({ gradients, thinLines: false }))))
    }
})

test('with gradients on, a line changes no region away from it', async () => {
  // Shapes the smoothness segmenter groups anew when it is run again without the line.
  const art = (line: string): string =>
    page(`<defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#fdd"/><stop offset="1" stop-color="#c22"/></linearGradient></defs>
      <rect x="20" y="20" width="90" height="90" fill="url(#g)"/><circle cx="180" cy="60" r="40" fill="#11557c"/>
      <circle cx="195" cy="52" r="24" fill="#1a6a94"/><path d="M20 236l60-90 60 90z" fill="#207a40"/>${line}`)
  const img = raster(art(stroke(150, 130, 250, 240, '#888888', 1)), 512)
  const on = await traceImage(img, flat({ gradients: true }))
  const off = await traceImage(img, flat({ gradients: true, thinLines: false }))
  assert.equal(lines(on).length, 1)
  const [a, b] = [raster(serializeDoc(on), 512), raster(serializeDoc(off), 512)]
  let moved = 0
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      // The line runs from (300, 260) to (500, 480); 12 px either side of it are its own.
      const near = Math.abs((x - 300) * 220 - (y - 260) * 200) / Math.hypot(220, 200) < 12
      if (!near && apart(shown(a, x, y), shown(b, x, y)) > 24) moved++
    }
  assert.ok(moved < 20, `${moved} px away from the line look different`)
})

test('a line that runs into a shape of its own colour leaves the shape whole', async () => {
  // An umbrella's handle. The line was once followed 24 px on into the umbrella and painted out
  // with a channel to either side of it.
  const svg = page(`<rect width="256" height="256" fill="#dcae76"/><circle cx="128" cy="70" r="40" fill="#332315"/>
      ${stroke(134.2, 70, 128.4, 240, '#332315', 0.8)}<rect x="20" y="200" width="60" height="30" fill="#fff"/>`)
  for (const gradients of [false, true]) {
    const doc = await traceImage(raster(svg, 256), flat({ gradients }))
    assert.equal(lines(doc).flatMap((l) => l.subPaths).length, 1, `gradients ${gradients}`)
    const out = raster(serializeDoc(doc), 256)
    for (let y = 40; y < 100; y++)
      for (let x = 120; x < 145; x++)
        assert.ok(apart(shown(out, x, y), [51, 35, 21]) < 40, `${x} ${y}: ${shown(out, x, y).join(' ')}`)
  }
})

test('carried over, a region grows over the line and no other pixel changes hands', () => {
  // Two regions of one colour with a line on their border, and a third that touches neither.
  const w = 40
  const picture = (line: boolean) => {
    const data = new Uint8ClampedArray(w * w * 4).fill(255)
    if (line) for (let y = 0; y < w; y++) data.set([136, 136, 136], (y * w + 20) * 4)
    return { width: w, height: w, data }
  }
  const label = (i: number): number => (((i / w) | 0) > 30 ? 2 : i % w < 20 ? 0 : i % w === 20 ? 3 : 1)
  const labels = Int32Array.from({ length: w * w }, (_, i) => label(i))
  const white = { r: 255, g: 255, b: 255 }
  const palette = [white, white, white, { r: 136, g: 136, b: 136 }]
  const out = carryLabels(labels, palette, picture(true), picture(false))
  for (let i = 0; i < out.length; i++) {
    if (i % w === 20 && label(i) === 3) assert.ok(out[i] !== 3, 'the line has no region left')
    else assert.equal(out[i], labels[i])
  }
})

test('progress never runs backwards', async () => {
  for (const gradients of [false, true]) {
    let last = 0
    await traceImage(grid, flat({ gradients }), (p) => {
      assert.ok(p.fraction >= last - 1e-9, `${last} then ${p.fraction}`)
      last = p.fraction
    })
  }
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
    lines(doc).map((l) => l.stroke?.color ?? l.fill),
    ['#808080', '#808080'],
  )
  const faint = await traceImage(grid, flat({ palette: palette.map((c, i) => (i === 8 ? { ...c, a: 102 } : c)) }))
  assert.deepEqual(
    lines(faint).map((l) => paintOpacity(l)),
    [0.4, 0.4],
    'and at the opacity set for it',
  )
})

test('a remove marker on a line takes that line and leaves the ground', async () => {
  const all = await traceImage(grid, flat())
  // On the dashed radius down the middle, between the middle ring and the outer one.
  const at: [number, number] = [256, 256 + 168]
  const doc = await traceImage(grid, flat({ markers: [{ x: at[0] / 512, y: at[1] / 512, remove: true }] }))
  const subs = (d: EditableDoc): number => lines(d).reduce((n, l) => n + l.subPaths.length, 0)
  assert.ok(subs(doc) < subs(all), `${subs(all)} ribbons, then ${subs(doc)}`)
  const points = [at]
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

test('a ribbon on an S has one width all along', () => {
  // Handles scaled with the chord let the two sides close up on one flank: 0.2 to 1.4 px of 1.1.
  const wave: SubPath = {
    closed: false,
    nodes: [
      { x: 0, y: 0, hIn: null, hOut: { x: 16, y: -26 }, kind: 'corner' },
      { x: 60, y: 0, hIn: { x: 44, y: 26 }, hOut: { x: 76, y: -26 }, kind: 'smooth' },
      { x: 120, y: 0, hIn: { x: 104, y: 26 }, hOut: null, kind: 'corner' },
    ],
  }
  for (const width of [1, 2.4]) {
    const [{ nodes: all }] = ribbon(wave, width)
    const half = all.length / 2
    const side = (from: number, step: number) =>
      samplePath({ closed: false, nodes: all.slice(from, from + half) }, step).map((p) => p.at)
    const back = side(half, 0.05)
    const widths = side(0, 0.5)
      .slice(3, -3)
      .map((p) => Math.min(...back.map((q) => Math.hypot(p.x - q.x, p.y - q.y))))
    const [least, most] = [Math.min(...widths), Math.max(...widths)]
    assert.ok(least > width - 0.12 && most < width + 0.12, `${width} px: ${least.toFixed(2)} to ${most.toFixed(2)}`)
  }
})

test('grid lines along a filled cell of their colour leave the cell whole', async () => {
  // The lines were painted out of the cells' rims, and every cell came back smaller, with a white gap.
  const at = [0, 1, 2, 3, 4, 5, 6].map((i) => 20.5 + i * 36)
  const svg = page(`<rect width="256" height="256" fill="#fff"/>
      ${at.map((v) => stroke(20, v, 237, v, '#888', 1) + stroke(v, 20, v, 237, '#888', 1)).join('')}
      <rect x="56.5" y="92.5" width="36" height="36" fill="#888"/><rect x="128.5" y="56.5" width="36" height="36" fill="#888"/>
      <circle cx="38" cy="38" r="9" fill="#000"/>`)
  for (const gradients of [false, true]) {
    const doc = await traceImage(raster(svg, 256), flat({ gradients }))
    assert.ok(lines(doc).length > 0, `gradients ${gradients}: no line was read, the case is moot`)
    const out = raster(serializeDoc(doc), 256)
    for (const [left, top] of [
      [56, 92],
      [128, 56],
    ])
      for (let y = top + 1; y < top + 36; y++)
        for (let x = left + 1; x < left + 36; x++)
          assert.ok(
            apart(shown(out, x, y), [136, 136, 136]) < 40,
            `gradients ${gradients}, ${x} ${y}: ${shown(out, x, y).join(' ')}`,
          )
  }
})

/** Share of a dashed line's dashes and gaps that are where they were drawn, read off the trace. */
const onOff = async (body: string, at: (s: number) => [number, number], length: number, on: number, off: number) => {
  const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256" fill="#fff"/>${body}</svg>`
  const doc = await traceImage(raster(src, 256), flat())
  const big = raster(serializeDoc(doc), 2048)
  let right = 0
  let n = 0
  for (let s = 4; s < length - 4; s += on + off)
    for (const [t, ink] of [
      [s - 4 + on / 2, true],
      [s - 4 + on + off / 2, false],
    ] as const) {
      if (t > length - 2) continue
      const [x, y] = at(t)
      n++
      if (big.data[(Math.floor(y * 8) * 2048 + Math.floor(x * 8)) * 4] < 200 === ink) right++
    }
  return { share: right / n, doc }
}

for (const [on, off] of [
  [4, 2],
  [3.7, 1.6],
  [6, 3],
  [9, 4],
])
  test(`a line dashed ${on} on, ${off} off comes back dashed, each dash in its place`, async () => {
    const { share, doc } = await onOff(
      `<path d="M20.3 60.7L230 150" stroke="#777" stroke-width="1.2" stroke-dasharray="${on} ${off}"/>`,
      (t) => [20.3 + (t * 209.7) / 227.91, 60.7 + (t * 89.3) / 227.91],
      227.9,
      on,
      off,
    )
    assert.ok(share > 0.97, `${(100 * share).toFixed(0)}% of dashes and gaps in place`)
    const [line] = lines(doc)
    assert.ok(Math.abs(line.stroke!.width - 1.2) < 0.2, `width ${line.stroke!.width}`)
  })

test('a dashed circle whose pattern does not close up keeps its dashes all the way round', async () => {
  const r = 80.4
  const { share } = await onOff(
    `<circle cx="128" cy="128" r="${r}" fill="none" stroke="#777" stroke-width="1.2" stroke-dasharray="5 3.2"/>`,
    (t) => [128 + r * Math.cos(t / r), 128 + r * Math.sin(t / r)],
    2 * Math.PI * r,
    5,
    3.2,
  )
  assert.ok(share > 0.95, `${(100 * share).toFixed(0)}% of dashes and gaps in place`)
})

test('a line that winds comes back as one line, with nothing sticking out of it', async () => {
  // The white line inside swc's letters: a straight run, a half turn and a slope.
  const d = 'M210 40H90A32 32 0 0 0 67.4 94.6L150 177A24 24 0 0 1 133 218H40'
  const src = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256" fill="#f6c84a"/><path d="${d}" fill="none" stroke="#fff" stroke-width="2.2"/></svg>`
  const doc = await traceImage(raster(src, 256), flat({ gradients: true }))
  const [line, ...more] = lines(doc)
  assert.equal(more.length, 0)
  assert.equal(line.subPaths.length, 1, 'one outline')
  const wide = src.replace('stroke-width="2.2"', 'stroke-width="3.4"')
  const mask = raster(wide, 1024)
  const got = raster(serializeDoc(doc), 1024)
  let out = 0
  for (let p = 0; p < got.data.length; p += 4) if (got.data[p + 2] > 200 && mask.data[p + 2] < 120) out++
  assert.equal(out, 0, `${out} px outside the line`)
})

/** A diagonal white net on black, clear of the image's edges, and a white square beside it. */
const net = (gap: number, width: number): ImageData => {
  let d = ''
  for (let k = -256; k <= 256; k += gap) d += `M${k} 0l256 256M${k + 256} 0l-256 256`
  return raster(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><rect width="256" height="256"/><path d="${d}" stroke="#fff" stroke-width="${width}"/><path d="M0 0H256V60H0zM0 190H256V256H0zM0 0H60V256H0zM196 0H256V256H196z"/><path d="M8 8h40v40h-40z" fill="#fff"/></svg>`,
    256,
  )
}

/** Share of a net's middle line, away from the frame, that the trace has light. */
const netDrawn = (doc: EditableDoc, gap: number): number => {
  const img = raster(serializeDoc(doc), 1024)
  let n = 0
  let light = 0
  for (let k = -256; k <= 256; k += gap)
    for (let y = 66; y < 184; y += 0.5)
      for (const x of [k + y, k + 256 - y]) {
        if (x < 66 || x > 190) continue
        n++
        if (img.data[(Math.floor(y * 4) * 1024 + Math.floor(x * 4)) * 4] > 100) light++
      }
  return light / n
}

for (const [gap, width] of [
  [19, 0.9],
  [17.4, 1],
])
  test(`a white net of ${width} px lines, ${gap} px apart, is whole`, async () => {
    // Labelled in full or in part, and taken away again by the step that heals stray pixels.
    const without = netDrawn(await traceImage(net(gap, width), flat({ thinLines: false })), gap)
    const now = netDrawn(await traceImage(net(gap, width), flat()), gap)
    assert.ok(without < 0.8, `the regions alone hold ${(100 * without).toFixed(0)}%`)
    assert.ok(now > 0.9, `${(100 * now).toFixed(0)}% of it drawn`)
  })

test('a net the regions hold is left to them', async () => {
  const img = net(19, 1.1)
  assert.equal(
    serializeDoc(await traceImage(img, flat())),
    serializeDoc(await traceImage(img, flat({ thinLines: false }))),
  )
})
