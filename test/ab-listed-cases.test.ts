// /labs/ab's LISTED cases (`pnpm gen:absnapshot <name> --list file.json`): icons that are in no
// corpus, carried by the stamp itself, and the place "Zoom to change" opens them on.
//
//   node --test test/ab-listed-cases.test.ts

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { casesOutside, caseLanes, readCaseList, type AbSnapshotManifest } from '../bench/abCorpus.ts'
import { whereDifferent } from '../src/components/labs/abFocus.ts'

test('list: an entry needs an id and a file, and gets the centreline lane', () => {
  const [c] = readCaseList(
    JSON.stringify([{ id: 'tabler w3/sr', file: 'x/y.svg', note: 'the corner', group: 'g', res: 512 }]),
  )
  assert.equal(c.id, 'tabler-w3-sr', 'the id names files')
  assert.equal(c.name, 'tabler w3/sr')
  assert.equal(c.kind, 'svg')
  assert.equal(c.res, 512)
  assert.deepEqual(
    caseLanes(c).map((l) => l.key),
    ['line'],
  )
  assert.equal(c.listed.note, 'the corner')
  assert.throws(() => readCaseList('[{"id":"a"}]'), /no file/)
  assert.throws(() => readCaseList('[{"id":"a b","file":"1"},{"id":"a/b","file":"2"}]'), /two entries/)
  assert.throws(() => readCaseList('{}'), /array/)
})

test('list: the lab finds the cases no corpus has, once, in stamp order', () => {
  const stamp = (...ids: string[]): AbSnapshotManifest => ({
    name: 's',
    rev: 'r',
    date: 'd',
    res: 2048,
    cases: ids.map((id) => ({ id, name: id, png: `${id}.png`, width: 1, height: 1 })),
  })
  const found = casesOutside([stamp('orbit', 'b', 'a'), stamp('a', 'c')], new Set(['orbit']))
  assert.deepEqual(
    found.map((c) => c.id),
    ['b', 'a', 'c'],
  )
})

test('focus: the square is round the place with most of the change', () => {
  const blank = (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255), width: w, height: h })
  const [a, b] = [blank(512, 256), blank(512, 256)]
  assert.equal(whereDifferent(a, b), null, 'nothing differs')
  const paint = (x0: number, y0: number, n: number): void => {
    for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) b.data[(y * 512 + x) * 4] = 0
  }
  paint(40, 40, 3)
  paint(400, 200, 12)
  const at = whereDifferent(a, b)!
  assert.ok(Math.abs(at.x - 406 / 512) < 0.04 && Math.abs(at.y - 206 / 512) < 0.04, JSON.stringify(at))
  assert.equal(whereDifferent(a, blank(256, 256)), null, 'not one picture')
})
