// Undo/redo for the cleanup canvas: a capped stack of whole ImageData snapshots
// rather than useHistory, because each entry is a full buffer. An entry carries
// everything that belongs to its pixels: where they sit in pristine
// (restoreFrame.ts) and the keep/remove pins on them, so undoing a marker takes
// its pin along and undoing a trim brings the pins back in place.
//
// Pure, so test/cleanup-history.test.ts can reach it.

import type { KeepRemoveMarker } from '../../lib/cleanup/cleanupOps.ts'
import type { Origin } from './restoreFrame.ts'

export const HISTORY_LIMIT = 30

export interface Snapshot {
  img: ImageData
  origin: Origin
  pins: KeepRemoveMarker[]
}

/** Snapshots taken before each change, and the states undone past; the newest is last in both. */
export interface History {
  undo: Snapshot[]
  redo: Snapshot[]
}

export const emptyHistory = (): History => ({ undo: [], redo: [] })

/** A change was made; `before` is the state it started from. */
export function record(h: History, before: Snapshot): void {
  h.undo.push(before)
  if (h.undo.length > HISTORY_LIMIT) h.undo.shift()
  h.redo = []
}

/** Step back or forward from `now`; returns the state to show, or null at the end of the stack. */
export function step(h: History, way: 'undo' | 'redo', now: Snapshot): Snapshot | null {
  const next = h[way].pop()
  if (!next) return null
  h[way === 'undo' ? 'redo' : 'undo'].push(now)
  return next
}

/** Clear the pins everywhere, or an undo would put cleared pins back. */
export function dropPins(h: History): void {
  for (const s of [...h.undo, ...h.redo]) s.pins = []
}
