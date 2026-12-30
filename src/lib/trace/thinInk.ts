// Thin ink in colour art: lines about a pixel wide that the segmenters lose.
//
// Neither segmenter can hold a 1px line whose colour lies between two others. The palette
// path reads a grey line on white, in art that also has black, as the anti-aliasing of a
// black edge and routes it to white; the smoothness path marks the whole line as edge and
// floods it from the sides. Both rules are right about what they were written for. What
// tells a line from an edge is LOCAL: an anti-aliased pixel lies between the colours on its
// two sides, and a line's pixel has the same colour on both.
//
// So the line is read here from the raster, taken OUT of the picture before the regions are
// fitted, and drawn over them again as a ribbon of constant width:
//
//   ridges       pixels that stand out from an even ground on both sides (thinInk/track.ts);
//   tracks       each line followed on its own, through crossings and dash gaps (track.ts);
//   strokes      a straight line, an arc or a curve through its points, judged one by one:
//                its ink is what lies ACROSS it, so its place on the pixel grid is no matter;
//   base         the picture with the lines painted out, which the regions are fitted on
//                (keptRegions.ts carries them over);
//   ribbons      one filled path per colour, over the regions.
//
// A line the segmentation kept stays a region, and a net that does not come apart into lines
// (small text) is left alone. Art with no lost line returns null and is traced exactly as
// before. Design notes and measurements: docs/vectorization-benchmarks.md §50.

import type { PathItem, SubPath, Vec } from '../path/types'
import type { PaletteColor } from './types'
import {
  DEFAULT_THIN_INK,
  dist,
  rgbOf,
  sampleAt,
  shareOf,
  quantile,
  type Raster,
  type Rgb,
  type ThinInkOptions,
} from './thinInk/read.ts'
import { ridgeMap, track, type Ridges, type TrackPoint } from './thinInk/track.ts'
import { beyond, moveEnd, pathOf, shapeOf, type Shape } from './thinInk/stroke.ts'
import { ribbon, samplePath } from './thinInk/ribbon.ts'
import { dashedPath, readDashes, readRuns, type Dashes } from './thinInk/dashes.ts'

/** Stretches of a line with no ink at all: how many, and how long together (px). */
interface Gaps {
  count: number
  length: number
}

interface Stroke {
  shape: Shape
  /** What was read along it, in order, and its dash gaps. */
  points: readonly TrackPoint[]
  gaps: Gaps
  /** The path along its middle, once its ends are set. */
  sub: SubPath
  length: number
  ground: Rgb
  /** The colour its strongest pixels show, dash gaps and grid offsets aside. */
  peak: Rgb
  /** Mean ink across it, dash gaps included. */
  mass: number
  ink: Rgb
  width: number
  dashed: boolean
  /** Share of it the segmentation lost, and the longest stretch in one piece (px). */
  lost: number
  run: number
  /** Area of all the lines of its ink and width: what the Despeckle floor asks of. */
  area: number
  /** How far the farthest-reaching of those lines gets (px, the longer side of its box). */
  reach: number
  /** What it runs into at either end; null where it ends on its own ground. */
  lands: [Rgb | null, Rgb | null]
  /** Whether that is a shape of its own ink: an umbrella's handle runs into the umbrella. */
  grows: [boolean, boolean]
}

// --- which ridges hang together ------------------------------------------------------

/** Connected nets of ridge pixels, over gaps of `reach`. */
function ridgeNets(contrast: Float32Array, w: number, h: number, reach: number): number[][] {
  const seen = new Uint8Array(w * h)
  const nets: number[][] = []
  for (let s = 0; s < contrast.length; s++) {
    if (contrast[s] === 0 || seen[s]) continue
    const net = [s]
    seen[s] = 1
    for (let k = 0; k < net.length; k++) {
      const p = net[k]
      const x = p % w
      const y = (p - x) / w
      for (let Y = Math.max(0, y - reach); Y <= Math.min(h - 1, y + reach); Y++)
        for (let X = Math.max(0, x - reach); X <= Math.min(w - 1, x + reach); X++) {
          const q = Y * w + X
          if (contrast[q] === 0 || seen[q]) continue
          seen[q] = 1
          net.push(q)
        }
    }
    nets.push(net)
  }
  return nets
}

function extent(net: readonly number[], w: number): number {
  let x0 = Infinity
  let x1 = 0
  let y0 = Infinity
  let y1 = 0
  for (const p of net) {
    const x = p % w
    const y = (p - x) / w
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  return Math.max(x1 - x0, y1 - y0) + 1
}

// --- judging one line ----------------------------------------------------------------

/** Widths a ribbon is drawn at: under the first nobody sees it, over the second it is a shape. */
const WIDTHS: readonly [number, number] = [0.3, 3.2]
/** Dash gaps from which a line is dashed; one or two blanks are the space between two lines. */
const MIN_GAPS = 3
/** Smallest share of a line's length, gaps aside, that is read with even ground on both sides. The
 *  rest is crossings; more of it and the "line" is the diagonal of a checkerboard, or a shape
 *  with two thin tips. */
const CLEAR_MIN = 0.6
/** Most its ink may vary along it (relative), averaged over the dashes. */
const UNSTEADY_MAX = 0.12
/** Most it may gain from its first third to its last (relative to its mean): the tip of a shape
 *  thins out by more, and drawing it as a line of one width leaves a gap where the shape begins. */
const TAPER_MAX = 0.22

function taper(inks: readonly number[]): number {
  const mean = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0) / v.length
  const n = Math.ceil(inks.length / 3)
  return Math.abs(mean(inks.slice(0, n)) - mean(inks.slice(-n))) / mean(inks)
}

