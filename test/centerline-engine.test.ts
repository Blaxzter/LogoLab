// The centreline engine's pieces on masks small enough to reason about by hand:
// the distance transform, thinning (strictly thin, topology kept), the skeleton graph
// (a T is one node with three chains; a ring is one closed chain), spur pruning, the
// blob split (a disc on a stem is a fill; a thick uniform stroke is not) and the cap
// read (butt vs round).
//
//   node --test test/centerline-engine.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { scoreCenterline, centerlineTol } from '../bench/centerlineScore.ts'
import { decodePng } from '../src/lib/png/decode.ts'
import { distanceTransform } from '../src/lib/trace/centerline/distance.ts'
import { thinZhangSuen, connectivity8 } from '../src/lib/trace/centerline/thin.ts'
import {
  contractClusterLinks,
  nodeDegree,
  pruneSpurs,
  skeletonGraph,
  weldCrossings,
} from '../src/lib/trace/centerline/graph.ts'
import { coverageField, refineChain } from '../src/lib/trace/centerline/profile.ts'
import { splitBlobs, strokeRuns } from '../src/lib/trace/centerline/blobs.ts'
import { applyEnd, dropEndHook, readEnd } from '../src/lib/trace/centerline/ends.ts'
import { straightUnderFills } from '../src/lib/trace/centerline/offInk.ts'
import type { StrokePath } from '../src/lib/trace/centerline/assemble.ts'
import { monoLabels, MONO_INK } from '../src/lib/trace/mono.ts'
import { traceCenterline } from '../src/lib/trace/centerline/index.ts'
import { DEFAULT_PLANAR_FIT } from '../src/lib/trace/planarFit.ts'
import type { ImageDataLike } from '../src/lib/traceInput/ink.ts'

/** A white canvas with black ink drawn by a predicate over pixel centres (no AA). */
function canvas(w: number, h: number, ink: (x: number, y: number) => boolean): ImageDataLike {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = ink(x + 0.5, y + 0.5) ? 0 : 255
      data.set([v, v, v, 255], (y * w + x) * 4)
    }
  return { width: w, height: h, data }
}
const segDisc = (cx: number, cy: number, r: number) => (x: number, y: number) => Math.hypot(x - cx, y - cy) <= r
const hbar = (x0: number, x1: number, cy: number, w: number) => (x: number, y: number) =>
  x >= x0 && x <= x1 && Math.abs(y - cy) < w / 2
const vbar = (cx: number, y0: number, y1: number, w: number) => (x: number, y: number) =>
  y >= y0 && y <= y1 && Math.abs(x - cx) < w / 2
const seg = (x0: number, y0: number, x1: number, y1: number, w: number) => (x: number, y: number) => {
  const dx = x1 - x0
  const dy = y1 - y0
  const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy)) <= w / 2
}
const union =
  (...fs: ((x: number, y: number) => boolean)[]) =>
  (x: number, y: number) =>
    fs.some((f) => f(x, y))

function inkMask(img: ImageDataLike): Uint8Array {
  const m = new Uint8Array(img.width * img.height)
  for (let i = 0; i < m.length; i++) m[i] = img.data[i * 4] < 128 ? 1 : 0
  return m
}

test('distance transform: the centre of a bar reads its half-width, paper reads 0', () => {
  // A 9-row bar, rows 11..19, columns 10..49.
  const mask = new Uint8Array(60 * 30)
  for (let y = 11; y <= 19; y++) for (let x = 10; x <= 49; x++) mask[y * 60 + x] = 1
  const dt = distanceTransform(mask, 60, 30)
  assert.equal(dt[5 * 60 + 30], 0)
  // Centre row 15: the nearest paper centre is 5 rows away (row 10 or 20).
  assert.equal(dt[15 * 60 + 30], 5)
  assert.equal(dt[11 * 60 + 30], 1)
  // A corner pixel of the bar is one step from paper on two sides — still 1.
  assert.equal(dt[11 * 60 + 10], 1)
})

