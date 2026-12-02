// The compact path-data writer (issue #71): the trace went out about twice the size it
// needed to be — absolute coordinates at three decimals, and every straight run as a
// cubic with its handles at the thirds.
//
// The failure that matters here is silent: a wrong separator or a drifting relative
// delta still parses, it just draws something slightly different. So the core
// assertion is a ROUND TRIP against the absolute form at the same precision — same
// anchors, same handles, to float noise — and the shortcuts are checked as strings.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PathNode, SubPath } from '../src/lib/path/types.ts'
import { parsePathD, subPathsToD } from '../src/lib/path/model.ts'
import { cubicIsLine, precisionForViewBox, quantaToString } from '../src/lib/path/pathData.ts'

const node = (
  x: number,
  y: number,
  hIn: [number, number] | null = null,
  hOut: [number, number] | null = null,
): PathNode => ({
  x,
  y,
  hIn: hIn && { x: hIn[0], y: hIn[1] },
  hOut: hOut && { x: hOut[0], y: hOut[1] },
  kind: 'corner',
})

/** A straight side as the tracer writes it: a cubic with its handles at a third and two thirds. */
function thirdsPolygon(pts: [number, number][]): SubPath {
  const n = pts.length
  const nodes = pts.map(([x, y], i) => {
    const [px, py] = pts[(i - 1 + n) % n]
    const [nx, ny] = pts[(i + 1) % n]
    return node(x, y, [x + (px - x) / 3, y + (py - y) / 3], [x + (nx - x) / 3, y + (ny - y) / 3])
  })
  return { closed: true, nodes }
}

test('a rectangle traced as four cubics comes back as M h v H Z', () => {
  const paper = thirdsPolygon([
    [0, 0],
    [512, 0],
    [512, 134],
    [0, 134],
  ])
  assert.equal(subPathsToD([paper], 3), 'M0 0h512v134H0Z')
  // The old writer, kept for the A/B lab's stamps, is unchanged.
  assert.equal(
    subPathsToD([paper], 3, 'absolute'),
    'M0 0C170.667 0 341.333 0 512 0C512 44.667 512 89.333 512 134C341.333 134 170.667 134 0 134C0 89.333 0 44.667 0 0Z',
  )
})

test('numbers drop their leading zero and every separator a sign or second point makes redundant', () => {
  assert.equal(quantaToString(72, 2, 100), '.72')
  assert.equal(quantaToString(-50, 2, 100), '-.5')
  assert.equal(quantaToString(1200, 2, 100), '12')
  assert.equal(quantaToString(1205, 2, 100), '12.05')
  assert.equal(quantaToString(-3, 0, 1), '-3')
  assert.equal(quantaToString(0, 3, 1000), '0')
  // `.5` after `1.5` needs nothing; after an integer it would join it.
  const d = subPathsToD([{ closed: false, nodes: [node(1.5, 0.5), node(1.5, 10), node(11.5, 10.5)] }], 2)
  assert.equal(d, 'M1.5.5V10l10 .5')
  const back = parsePathD(d)[0].nodes
  assert.deepEqual(
    back.map((n) => [n.x, n.y]),
    [
      [1.5, 0.5],
      [1.5, 10],
      [11.5, 10.5],
    ],
  )
})

test('S where the first handle is the reflected one, or the anchor itself', () => {
  // Two cubics meeting smooth with EQUAL handles: the second's first handle is implied.
  const wave: SubPath = {
    closed: false,
    nodes: [node(0, 0, null, [10, 20]), node(30, 0, [20, -10], [40, 10]), node(60, 0, [50, 20])],
  }
  const d = subPathsToD([wave], 2)
  assert.match(d, /s/i, d)
  assert.equal(d.match(/[cs]/gi)?.length, 2)
  // A cubic leaving a corner with no handle there: its first handle is the pen.
  const hook: SubPath = { closed: false, nodes: [node(0, 0), node(10, 0), node(20, 10, [20, 0])] }
  assert.equal(subPathsToD([hook], 2), 'M0 0h10s10 0 10 10')
})

test('a cubic is a line only with both handles ON the chord and INSIDE its ends', () => {
  const a = { x: 0, y: 0 }
  const b = { x: 9, y: 0 }
  assert.ok(cubicIsLine(a, { x: 3, y: 0 }, { x: 6, y: 0.0004 }, b, 0.0005))
  assert.ok(!cubicIsLine(a, { x: 3, y: 0 }, { x: 6, y: 0.01 }, b, 0.0005), 'off the chord')
  // On the line through a and b but past b: the curve overshoots and comes back.
  assert.ok(!cubicIsLine(a, { x: 3, y: 0 }, { x: 12, y: 0 }, b, 0.0005), 'past the end')
})

