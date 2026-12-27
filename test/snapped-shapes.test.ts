// A shape beautify snapped is still that shape after the boundary solve (issue #79): the solve
// moves it by its centre and radii (src/lib/trace/planarShapes.ts), not point by point.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Resvg } from '@resvg/resvg-js'
import type { SharedEdge } from '../src/lib/path/types.ts'
import { decodePng } from '../src/lib/png/decode.ts'
import { drawnOffEllipse, fitCircle, flatten } from '../src/lib/trace/circleFit.ts'
import { DEFAULT_VECTORIZE_OPTIONS, traceImage, type VectorizeOptions } from '../src/lib/trace/index.ts'
import { DEFAULT_BEAUTIFY_OPTIONS } from '../src/lib/trace/beautify.ts'
import { planarBeautify } from '../src/lib/trace/planarBeautify.ts'
import type { SnappedShapes } from '../src/lib/trace/planarShapes.ts'
import { ensureImageData } from '../bench/nodeHarness.ts'

ensureImageData()

const svg = (w: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${w}"><rect width="${w}" height="${w}" fill="#fff"/>${body}</svg>`

const trace = async (w: number, body: string, over: Partial<VectorizeOptions> = {}) => {
  const img = decodePng(new Uint8Array(new Resvg(svg(w, body)).render().asPng()))
  const doc = await traceImage(img as unknown as ImageData, { ...DEFAULT_VECTORIZE_OPTIONS, gradients: false, ...over })
  return doc.topology!
}

/** A closed outline whose radius goes up and down with the angle. */
const outline = (cx: number, cy: number, radius: (a: number) => number): string => {
  let d = ''
  for (let i = 0; i < 240; i++) {
    const a = (i / 240) * Math.PI * 2
    d += `${i ? 'L' : 'M'}${cx + radius(a) * Math.cos(a)} ${cy + radius(a) * Math.sin(a)}`
  }
  return `${d}Z`
}
/** A disc drawn by an unsteady hand: `amp` px at most. */
const wobbly = (cx: number, cy: number, r: number, amp: number, phase = 1): string =>
  outline(cx, cy, (a) => r + amp * (0.6 * Math.sin(3 * a + phase) + 0.4 * Math.sin(5 * a + 2 * phase)))

const circleOf = (e: SharedEdge) => {
  const pts = flatten({ nodes: e.nodes, closed: e.closed })
  const c = fitCircle(pts)!
  const radii = pts.map((p) => Math.hypot(p.x - c.cx, p.y - c.cy))
  return { ...c, spread: Math.max(...radii) - Math.min(...radii) }
}
const discs = (edges: readonly SharedEdge[], w: number) =>
  edges.filter((e) => e.closed && !e.nodes.some((n) => n.x === 0 || n.x === w)).map(circleOf)

for (const [w, amp] of [
  [64, 0.6],
  [128, 1],
  [256, 1.3],
]) {
  test(`the default Fidelity makes a wobbly disc round, and it stays round (${w} px)`, async () => {
    const body = `<path fill="#27303f" d="${wobbly(w / 2 + 0.3, w / 2 - 0.2, w * 0.36, amp)}"/>`
    const [off] = discs((await trace(w, body, { fidelity: 0 })).edges, w)
    const [on] = discs((await trace(w, body)).edges, w)
    // The 4-node Bézier circle itself strays by 0.03% of its radius.
    assert.ok(on.spread < 0.0004 * on.r, `spread ${on.spread} px at the default`)
    assert.ok(off.spread > 0.9, `spread ${off.spread} px with Fidelity off`)
    // It is the best circle the raster has, not the one the snap guessed.
    assert.ok(Math.abs(on.r - w * 0.36) < 0.1, `radius ${on.r}, drawn ${w * 0.36}`)
    assert.ok(Math.hypot(on.cx - w / 2 - 0.3, on.cy - w / 2 + 0.2) < 0.2, `centre ${on.cx}, ${on.cy}`)
  })
}

test('circles the relation solver put on one centre still share it', async () => {
  const body =
    `<path fill="#27303f" d="${wobbly(128, 128, 100, 0.8)}"/>` +
    `<path fill="#f4b740" d="${wobbly(128.5, 128.3, 66, 0.8, 2)}"/>` +
    `<path fill="#27303f" d="${wobbly(127.6, 128.2, 36, 0.8, 3)}"/>`
  const rings = discs((await trace(256, body)).edges, 256)
  assert.equal(rings.length, 3)
  for (const c of rings) {
    assert.ok(c.spread < 0.04, `spread ${c.spread}`)
    assert.ok(Math.hypot(c.cx - rings[0].cx, c.cy - rings[0].cy) < 0.01, `centre ${c.cx}, ${c.cy}`)
  }
})

test('a ring its crossings cut into arcs is one circle after the solve', async () => {
  const body =
    `<path fill="#d1495b" d="${wobbly(128, 128, 88, 0.8)}"/>` + '<path fill="#30638e" d="M108 0h40v256h-40z"/>'
  const topo = await trace(256, body)
  const arcs = topo.edges.filter((e) => !e.closed && Math.hypot(e.nodes[0].x - 128, e.nodes[0].y - 128) < 95)
  const pts = arcs.filter((e) => e.nodes.some((n) => n.hOut)).flatMap((e) => flatten({ nodes: e.nodes, closed: false }))
  const c = fitCircle(pts)!
  const worst = Math.max(...pts.map((p) => Math.abs(Math.hypot(p.x - c.cx, p.y - c.cy) - c.r)))
  assert.ok(pts.length > 60, `${pts.length} points on the arcs`)
  assert.ok(worst < 0.1, `an arc strays ${worst} px from the ring`)
  // Its junctions slid along the ring to where the bar cuts it.
  for (const e of arcs) assert.ok(Math.abs(Math.abs(e.nodes[0].x - 128) - 20) < 0.1, `junction at ${e.nodes[0].x}`)
})

test('an outline drawn off round is not forced round: a letter o keeps its shape', async () => {
  // |x|^2.15 + |y|^2.15 = r^2.15, 0.7 px out on each diagonal: within Fidelity of a circle.
  const o = (a: number): number => 30 * (Math.abs(Math.cos(a)) ** 2.15 + Math.abs(Math.sin(a)) ** 2.15) ** (-1 / 2.15)
  const topo = await trace(96, `<path fill="#111" d="${outline(48, 48, o)}"/>`)
  const e = topo.edges.find((q) => q.closed && !q.nodes.some((n) => n.x === 0))!
  const off = flatten({ nodes: e.nodes, closed: true }).map((p) =>
    Math.abs(Math.hypot(p.x - 48, p.y - 48) - o(Math.atan2(p.y - 48, p.x - 48))),
  )
  assert.ok(Math.max(...off) < 0.3, `${Math.max(...off)} px off the drawn outline`)
})

/** What beautify reports as snapped for a graph of these edges. */
const snapped = (edges: SharedEdge[], fidelity = 1.5): SnappedShapes => {
  let shapes: SnappedShapes | undefined
  const vertices = edges.flatMap((e) =>
    e.closed
      ? []
      : [
          { id: e.startVertex!, x: e.nodes[0].x, y: e.nodes[0].y },
          { id: e.endVertex!, x: e.nodes[e.nodes.length - 1].x, y: e.nodes[e.nodes.length - 1].y },
        ],
  )
  const loops = new Map([[0, edges.map((e) => [{ edge: e.id, reversed: false }])]])
  planarBeautify(
    { vertices, edges },
    loops,
    { ...DEFAULT_BEAUTIFY_OPTIONS, fidelity },
    { onShapes: (q) => (shapes = q) },
  )
  return shapes!
}

test('a side that strays to both sides stays straight, one that bows does not', () => {
  const side = (id: number, y: number, h1: number, h2: number): SharedEdge => ({
    id,
    closed: false,
    startVertex: id * 2,
    endVertex: id * 2 + 1,
    nodes: [
      { x: 0, y, hIn: null, hOut: { x: 32, y: y + h1 }, kind: 'corner' },
      { x: 96, y, hIn: { x: 64, y: y + h2 }, hOut: null, kind: 'corner' },
    ],
  })
  // 0.9 px to either side; 1.2 px to one, where two chords in a row would meet at 6°; 0.3 px.
  assert.deepEqual(snapped([side(1, 0, 3, -3), side(2, 50, 1.6, 1.6), side(3, 100, 0.4, 0.4)]).lines, [1, 3])
})

test('circles share a radius or a centre only where their own outlines leave it open', () => {
  const ring = (id: number, cx: number, r: number, wobble: number): SharedEdge => {
    const at = (a: number): number => r + wobble * Math.sin(3 * a + id)
    const nodes = Array.from({ length: 120 }, (_, i) => {
      const a = (i / 120) * Math.PI * 2
      return {
        x: cx + at(a) * Math.cos(a),
        y: 100 + at(a) * Math.sin(a),
        hIn: null,
        hOut: null,
        kind: 'smooth' as const,
      }
    })
    return { id, closed: true, nodes }
  }
  // Two crisp discs 0.8 px apart in size are two sizes; drawn by an unsteady hand, one.
  const crisp = snapped([ring(1, 100, 80.9, 0), ring(2, 300, 80.1, 0)])
  assert.equal(crisp.discs.length, 2)
  assert.notEqual(crisp.discs[0].rx, crisp.discs[1].rx)
  const loose = snapped([ring(1, 100, 80.9, 1), ring(2, 300, 80.1, 1)])
  assert.equal(loose.discs.length, 2)
  assert.equal(loose.discs[0].rx, loose.discs[1].rx)
  // The same for a centre.
  const apart = snapped([ring(1, 100, 80, 0), ring(2, 100.6, 40, 0)])
  assert.notEqual(apart.discs[0].cx, apart.discs[1].cx)
  const one = snapped([ring(1, 100, 80, 1), ring(2, 100.6, 40, 1)])
  assert.equal(one.discs[0].cx, one.discs[1].cx)
})

test('drawnOffEllipse tells an even deviation from an unsteady one', () => {
  const line = (radius: (a: number) => number) => {
    const pts = Array.from({ length: 200 }, (_, i) => {
      const a = (i / 200) * Math.PI * 2
      return { x: radius(a) * Math.cos(a), y: radius(a) * Math.sin(a) }
    })
    return [{ pts, closed: true }]
  }
  const round = { cx: 0, cy: 0, rx: 40, ry: 40 }
  assert.equal(
    drawnOffEllipse(
      line((a) => 40 + 0.8 * Math.cos(2 * a)),
      round,
    ),
    true,
  )
  assert.equal(
    drawnOffEllipse(
      line((a) => 40 + 0.8 * Math.cos(4 * a)),
      round,
    ),
    true,
  )
  assert.equal(
    drawnOffEllipse(
      line((a) => 40 + 0.8 * Math.sin(3 * a)),
      round,
    ),
    false,
  )
  assert.equal(
    drawnOffEllipse(
      line((a) => 40 + 0.2 * Math.cos(4 * a)),
      round,
    ),
    false,
    'the raster’s own unevenness',
  )
  // Seen from one side only there is nothing to compare.
  const half = line((a) => 40 + 0.8 * Math.cos(4 * a))[0].pts.slice(0, 100)
  assert.equal(drawnOffEllipse([{ pts: half, closed: false }], round), false)
})

test('a disc touching the frame leaves no strip of page along it', async () => {
  const topo = await trace(200, '<circle cx="100" cy="100" r="100" fill="#3b82f6"/>')
  const frame = topo.vertices.filter((v) => Math.min(v.x, v.y, 200 - v.x, 200 - v.y) < 1)
  assert.ok(frame.length >= 8, `${frame.length} junctions at the frame`)
  for (const v of frame) {
    assert.equal(Math.min(v.x, v.y, 200 - v.x, 200 - v.y), 0, `a junction at ${v.x}, ${v.y}`)
    // At the point where it touches, not half a pixel row early (10 px along).
    const along = v.x === 0 || v.x === 200 ? v.y : v.x
    assert.ok(Math.abs(along - 100) < 9, `it leaves the frame ${Math.abs(along - 100)} px from where it touches`)
  }
})