test('thinning: a bar thins to one pixel-wide run, a diagonal has no elbows', () => {
  const img = canvas(60, 30, hbar(5, 55, 15, 7))
  const s = thinZhangSuen(inkMask(img), 60, 30)
  let n = 0
  for (let i = 0; i < s.length; i++) n += s[i]
  // One pixel per column across the bar's length (the caps peel a little).
  assert.ok(n >= 40 && n <= 51, `skeleton has ${n} px`)
  for (let i = 0; i < s.length; i++) if (s[i]) assert.ok(connectivity8(s, i, 60) <= 2, 'a bar has no junctions')

  const diag = canvas(64, 64, (x, y) => Math.abs(x - y) <= 3 && x > 6 && x < 58)
  const sd = thinZhangSuen(inkMask(diag), 64, 64)
  for (let i = 0; i < sd.length; i++) {
    if (!sd[i]) continue
    const x = i % 64
    const y = (i / 64) | 0
    if (x < 2 || y < 2 || x > 61 || y > 61) continue
    let count = 0
    for (const o of [-64, -63, 1, 65, 64, 63, -1, -65]) count += sd[i + o]
    assert.ok(count <= 2, `diagonal skeleton pixel (${x},${y}) has ${count} neighbours — an elbow survived`)
  }
})

test('graph: a T is one junction with three chains; a ring is one closed chain', () => {
  const t = canvas(80, 60, union(hbar(10, 70, 15, 7), vbar(40, 15, 50, 7)))
  const mask = inkMask(t)
  const dt = distanceTransform(mask, 80, 60)
  const g = skeletonGraph(thinZhangSuen(mask, 80, 60), dt, 80, 60)
  pruneSpurs(g, dt)
  const nodes = g.nodes.filter((n) => n.alive)
  assert.equal(nodes.length, 1)
  assert.equal(nodeDegree(g, nodes[0]), 3)
  assert.ok(
    Math.abs(nodes[0].x - 40) <= 2 && Math.abs(nodes[0].y - 15) <= 3,
    `junction at (${nodes[0].x}, ${nodes[0].y})`,
  )

  const ring = canvas(80, 80, (x, y) => Math.abs(Math.hypot(x - 40, y - 40) - 25) <= 3.5)
  const rm = inkMask(ring)
  const rdt = distanceTransform(rm, 80, 80)
  const rg = skeletonGraph(thinZhangSuen(rm, 80, 80), rdt, 80, 80)
  pruneSpurs(rg, rdt)
  const chains = rg.chains.filter((c) => c.alive)
  assert.equal(rg.nodes.filter((n) => n.alive).length, 0)
  assert.equal(chains.length, 1)
  assert.ok(chains[0].closed)
})

test('graph: a bowtie welds its crossing to one four-arm node, and each lobe is a loop on it', () => {
  // Two triangles sharing an apex at (60, 35): the bars cross at 53°, so thinning splits
  // the X into two Y's ~7 px apart. Each lobe is ONE chain with BOTH ends on its Y — the
  // weld has to read the two ends as two arms (by chain id it saw one direction twice,
  // never fired, and a figure-8 traced as two open strokes).
  const bow = canvas(
    120,
    70,
    union(
      seg(10, 10, 60, 35, 6),
      seg(60, 35, 10, 60, 6),
      seg(10, 60, 10, 10, 6),
      seg(110, 10, 60, 35, 6),
      seg(60, 35, 110, 60, 6),
      seg(110, 60, 110, 10, 6),
    ),
  )
  const mask = inkMask(bow)
  const dt = distanceTransform(mask, 120, 70)
  const g = skeletonGraph(thinZhangSuen(mask, 120, 70), dt, 120, 70)
  contractClusterLinks(g, dt)
  pruneSpurs(g, dt)
  weldCrossings(g, dt)
  pruneSpurs(g, dt)
  const nodes = g.nodes.filter((n) => n.alive)
  assert.equal(nodes.length, 1, `one crossing, got ${nodes.length}`)
  const X = nodes[0]
  assert.equal(nodeDegree(g, X), 4)
  assert.ok(Math.abs(X.x - 60) <= 2 && Math.abs(X.y - 35) <= 2, `crossing at (${X.x}, ${X.y})`)
  const lobes = g.chains.filter((c) => c.alive)
  assert.equal(lobes.length, 2)
  for (const c of lobes) assert.ok(c.a === X.id && c.b === X.id, 'each lobe starts and ends on the crossing')
})