/** Spread of a running mean over two dashes (10 px at least), relative to the mean. */
function unsteadiness(inks: readonly number[], dashes: number): number {
  const span = Math.min(dashes >= MIN_GAPS ? Math.max(10, Math.round((2 * inks.length) / dashes)) : 10, inks.length)
  const means: number[] = []
  let sum = 0
  for (let i = 0; i < inks.length; i++) {
    sum += inks[i] - (i >= span ? inks[i - span] : 0)
    if (i >= span - 1) means.push(sum / span)
  }
  const mean = means.reduce((a, b) => a + b, 0) / means.length
  return Math.sqrt(means.reduce((a, b) => a + (b - mean) ** 2, 0) / means.length) / (mean || 1)
}

/** How often the ink along a line gives out or drops to half: the gaps of a fine dashed line are
 *  too short to be blank. */
function dips(points: readonly TrackPoint[], blanks: number): number {
  const full = quantile(
    points.map((p) => p.ink),
    0.75,
  )
  let n = blanks
  points.forEach((p, i) => {
    if (p.ink < 0.6 * full && (i === 0 || points[i - 1].ink >= 0.6 * full)) n++
  })
  return n
}

/** The points of a track, cut at its blanks unless they are the gaps of a dashed line. */
function pieces(points: readonly TrackPoint[], blanks: readonly [number, number][]): TrackPoint[][] {
  if (blanks.length === 0 || dips(points, blanks.length) >= MIN_GAPS) return [[...points]]
  const out: TrackPoint[][] = []
  let from = 0
  for (const [a] of blanks) {
    const to = points.findIndex((p) => p.s > a)
    if (to < 0) break
    out.push(points.slice(from, to))
    from = to
  }
  out.push(points.slice(from))
  return out
}

const bothGaps = (a: Gaps, b: Gaps): Gaps => ({ count: a.count + b.count, length: a.length + b.length })

/** One line from its points; null when it is none. */
function strokeOf(points: readonly TrackPoint[], gaps: Gaps, closed: boolean, o: ThinInkOptions): Stroke | null {
  if (points.length < 6) return null
  const span = points[points.length - 1].s - points[0].s
  if (span < o.minLength || points.length < CLEAR_MIN * (span - gaps.length)) return null
  const inks = points.map((p) => p.ink)
  if (unsteadiness(inks, dips(points, gaps.count)) > UNSTEADY_MAX || taper(inks) > TAPER_MAX) return null
  // The gaps of a dashed line were stepped over: they are length without ink.
  const mass = (inks.reduce((a, b) => a + b, 0) / inks.length) * (points.length / (points.length + gaps.length))
  const byContrast = [...points].sort((a, b) => a.contrast - b.contrast)
  const top = byContrast[Math.floor(0.9 * (byContrast.length - 1))]
  const width = mass / top.contrast
  if (mass < o.minInk || span < o.minAspect * width) return null
  const shape = shapeOf(
    points.map((p) => p.at),
    closed,
  )
  const sub = shape && pathOf(shape)
  if (!shape || !sub) return null
  return {
    shape,
    points,
    gaps,
    sub,
    length: span,
    ground: top.ground,
    peak: top.peak,
    mass,
    ink: top.peak,
    width,
    dashed: dips(points, gaps.count) >= MIN_GAPS,
    lost: 0,
    run: 0,
    area: 0,
    reach: 0,
    lands: [null, null],
    grows: [false, false],
  }
}

/** Share of a line the segmentation has to have lost for it to be drawn, or stretch in one piece (px):
 *  less, and it is a region. */
const LOST_MIN = 0.25
const HOLE = 8
/** Stretch (px) in one piece that some line of an ink has to have lost for any of them to be drawn.
 *  A weave the regions hold with a pixel missing here and there (composer: 32 px at most) is
 *  better left to them: drawing the lines of one direction takes the crossings from the other. */
const LOST_RUN = 38
/** Smallest share of a net's ridges that its lines have to account for. */
const NET_MIN = 0.75
/** Steps a net's walks may take, per ridge pixel and on top. Lines are walked about once each: 5.4
 *  steps a pixel is the most any drawn net of the corpora took. A checkerboard's corners start a
 *  walk each, 80 steps a pixel and 13 s at 512 px, to end with no line. */
const MAX_STEPS: readonly [number, number] = [10, 2000]

/** Longest overlap of two pieces of one line, and widest gap between them (px). */
const RUN_OVERLAP = 24
const RUN_GAP = 6
/** How far the end of one piece may lie beside the other (px), and least cos of the turn between them. */
const RUN_ASIDE = 1
const RUN_STRAIGHT = Math.cos((25 * Math.PI) / 180)

/**
 * Pieces of one line become one line. A walk gives up where a line bends faster than it expects;
 * the walk from the other side runs over that place and stops where the first one was. Drawn as
 * two, their butt ends stand out of the line where they overlap.
 */
