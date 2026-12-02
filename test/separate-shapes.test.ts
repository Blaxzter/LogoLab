// "Separate shapes" (separateShapes.ts): a compound path written as one <path> per
// outline-with-its-holes, so an SVG editor can select one blob instead of every blob
// of that colour. The picture must not change — the gate renders both forms with
// resvg and compares pixels — and a path whose split would change it stays whole.
//
//   node --test test/separate-shapes.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Resvg } from '@resvg/resvg-js'
import { separateShapes } from '../src/lib/path/separateShapes.ts'
import { serializeDoc, serializeTrace } from '../src/lib/path/model.ts'
import { docWithOnly } from '../src/lib/path/docTree.ts'
import type { EditableDoc, PathItem, PathNode, SubPath } from '../src/lib/path/types.ts'
import { DEFAULT_VECTORIZE_OPTIONS, PRODUCT_VECTORIZE_OPTIONS, traceImage } from '../src/lib/trace/index.ts'
import { loadPng } from '../bench/nodeHarness.ts'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createServer } from '../src/mcp/server.ts'
import { ensureImageData } from '../src/mcp/runtime.ts'

ensureImageData()

const corner = (x: number, y: number): PathNode => ({ x, y, hIn: null, hOut: null, kind: 'corner' })

/** An axis-aligned square, counter-clockwise (positive area in y-down) or clockwise. */
function square(x: number, y: number, s: number, ccw = true): SubPath {
  const pts = [corner(x, y), corner(x + s, y), corner(x + s, y + s), corner(x, y + s)]
  return { closed: true, nodes: ccw ? pts : pts.reverse() }
}

function pathItem(subPaths: SubPath[], fillRule: 'nonzero' | 'evenodd' = 'nonzero', fill = '#123456'): PathItem {
  return { kind: 'path', id: 'p', fill, fillRule, subPaths, visible: true }
}

function doc(items: PathItem[], size = 100): EditableDoc {
  return { viewBox: [0, 0, size, size], items } as unknown as EditableDoc
}

function render(svg: string, width: number): Uint8Array {
  return new Resvg(svg, { fitTo: { mode: 'width', value: width }, background: 'white' }).render().pixels
}

function maxDiff(a: Uint8Array, b: Uint8Array): number {
  assert.equal(a.length, b.length)
  let m = 0
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]))
  return m
}

// Two blobs, a ring (outline + hole) and a dot inside the ring's hole.
const ringAndBlobs = [
  square(5, 5, 10),
  square(30, 30, 40),
  square(40, 40, 20, false), // the ring's hole, wound against it
  square(45, 45, 10), // an island in the hole
  square(80, 5, 10),
]

test('outlines split apart, each keeping the holes directly inside it', () => {
  const pieces = separateShapes(ringAndBlobs, 'nonzero', '#000')
  assert.ok(pieces)
  assert.deepEqual(
    pieces.map((p) => p.map((sp) => ringAndBlobs.indexOf(sp))),
    [[0], [1, 2], [3], [4]],
  )
})