test('blob split: a disc on a stem is a fill, a thick uniform stroke is a stroke', () => {
  const lollipop = canvas(120, 60, union(hbar(10, 80, 30, 5), segDisc(95, 30, 16)))
  const seg = monoLabels(lollipop, 128, false, 1)
  const mask = inkMask(lollipop)
  const dt = distanceTransform(mask, 120, 60)
  const g = skeletonGraph(thinZhangSuen(mask, 120, 60), dt, 120, 60)
  pruneSpurs(g, dt)
  const f = coverageField(seg.image, seg.labels, MONO_INK)
  const lines = g.chains
    .filter((c) => c.alive && c.pixels.length)
    .map((c) => refineChain(g, c, f, dt, (i) => g.nodes[i].r))
  const split = splitBlobs(lines, mask, dt, 120, 60)
  assert.ok(Math.abs(split.W - 5) <= 1, `stroke width ${split.W}`)
  assert.ok(split.blobMask, 'the disc is a fill')
  assert.ok(split.blobPixels > 500 && split.blobPixels < 900, `disc ${split.blobPixels} px`)
  const runs = strokeRuns(lines, split, 120)
  assert.ok(
    runs.some((r) => r.blobAtB || r.blobAtA),
    'the stem is cut where it enters the disc',
  )

  const ladder = canvas(120, 80, union(hbar(10, 110, 15, 4), hbar(10, 110, 45, 14)))
  const lm = inkMask(ladder)
  const ldt = distanceTransform(lm, 120, 80)
  const lg = skeletonGraph(thinZhangSuen(lm, 120, 80), ldt, 120, 80)
  pruneSpurs(lg, ldt)
  const lseg = monoLabels(ladder, 128, false, 1)
  const lf = coverageField(lseg.image, lseg.labels, MONO_INK)
  const llines = lg.chains
    .filter((c) => c.alive && c.pixels.length)
    .map((c) => refineChain(lg, c, lf, ldt, (i) => lg.nodes[i].r))
  const lsplit = splitBlobs(llines, lm, ldt, 120, 80)
  assert.equal(lsplit.blobMask, null, 'a 14 px bar beside a 4 px bar is a thick stroke, not a fill')
})

test('blob split: a stem out of a disc leaves the disc whole — no bay in the rim where the stem exits', () => {
  // The stem runs to the disc's centre, as a lollipop is drawn. Its channel (the stroke
  // mask) cuts through the rim; the deep interior grows back by the inscribed radius,
  // but within a stroke width of the rim that radius is bounded by the paper pockets
  // beside the stem, and a bay stayed — 6 px deep, wider than the stem — which the fill
  // was traced around (five nodes stacked at the join, and a bite in the rim above and
  // below the stem). The bridge rule reads the ink ACROSS the stroke instead.
  const lollipop = canvas(120, 60, union(hbar(10, 95, 30, 6), segDisc(95, 30, 16)))
  const seg = monoLabels(lollipop, 128, false, 1)
  const mask = inkMask(lollipop)
  const dt = distanceTransform(mask, 120, 60)
  const g = skeletonGraph(thinZhangSuen(mask, 120, 60), dt, 120, 60)
  pruneSpurs(g, dt)
  const f = coverageField(seg.image, seg.labels, MONO_INK)
  const lines = g.chains
    .filter((c) => c.alive && c.pixels.length)
    .map((c) => refineChain(g, c, f, dt, (i) => g.nodes[i].r))
  const split = splitBlobs(lines, mask, dt, 120, 60)
  assert.ok(split.blobMask, 'the disc is a fill')
  let bay = 0
  let stem = 0
  for (let y = 0; y < 60; y++)
    for (let x = 0; x < 120; x++) {
      const i = y * 120 + x
      if (!mask[i]) continue
      const inDisc = Math.hypot(x + 0.5 - 95, y + 0.5 - 30) <= 14.5
      if (inDisc && !split.blobMask![i]) bay++
      if (x < 76 && split.blobMask![i]) stem++
    }
  assert.equal(bay, 0, `${bay} disc pixels inside the rim are not fill`)
  assert.equal(stem, 0, `${stem} stem pixels became fill`)
})

test('traceCenterline: a line through a filled disc is one stroke, not two ending in it', () => {
  // Inside the disc the skeleton is the disc's own, so the line's chain is cut at the
  // rim on both sides; the two cut ends are collinear across one fill and pair.
  const img = canvas(120, 60, union(hbar(10, 110, 30, 6), segDisc(60, 30, 12)))
  const seg = monoLabels(img, 128, false, 1)
  const { doc, report } = traceCenterline({
    seg,
    width: 120,
    height: 60,
    fitOpts: DEFAULT_PLANAR_FIT,
    fidelity: 1.5,
    traceFills: () => ({ items: [] }),
  })
  assert.ok(report.fillShare > 0, 'the disc is a fill')
  assert.equal(report.strokes, 1, `one stroke through the disc, got ${report.strokes}`)
  const it = doc.items[0]
  assert.equal(it.kind, 'path')
  if (it.kind !== 'path') return
  const xs = it.subPaths[0].nodes.map((n) => n.x)
  // Within a half-width of each end of the bar: where exactly an end sits is the cap
  // read's business (this one reads round and sits 3 px in); this test is topology.
  assert.ok(
    Math.min(...xs) <= 13.5 && Math.max(...xs) >= 106.5,
    `spans x ${Math.min(...xs).toFixed(1)}..${Math.max(...xs).toFixed(1)}`,
  )
})