function joinRuns(found: Stroke[], o: ThinInkOptions): void {
  const run = (s: Stroke, atEnd: boolean): readonly TrackPoint[] => (atEnd ? s.points : [...s.points].reverse())
  const headed = (pts: readonly TrackPoint[], i: number): Vec => {
    const a = pts[Math.max(0, i - 4)].at
    const b = pts[Math.min(pts.length - 1, i + 4)].at
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1
    return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
  }
  /** `a` and on along `b`, or null where the one does not go on in the other. */
  const joined = (a: readonly TrackPoint[], b: readonly TrackPoint[]): TrackPoint[] | null => {
    const end = a[a.length - 1].at
    const dir = headed(a, a.length - 1)
    // Where b passes the end of a, or its start where it has not got there.
    let k = 0
    let near = Infinity
    for (let i = 0; i < b.length && Math.abs(b[i].s - b[0].s) <= RUN_OVERLAP; i++) {
      const d = Math.hypot(b[i].at.x - end.x, b[i].at.y - end.y)
      if (d < near) {
        near = d
        k = i
      }
    }
    const dx = b[k].at.x - end.x
    const dy = b[k].at.y - end.y
    const along = dx * dir.x + dy * dir.y
    if (Math.abs(dx * dir.y - dy * dir.x) > RUN_ASIDE || along > RUN_GAP || along < -1) return null
    const on = headed(b, k)
    if (on.x * dir.x + on.y * dir.y < RUN_STRAIGHT) return null
    // The overlap has to be the same line, not one that merges into it.
    for (let i = 0; i < k; i++)
      if (Math.min(...a.map((p) => Math.hypot(p.at.x - b[i].at.x, p.at.y - b[i].at.y))) > RUN_ASIDE) return null
    const rest = b.slice(along < 0.5 ? k + 1 : k)
    let s = a[a.length - 1].s
    let last = end
    const out = [...a]
    for (const p of rest) {
      s += Math.hypot(p.at.x - last.x, p.at.y - last.y)
      last = p.at
      out.push({ ...p, s })
    }
    return out
  }
  const rising = (pts: readonly TrackPoint[]): TrackPoint[] => pts.map((p) => ({ ...p, s: Math.abs(p.s - pts[0].s) }))
  for (let i = 0; i < found.length; i++)
    again: for (let j = 0; j < found.length; j++) {
      const [a, b] = [found[i], found[j]]
      if (i === j || a.shape.kind === 'closed' || b.shape.kind === 'closed') continue
      if (dist(a.ground, b.ground) > 2 * o.ground || Math.abs(a.mass - b.mass) > SAME_MASS * Math.max(a.mass, b.mass))
        continue
      for (const [p, q] of [
        [true, true],
        [true, false],
        [false, true],
        [false, false],
      ]) {
        const pts = joined(rising(run(a, p)), rising(run(b, q)))
        const one = pts && strokeOf(pts, bothGaps(a.gaps, b.gaps), false, o)
        if (!one) continue
        found[i] = one
        found.splice(j, 1)
        if (j < i) i--
        j = -1
        continue again
      }
    }
}

/** Every line of the picture, those the segmentation kept too. */
function findStrokes(
  img: Raster,
  ridges: Ridges,
  labels: Int32Array,
  palette: readonly PaletteColor[],
  o: ThinInkOptions,
): Stroke[] {
  const { width: w, height: h } = img
  const { contrast, ground } = ridges
  const nets = ridgeNets(contrast, w, h, o.gap)
  // Where a line runs already, and which way.
  const angle = new Float32Array(w * h).fill(Number.NaN)
  const near = (sub: SubPath, r: number, put: (p: number, dir: Vec) => void): void => {
    for (const { at, dir } of samplePath(sub, 0.5))
      for (let y = Math.max(0, Math.floor(at.y - r)); y <= Math.min(h - 1, Math.floor(at.y + r)); y++)
        for (let x = Math.max(0, Math.floor(at.x - r)); x <= Math.min(w - 1, Math.floor(at.x + r)); x++)
          if (Math.hypot(x + 0.5 - at.x, y + 0.5 - at.y) <= r) put(y * w + x, dir)
  }
  const taken = (at: Vec, dir: Vec): boolean => {
    const a = angle[Math.min(h - 1, Math.floor(at.y)) * w + Math.min(w - 1, Math.floor(at.x))]
    return !Number.isNaN(a) && Math.abs(Math.cos(a) * dir.x + Math.sin(a) * dir.y) > 0.9
  }
  const seen = new Uint8Array(w * h)
  /** The last net whose lines run over a pixel (+1), and which nets are drawn. A line that
   *  crosses into another net was found with the first of them, and accounts for its ridges there. */
  const covered = new Int32Array(w * h)
  const drawn = new Uint8Array(nets.length + 1)
  const out: Stroke[] = []
  nets.forEach((net, n) => {
    if (net.length < o.minLength / 3 || extent(net, w) < o.minLength) return
    const isLost = (p: number): boolean => {
      const c = palette[labels[p]]
      return !c || labels[p] === labels[ground[p]] || dist([c.r, c.g, c.b], rgbOf(img.data, p)) > contrast[p] / 2
    }
    if (!net.some(isLost)) return
    const found: Stroke[] = []
    let steps = 0
    // From the strongest pixels: there a line shows its own colour.
    for (const p of [...net].sort((a, b) => contrast[b] - contrast[a] || a - b)) {
      if (seen[p]) continue
      seen[p] = 1
      const t = track(img, p, rgbOf(img.data, ground[p]), taken, o)
      if (!t) continue
      steps += t.steps
      if (steps > MAX_STEPS[0] * net.length + MAX_STEPS[1]) return
      for (const { at } of t.points) seen[Math.min(h - 1, Math.floor(at.y)) * w + Math.min(w - 1, Math.floor(at.x))] = 1
      const parts = t.closed ? [t.points] : pieces(t.points, t.blanks)
      const blanks = parts.length > 1 ? [] : t.blanks
      const gaps = { count: blanks.length, length: blanks.reduce((s, [a, b]) => s + b - a + 1, 0) }
      for (const part of parts) {
        const s = strokeOf(part, gaps, t.closed, o)
        if (!s) continue
        found.push(s)
        near(s.sub, s.width / 2 + 0.8, (q, dir) => {
          seen[q] = 1
          angle[q] = Math.atan2(dir.y, dir.x)
        })
      }
    }
    joinRuns(found, o)
    // The net comes apart into lines, or it is something else (small text) and is left alone.
    for (const s of found)
      near(s.sub, s.width / 2 + 1.3, (q) => {
        covered[q] = n + 1
      })
    drawn[n + 1] = 1
    if (net.filter((p) => drawn[covered[p]]).length >= NET_MIN * net.length) out.push(...found)
    else drawn[n + 1] = 0
  })
  return out
}