test('the separated SVG paints exactly what the compound one did', () => {
  for (const fillRule of ['nonzero', 'evenodd'] as const) {
    const d = doc([pathItem(ringAndBlobs, fillRule)])
    const whole = serializeDoc(d, 2)
    const split = serializeDoc(d, 2, { separateShapes: true })
    assert.match(split, /^<svg[^>]*><g fill="#123456"[^>]*>(<path d="[^"]+"\/>){4}<\/g><\/svg>$/, split)
    assert.equal(maxDiff(render(whole, 200), render(split, 200)), 0, fillRule)
  }
})

test('a path that cannot be split without changing it stays one path', () => {
  // Nonzero, inner loop wound the SAME way: it is filled, not a hole.
  const sameWay = [square(10, 10, 60), square(20, 20, 40), square(30, 30, 20)]
  assert.equal(separateShapes(sameWay, 'nonzero', '#000'), null)
  // Under evenodd the same loops ARE outline / hole / island.
  assert.equal(separateShapes(sameWay, 'evenodd', '#000')?.length, 2)
  // Two loops that cross.
  assert.equal(separateShapes([square(10, 10, 40), square(30, 30, 40)], 'nonzero', '#000'), null)
  // One shape, or an open subpath under a fill.
  assert.equal(separateShapes([square(10, 10, 40), square(20, 20, 10, false)], 'nonzero', '#000'), null)
  assert.equal(separateShapes([square(10, 10, 10), { ...square(50, 50, 10), closed: false }], 'nonzero', '#000'), null)
  // Whole in the markup too.
  const d = doc([pathItem(sameWay)])
  assert.equal(serializeDoc(d, 2, { separateShapes: true }), serializeDoc(d, 2))
})

test('a stroke-only path splits into its subpaths, open ones included', () => {
  const open: SubPath = { closed: false, nodes: [corner(10, 10), corner(50, 10)] }
  assert.equal(separateShapes([open, square(60, 60, 10)], 'nonzero', 'none')?.length, 2)
})

test('a path whose stroke the split would change stays whole', () => {
  const blobs = [square(5, 5, 20), square(30, 5, 20)] // 5 apart: 8-wide strokes overlap
  const apart = [square(5, 5, 20), square(60, 60, 20)]
  const stroke = { color: '#ff0000', width: 8, cap: 'round' as const, join: 'round' as const }
  const whole = (item: PathItem) => {
    const d = doc([item])
    return serializeDoc(d, 2, { separateShapes: true }) === serializeDoc(d, 2)
  }
  // Fill AND stroke: split, the second fill would paint over the first one's stroke.
  assert.ok(whole({ ...pathItem(apart), stroke }))
  // A see-through stroke, fill none: overlapping strokes would be painted twice.
  assert.ok(whole({ ...pathItem(blobs, 'nonzero', 'none'), stroke: { ...stroke, opacity: 0.5 } }))
  // An opaque stroke alone splits, and paints the same.
  const strokeOnly = doc([{ ...pathItem(apart, 'nonzero', 'none'), stroke }])
  const split = serializeDoc(strokeOnly, 2, { separateShapes: true })
  assert.notEqual(split, serializeDoc(strokeOnly, 2))
  assert.equal(maxDiff(render(serializeDoc(strokeOnly, 2), 200), render(split, 200)), 0)
  // A plain fill (a trace) still splits.
  assert.ok(!whole(pathItem(apart)))
})

test('a real trace renders identically separated (bloom, stacked as the product writes it)', async () => {
  const img = loadPng('test/fixtures/bloom-512.png') as unknown as ImageData
  for (const opts of [DEFAULT_VECTORIZE_OPTIONS, PRODUCT_VECTORIZE_OPTIONS]) {
    const traced = await traceImage(img, { ...opts, gradients: false })
    const whole = serializeTrace(traced)
    const split = serializeTrace(traced, { separateShapes: true })
    const paths = (s: string) => (s.match(/<path/g) ?? []).length
    assert.ok(paths(split) >= paths(whole))
    assert.equal(maxDiff(render(whole, 512), render(split, 512)), 0)
  }
})

test('exporting a selection keeps only it, in place', () => {
  const a = { ...pathItem([square(5, 5, 10)]), id: 'a' }
  const b = { ...pathItem([square(50, 50, 10)]), id: 'b' }
  const group = { kind: 'group', id: 'g', children: [b, { ...b, id: 'c' }], visible: true }
  const d = { viewBox: [0, 0, 100, 100], items: [a, group] } as unknown as EditableDoc
  const onlyB = docWithOnly(d, new Set(['b']))
  assert.ok(onlyB)
  assert.deepEqual(onlyB.viewBox, d.viewBox)
  assert.equal(onlyB.items.length, 1)
  assert.deepEqual(
    (onlyB.items[0] as unknown as { children: PathItem[] }).children.map((c) => c.id),
    ['b'],
  )
  // A selected group brings everything inside it.
  const onlyG = docWithOnly(d, new Set(['g']))
  assert.ok(onlyG)
  assert.equal((onlyG.items[0] as unknown as { children: unknown[] }).children.length, 2)
  assert.equal(docWithOnly(d, new Set(['missing'])), null)
})

test('the MCP takes it: trace_icon separateShapes writes a path per shape and says so', async () => {
  // Two squares and a ring, one ink: a mono trace is ONE compound path of four loops.
  const art =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#fff"/>' +
    '<rect x="20" y="20" width="40" height="40"/><rect x="140" y="20" width="40" height="40"/>' +
    '<path fill-rule="evenodd" d="M100 90a50 50 0 1 0 .01 0ZM100 115a25 25 0 1 1-.01 0Z"/></svg>'
  const dir = mkdtempSync(join(tmpdir(), 'logolab-separate-'))
  const png = join(dir, 'marks.png')
  writeFileSync(png, new Resvg(art, { fitTo: { mode: 'width', value: 400 } }).render().asPng())

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test-client', version: '0.0.0' })
  await createServer().server.connect(serverTransport)
  await client.connect(clientTransport)
  const trace = async (separateShapes: boolean) => {
    const out = join(dir, `marks-${separateShapes}.svg`)
    const result = (await client.callTool({
      name: 'trace_icon',
      arguments: { image: png, out, search: false, removeBackground: true, separateShapes },
    })) as { isError?: boolean; content: { text: string }[] }
    assert.ok(!result.isError, result.content[0]?.text)
    return { svg: readFileSync(out, 'utf8'), text: result.content[0].text }
  }
  const whole = await trace(false)
  const split = await trace(true)
  const count = (svg: string) => (svg.match(/<path[\s>]/g) ?? []).length
  assert.equal(count(whole.svg), 1, whole.svg)
  assert.equal(count(split.svg), 3, split.svg) // square, square, ring with its hole
  assert.match(split.text, /3 paths/)
  assert.equal(maxDiff(render(whole.svg, 400), render(split.svg, 400)), 0)
})