test('cap read: a flat end reads butt, a round end reads round, both at the ink end', () => {
  const flat = canvas(80, 40, hbar(10, 60, 20, 9))
  const round = canvas(80, 40, union(hbar(10, 60, 20, 9), segDisc(60, 20, 4.5)))
  for (const [img, cap] of [
    [flat, 'butt'],
    [round, 'round'],
  ] as const) {
    const seg = monoLabels(img, 128, false, 1)
    const f = coverageField(seg.image, seg.labels, MONO_INK)
    // A centreline that stops 6 px short of the end, as a thinned skeleton does.
    const pts = Array.from({ length: 40 }, (_, k) => ({ x: 15 + k, y: 20 }))
    const read = readEnd(pts, 'b', 4.5, f, null, false)
    assert.equal(read.cap, cap)
    // Butt: the centreline ends where the ink ends (x=60); round: one radius before the cap's tip.
    assert.ok(Math.abs(read.end.x - 60) <= 1.2, `${cap} end at ${read.end.x.toFixed(1)}`)
  }
})

test('traceCenterline: an L of two bars comes back as one three-node stroke of the drawn width', () => {
  // The bars overrun the corner by a half-width so the outer corner is square, as a
  // miter join draws it; two butt-capped bars leave that corner empty, and the apex
  // rebuild's raster check (rightly) reads no full radius there.
  const img = canvas(100, 100, union(hbar(20, 83.5, 20, 7), vbar(80, 16.5, 80, 7)))
  const seg = monoLabels(img, 128, false, 1)
  const { doc, report } = traceCenterline({
    seg,
    width: 100,
    height: 100,
    fitOpts: DEFAULT_PLANAR_FIT,
    fidelity: 1.5,
    traceFills: () => ({ items: [] }),
  })
  assert.equal(report.strokes, 1)
  assert.equal(report.fills, 0)
  const it = doc.items[0]
  assert.equal(it.kind, 'path')
  if (it.kind !== 'path') return
  assert.equal(it.fill, 'none')
  assert.ok(it.stroke && Math.abs(it.stroke.width - 7) <= 1, `width ${it.stroke?.width}`)
  const nodes = it.subPaths[0].nodes
  assert.equal(nodes.length, 3, `an L is three nodes, got ${nodes.length}`)
  const apex = nodes[1]
  assert.ok(
    Math.abs(apex.x - 80) <= 1.5 && Math.abs(apex.y - 20) <= 1.5,
    `apex at (${apex.x.toFixed(1)}, ${apex.y.toFixed(1)})`,
  )
})

// Issue #69: at the app's 2048 px an icon's stroke is 170 px wide and thinning leaves the
// centre of a tight arc by a twentieth of that (2 px at 512, 9 px here).

/** A bar, a quarter turn of centreline radius R, a bar: centre of the turn at (400, 400). */
const bend = (R: number, w: number) => (x: number, y: number) => {
  if (x <= 400 && y <= 400) return false
  if (x > 400 && y > 400) return Math.abs(Math.hypot(x - 400, y - 400) - R) <= w / 2
  return x <= 400 ? x >= 40 && Math.abs(y - 400 - R) <= w / 2 : y >= 40 && Math.abs(x - 400 - R) <= w / 2
}
const offBend = (p: { x: number; y: number }, R: number): number =>
  p.x > 400 && p.y > 400
    ? Math.abs(Math.hypot(p.x - 400, p.y - 400) - R)
    : p.x <= 400
      ? Math.abs(p.y - 400 - R)
      : Math.abs(p.x - 400 - R)

for (const [R, what] of [
  [170, 'an arc one stroke width in radius'],
  [85, 'an arc of half a width, whose inner edge is a point'],
] as const)
  test(`refineChain follows the centre of ${what}, however wide the stroke`, () => {
    const size = 700
    const img = canvas(size, size, bend(R, 170))
    const mask = inkMask(img)
    const dt = distanceTransform(mask, size, size)
    const g = skeletonGraph(thinZhangSuen(mask, size, size), dt, size, size)
    pruneSpurs(g, dt)
    const labels = monoLabels(img, 128, false, 1)
    const f = coverageField(labels.image, labels.labels, MONO_INK)
    const lines = g.chains
      .filter((c) => c.alive && c.pixels.length > 100)
      .map((c) => refineChain(g, c, f, dt, (i) => g.nodes[i].r))
    assert.equal(lines.length, 1)
    // The flat ends' own corners pull the skeleton; read the bend and a width either side.
    const read = lines[0].pts.filter((p) => p.x > 250 && p.y > 250)
    const worst = Math.max(...read.map((p) => offBend(p, R)))
    assert.ok(read.length > 200 && worst <= 2, `${worst.toFixed(2)} px off the centreline`)
  })

