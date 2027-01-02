// What survives when the sheet is split again: the detector rebuilds every box
// from scratch, but a slider nudge must not cost the user their traces, edits,
// names and hand-drawn boxes. Pure, so node tests can import it.

import type { Rect, TileKind } from './types'

/** The part of a tile the bookkeeping here reads (state/sheetStore's SheetIcon). */
export interface TileWork {
  id: string
  name: string
  rect: Rect
  kind: TileKind
  included: boolean
  doc: unknown
  /** The settings moved since the trace. The box is compared separately, see `outOfDate`. */
  stale: boolean
  /** The box the trace was cut from; null when that is unknown. */
  tracedRect: Rect | null
  /** The traced document was changed by hand. */
  edited: boolean
  /** The box was drawn or adjusted by hand. */
  manual: boolean
  renamed: boolean
  caption: { ink: Rect; text: string | null } | null
}

export function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

/** The trace on the tile was cut from another box, or with other settings. */
export function outOfDate(t: Pick<TileWork, 'doc' | 'stale' | 'rect' | 'tracedRect'>): boolean {
  return Boolean(t.doc) && (t.stale || (t.tracedRect !== null && !sameRect(t.rect, t.tracedRect)))
}

/** Included, and without a trace that matches its box and settings. */
export function needsTrace(t: TileWork): boolean {
  return t.included && (!t.doc || outOfDate(t))
}

/**
 * What "Re-trace all" may touch. An icon edited by hand is left out: a new trace
 * would throw the edits away. Its box moving is the exception, as the drawing
 * then shows the wrong part of the sheet.
 */
export function canRetrace(t: TileWork): boolean {
  return t.included && (!t.edited || needsTrace(t))
}

/** Share of the smaller box that lies inside the other one. */
function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w <= 0 || h <= 0 ? 0 : (w * h) / Math.max(1, Math.min(a.w * a.h, b.w * b.h))
}

/** Below this overlap two boxes are about different things. */
const COVERED = 0.6
/**
 * Two boxes frame the same icon when they are also centred on the same spot, to
 * this fraction of the smaller one's long side. Padding, square and uniform all
 * resize a box around the artwork, so their centres stay put.
 */
const CENTRE = 0.2

/** Distance between the centres when both boxes frame the same icon, else null. */
function sameIcon(a: Rect, b: Rect): number | null {
  if (overlap(a, b) < COVERED) return null
  const d = Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2)
  return d <= CENTRE * Math.min(Math.max(a.w, a.h), Math.max(b.w, b.h)) ? d : null
}

/** Has something the user would miss: a trace, or a name they typed. */
const hasWork = (t: TileWork) => Boolean(t.doc) || t.renamed

/**
 * Lay the work of the `before` tiles over a fresh split.
 *
 *  - An icon that is still there keeps its trace, name and settings. If its box
 *    changed, the trace is out of date, not gone.
 *  - A box that was set by hand, or whose icon was edited by hand, stays exactly
 *    where it is, and the new boxes it covers are dropped.
 *
 * `before` may list a tile twice, newest first (the live tiles, then those from
 * before a run of splits): the first one of an id wins.
 */
export function carryOver<T extends TileWork>(before: T[], split: T[]): { tiles: T[]; lost: T[] } {
  const known = new Map<string, T>()
  for (const t of before) {
    const had = known.get(t.id)
    // The same id can name another cell of the sheet after a split, so an older
    // tile only counts as the same one when it frames the same icon.
    if (!had) known.set(t.id, t)
    else if (sameIcon(had.rect, t.rect) === null) known.set(`${t.id} ${known.size}`, t)
  }
  const pinned = [...known.values()].filter((t) => t.manual || t.edited)
  const loose = [...known.values()].filter((t) => !t.manual && !t.edited)

  // Closest centres first, so neighbours cannot swap icons.
  const pairs: { from: T; to: T; d: number }[] = []
  for (const from of loose) {
    for (const to of split) {
      const d = sameIcon(from.rect, to.rect)
      if (d !== null) pairs.push({ from, to, d })
    }
  }
  pairs.sort((a, b) => a.d - b.d || Number(hasWork(b.from)) - Number(hasWork(a.from)))
  const source = new Map<T, T>()
  const kept = new Set<T>(pinned)
  for (const { from, to } of pairs) {
    if (source.has(to) || kept.has(from)) continue
    source.set(to, from)
    kept.add(from)
  }

  const tiles: T[] = []
  const placed = new Set<T>()
  const ids = new Set<string>([...kept].map((t) => t.id))
  const taken = new Set<string>()
  const add = (t: T, isNew: boolean) => {
    let id = t.id
    for (let n = 2; taken.has(id) || (isNew && ids.has(id)); n++) id = `${t.id}-${n}`
    taken.add(id)
    tiles.push(id === t.id ? t : { ...t, id })
  }

  for (const to of split) {
    const from = source.get(to)
    if (from) {
      const caption =
        to.caption && from.caption && sameRect(to.caption.ink, from.caption.ink) ? from.caption : to.caption
      add(
        {
          ...from,
          rect: to.rect,
          kind: to.kind,
          included: from.kind === to.kind ? from.included : to.included,
          caption,
        },
        false,
      )
      continue
    }
    const over = pinned.filter((p) => overlap(p.rect, to.rect) >= COVERED)
    if (over.length === 0) {
      add(to, true)
      continue
    }
    // A pinned tile takes the place of the first new box it covers, so the
    // reading order and with it the numbering hold.
    for (const p of over) {
      if (placed.has(p)) continue
      placed.add(p)
      add(p, false)
    }
  }
  for (const p of pinned) if (!placed.has(p)) add(p, false)

  return { tiles, lost: loose.filter((t) => hasWork(t) && !kept.has(t)) }
}
