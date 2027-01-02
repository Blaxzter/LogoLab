// Opening an icon of a sheet is not working on it (components/sheet/iconEdits).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trackDocs, trackOptions } from '../src/components/sheet/iconEdits.ts'
import { DEFAULT_VECTORIZE_OPTIONS } from '../src/lib/trace/index.ts'
import type { EditableDoc, PathItem } from '../src/lib/path/types.ts'

const base = { ...DEFAULT_VECTORIZE_OPTIONS, mode: 'mono' as const }

const doc = (fill: string): EditableDoc => ({
  viewBox: [0, 0, 10, 10],
  items: [{ kind: 'path', id: 'p', fill, visible: true, fillRule: 'evenodd', subPaths: [] } as unknown as PathItem],
})
const recolor = (d: EditableDoc, fill: string): EditableDoc => ({
  ...d,
  items: d.items.map((it) => (it.kind === 'path' ? { ...it, fill } : it)),
})
const fillOf = (d: EditableDoc | undefined) => (d?.items[0] as PathItem | undefined)?.fill

test('the options an icon opened with are not its own', () => {
  const own = trackOptions(base, false)
  assert.equal(own(base, false), null)
  assert.equal(own({ ...base }, false), null)
  assert.equal(own({ ...base, smoothing: base.smoothing + 5 }, false)?.smoothing, base.smoothing + 5)
  assert.equal(own({ ...base }, false), null, 'moved back')
})

test('an icon with options of its own keeps them', () => {
  assert.deepEqual(trackOptions(base, true)(base, false), base)
})

test('what the probes set on an untraced icon is not a choice, a slider is', () => {
  const own = trackOptions(base, false)
  const probed = { ...base, mode: 'color' as const, gradients: !base.gradients }
  assert.equal(own(probed, true), null)
  assert.equal(own(probed, false), null)
  assert.notEqual(trackOptions(base, false)({ ...base, despeckle: base.despeckle + 5 }, true), null)
})

test('the document an icon opened with is not written back', () => {
  const opened = doc('#12838d')
  const follow = trackDocs({ doc: opened, edited: false, stale: true })
  assert.equal(follow(opened, '#12838d'), null)
})

test('a mono trace gets the ink of the sheet, a picked color wins', () => {
  const follow = trackDocs({ doc: doc('#12838d'), edited: false, stale: true })
  const traced = doc('#000000')
  const first = follow(traced, '#12838d')
  assert.equal(fillOf(first?.doc), '#12838d')
  assert.deepEqual([first?.fresh, first?.edited, first?.stale], [true, false, false])

  const picked = follow(recolor(traced, '#d02020'), '#12838d')
  assert.equal(fillOf(picked?.doc), '#d02020')
  assert.equal(picked?.edited, true)
  const black = follow(recolor(traced, '#000000'), '#12838d')
  assert.equal(fillOf(black?.doc), '#000000')
})

test('an edit marks the icon, and undoing it takes the mark away', () => {
  const opened = doc('#12838d')
  const follow = trackDocs({ doc: opened, edited: false, stale: true })
  const edit = follow(recolor(opened, '#d02020'), '#12838d')
  assert.deepEqual([edit?.fresh, edit?.edited, edit?.stale], [false, true, false])
  const undone = follow(opened, '#12838d')
  assert.deepEqual([undone?.doc, undone?.edited, undone?.stale], [opened, false, true])
})