test('a bar that runs a short way past its two legs keeps both ends', () => {
  // A bin's lid. Each overhang is a little under a width of stroke: read as the
  // tip of the corner that lid and leg make, it was dropped, and its ink with it.
  const W = 120
  const img = canvas(
    1000,
    700,
    union(seg(100, 150, 900, 150, W), seg(200, 150, 200, 640, W), seg(800, 150, 800, 640, W)),
  )
  const { doc } = traceCenterline({
    seg: monoLabels(img, 128, false, 1),
    width: 1000,
    height: 700,
    fitOpts: DEFAULT_PLANAR_FIT,
    fidelity: 1.5,
    traceFills: () => ({ items: [] }),
  })
  const paths = doc.items.flatMap((p) => (p.kind === 'path' ? p.subPaths.flatMap((s) => s.nodes) : []))
  const left = Math.min(...paths.map((n) => n.x))
  const right = Math.max(...paths.map((n) => n.x))
  assert.ok(left <= 108 && right >= 892, `the lid runs ${left.toFixed(0)} to ${right.toFixed(0)}, drawn 100 to 900`)
})

test("a free end's hook is a hook only as far as the cap's corner", () => {
  // A foot shorter than the reach the hook is looked for in: 90° off the stroke, a width long.
  const pts = [...Array(300)].map((_, k) => ({ x: 100, y: k }))
  const foot = [...Array(90)].map((_, k) => ({ x: 100 - k, y: 300 }))
  assert.equal(dropEndHook([...pts, ...foot], 'b', 50).length, 390, 'the foot is drawn')
  const hook = [...Array(45)].map((_, k) => ({ x: 100 - k, y: 300 + k }))
  assert.ok(dropEndHook([...pts, ...hook], 'b', 50).length < 345, 'a hook into the corner is cut')
})

test('placing an end drops the points past it, not the side before the last corner', () => {
  // A side 150 long, then a foot that turns back over it by more than a right angle: seen along
  // the foot, the whole side lies past the end too (a phone receiver's earpiece lost it).
  const pts = [
    ...[...Array(150)].map((_, k) => ({ x: k, y: 200 })),
    ...[...Array(20)].map((_, k) => ({ x: 150 - k * 0.5, y: 200 + k * 0.87 })),
  ]
  const last = pts[pts.length - 1]
  const back = applyEnd(pts, 'b', { end: { x: last.x + 20, y: last.y - 34.8 }, cap: 'round', advance: -40 })
  assert.ok(back.length > 100, `${pts.length - back.length + 1} points dropped for a 40 px overshoot`)
})

test('a run cut back at a fill keeps the node beyond it only where the lost stretch ran straight', () => {
  const width = 200
  const cut = (pts: { x: number; y: number }[], inFill: (k: number) => boolean): { a: number; b: number } => {
    const blobMask = new Uint8Array(width * width)
    pts.forEach((p, k) => {
      if (inFill(k)) blobMask[Math.floor(p.y) * width + Math.floor(p.x)] = 1
    })
    const line = { pts, w: new Float32Array(pts.length).fill(10), a: 1, b: 2, closed: false }
    const runs = strokeRuns([line] as never, { blobMask, blobWidth: Infinity } as never, width)
    assert.equal(runs.length, 1)
    return runs[0]
  }
  // A stem into a note head: the node beyond the cut is where the stem ends.
  const stem = [...Array(100)].map((_, k) => ({ x: 100.5, y: 20.5 + k }))
  assert.equal(cut(stem, (k) => k > 80).b, 2)
  // Half a ring lost to a fill: the node is on the far side of the hole.
  const ring = [...Array(200)].map((_, k) => ({
    x: 100.5 + 60 * Math.cos((k * Math.PI) / 100),
    y: 100.5 + 60 * Math.sin((k * Math.PI) / 100),
  }))
  assert.equal(cut(ring, (k) => k > 90).b, -1)
})