/** Deterministic noise, so a failure reproduces. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function randomSubPath(r: () => number, size: number): SubPath {
  const n = 2 + Math.floor(r() * 9)
  const nodes: PathNode[] = []
  for (let i = 0; i < n; i++) {
    // Integers, halves and the odd exact tie mixed in with noise: rounding edge cases.
    const coord = (): number => {
      const k = r()
      if (k < 0.15) return Math.round(r() * size)
      if (k < 0.25) return Math.round(r() * size * 2) / 2
      if (k < 0.3) return -r() * 2
      return r() * size
    }
    const x = coord()
    const y = i > 0 && r() < 0.2 ? nodes[i - 1].y : coord() // level runs → H
    const h = (): [number, number] | null => (r() < 0.35 ? null : [x + (r() - 0.5) * 40, y + (r() - 0.5) * 40])
    nodes.push(node(x, i > 0 && r() < 0.1 ? y : y, h(), h()))
  }
  // A thirds-straight side or two, and a reflected (S-able) join.
  if (n >= 3 && r() < 0.5) {
    const a = nodes[0]
    const b = nodes[1]
    a.hOut = { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }
    b.hIn = { x: a.x + ((b.x - a.x) * 2) / 3, y: a.y + ((b.y - a.y) * 2) / 3 }
  }
  if (n >= 3 && r() < 0.5) {
    const m = nodes[1]
    if (m.hIn) m.hOut = { x: 2 * m.x - m.hIn.x, y: 2 * m.y - m.hIn.y }
  }
  return { closed: r() < 0.6, nodes }
}

test('compact decodes to exactly what the absolute form decodes to, at every precision', () => {
  const r = rng(71)
  for (const precision of [0, 1, 2, 3]) {
    for (let k = 0; k < 400; k++) {
      const sps = [randomSubPath(r, 600), ...(r() < 0.4 ? [randomSubPath(r, 600)] : [])]
      const abs = parsePathD(subPathsToD(sps, precision, 'absolute'))
      const compactD = subPathsToD(sps, precision)
      const cmp = parsePathD(compactD)
      const ctx = `p${precision} #${k}: ${compactD}`
      assert.equal(cmp.length, abs.length, ctx)
      for (let s = 0; s < abs.length; s++) {
        assert.equal(cmp[s].closed, abs[s].closed, ctx)
        assert.equal(cmp[s].nodes.length, abs[s].nodes.length, ctx)
        for (let i = 0; i < abs[s].nodes.length; i++) {
          const A = abs[s].nodes[i]
          const C = cmp[s].nodes[i]
          const near = (u: number, v: number) => Math.abs(u - v) < 1e-9
          assert.ok(near(A.x, C.x) && near(A.y, C.y), `${ctx} node ${i}`)
          for (const side of ['hIn', 'hOut'] as const) {
            const ha = A[side]
            const hc = C[side]
            if (ha && hc) assert.ok(near(ha.x, hc.x) && near(ha.y, hc.y), `${ctx} node ${i} ${side}`)
            else if (ha || hc) {
              // Only a segment the writer read as straight may lose its handles.
              assert.ok(!hc, `${ctx} node ${i} ${side} gained a handle`)
            }
          }
        }
      }
    }
  }
})

test('compact is never longer than absolute', () => {
  const r = rng(7)
  for (let k = 0; k < 300; k++) {
    const sps = [randomSubPath(r, 2048)]
    for (const p of [2, 3]) {
      assert.ok(subPathsToD(sps, p).length <= subPathsToD(sps, p, 'absolute').length)
    }
  }
})

test('precision follows the viewBox: two decimals at 512, never more than three', () => {
  assert.equal(precisionForViewBox([0, 0, 512, 134]), 2)
  assert.equal(precisionForViewBox([0, 0, 2048, 2048]), 2)
  assert.equal(precisionForViewBox([0, 0, 499, 300]), 3)
  assert.equal(precisionForViewBox([0, 0, 24, 24]), 3)
  assert.equal(precisionForViewBox([0, 0, 5000, 10]), 1)
  assert.equal(precisionForViewBox([0, 0, 0, 0]), 3)
})

test('a command touching the viewBox edge is written absolute, so it decodes exactly', () => {
  // A renderer sums relative deltas in f32: 4.031 - 4.031 came back as -1e-7, the path
  // left the pixmap, and resvg anti-aliased a whole edge differently (issue #71).
  const heart: SubPath = {
    closed: true,
    nodes: [node(210.507, 0), node(178, 4.031, null, [182.45, 2.024]), node(192.498, 0, [188.119, 3.883])],
  }
  const frame = [0, 0, 512, 512]
  const free = subPathsToD([heart], 3)
  const framed = subPathsToD([heart], 3, 'compact', frame)
  assert.match(free, /-4\.031/, 'without a frame the edge point is a relative delta')
  assert.match(framed, /C182\.45 2\.024 188\.119 3\.883 192\.498 0Z$/, framed)
  // Interior commands still go relative.
  const inner: SubPath = { closed: false, nodes: [node(100.25, 100.25), node(140.5, 130.75)] }
  assert.equal(subPathsToD([inner], 2, 'compact', frame), 'M100.25 100.25l40.25 30.5')
})

test('a dot (a subpath of zero-length segments) keeps one segment, so a round cap still draws it', async () => {
  const { Resvg } = await import('@resvg/resvg-js')
  for (const closed of [false, true]) {
    // blobStrokes draws a dot as a round-capped stroke of length 0.
    const dot: SubPath = { closed, nodes: [node(10, 10), node(10, 10)] }
    const d = subPathsToD([dot], 2)
    assert.equal(d, closed ? 'M10 10h0Z' : 'M10 10h0')
    const svg = (path: string) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="${path}" fill="none" stroke="#000" stroke-width="6" stroke-linecap="round"/></svg>`
    const px = (path: string) => new Resvg(svg(path), { fitTo: { mode: 'width', value: 40 } }).render().pixels
    const compact = px(d)
    const absolute = px(subPathsToD([dot], 2, 'absolute'))
    assert.ok(
      absolute.some((v, i) => i % 4 === 3 && v > 0),
      'the absolute form draws the dot',
    )
    assert.deepEqual(compact, absolute)
  }
})