// --- colour and width ------------------------------------------------------------------

/** Ink of two lines this close (relative) is the same ink. */
const SAME_MASS = 0.25

const reachOf = ({ nodes }: SubPath): number => {
  const side = (v: number[]): number => Math.max(...v) - Math.min(...v)
  return Math.max(side(nodes.map((n) => n.x)), side(nodes.map((n) => n.y)))
}

/**
 * Lines of one drawing are one colour and one width unless they measure otherwise. A 1px line
 * that falls between two rows of pixels shows half its colour at twice its width; when a line of
 * the same ink beside it sits square on the pixels, that one shows what both are.
 */
function settleInks(strokes: readonly Stroke[], o: ThinInkOptions): void {
  const left = [...strokes].sort((a, b) => dist(b.peak, b.ground) - dist(a.peak, a.ground))
  const settled: { ground: Rgb; ink: Rgb }[] = []
  while (left.length > 0) {
    const head = left[0]
    const group = left.filter(
      (s) =>
        dist(s.ground, head.ground) <= 2 * o.ground &&
        Math.abs(s.mass - head.mass) <= SAME_MASS * head.mass &&
        shareOf(s.peak, head.ground, head.peak) !== null &&
        dist(s.peak, s.ground) >= 0.45 * dist(head.peak, head.ground),
    )
    for (const s of group) left.splice(left.indexOf(s), 1)
    const total = group.reduce((s, x) => s + x.length, 0)
    const mean = group.reduce((s, x) => s + x.mass * x.length, 0) / total
    // Two widths of one colour (a dashed line reads thinner than a drawn one) stay one colour.
    const same = settled.find((x) => dist(x.ground, head.ground) <= o.ground && dist(x.ink, head.peak) <= o.ground)
    const ink = same?.ink ?? (head.peak.map(Math.round) as Rgb)
    if (!same) settled.push({ ground: head.ground, ink })
    for (const s of group) {
      s.ink = ink
      s.width = mean / dist(ink, head.ground)
      s.area = total * s.width
      s.reach = Math.max(...group.map((x) => reachOf(x.sub)))
    }
  }
}

/**
 * How much of each line the segmentation lost: points with no label of the line's ink on them or
 * right beside them. The ink is the settled one. A white line half a pixel wide shows grey, and
 * measured by what it shows its white label was "too strong" and the line counted as lost.
 * `labels` are the ones that get traced: a net 0.9 px wide is labelled whole, and the step that
 * heals stray pixels then takes it away.
 */
function setLost(strokes: readonly Stroke[], labels: Int32Array, palette: readonly PaletteColor[], img: Raster): void {
  const { width: w, height: h } = img
  for (const s of strokes) {
    const u: Rgb = [s.ink[0] - s.ground[0], s.ink[1] - s.ground[1], s.ink[2] - s.ground[2]]
    const own = palette.map(({ r, g, b }) => {
      const share =
        ((r - s.ground[0]) * u[0] + (g - s.ground[1]) * u[1] + (b - s.ground[2]) * u[2]) / dist(s.ink, s.ground) ** 2
      // Well past the ink is another one: a grey line filed under the black outlines it runs into.
      return share >= 0.5 && share <= 1.6
    })
    const isLost = ({ at }: TrackPoint): boolean => {
      const x = Math.min(w - 1, Math.floor(at.x))
      const y = Math.min(h - 1, Math.floor(at.y))
      return ![
        y * w + x,
        y * w + Math.max(0, x - 1),
        y * w + Math.min(w - 1, x + 1),
        Math.max(0, y - 1) * w + x,
        Math.min(h - 1, y + 1) * w + x,
      ].some((p) => own[labels[p]])
    }
    let count = 0
    let from: number | null = null
    s.run = 0
    for (const p of s.points) {
      if (!isLost(p)) {
        from = null
        continue
      }
      count++
      from ??= p.s
      s.run = Math.max(s.run, Math.abs(p.s - from) + 1)
    }
    s.lost = count / s.points.length
  }
}