// Issue #69, second round. Small pieces of real icons at 512 px, on their 24-unit grid with a
// stroke of 2; every one of them came back damaged from the first round's engine.
function traceIcon(...ds: string[]) {
  return traceIconAt(512, ...ds)
}
function traceIconAt(px: number, ...ds: string[]) {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke="rgb(0,0,0)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    ds.map((d) => `<path d="${d}"/>`).join('') +
    '</g></svg>'
  return traceSvgAt(px, svg)
}
function traceSvgAt(px: number, svg: string) {
  const img = decodePng(new Resvg(svg, { fitTo: { mode: 'width', value: px }, background: 'white' }).render().asPng())
  const { doc, report } = traceCenterline({
    seg: monoLabels(img, 128, false, 8),
    width: px,
    height: px,
    fitOpts: DEFAULT_PLANAR_FIT,
    fidelity: 1.5,
    traceFills: () => ({ items: [] }),
  })
  const nodes = doc.items.flatMap((p) => (p.kind === 'path' ? p.subPaths.flatMap((q) => q.nodes) : []))
  /** The nearest node to a point of the 24-unit grid, in px. */
  const off = (x: number, y: number): number =>
    Math.min(...nodes.map((n) => Math.hypot(n.x - (x * px) / 24, n.y - (y * px) / 24)))
  return { doc, report, nodes, off, score: scoreCenterline(svg, doc, img, centerlineTol(px)) }
}

test('a small arrowhead keeps its point, and both arms their full length', () => {
  const { report, off, score } = traceIcon('M19 16v6', 'M22 19l-3 3-3-3')
  assert.equal(report.strokes, 2)
  for (const [x, y] of [
    [19, 22],
    [22, 19],
    [16, 19],
  ])
    assert.ok(off(x, y) <= 2, `nearest node to ${x},${y} is ${off(x, y).toFixed(1)} px away`)
  assert.ok(score.missedMean < 1 && score.deltaE < 0.1, `missed ${score.missedMean}, dE ${score.deltaE}`)
})

test("an arc's corner with a side is a corner: a slice of a pie", () => {
  const { nodes, off } = traceIcon('M22 12A10 10 0 0 0 12 2v10z')
  assert.ok(nodes.length <= 5, `${nodes.length} nodes`)
  for (const [x, y] of [
    [12, 2],
    [22, 12],
    [12, 12],
  ])
    assert.ok(off(x, y) <= 2, `nearest node to ${x},${y} is ${off(x, y).toFixed(1)} px away`)
})

test('a bell keeps its flared foot, and the clapper that leaves its bar and comes back', () => {
  const { score } = traceIcon(
    'M4 17h16',
    'M4 17a4 4 0 0 0 2 -3v-3a6 6 0 0 1 12 0v3a4 4 0 0 0 2 3',
    'M9 17v1a3 3 0 0 0 6 0v-1',
  )
  assert.ok(score.missedMean < 1, `missed ${score.missedMean.toFixed(1)} px`)
  assert.ok(score.deltaE < 0.5, `dE ${score.deltaE.toFixed(2)}`)
})

test('a letter narrower than its strokes are long is its strokes', () => {
  // An M 5 units wide: thinning makes a crossbar of its V, the solve finds the V again.
  const { report, nodes, score } = traceIcon('M10 21v-6l2.5 3l2.5 -3v6')
  assert.equal(report.fills, 0)
  assert.ok(nodes.length <= 6, `${nodes.length} nodes`)
  assert.ok(score.deltaE < 0.05, `dE ${score.deltaE.toFixed(3)}`)
})

test('a stroke at exactly 45° is not eaten by the cleanup after thinning', () => {
  const { report, nodes, score } = traceIcon('M18 6l-12 12', 'M6 6l12 12')
  assert.equal(report.strokes, 2)
  assert.equal(nodes.length, 4)
  assert.ok(score.deltaE < 0.05, `dE ${score.deltaE.toFixed(3)}`)
})

test('the solve puts the nodes where they were drawn, and no others', () => {
  // A folder: eleven nodes, rounded and sharp corners mixed.
  const { nodes, off, score } = traceIcon(
    'M3 6a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2z',
  )
  assert.ok(nodes.length <= 11, `${nodes.length} nodes`)
  for (const [x, y] of [
    [9, 4],
    [12, 7],
  ])
    assert.ok(off(x, y) <= 1.5, `nearest node to ${x},${y} is ${off(x, y).toFixed(1)} px away`)
  assert.ok(score.deltaE < 0.1, `dE ${score.deltaE.toFixed(3)}`)
})

