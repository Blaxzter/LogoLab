// A shape beautify snapped is still that shape after the boundary solve (issue #79): it is put back,
// fitted to the outline the solve found, unless that outline says it was drawn another way
// (src/lib/trace/planarShapes.ts).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Resvg } from '@resvg/resvg-js'
import type { SharedEdge } from '../src/lib/path/types.ts'
import { decodePng } from '../src/lib/png/decode.ts'
import { fitCircle, flatten } from '../src/lib/trace/circleFit.ts'
import { DEFAULT_VECTORIZE_OPTIONS, traceImage, type VectorizeOptions } from '../src/lib/trace/index.ts'
import { keepShapes, type SnappedShapes } from '../src/lib/trace/planarShapes.ts'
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
  for (const e of arcs) assert.ok(Math.abs(Math.abs(e.nodes[0].x - 128) - 20) < 0.2, `junction at ${e.nodes[0].x}`)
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

/** The edges after keepShapes, as if beautify had snapped them all and the solve had left them so. */
const keep = (edges: SharedEdge[], shapes: Partial<SnappedShapes>, fidelity = 1.5): SharedEdge[] => {
  const vertices = edges.flatMap((e) =>
    e.closed
      ? []
      : [
          { id: e.startVertex!, x: e.nodes[0].x, y: e.nodes[0].y },
          { id: e.endVertex!, x: e.nodes[e.nodes.length - 1].x, y: e.nodes[e.nodes.length - 1].y },
        ],
  )
  keepShapes({
    vertices,
    edges,
    shapes: { circles: [], ellipses: [], rings: [], lines: [], offFrame: [], ...shapes },
    fidelity,
    width: 400,
    height: 400,
  })
  return edges
}
/** An edge through these points. */
const polyline = (id: number, pts: [number, number][], closed = false): SharedEdge => ({
  id,
  closed,
  startVertex: closed ? null : id * 2,
  endVertex: closed ? null : id * 2 + 1,
  nodes: pts.map(([x, y]) => ({ x, y, hIn: null, hOut: null, kind: 'smooth' as const })),
})

/** A closed cubic path as one edge. */
const cubicLoop = (id: number, start: [number, number], curves: [number, number, number, number, number, number][]) => {
  const nodes: SharedEdge['nodes'] = [{ x: start[0], y: start[1], hIn: null, hOut: null, kind: 'smooth' }]
  curves.forEach(([ax, ay, bx, by, x, y], i) => {
    nodes[i].hOut = { x: ax, y: ay }
    if (i === curves.length - 1) nodes[0].hIn = { x: bx, y: by }
    else nodes.push({ x, y, hIn: { x: bx, y: by }, hOut: null, kind: 'smooth' })
  })
  return { id, closed: true, startVertex: null, endVertex: null, nodes } as SharedEdge
}

test('a small counter with a flat side is no circle and no ellipse, whatever Fidelity allows', () => {
  // As the solve left them in two logos at 512 px: the d of khan_academy, 1.27 px off a circle of 8 px,
  // and the a of codebase, 0.39 px off an ellipse of 19 by 16 px.
  const d = () =>
    cubicLoop(
      1,
      [382.07, 49.3],
      [
        [382.42, 52.72, 380.81, 57.45, 374.8, 57.45],
        [369.48, 57.45, 367.57, 52.4, 367.46, 48.69],
        [367.34, 44.32, 370.91, 40.13, 375.65, 40.46],
        [383.41, 40.99, 381.36, 42.48, 382.07, 49.3],
      ],
    )
  const a = () =>
    cubicLoop(
      1,
      [375.13, 70.95],
      [
        [375.08, 81.91, 367.05, 86.1, 356.05, 86.76],
        [344.38, 87.45, 336.92, 80, 336.88, 70.59],
        [336.83, 61.33, 344.73, 53.61, 355.86, 54.35],
        [367.69, 55.13, 375.18, 59.21, 375.13, 70.95],
      ],
    )
  for (const fidelity of [1.5, 6]) {
    assert.deepEqual(keep([d()], { circles: [{ edge: 1, centre: 0, radius: 0 }] }, fidelity), [d()])
    assert.deepEqual(keep([a()], { ellipses: [1] }, fidelity), [a()])
  }
})