/** Share of a pixel of a neighbouring colour under which a line may be a renderer's seam: two
 *  shapes that abut let up to a quarter of what lies beneath them through. */
const SEAM = 0.3
/**
 * Whether a line is the seam between two abutting shapes of one colour: as faint as one, and
 * running from the colour that shows through it to the same colour, as a seam must.
 */
function isSeam(s: Stroke, palette: readonly PaletteColor[]): boolean {
  return palette.some(({ r, g, b }) => {
    const below: Rgb = [r, g, b]
    if (dist(below, s.ground) * SEAM < s.mass || shareOf(s.peak, s.ground, below) === null) return false
    return s.shape.kind === 'closed' || s.lands.every((c) => c !== null && (shareOf(c, s.ground, below) ?? 1) > 0.5)
  })
}

// --- ends --------------------------------------------------------------------------------

/** Farthest an end is moved (px), and on a dashed line, whose walk gives up sooner. */
const MAX_WALK: readonly [number, number] = [24, 96]
/** Widest line of another colour that a line is taken to run on behind (px). */
const BEHIND = 4
/** Longest stretch with ink on both sides that is another line crossing (px); more is a shape. */
const CROSSED = 4
/**
 * Bring the ends to where the ink ends. The points stop some pixels short of anything beside
 * the line; walk on along it while the source shows its colour (over the gaps of a dashed one),
 * to where it ends on its ground, and half a pixel into a shape it runs into, whatever the
 * shape's colour.
 */
function extendEnds(img: Raster, s: Stroke, o: ThinInkOptions): void {
  const { width: w, height: h } = img
  if (s.shape.kind === 'closed') return
  for (const atStart of [true, false]) {
    const inkAt = (t: number): number | null => {
      const { at } = beyond(s.shape, atStart, t)
      return shareOf(sampleAt(img, at.x, at.y), s.ground, s.peak)
    }
    // The line's own ink on both sides of it as well.
    const amid = (t: number): boolean => {
      const { at, dir } = beyond(s.shape, atStart, t)
      const side = s.width / 2 + 1.25
      return [side, -side].every((k) => {
        const share = shareOf(sampleAt(img, at.x - dir.y * k, at.y + dir.x * k), s.ground, s.peak)
        return share !== null && share > 0.6
      })
    }
    let to = 0
    let land: Rgb | null = null
    let inside = -1
    for (let t = 0.25; t <= MAX_WALK[s.dashed ? 1 : 0]; t += 0.25) {
      const { at } = beyond(s.shape, atStart, t)
      if (at.x <= 0 || at.y <= 0 || at.x >= w || at.y >= h) {
        to = t
        break
      }
      const share = inkAt(t)
      if (share === null) {
        to = t + 0.5
        const deep = beyond(s.shape, atStart, t + 1.5).at
        land = sampleAt(img, deep.x, deep.y)
        // On the far side of a thin line of another colour it goes on: meet there.
        for (let k = 1; k <= BEHIND; k += 0.25)
          if ((inkAt(t + k) ?? 0) > 0.7 && (inkAt(t + k + 1) ?? 0) > 0.7) {
            to = t + k / 2 + 0.25
            break
          }
        break
      }
      if (!amid(t)) inside = -1
      else if (inside < 0) inside = t
      else if (t - inside > CROSSED) {
        to = inside + 0.5
        land = s.peak
        s.grows[atStart ? 0 : 1] = true
        break
      }
      if (share >= 0.5) to = t
      else if (t - to > (s.dashed ? o.gap + 1 : 0)) break
    }
    moveEnd(s.shape, atStart, to)
    s.lands[atStart ? 0 : 1] = land
  }
}

/** Largest turn (cos) at which two ends are drawn as one corner: sharper, the mitre runs away. */
const CORNER_TURN = Math.cos((120 * Math.PI) / 180)

type End = [stroke: number, atStart: boolean]

/**
 * Where two lines end on each other, make it a corner: both move to the crossing of their own
 * directions and are drawn as one path. Where one ends on the side of another, it ends on that
 * one's middle. Returns the corners, as pairs of ends.
 */
