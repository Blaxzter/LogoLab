// What the per-icon studio changed. It reports every document and every option it
// holds, the ones it was opened with included, and opening an icon must not count
// as working on it. Pure, for test/sheet-icon-edits.test.ts.

import { isPaper } from '../../lib/path/paper.ts'
import type { EditableDoc } from '../../lib/path/types.ts'
import { repaintDoc } from '../../lib/sheet/traceTile.ts'
import type { VectorizeOptions } from '../../types.ts'
import { sameSettings } from '../vectorize/studio/freshSettings.ts'

/** Options that trace the same, markers included (`sameSettings` leaves those out). */
function sameOptions(a: VectorizeOptions, b: VectorizeOptions): boolean {
  return sameSettings(a, b) && JSON.stringify(a.markers ?? []) === JSON.stringify(b.markers ?? [])
}

/** What the studio's own probes set on an image it was given no trace for. */
const PROBED = ['mode', 'threshold', 'invert', 'gradients'] as const

const withoutProbed = (o: VectorizeOptions): VectorizeOptions => {
  const rest: Partial<VectorizeOptions> = { ...o }
  for (const k of PROBED) delete rest[k]
  return rest as VectorizeOptions
}

/**
 * Follows the studio's options for one icon. The returned function answers the
 * icon's own options, or null while it still follows the sheet.
 *
 * @param opened what the studio was opened with
 * @param tuned the icon already had options of its own
 */
export function trackOptions(opened: VectorizeOptions, tuned: boolean) {
  let base = opened
  /** @param probing no trace has landed yet on an icon that had none */
  return (opts: VectorizeOptions, probing: boolean): VectorizeOptions | null => {
    if (probing && !tuned && sameOptions(withoutProbed(opts), withoutProbed(base))) base = opts
    return tuned || !sameOptions(opts, base) ? opts : null
  }
}

/** Every shape in the black a mono trace comes back in. */
function unpainted(doc: EditableDoc): boolean {
  return doc.items.every((it) => {
    if (it.kind !== 'path' || isPaper(it)) return true
    return (it.fill === 'none' && it.stroke ? it.stroke.color : it.fill) === '#000000'
  })
}

export interface TrackedDoc {
  doc: EditableDoc
  /** Traced in the studio, not the document it was opened with. */
  fresh: boolean
  /** Changed by hand since it was traced. */
  edited: boolean
  stale: boolean
}

/**
 * Follows the studio's document for one icon. The returned function answers what
 * to store, or null while the studio still shows what it was opened with.
 *
 * A trace is told from an edit by its `viewBox` array: every trace makes a new
 * one, every edit copies the document around the old one.
 *
 * A mono trace made in the studio comes back black. Like the batch, it is stored
 * in the ink the sheet has (`ink`), until a color is picked by hand.
 */
export function trackDocs(opened: { doc: EditableDoc | null; edited: boolean; stale: boolean }) {
  let base = opened
  let fresh = false
  let raw = false
  let silent = true
  return (doc: EditableDoc, ink: string | null): TrackedDoc | null => {
    if (silent && doc === opened.doc) return null
    silent = false
    if (doc.viewBox !== base.doc?.viewBox) {
      base = { doc, edited: false, stale: false }
      fresh = true
      raw = unpainted(doc)
    } else raw = raw && unpainted(doc)
    const edited = base.edited || doc !== base.doc
    return { doc: raw && ink ? repaintDoc(doc, ink) : doc, fresh, edited, stale: !edited && base.stale }
  }
}