test('a side that strays to both sides goes straight, a bowed one and an S keep their shape', () => {
  const side = (id: number, off: (t: number) => number): SharedEdge =>
    polyline(
      id,
      Array.from({ length: 49 }, (_, i) => [100 + i * 2, id * 50 + off(i / 48)]),
    )
  const edges = [
    side(1, (t) => 0.9 * Math.sin(4 * Math.PI * t)),
    side(2, (t) => 1.2 * Math.sin(Math.PI * t)),
    side(3, (t) => 0.9 * Math.sin(2 * Math.PI * t)),
    side(4, (t) => 0.1 * Math.sin(Math.PI * t)),
  ]
  keep(edges, { lines: [1, 2, 3, 4] })
  assert.deepEqual(
    edges.map((e) => e.nodes.length === 2),
    [true, false, false, true],
  )
})

test('circles share a radius or a centre only where their own outlines leave it open', () => {
  const ring = (id: number, cx: number, r: number, wobble: number): SharedEdge => {
    const at = (a: number): number => r + wobble * Math.sin(3 * a + id)
    return polyline(
      id,
      Array.from({ length: 120 }, (_, i) => {
        const a = (i / 120) * Math.PI * 2
        return [cx + at(a) * Math.cos(a), 200 + at(a) * Math.sin(a)]
      }),
      true,
    )
  }
  const kept = (a: SharedEdge, b: SharedEdge, centre: number, radius: number) =>
    keep([a, b], {
      circles: [
        { edge: 1, centre: 0, radius: 0 },
        { edge: 2, centre, radius },
      ],
    }).map(circleOf)
  // Two crisp discs 0.8 px apart in size are two sizes; drawn by an unsteady hand, one.
  const crisp = kept(ring(1, 100, 80.9, 0), ring(2, 300, 80.1, 0), 1, 0)
  assert.ok(Math.abs(crisp[0].r - crisp[1].r - 0.8) < 0.05, `${crisp[0].r} and ${crisp[1].r}`)
  const loose = kept(ring(1, 100, 80.9, 1), ring(2, 300, 80.1, 1), 1, 0)
  assert.ok(Math.abs(loose[0].r - loose[1].r) < 1e-3, `${loose[0].r} and ${loose[1].r}`)
  // The same for a centre.
  const apart = kept(ring(1, 200, 80, 0), ring(2, 200.6, 40, 0), 0, 1)
  assert.ok(Math.abs(apart[1].cx - apart[0].cx - 0.6) < 0.05, `${apart[0].cx} and ${apart[1].cx}`)
  const one = kept(ring(1, 200, 80, 1), ring(2, 200.6, 40, 1), 0, 1)
  assert.ok(Math.abs(one[1].cx - one[0].cx) < 1e-3, `${one[0].cx} and ${one[1].cx}`)
})

test('a hole drawn off centre in a small icon stays there', async () => {
  // 0.3 of a 16-unit box is under half a pixel at 24 px.
  for (const w of [20, 24, 32]) {
    const u = w / 16
    const at = (x: number): number => x * u
    const [disc, hole] = discs(
      (
        await trace(
          w,
          `<circle cx="${at(8)}" cy="${at(8)}" r="${at(6.3)}" fill="#d22"/><circle cx="${at(8.3)}" cy="${at(8)}" r="${at(3.3)}" fill="#fff"/>`,
        )
      ).edges,
      w,
    ).sort((a, b) => b.r - a.r)
    assert.ok(
      Math.abs(hole.cx - disc.cx - 0.3 * u) < 0.12,
      `${w} px: ${hole.cx - disc.cx} px off centre, drawn ${0.3 * u}`,
    )
  }
})