test('two short hooks across a gap from each other are not drawn into one line', () => {
  const { report, off, score } = traceIcon(
    'M15.526 12.97l-.748 -.748l3.113 -2.09a1.2 1.2 0 0 0 -.309 -2.228l-13.582 -3.904l3.904 13.563a1.2 1.2 0 0 0 2.228 .308l2.09 -3.093l.714 .714',
  )
  assert.equal(report.strokes, 1)
  for (const [x, y] of [
    [14.778, 12.222],
    [12.222, 14.777],
  ])
    assert.ok(off(x, y) <= 3, `nearest node to ${x},${y} is ${off(x, y).toFixed(1)} px away`)
  assert.ok(score.deltaE < 0.2, `dE ${score.deltaE.toFixed(3)}`)
})

test('a ring that ends in a fill is not closed across the paper beside it', () => {
  // 60 percent: the ring's two ends lie under the slice, and a chord joined them.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 1 0 20a10 10 0 0 1 0 -20M12 4a8 8 0 0 0 -4.6 14.55l4.6 -6.55z" fill="#000"/></svg>`
  const { doc } = traceSvgAt(512, svg)
  const stroke = doc.items.find((p) => p.kind === 'path' && p.stroke)
  assert.ok(stroke?.kind === 'path')
  assert.ok(stroke.subPaths.every((s) => !s.closed))
})

for (const px of [512, 2048])
  test(`a stroke that ends on the short side of a small rounded rect leaves it whole, at ${px} px`, () => {
    // A clipboard's clip: the side the board ends on is two corner arcs and nothing between them.
    const { report, score } = traceIconAt(
      px,
      'M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-6a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1z',
      'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2H6a2 2 0 0 1 -2 -2V6a2 2 0 0 1 2 -2h2',
    )
    assert.equal(report.strokes, 2)
    assert.equal(score.turns, 0, 'no stroke leaves the board for the clip')
    assert.ok(score.deltaE < 0.3, `dE ${score.deltaE.toFixed(2)}`)
  })

for (const [name, bar] of [
  ['rounded', 'M9 13v-.5a.5.5 0 0 1 .5 -.5h5a.5.5 0 0 1 .5 .5v.5'],
  ['square', 'M9 13v-1h6v1'],
])
  test(`a small T with ${name} serifs is three strokes, and none runs back over itself`, () => {
    // lucide file-type: the stem was joined to one arm of the bar, and the solve folded it to fit.
    const { report, nodes, score } = traceIcon(bar, 'M12 12v6', 'M11 18h2')
    assert.equal(report.strokes, 3)
    assert.equal(report.fills, 0)
    assert.ok(nodes.length <= 8, `${nodes.length} nodes`)
    assert.ok(score.wiggle < 60, `${score.wiggle.toFixed(0)}° more turning than was drawn`)
    assert.ok(score.spot < 0.15, `spot ${score.spot.toFixed(2)}`)
  })

test('a thick line that runs on as a thin one past a crossing is two strokes', () => {
  // la-cup: one width for both is wrong for both, and the solve waved the line to make up for it.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g fill="none" stroke="#000" stroke-linecap="round"><path d="M12 22V12M4 12h16" stroke-width="2"/><path d="M12 12C12 6 15 3 20 4" stroke-width="1.4"/></g></svg>`
  const { doc, score } = traceSvgAt(512, svg)
  const widths = doc.items.flatMap((p) => (p.kind === 'path' && p.stroke ? p.subPaths.map(() => p.stroke!.width) : []))
  widths.sort((a, b) => a - b)
  assert.equal(widths.length, 3)
  assert.ok(Math.abs(widths[0] - 29.87) < 1 && Math.abs(widths[2] - 42.67) < 1, `widths ${widths}`)
  assert.ok(score.wiggle < 60, `${score.wiggle.toFixed(0)}° more turning than was drawn`)
  assert.ok(score.spot < 0.15, `spot ${score.spot.toFixed(2)}`)
})

test('a line that ends in a ball is a line and a dot', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 12h12" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round"/><circle cx="17" cy="12" r="2"/></svg>`
  const { doc, score } = traceSvgAt(512, svg)
  assert.ok(score.spot < 0.15, `spot ${score.spot.toFixed(2)}`)
  const strokes = doc.items.flatMap((p) => (p.kind === 'path' && p.stroke ? p.subPaths.map((s) => s.nodes.length) : []))
  assert.ok(
    strokes.every((n) => n <= 2),
    `nodes ${strokes}`,
  )
})

test('the points of a polyline stay in one stroke', () => {
  const { report, nodes } = traceIcon('M4 20l4 -14l4 10l4 -10l4 14')
  assert.equal(report.strokes, 1)
  assert.equal(nodes.length, 5)
})

test('a line whose width steps at a plain corner is cut there', () => {
  // la-score: a staff line turns into the thicker bar line, and no junction marks the corner.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g fill="none" stroke="#000"><path d="M5 5h15" stroke-width="1"/><path d="M5 5v15" stroke-width="1.5"/></g></svg>`
  const { doc, report, score } = traceSvgAt(1024, svg)
  const widths = doc.items.flatMap((p) => (p.kind === 'path' && p.stroke ? p.subPaths.map(() => p.stroke!.width) : []))
  widths.sort((a, b) => a - b)
  assert.equal(report.fills, 0)
  assert.equal(widths.length, 2)
  assert.ok(Math.abs(widths[0] - 42.67) < 1 && Math.abs(widths[1] - 64) < 1, `widths ${widths}`)
  assert.ok(score.spot < 0.5, `spot ${score.spot.toFixed(2)}`)
})