function joinEnds(strokes: readonly Stroke[], targets: readonly Stroke[]): [End, End][] {
  const corners: { a: End; b: End; ta: number; tb: number; d: number }[] = []
  const open = strokes.flatMap((s, i): End[] =>
    s.shape.kind === 'closed'
      ? []
      : [
          [i, true],
          [i, false],
        ],
  )
  const meet = (p: { at: Vec; dir: Vec }, q: { at: Vec; dir: Vec }): [number, number] | null => {
    const det = p.dir.x * q.dir.y - p.dir.y * q.dir.x
    if (Math.abs(det) < 0.2) return null
    const dx = q.at.x - p.at.x
    const dy = q.at.y - p.at.y
    return [(dx * q.dir.y - dy * q.dir.x) / det, (dx * p.dir.y - dy * p.dir.x) / det]
  }
  for (let i = 0; i < open.length; i++)
    for (let j = i + 1; j < open.length; j++) {
      const [a, b] = [open[i], open[j]]
      const [s, u] = [strokes[a[0]], strokes[b[0]]]
      if (a[0] === b[0] || dist(s.ink, u.ink) > 0 || Math.abs(s.width - u.width) > 0.01) continue
      const p = beyond(s.shape, a[1], 0)
      const q = beyond(u.shape, b[1], 0)
      const reach = s.width + 1.5
      if (Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y) > 2 * reach) continue
      if (-(p.dir.x * q.dir.x + p.dir.y * q.dir.y) < CORNER_TURN) continue
      const t = meet(p, q)
      if (!t || Math.abs(t[0]) > reach || Math.abs(t[1]) > reach) continue
      corners.push({ a, b, ta: t[0], tb: t[1], d: Math.abs(t[0]) + Math.abs(t[1]) })
    }
  corners.sort((x, y) => x.d - y.d)
  const used = new Set<string>()
  const out: [End, End][] = []
  for (const { a, b, ta, tb } of corners) {
    if (used.has(a.join()) || used.has(b.join())) continue
    used.add(a.join()).add(b.join())
    moveEnd(strokes[a[0]].shape, a[1], ta)
    moveEnd(strokes[b[0]].shape, b[1], tb)
    out.push([a, b])
  }
  for (const e of open) {
    if (used.has(e.join())) continue
    const s = strokes[e[0]]
    const p = beyond(s.shape, e[1], 0)
    let best: number | null = null
    for (const u of targets) {
      if (u === s || dist(u.ink, s.ink) > 48) continue
      const reach = (s.width + u.width) / 2 + 1
      for (const q of samplePath(u.sub, 0.5)) {
        if (Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) > reach) continue
        const t = meet(p, q)
        if (t && Math.abs(t[0]) <= reach && Math.abs(t[1]) <= 1 && (best === null || Math.abs(t[0]) < Math.abs(best)))
          best = t[0]
      }
    }
    if (best !== null) moveEnd(s.shape, e[1], best)
  }
  return out
}

/** The paths of the strokes, those that share a corner as one. */
function joinPaths(strokes: readonly Stroke[], corners: readonly [End, End][]): { sub: SubPath; of: Stroke }[] {
  const next = new Map<string, End>()
  for (const [a, b] of corners) {
    next.set(a.join(), b)
    next.set(b.join(), a)
  }
  const flipped = (sub: SubPath): SubPath => ({
    closed: false,
    nodes: [...sub.nodes].reverse().map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn })),
  })
  const done = new Set<number>()
  const out: { sub: SubPath; of: Stroke }[] = []
  strokes.forEach((s, i) => {
    if (done.has(i)) return
    // Back to the first stroke of its chain (or once round it), then along.
    let first: End = [i, true]
    for (let e = next.get(first.join()); e && e[0] !== i; e = next.get(first.join())) first = [e[0], !e[1]]
    const nodes: SubPath['nodes'] = []
    let closed = s.sub.closed
    for (let at: End = first; ; ) {
      const [k, fromStart] = at
      done.add(k)
      const sub = fromStart ? strokes[k].sub : flipped(strokes[k].sub)
      if (nodes.length > 0) {
        nodes[nodes.length - 1].hOut = sub.nodes[0].hOut
        nodes[nodes.length - 1].kind = 'corner'
        nodes.push(...sub.nodes.slice(1).map((n) => ({ ...n })))
      } else nodes.push(...sub.nodes.map((n) => ({ ...n })))
      const e = next.get([k, !fromStart].join())
      if (!e) break
      if (done.has(e[0])) {
        const last = nodes.pop()!
        nodes[0].hIn = last.hIn
        closed = true
        break
      }
      at = e
    }
    out.push({ sub: { closed, nodes }, of: s })
  })
  return out
}

// --- taking the lines out ------------------------------------------------------------------

/** Share of a line's ink from which a pixel can be inside a shape of that ink. */
const SOLID = 0.6

/**
 * The shapes of a line's own ink, rim included: where a block wider than the line fits, over more
 * area than two lines make where they cross. A grid line along a filled cell is that cell's edge,
 * and painted out it left the cell smaller, with a white gap to the line.
 */
function solidInk(img: Raster, { ground, peak, width }: Stroke): Uint8Array {
  const { width: w, height: h, data } = img
  const side = Math.floor(width) + 2
  // Size of the largest all-ink square that ends at a pixel.
  const square = new Uint16Array(w * h)
  const inside = new Uint8Array(w * h)
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p++) {
      if ((shareOf(rgbOf(data, p), ground, peak) ?? 0) <= SOLID) continue
      square[p] = x > 0 && y > 0 ? 1 + Math.min(square[p - 1], square[p - w], square[p - w - 1]) : 1
      if (square[p] < side) continue
      for (let Y = y - side + 1; Y <= y; Y++) inside.fill(1, Y * w + x - side + 1, Y * w + x + 1)
    }
  const out = new Uint8Array(w * h)
  for (let s = 0; s < inside.length; s++) {
    if (inside[s] !== 1) continue
    const shape = [s]
    inside[s] = 2
    for (let k = 0; k < shape.length; k++) {
      const q = shape[k]
      const x = q % w
      for (const [r, ok] of [
        [q - 1, x > 0],
        [q + 1, x < w - 1],
        [q - w, q >= w],
        [q + w, q < w * (h - 1)],
      ] as const)
        if (ok && inside[r] === 1) {
          inside[r] = 2
          shape.push(r)
        }
    }
    if (shape.length <= (2 * side) ** 2) continue
    for (const q of shape) {
      const x = q % w
      const y = (q - x) / w
      for (let Y = Math.max(0, y - 1); Y <= Math.min(h - 1, y + 1); Y++)
        out.fill(1, Y * w + Math.max(0, x - 1), Y * w + Math.min(w - 1, x + 1) + 1)
    }
  }
  return out
}