test('an oval a fraction of a pixel off round stays an oval', async () => {
  const topo = await trace(96, '<ellipse cx="48" cy="48" rx="28.7" ry="29.3" fill="#223"/>')
  const e = topo.edges.find((q) => q.closed && !q.nodes.some((n) => n.x === 0))!
  const pts = flatten({ nodes: e.nodes, closed: true })
  const span = (k: 'x' | 'y'): number => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]))
  assert.ok(Math.abs(span('y') - span('x') - 1.2) < 0.25, `${span('y') - span('x')} px taller than wide, drawn 1.2`)
})

test('a rounded rectangle half behind a second colour is not two circles', async () => {
  // Each half is an arc within Fidelity of a circle, seen from one side only (supertokens' padlock).
  const [x0, y0, x1, y1, q] = [34, 22, 66, 66, 15]
  const topo = await trace(
    100,
    `<path d="M12 82Q26 66 34 42H66Q74 66 88 82Z" fill="#ff9933"/><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="${q}" fill="#2a2e35"/>`,
  )
  const off = (p: { x: number; y: number }): number => {
    const dx = Math.abs(p.x - (x0 + x1) / 2) - (x1 - x0) / 2 + q
    const dy = Math.abs(p.y - (y0 + y1) / 2) - (y1 - y0) / 2 + q
    return Math.abs(Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - q)
  }
  const body = topo.edges.filter((e) => e.nodes.every((n) => off(n) < 3))
  assert.ok(body.length >= 2, `${body.length} pieces of the rounded rectangle`)
  const worst = Math.max(...body.flatMap((e) => flatten({ nodes: e.nodes, closed: e.closed })).map(off))
  assert.ok(worst < 0.4, `${worst} px off the drawn rectangle`)
})

test('an edge that meets no snapped shape is what the solve made of it', async () => {
  // A wobbly disc beside a letter: solved with the disc as one more unknown, the letter moved too.
  const body =
    `<path fill="#27303f" d="${wobbly(60, 64, 40, 1)}"/>` +
    '<path fill="#27303f" d="M120 100V40Q120 24 138 24T158 42V100H146V46Q146 36 138 36T132 46V100Z"/>'
  const kept = await trace(192, body)
  const solved = await trace(192, body, { planarFit: { keepShapes: false } })
  const same = (e: SharedEdge): boolean =>
    JSON.stringify(e.nodes) === JSON.stringify(solved.edges.find((o) => o.id === e.id)?.nodes)
  const disc = kept.edges.filter((e) => e.nodes.every((n) => n.x > 1 && n.x < 110))
  assert.equal(disc.length, 1)
  assert.equal(same(disc[0]), false, 'the disc was put back')
  for (const e of kept.edges) if (e !== disc[0]) assert.ok(same(e), `edge ${e.id} moved`)
})

test('a junction moves along the edges that meet the ring, and they keep their curve', () => {
  // A ring of r 50 cut by a slanted line, solved to a radius that varies by a pixel.
  const at = (a: number): [number, number] => {
    const r = 50 + 0.8 * Math.sin(5 * a)
    return [200 + r * Math.cos(a), 200 + r * Math.sin(a)]
  }
  const arc = (from: number, to: number): [number, number][] =>
    Array.from({ length: 41 }, (_, i) => at(from + ((to - from) * i) / 40))
  const [p, q] = [at(0.5), at(0.5 + Math.PI)]
  const mk = (id: number, pts: [number, number][], a: number, b: number): SharedEdge => ({
    ...polyline(id, pts),
    startVertex: a,
    endVertex: b,
  })
  const spoke: [number, number] = [320, 300]
  const edges = [
    mk(1, arc(0.5, 0.5 + Math.PI), 1, 2),
    mk(2, arc(0.5 + Math.PI, 0.5 + 2 * Math.PI), 2, 1),
    mk(3, [p, spoke], 1, 3),
    mk(4, [q, [80, 200]], 2, 4),
  ]
  const vertices = [
    { id: 1, x: p[0], y: p[1] },
    { id: 2, x: q[0], y: q[1] },
    { id: 3, x: spoke[0], y: spoke[1] },
    { id: 4, x: 80, y: 200 },
  ]
  const kept = keepShapes({
    vertices,
    edges,
    shapes: { circles: [], ellipses: [], rings: [[1, 2]], lines: [], offFrame: [] },
    fidelity: 1.5,
    width: 400,
    height: 400,
  })
  assert.equal(kept, 1)
  const [v] = vertices
  // Still on the line the spoke was, and every edge there ends on it exactly.
  const cross = (v.x - p[0]) * (spoke[1] - p[1]) - (v.y - p[1]) * (spoke[0] - p[0])
  assert.ok(Math.abs(cross) / Math.hypot(spoke[0] - p[0], spoke[1] - p[1]) < 1e-6)
  assert.ok(Math.hypot(v.x - p[0], v.y - p[1]) > 0.1, 'the junction moved')
  for (const n of [edges[0].nodes[0], edges[1].nodes[edges[1].nodes.length - 1], edges[2].nodes[0]]) {
    assert.deepEqual([n.x, n.y], [v.x, v.y])
  }
  assert.deepEqual([edges[2].nodes[1].x, edges[2].nodes[1].y], spoke)
})