/** The strokes of a trace as [width, cap, points], the numbers to a tenth. */
const drawn = (doc: ReturnType<typeof traceSvgAt>['doc']): string[] =>
  doc.items
    .flatMap((p) =>
      p.kind === 'path' && p.stroke
        ? p.subPaths.map((s) => {
            const pts = s.nodes.map((n) => `${n.x.toFixed(0)},${n.y.toFixed(0)}`)
            return `${p.stroke!.width.toFixed(0)} ${p.stroke!.cap} ${(pts[0] < pts[pts.length - 1] ? pts : pts.reverse()).join(' ')}`
          })
        : [],
    )
    .sort()

test('flat strokes of two widths meet in a square corner, each run to its own end', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><g fill="none" stroke="#000"><path d="M16 32H112M16 96H112" stroke-width="2"/><path d="M16 32V96M112 32V96" stroke-width="3"/></g></svg>`
  for (const res of [512, 1024]) {
    const k = res / 128
    const { doc, report } = traceSvgAt(res, svg)
    assert.equal(report.fills, 0)
    const at = (x: number, y: number): string => `${x * k},${y * k}`
    const line = (w: number, a: string, b: string): string => `${w * k} butt ${a < b ? `${a} ${b}` : `${b} ${a}`}`
    assert.deepEqual(
      drawn(doc),
      [
        line(2, at(16, 32), at(112, 32)),
        line(2, at(16, 96), at(112, 96)),
        line(3, at(16, 32), at(16, 96)),
        line(3, at(112, 32), at(112, 96)),
      ].sort(),
      `@${res}`,
    )
  }
})

test('a stem runs straight on under the fill it ends in', () => {
  const at = (x: number, y: number) => ({ x, y, hIn: null, hOut: null, kind: 'corner' as const })
  const stem = (x: number): StrokePath => ({
    subPath: { nodes: [at(50, 10), at(50, 80), at(x, 90)], closed: false },
    width: 8,
    polyline: [],
    cap: 'butt',
  })
  const fills = new Uint8Array(100 * 100)
  for (let y = 70; y < 100; y++) for (let x = 20; x < 80; x++) fills[y * 100 + x] = 1
  const led = stem(44)
  straightUnderFills([led], fills, 100, 100)
  assert.deepEqual(
    led.subPath.nodes.map((n) => [n.x, n.y]),
    [
      [50, 10],
      [50, 90],
    ],
  )
  const seen = stem(44)
  straightUnderFills([seen], new Uint8Array(100 * 100), 100, 100)
  assert.equal(seen.subPath.nodes.length, 3, 'a bend that shows stays')
})

test('a flat stroke that ends on itself stays closed', () => {
  // feather-framer and the bitcoin sign lost a corner to the rule for flat ends at a corner.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 16V9h14V2H5l14 14h-7m-7 0 7 7v-7m-7 0h7" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  const { score } = traceSvgAt(512, svg)
  assert.ok(score.spot < 0.1, `spot ${score.spot.toFixed(2)}`)
})

test('a flat end that turned back on itself goes on to where the ink ends', () => {
  // The round join where the line turned stood in for the last half width of ink.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><g fill="none" stroke="#000"><path d="M60 216V60" stroke-width="4"/><path d="M60 60C100 80 100 130 70 150" stroke-width="10"/></g></svg>`
  const { doc, score } = traceSvgAt(512, svg)
  const bow = drawn(doc).find((s) => s.startsWith('20 butt'))
  assert.ok(bow, 'the bow is one flat stroke')
  const ends = bow
    .split(' ')
    .slice(2)
    .map((s) => s.split(',').map(Number))
  const near = Math.min(...[ends[0], ends[ends.length - 1]].map(([x, y]) => Math.hypot(x - 140, y - 300)))
  assert.ok(near < 2, `its end is ${near.toFixed(1)} px off`)
  assert.ok(score.spot < 0.3, `spot ${score.spot.toFixed(2)}`)
})