/**
 * `img` with the drawn strokes set to the ground beside them. Only pixels on the way from the
 * ground to the ink are touched, none next to another shape (an outline's own anti-aliasing is
 * on that way too, and taking it out notches the outline), none of a shape of the line's own ink,
 * and none of a line that is kept.
 */
function paintOut(img: Raster, strokes: readonly Stroke[], kept: readonly Stroke[], o: ThinInkOptions): Raster {
  const { width: w, height: h, data: D } = img
  const data = D.slice()
  const spared = new Uint8Array(w * h)
  for (const s of kept)
    for (const { at } of samplePath(s.sub, 0.5))
      for (let y = Math.max(0, Math.floor(at.y - 1)); y <= Math.min(h - 1, Math.floor(at.y + 1)); y++)
        for (let x = Math.max(0, Math.floor(at.x - 1)); x <= Math.min(w - 1, Math.floor(at.x + 1)); x++)
          spared[y * w + x] = 1
  const solids: { of: Stroke; map: Uint8Array }[] = []
  for (const s of strokes) {
    const { sub, ground, peak, width, grows } = s
    let solid = solids.find(
      ({ of }) => dist(of.ground, ground) <= o.ground && dist(of.peak, peak) <= o.ground && of.width === width,
    )?.map
    if (!solid) {
      solid = solidInk(img, s)
      solids.push({ of: s, map: solid })
    }
    const share = (x: number, y: number): number | null =>
      x < 0 || y < 0 || x >= w || y >= h ? 0 : shareOf(rgbOf(D, y * w + x), ground, peak)
    const r = width / 2 + 1
    // Not up to a shape of the line's own ink, or the shape loses a bite.
    const spare = [sub.nodes[0], sub.nodes[sub.nodes.length - 1]].filter((_, k) => grows[k])
    for (const { at, dir } of samplePath(sub, 0.5)) {
      if (spare.some((e) => Math.hypot(at.x - e.x, at.y - e.y) < r + 1)) continue
      // A shaded ground changes along the line.
      const a = sampleAt(img, at.x - dir.y * 3, at.y + dir.x * 3)
      const b = sampleAt(img, at.x + dir.y * 3, at.y - dir.x * 3)
      const even = dist(a, b) <= o.ground && dist(a, ground) <= 2 * o.ground
      const paint: Rgb = even ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] : ground
      for (let y = Math.max(0, Math.floor(at.y - r)); y <= Math.min(h - 1, Math.floor(at.y + r)); y++)
        for (let x = Math.max(0, Math.floor(at.x - r)); x <= Math.min(w - 1, Math.floor(at.x + r)); x++) {
          if (spared[y * w + x] || solid[y * w + x] || share(x, y) === null) continue
          if ([share(x - 1, y), share(x + 1, y), share(x, y - 1), share(x, y + 1)].includes(null)) continue
          for (let k = 0; k < 3; k++) data[(y * w + x) * 4 + k] = paint[k]
        }
    }
  }
  return { width: w, height: h, data }
}

// --- the whole step --------------------------------------------------------------------------