test('a circle is kept for an unsteady outline, not for one drawn another way', () => {
  const kept = (radius: (a: number) => number, from = 0, to = 200): boolean => {
    const pts = Array.from({ length: to - from + 1 }, (_, i): [number, number] => {
      const a = ((from + i) / 200) * Math.PI * 2
      return [200 + radius(a) * Math.cos(a), 200 + radius(a) * Math.sin(a)]
    })
    const whole = to - from === 200
    const e = polyline(1, whole ? pts.slice(0, -1) : pts, whole)
    keep([e], whole ? { circles: [{ edge: 1, centre: 0, radius: 0 }] } : { rings: [[1]] })
    return e.nodes.length < 10
  }
  assert.ok(
    kept((a) => 40 + 0.8 * Math.sin(3 * a)),
    'uneven',
  )
  assert.ok(
    kept((a) => 40 + 0.1 * Math.cos(4 * a)),
    'the solve’s own unevenness',
  )
  assert.ok(!kept((a) => 40 + 0.8 * Math.cos(2 * a)), 'an oval')
  assert.ok(!kept((a) => 40 + 0.8 * Math.cos(4 * a)), 'a rounded square')
  // Slack's disc, cut flat at one side.
  assert.ok(!kept((a) => Math.min(40, 38.8 / Math.max(1e-6, Math.cos(a)))), 'a flat cut')
  // Seen from one side only there is nothing to compare: it has to lie on the circle.
  assert.ok(!kept((a) => 40 + 0.8 * Math.cos(4 * a), 0, 110), 'half a rounded square')
  assert.ok(!kept((a) => 40 + 0.8 * Math.sin(5 * a), 0, 110), 'half an unsteady circle')
  assert.ok(
    kept(() => 40, 0, 110),
    'an arc',
  )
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

test('a line that ends where a disc touches the frame keeps its end', () => {
  // Chrome at 256 px: the line between green and yellow ends at the lowest point of the disc, which
  // the snap had taken off the frame. Only the frame's own stretch may give way there.
  const at = (deg: number): [number, number] => {
    const a = (deg * Math.PI) / 180
    return [200 + 100 * Math.cos(a), 299.8 + 100 * Math.sin(a)]
  }
  const between = (from: number, to: number) => Array.from({ length: 61 }, (_, i) => at(from + ((to - from) * i) / 60))
  const ends = { a: at(89.9), b: at(-30) }
  const edges = [polyline(1, between(-30, 89.9)), polyline(2, between(89.9, 330)), polyline(3, [ends.a, ends.b])]
  Object.assign(edges[0], { startVertex: 1, endVertex: 0 })
  Object.assign(edges[1], { startVertex: 0, endVertex: 1 })
  Object.assign(edges[2], { startVertex: 0, endVertex: 1 })
  const vertices = [ends.a, ends.b].map(([x, y], id) => ({ id, x, y }))
  const kept = keepShapes({
    vertices,
    edges,
    shapes: { circles: [], ellipses: [], rings: [[1, 2]], lines: [], offFrame: [{ vertex: 0, x: null, y: 400 }] },
    fidelity: 1.5,
    width: 400,
    height: 400,
  })
  assert.equal(kept, 1)
  assert.equal(vertices[0].y, 400)
  assert.ok(Math.abs(vertices[0].x - ends.a[0]) < 0.01, `the line ends at ${vertices[0].x}, drawn ${ends.a[0]}`)
})

test('a junction on the frame goes to where the ring touches it, not off the ring', () => {
  // CircleCI: the snap had taken the junction of a disc of 150 that touches the frame 1.5 px inside.
  const arc: SharedEdge = polyline(
    1,
    Array.from({ length: 61 }, (_, i): [number, number] => {
      const a = -Math.PI / 2 + 0.14 + (i / 60) * 4.5
      return [200 + 150 * Math.cos(a), 150.1 + 150 * Math.sin(a)]
    }),
  )
  const [first] = arc.nodes
  const frame = polyline(2, [
    [first.x, first.y],
    [400, 0],
  ])
  frame.startVertex = arc.startVertex
  const vertices = [arc.nodes[0], arc.nodes[60], frame.nodes[1]].map((n, i) => ({ id: i + 2, x: n.x, y: n.y }))
  frame.endVertex = 4
  const kept = keepShapes({
    vertices,
    edges: [arc, frame],
    shapes: { circles: [], ellipses: [], rings: [[1]], lines: [], offFrame: [{ vertex: 2, x: null, y: 0 }] },
    fidelity: 1.5,
    width: 400,
    height: 400,
  })
  assert.equal(kept, 1)
  assert.equal(vertices[0].y, 0)
  const pts = flatten({ nodes: arc.nodes, closed: false })
  const worst = Math.max(...pts.map((p) => Math.abs(Math.hypot(p.x - 200, p.y - 150.1) - 150)))
  assert.ok(worst < 0.12, `the ring strays ${worst} px`)
})

test('a short piece of a ring at the frame does not turn into the whole ring', () => {
  // deepinfra-icon: the disc touches the frame at x = 200, and the solve left the piece between its
  // two junctions there beside that place. Drawn past where the piece had been, it went the long
  // way round, over the rest of the ring, and the disc was gone.
  const at = (deg: number): [number, number] => {
    const a = (deg * Math.PI) / 180
    return [200 + 60 * Math.cos(a), 60.2 + 60 * Math.sin(a)]
  }
  const between = (from: number, to: number) => Array.from({ length: 61 }, (_, i) => at(from + ((to - from) * i) / 60))
  const [short, long] = [polyline(1, between(-91, -79)), polyline(2, between(-79, 269))]
  long.startVertex = short.endVertex = 1
  long.endVertex = short.startVertex = 0
  const [p, q] = [short.nodes[0], short.nodes[60]]
  const kept = keepShapes({
    vertices: [
      { id: 0, x: p.x, y: p.y },
      { id: 1, x: q.x, y: q.y },
    ],
    edges: [short, long],
    shapes: {
      circles: [],
      ellipses: [],
      rings: [[1, 2]],
      lines: [],
      offFrame: [0, 1].map((vertex) => ({ vertex, x: null, y: 0 })),
    },
    fidelity: 1.5,
    width: 400,
    height: 400,
  })
  assert.equal(kept, 1)
  assert.equal(short.nodes.length, 2, 'the short piece')
  const pts = flatten({ nodes: [...long.nodes, ...short.nodes.slice(1)], closed: true })
  const area = pts.reduce((s, a, i) => s + a.x * pts[(i + 1) % pts.length].y - a.y * pts[(i + 1) % pts.length].x, 0) / 2
  assert.ok(Math.abs(Math.abs(area) - Math.PI * 60 ** 2) < 30, `the disc covers ${area} px²`)
})
