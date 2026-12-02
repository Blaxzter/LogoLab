// SubPath[] → SVG path data, written small (issue #71).
//
// The trace was about twice the size it needed to be, and the drawing was not the
// cause: every coordinate went out absolute with three decimals, and every straight
// run as a cubic with its handles at a third and two thirds of the chord (the paper
// rectangle alone was four `C` commands, 24 numbers). This writer:
//
//  * works in integer QUANTA of the precision, so a relative delta is an exact
//    difference of two rounded positions — it decodes to the same point the
//    absolute form would, and rounding never accumulates along a path;
//  * writes each command in whichever of the absolute / relative forms is shorter;
//  * writes a cubic whose handles both lie on its chord (within half a quantum, so
//    less than the rounding already moves it) as `L`, or `H` / `V` when level;
//  * writes `S` where the first handle is the one SVG implies (the previous
//    cubic's second handle reflected, or the anchor itself);
//  * drops leading zeros (`.72`), separators a sign or a second point makes
//    redundant, and a repeated command letter (`L` after `M` included);
//  * writes a command ABSOLUTE when any of its points lies on (or past) the
//    viewBox's edge. A renderer adds relative deltas up in f32: a point meant at
//    y = 0 came back as -1e-7, and tiny-skia, finding the path outside its pixmap,
//    anti-aliased a whole diagonal edge by up to 63/255 differently (a Twemoji
//    heart, issue #71). An absolute 0 or 512 is exact in f32.
//
// `absolute` is the writer as it was, byte for byte. The A/B lab's "changed" is an
// exact-serialization diff against stamps written that way, so it keeps that form.

import { segmentCount } from './geometry.ts'
import type { PathNode, SubPath, Vec } from './types'

/** How path data is written. `compact` is the default; `absolute` the old, stamp-comparable form. */
export type PathForm = 'compact' | 'absolute'

/**
 * `frame` is the viewBox `[x, y, w, h]` the path is drawn in: compact writes the
 * commands touching its edge absolute (above). Without one, every command may go relative.
 */
export function writePathData(
  subPaths: readonly SubPath[],
  precision: number,
  form: PathForm,
  frame?: readonly number[],
): string {
  return form === 'absolute' ? absoluteD(subPaths, precision) : compactD(subPaths, precision, frame)
}

/**
 * Decimals for a document's coordinates: a quantum no coarser than 1/50000 of the
 * viewBox's long side (rounding then moves a point by at most 1/100000 of it —
 * 0.04 px of a 4096 high-detail trace of the same art), and never finer than the
 * three decimals traces were written with before. Two at 512, one from 5000 up.
 */
export function precisionForViewBox(viewBox: readonly number[]): number {
  const long = Math.max(Math.abs(viewBox[2] ?? 0), Math.abs(viewBox[3] ?? 0))
  if (!(long > 0) || !Number.isFinite(long)) return 3
  return Math.max(0, Math.min(3, Math.ceil(Math.log10(50000 / long) - 1e-9)))
}

// ---------------------------------------------------------------------------
// absolute (the original writer)
// ---------------------------------------------------------------------------

function absoluteD(subPaths: readonly SubPath[], precision: number): string {
  const fmt = (v: number) => String(Number(v.toFixed(precision)))
  let out = ''
  for (const sp of subPaths) {
    if (sp.nodes.length < 2) continue
    const first = sp.nodes[0]
    out += `M${fmt(first.x)} ${fmt(first.y)}`
    const count = segmentCount(sp)
    for (let seg = 0; seg < count; seg++) {
      const a = sp.nodes[seg]
      const b = sp.nodes[(seg + 1) % sp.nodes.length]
      if (!a.hOut && !b.hIn) {
        // The closing straight segment is implied by Z.
        if (!(sp.closed && seg === count - 1)) out += `L${fmt(b.x)} ${fmt(b.y)}`
      } else {
        const c1 = a.hOut ?? a
        const c2 = b.hIn ?? b
        out += `C${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(b.x)} ${fmt(b.y)}`
      }
    }
    if (sp.closed) out += 'Z'
  }
  return out
}