const hexOf = (c: Rgb): string => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`

interface DashedLine {
  sub: SubPath
  of: Stroke
  dashes: Dashes
}

/** Periods this close (relative), and shares of dash, are one pattern. */
const SAME_PERIOD = 0.03
const SAME_SHARE = 0.05

/**
 * Dashed lines as strokes with a dash pattern, the lines of one ink and one pattern as one path. A
 * dash is a few pixels long: outlined, a grid of them is thousands of nodes.
 */
function dashedItems(lines: readonly DashedLine[], first: number): PathItem[] {
  const left = [...lines].sort((a, b) => b.of.length - a.of.length)
  const items: PathItem[] = []
  while (left.length > 0) {
    const head = left[0]
    const alike = left.filter(
      ({ of, dashes }) =>
        dist(of.ink, head.of.ink) === 0 &&
        Math.abs(of.width - head.of.width) <= SAME_MASS * head.of.width &&
        Math.abs(dashes.period - head.dashes.period) <= SAME_PERIOD * head.dashes.period &&
        Math.abs(dashes.share - head.dashes.share) <= SAME_SHARE,
    )
    for (const l of alike) left.splice(left.indexOf(l), 1)
    const total = alike.reduce((s, l) => s + l.of.length, 0)
    const mean = (f: (l: DashedLine) => number): number => alike.reduce((s, l) => s + f(l) * l.of.length, 0) / total
    const share = mean((l) => l.dashes.share)
    // Lines of one pattern share its period; each keeps its own start.
    const period = mean((l) => l.dashes.period)
    items.push({
      kind: 'path',
      id: `line-${first + items.length}`,
      fill: 'none',
      fillRule: 'nonzero',
      subPaths: alike.flatMap(({ sub, dashes }) => {
        const start = dashes.start + ((dashes.share - share) * dashes.period) / 2
        return dashedPath(sub, { ...dashes, period, share, start: ((start % period) + period) % period })
      }),
      stroke: {
        color: hexOf(head.of.ink),
        // The ink was measured with the gaps in it.
        width: mean((l) => l.of.width) / share,
        cap: 'butt',
        join: 'miter',
        dash: [share * period, (1 - share) * period],
      },
      visible: true,
    })
  }
  return items
}

/** How near a line a remove marker has to be to mean the line (px). */
const REMOVE_REACH = 2

const nearest = (c: Rgb, palette: readonly PaletteColor[]): Rgb => {
  let best: Rgb = c
  let d = Infinity
  for (const p of palette) {
    const q: Rgb = [p.r, p.g, p.b]
    if (dist(c, q) < d) {
      d = dist(c, q)
      best = q
    }
  }
  return best
}

export interface ThinInk {
  /** The picture without the lines, for everything after the segmentation. */
  base: Raster
  /** The lines, one filled path per colour, to paint over the regions. */
  items: PathItem[]
  /** The `remove` points that lay on a line: it is gone, and the region under it is not meant. */
  removed: Vec[]
}

export interface ThinInkRequest {
  /** The palette the user locked: lines take its colours too. */
  locked?: readonly PaletteColor[]
  /** Points (px) whose line is taken out and not drawn. */
  remove?: readonly Vec[]
  /** The labels as they get traced, when a later step still changes them. */
  traced?: () => Int32Array
}

/**
 * The thin lines `labels` lost, as ribbons, and the picture without them. Null when it lost
 * none, which is nearly all art. `minArea` is the Despeckle floor: lines of one ink that cover less
 * together are dropped like any other speck.
 */
export function peelThinInk(
  img: Raster,
  labels: Int32Array,
  palette: readonly PaletteColor[],
  minArea: number,
  { locked, remove = [], traced = () => labels }: ThinInkRequest = {},
  o: ThinInkOptions = DEFAULT_THIN_INK,
): ThinInk | null {
  const all = findStrokes(img, ridgeMap(img, o), labels, palette, o)
  if (all.length === 0) return null
  settleInks(all, o)
  setLost(all, traced(), palette, img)
  // By ink: the lines of one drawing are drawn alike.
  const missed = all.filter((s) => s.lost >= LOST_MIN && s.run >= LOST_RUN)
  const isDrawn = (s: Stroke): boolean =>
    (s.lost >= LOST_MIN || s.run >= HOLE) && missed.some((m) => dist(m.ink, s.ink) === 0)
  if (missed.length === 0) return null
  for (const s of all) extendEnds(img, s, o)
  const kept = all.filter((s) => !isDrawn(s))
  let strokes = all.filter(
    (s) =>
      isDrawn(s) &&
      s.width >= WIDTHS[0] &&
      s.width <= WIDTHS[1] &&
      s.reach >= o.minReach &&
      s.area >= minArea &&
      !isSeam(s, palette),
  )
  if (locked) {
    for (const s of strokes) s.ink = nearest(s.ink, locked)
    // The user's palette has no colour for this line but the one it lies on.
    strokes = strokes.filter((s) => dist(s.ink, nearest(s.ground, locked)) > 0)
  }
  const corners = joinEnds(strokes, [...strokes, ...kept])
  for (const s of strokes) s.sub = pathOf(s.shape) ?? s.sub
  if (strokes.length === 0) return null
  const byInk = new Map<string, SubPath[]>()
  const dashed: DashedLine[] = []
  const solid: { sub: SubPath; of: Stroke }[] = []
  const removed: Vec[] = []
  for (const { sub, of } of joinPaths(strokes, corners)) {
    const hits = remove.filter((m) =>
      samplePath(sub, 0.5).some(({ at }) => Math.hypot(at.x - m.x, at.y - m.y) <= Math.max(REMOVE_REACH, of.width)),
    )
    if (hits.length > 0) {
      removed.push(...hits)
      continue
    }
    const dashes = of.dashed ? readDashes(img, sub, of.ground, of.peak) : null
    if (dashes) dashed.push({ sub, of, dashes })
    else solid.push({ sub, of })
  }
  // A line too short to show its pattern, or one that begins it anew on the way, has that of the others.
  const patterns = [...dashed].sort((a, b) => b.of.length - a.of.length)
  const alike = (of: Stroke): DashedLine | undefined =>
    patterns.find(
      (d) => Math.abs(d.of.width - of.width) <= SAME_MASS * of.width && dist(d.of.ground, of.ground) <= o.ground,
    ) ?? patterns.find((d) => Math.abs(d.of.width - of.width) <= SAME_MASS * of.width)
  const runs = (l: { sub: SubPath; of: Stroke }): DashedLine[] | null => {
    const like = alike(l.of)
    const found = like && readRuns(img, l.sub, l.of.ground, l.of.peak, like.dashes.period)
    return found ? found.map((r) => ({ ...r, of: l.of })) : null
  }
  const lines = dashed.flatMap((d) => runs(d) ?? [d])
  for (const l of solid) {
    const found = runs(l)
    if (found) lines.push(...found)
    else byInk.set(hexOf(l.of.ink), [...(byInk.get(hexOf(l.of.ink)) ?? []), ...ribbon(l.sub, l.of.width)])
  }
  const items = [...byInk].map(
    ([fill, subPaths], i): PathItem => ({
      kind: 'path',
      id: `line-${i}`,
      fill,
      fillRule: 'nonzero',
      subPaths,
      visible: true,
    }),
  )
  items.push(...dashedItems(lines, items.length))
  return { base: paintOut(img, strokes, kept, o), items, removed }
}
