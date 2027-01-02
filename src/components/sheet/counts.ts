// How far the batch is, and what its buttons say. Pure, for test/sheet-counts.test.ts.

import { canRetrace, needsTrace, outOfDate, type TileWork } from '../../lib/sheet/resplit.ts'

export interface SheetCounts {
  included: number
  /** Included icons that have a trace. */
  traced: number
  /** Included icons a run would bring up to date: untraced, failed or out of date. */
  pending: number
  /** …of which already have a trace. */
  outdated: number
  /** Included icons "Re-trace all" runs over; the ones edited by hand stay out. */
  retraceable: number
  /** Files in the zip with the current export settings. */
  files: number
}

export function sheetCounts(tiles: TileWork[], exports: { svg: boolean; png: boolean }): SheetCounts {
  const included = tiles.filter((t) => t.included)
  const traced = included.filter((t) => t.doc).length
  return {
    included: included.length,
    traced,
    pending: included.filter(needsTrace).length,
    outdated: included.filter(outOfDate).length,
    retraceable: included.filter(canRetrace).length,
    files: (exports.svg ? traced : 0) + (exports.png ? included.length : 0),
  }
}

export const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

/** The trace button: it runs what is missing, or everything once nothing is. */
export function traceLabel(c: SheetCounts): string {
  if (c.included === 0) return 'No icons to trace'
  if (c.pending === 0) return 'Re-trace all'
  if (c.pending === c.outdated) return `Re-trace ${c.pending} out of date`
  if (c.pending === c.included) return `Trace ${plural(c.included, 'icon')}`
  return `Trace the remaining ${c.pending}`
}

/** The same in a phone's bar. */
export function traceLabelShort(c: SheetCounts): string {
  if (c.pending === 0) return 'Re-trace'
  return `${c.pending === c.outdated ? 'Re-trace' : 'Trace'} ${c.pending}`
}

/** With the number of files, and what is missing when the set is incomplete. */
export function downloadLabel(c: SheetCounts, exports: { svg: boolean; png: boolean }): string {
  if (c.files === 0) return 'Download zip'
  const partial = exports.svg && !exports.png && c.traced < c.included
  return `Download zip (${partial ? `${c.traced} of ${c.included}` : c.files})`
}