// ---------------------------------------------------------------------------
// compact
// ---------------------------------------------------------------------------

/** True when the cubic a→b with handles c1, c2 draws its chord: both handles on it, within `tol`. */
export function cubicIsLine(a: Vec, c1: Vec, c2: Vec, b: Vec, tol: number): boolean {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  // A cubic is inside the hull of its control points, so with both handles on the
  // segment (and inside its ends) it draws exactly that segment.
  const onChord = (p: Vec): boolean => {
    const px = p.x - a.x
    const py = p.y - a.y
    if (len < tol) return Math.hypot(px, py) <= tol
    const along = (px * dx + py * dy) / len
    const across = Math.abs(px * dy - py * dx) / len
    return across <= tol && along >= -tol && along <= len + tol
  }
  return onChord(c1) && onChord(c2)
}

function compactD(subPaths: readonly SubPath[], precision: number, frame?: readonly number[]): string {
  const p = Math.max(0, Math.min(12, Math.trunc(precision)))
  const scale = 10 ** p
  const q = (v: number): number => {
    const k = Math.round(v * scale)
    return k === 0 ? 0 : k // no -0
  }
  const num = (k: number): string => quantaToString(k, p, scale)
  // Half a quantum: the most a point moves by being rounded at all.
  const tol = 0.5 / scale
  // The frame's edges in quanta; a point on or past one is written absolute.
  const edge =
    frame && frame.length >= 4 && frame.every(Number.isFinite)
      ? { x0: q(frame[0]), y0: q(frame[1]), x1: q(frame[0] + frame[2]), y1: q(frame[1] + frame[3]) }
      : null
  const onEdge = (pts: readonly number[]): boolean => {
    if (!edge) return false
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const x = pts[i]
      const y = pts[i + 1]
      if (x <= edge.x0 || x >= edge.x1 || y <= edge.y0 || y >= edge.y1) return true
    }
    return false
  }

  let out = ''
  /** The last command letter written (implicit repeats keep it). */
  let last = ''
  /** The last number written, '' right after a letter. */
  let lastNum = ''
  // The pen, in quanta, as a reader decodes it.
  let cx = 0
  let cy = 0
  /** The second handle of the previous segment if it was a cubic (in quanta), for S. */
  let prevC2: [number, number] | null = null

  /** The text a command adds after what is written so far, with the letter it leaves as `last`. */
  const piece = (letter: string, nums: string[]): { text: string; letter: string } => {
    const repeat = letter === last || (letter === 'L' && last === 'M') || (letter === 'l' && last === 'm')
    let text = ''
    let prev = lastNum
    if (!repeat || letter === 'M' || letter === 'm') {
      text = letter
      prev = ''
    }
    for (const s of nums) {
      if (prev && needsSeparator(prev, s)) text += ' '
      text += s
      prev = s
    }
    return { text, letter: letter === 'M' ? 'L' : letter === 'm' ? 'l' : letter }
  }
  const write = (letter: string, nums: string[]) => {
    const pc = piece(letter, nums)
    out += pc.text
    // `M1 2 3 4` is a moveto then a lineto: a repeat after M continues as L.
    last = letter === 'M' || letter === 'm' ? letter : pc.letter
    lastNum = nums[nums.length - 1] ?? ''
  }
  /**
   * Write the shorter of the absolute and relative forms (relative on a tie) —
   * absolute whenever one of `pts` (the command's points, in quanta) is on the frame.
   */
  const writeBest = (abs: [string, string[]], rel: [string, string[]], pts: readonly number[]) => {
    if (onEdge(pts)) {
      write(abs[0], abs[1])
      return
    }
    const a = piece(abs[0], abs[1]).text.length
    const r = piece(rel[0], rel[1]).text.length
    if (a < r) write(abs[0], abs[1])
    else write(rel[0], rel[1])
  }

  let first = true
  for (const sp of subPaths) {
    if (sp.nodes.length < 2) continue
    const n0 = sp.nodes[0]
    const mx = q(n0.x)
    const my = q(n0.y)
    if (first) write('M', [num(mx), num(my)])
    else writeBest(['M', [num(mx), num(my)]], ['m', [num(mx - cx), num(my - cy)]], [mx, my])
    first = false
    cx = mx
    cy = my
    prevC2 = null
    let drawn = false
    const count = segmentCount(sp)
    for (let seg = 0; seg < count; seg++) {
      const a = sp.nodes[seg]
      const b = sp.nodes[(seg + 1) % sp.nodes.length]
      const closing = sp.closed && seg === count - 1
      const bx = q(b.x)
      const by = q(b.y)
      if (isStraight(a, b, tol)) {
        // The closing straight segment is implied by Z, a zero-length one by nothing
        // (and, writing nothing, it leaves S's reflection to the command before it).
        if (closing || (bx === cx && by === cy)) continue
        drawn = true
        prevC2 = null
        const pts = [bx, by]
        if (by === cy) writeBest(['H', [num(bx)]], ['h', [num(bx - cx)]], pts)
        else if (bx === cx) writeBest(['V', [num(by)]], ['v', [num(by - cy)]], pts)
        else writeBest(['L', [num(bx), num(by)]], ['l', [num(bx - cx), num(by - cy)]], pts)
      } else {
        const c1 = a.hOut ?? a
        const c2 = b.hIn ?? b
        const x1 = q(c1.x)
        const y1 = q(c1.y)
        const x2 = q(c2.x)
        const y2 = q(c2.y)
        // S's first handle is the previous cubic's second reflected through the pen,
        // or the pen itself after anything else.
        const ix = prevC2 ? 2 * cx - prevC2[0] : cx
        const iy = prevC2 ? 2 * cy - prevC2[1] : cy
        if (x1 === ix && y1 === iy) {
          writeBest(
            ['S', [num(x2), num(y2), num(bx), num(by)]],
            ['s', [num(x2 - cx), num(y2 - cy), num(bx - cx), num(by - cy)]],
            // The implied first handle too: a reader reflects it from the decoded pen.
            [ix, iy, x2, y2, bx, by],
          )
        } else {
          writeBest(
            ['C', [num(x1), num(y1), num(x2), num(y2), num(bx), num(by)]],
            ['c', [num(x1 - cx), num(y1 - cy), num(x2 - cx), num(y2 - cy), num(bx - cx), num(by - cy)]],
            [x1, y1, x2, y2, bx, by],
          )
        }
        prevC2 = [x2, y2]
        drawn = true
      }
      cx = bx
      cy = by
    }
    // A subpath that is all zero-length segments is a DOT (blobStrokes draws one as a
    // round-capped stroke of length 0). A bare `M` draws nothing, so keep one segment.
    if (!drawn) writeBest(['H', [num(cx)]], ['h', ['0']], [cx, cy])
    if (sp.closed) {
      out += 'Z'
      last = 'Z'
      lastNum = ''
      // After Z the pen is back at the subpath's start.
      cx = mx
      cy = my
      prevC2 = null
    }
  }
  return out
}

/** A segment with no handles, or with both on its chord. */
function isStraight(a: PathNode, b: PathNode, tol: number): boolean {
  if (!a.hOut && !b.hIn) return true
  return cubicIsLine(a, a.hOut ?? a, b.hIn ?? b, b, tol)
}

/** Can `next` follow `prev` with nothing between them and still read as two numbers? */
function needsSeparator(prev: string, next: string): boolean {
  if (next[0] === '-') return false
  // `1.5.5` reads 1.5, .5 — but `15.5` after an integer is one number.
  if (next[0] === '.') return !prev.includes('.')
  return true
}

/** An integer count of 10^-p units as the shortest decimal: `.72`, `-.5`, `12`. */
export function quantaToString(k: number, p: number, scale: number): string {
  if (k === 0) return '0'
  const neg = k < 0
  const a = Math.abs(k)
  let s: string
  if (p === 0) s = String(a)
  else {
    const int = Math.floor(a / scale)
    const frac = String(a - int * scale)
      .padStart(p, '0')
      .replace(/0+$/, '')
    if (!frac) s = String(int)
    else s = int === 0 ? `.${frac}` : `${int}.${frac}`
  }
  return neg ? `-${s}` : s
}
