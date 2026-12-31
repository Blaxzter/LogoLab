// Colour line art: several inks on one paper, traced as strokes in their own colours.
//
// The centreline engine reads ONE ink mask (skeleton, distance transform, coverage
// profile — all of them ink-vs-paper questions). So colour does not get a second
// engine: every ink is folded into one coverage raster — how much of each pixel is
// SOME ink rather than the paper — the union is traced as one line drawing, and each
// stroke is then painted in the ink it runs through.
//
// Tracing the union rather than one mask per ink is what keeps a crossing whole: a red
// line over a blue one cuts the blue mask in two, but in the union it is one crossing
// the junction pairing already knows how to thread (assemble.ts pairs arms by rank),
// so both lines come back continuous. A line that changes colour along its length
// is cut where it does (`paintStrokes`).
//
// The paper is the palette colour holding the border (the colour path's own
// background rule). Art on transparency has no paper colour: coverage is the alpha,
// and the composite the planar passes read is laid on white, or black when the inks
// are light, so a white line on transparency still has a ramp to read.

import type { PathItem, PathNode, SubPath } from '../../path/types'
import type { PaletteColor } from '../types'

export interface ColourInkCut {
  /** Opaque greyscale RGBA: black = all ink, white = paper. What `monoLabels` cuts at 128. */
  coverage: { data: Uint8ClampedArray; width: number; height: number }
  /** Palette label of the ink each pixel is closest to (every pixel; paper pixels too). */
  inkOf: Int32Array
  /** Palette labels that are inks (everything but the paper). */
  inks: number[]
  /** The paper's palette label, or -1 on transparency. */
  paperLabel: number
  /** The paper's colour — real when `paperLabel` ≥ 0, the composite's otherwise. */
  paper: { r: number; g: number; b: number }
  /** The source composited over `paper`: opaque RGBA for the planar fill passes. */
  image: { data: Uint8ClampedArray; width: number; height: number }
}

const dist2 = (r: number, g: number, b: number, c: { r: number; g: number; b: number }): number =>
  (r - c.r) ** 2 + (g - c.g) ** 2 + (b - c.b) ** 2

/**
 * Fold the inks of a palette segmentation into one coverage raster.
 * `labels` / `palette` come from `segmentFlatPalette` (label -1 = transparent);
 * `paperLabel` from the border-background rule (-1 = the paper is transparency).
 */
export function colourInkCut(
  img: { data: Uint8ClampedArray; width: number; height: number },
  labels: Int32Array,
  palette: PaletteColor[],
  paperLabel: number,
): ColourInkCut {
  const { width, height, data } = img
  const n = width * height
  const inks: number[] = []
  for (let l = 0; l < palette.length; l++) if (l !== paperLabel) inks.push(l)

  // On transparency the composite goes on white unless the inks are light.
  let paper: { r: number; g: number; b: number }
  if (paperLabel >= 0) {
    const c = palette[paperLabel]
    paper = { r: c.r, g: c.g, b: c.b }
  } else {
    let lum = 0
    for (const l of inks) lum += 0.299 * palette[l].r + 0.587 * palette[l].g + 0.114 * palette[l].b
    const light = inks.length > 0 && lum / inks.length > 160
    paper = light ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 }
  }

  const out = new Uint8ClampedArray(n * 4)
  const cov = new Uint8ClampedArray(n * 4)
  const inkOf = new Int32Array(n).fill(inks.length > 0 ? inks[0] : -1)
  // Per ink: the ink-minus-paper direction and its squared length, for the projection.
  const dir = inks.map((l) => {
    const c = palette[l]
    const d = { r: c.r - paper.r, g: c.g - paper.g, b: c.b - paper.b }
    return { l, d, len2: d.r * d.r + d.g * d.g + d.b * d.b }
  })

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = data[p + 3] / 255
    const r = data[p] * a + paper.r * (1 - a)
    const g = data[p + 1] * a + paper.g * (1 - a)
    const b = data[p + 2] * a + paper.b * (1 - a)
    out[p] = r
    out[p + 1] = g
    out[p + 2] = b
    out[p + 3] = 255

    // Which ink: the pixel's own label when it is one, otherwise the ink whose
    // paper→ink line passes closest to the pixel (an anti-aliased edge pixel sits on it).
    let k = -1
    const own = labels[i]
    if (own >= 0 && own !== paperLabel) k = inks.indexOf(own)
    if (k < 0) {
      let best = Infinity
      for (let j = 0; j < dir.length; j++) {
        const { d, len2 } = dir[j]
        if (len2 < 1) continue
        const t = Math.max(0, Math.min(1, ((r - paper.r) * d.r + (g - paper.g) * d.g + (b - paper.b) * d.b) / len2))
        const res = (r - paper.r - t * d.r) ** 2 + (g - paper.g - t * d.g) ** 2 + (b - paper.b - t * d.b) ** 2
        if (res < best) {
          best = res
          k = j
        }
      }
    }

    // How much of the pixel is ink: on transparency the alpha says so directly; on a
    // paper colour it is the distance from the paper relative to that ink's — linear
    // across an ink/paper anti-aliasing ramp, and ≥ 1 where two inks meet (a mix of
    // two inks is far from the paper), so touching colours do not open a seam.
    let alpha = 0
    if (k >= 0) {
      inkOf[i] = dir[k].l
      if (paperLabel < 0) alpha = a
      else if (dir[k].len2 >= 1) alpha = Math.min(1, Math.sqrt(dist2(r, g, b, paper) / dir[k].len2))
    }
    const v = Math.round(255 * (1 - alpha))
    cov[p] = cov[p + 1] = cov[p + 2] = v
    cov[p + 3] = 255
  }

  return {
    coverage: { data: cov, width, height },
    inkOf,
    inks,
    paperLabel,
    paper,
    image: { data: out, width, height },
  }
}

/** The segment's ink vote: `inkOf` under points about a pixel apart along the Bézier. */
function segmentVotes(
  a: PathNode,
  b: PathNode,
  vote: (x: number, y: number, votes: Map<number, number>) => void,
): { votes: Map<number, number>; len: number } {
  const c1 = a.hOut ?? a
  const c2 = b.hIn ?? b
  const len =
    Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y)
  const steps = Math.max(1, Math.min(256, Math.ceil(len)))
  const votes = new Map<number, number>()
  for (let k = 0; k <= steps; k++) {
    const t = k / steps
    const u = 1 - t
    vote(
      u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
      u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
      votes,
    )
  }
  return { votes, len }
}

const winner = (votes: Map<number, number>): { label: number; n: number } => {
  let label = -1
  let n = 0
  for (const [l, v] of votes)
    if (v > n) {
      n = v
      label = l
    }
  return { label, n }
}

/**
 * Paint each stroke in the ink its centreline runs through, and cut it where the ink
 * changes. The junction pairing (assemble.ts) threads a line through a junction by
 * geometry alone, so a dark string tied to a pink kite's corner comes back as one path
 * round the kite and down the string. Every segment votes for the `inkOf` label under
 * it; runs of one ink become separate strokes, split at the node between them. A run
 * shorter than the stroke is wide is a junction's overlap rather than a line of its own
 * and joins its neighbour. Where the ink changes with no node at it, one is put there first
 * (`cutAtInkChange`).
 *
 * Only pixels the cut called ink vote (`isInk`), so a stroke's overhang past a butt end
 * does not dilute it, and only those no other stroke covers.
 *
 * The strokes come back STACKED as the source is (`stackByInk`): the engine emits them in
 * assembly order, which put a purple bar over the green stem that ends in it.
 */
export function paintStrokes(
  items: PathItem[],
  inkOf: Int32Array,
  isInk: (i: number) => boolean,
  width: number,
  height: number,
  hexOf: (label: number) => string,
  fallback: number,
): PathItem[] {
  // Which stroke alone covers each pixel (its index + 1), or that several do. Where two overlap the
  // source shows the one on top, which says nothing about the other: an umbrella's tip lies half
  // under the canopy and came back in the canopy's red.
  const SHARED = -1
  const alone = new Int32Array(width * height)
  items.forEach((it, j) => {
    if (it.stroke)
      stampStroke(it, width, height, (i) => {
        if (alone[i] !== j + 1) alone[i] = alone[i] === 0 ? j + 1 : SHARED
      })
  })
  let item = 0
  const pixelAt = (px: number, py: number): number => {
    const x = Math.floor(px)
    const y = Math.floor(py)
    if (x < 0 || y < 0 || x >= width || y >= height) return -1
    const i = y * width + x
    return isInk(i) ? i : -1
  }
  const inkAt = (px: number, py: number): number => {
    const i = pixelAt(px, py)
    return i >= 0 && alone[i] === item + 1 ? inkOf[i] : -1
  }
  // Shared pixels decide only for a stroke that has no other.
  const vote = (px: number, py: number, votes: Map<number, number>) => {
    const i = pixelAt(px, py)
    if (i >= 0) votes.set(inkOf[i], (votes.get(inkOf[i]) ?? 0) + (alone[i] === item + 1 ? 1 : 1e-4))
  }
  const out: PathItem[] = []
  const inkOfItem: number[] = []
  for (const [j, it] of items.entries()) {
    item = j
    if (!it.stroke) {
      out.push(it)
      inkOfItem.push(-1)
      continue
    }
    const pieces: { sp: SubPath; label: number }[] = []
    for (const sp of it.subPaths)
      for (const run of inkRuns(cutAtInkChange(sp, it.stroke.width, inkAt), it.stroke.width, vote)) pieces.push(run)
    const total = new Map<number, number>()
    for (const p of pieces) total.set(p.label, (total.get(p.label) ?? 0) + 1)
    if (total.size <= 1) {
      const l = pieces[0]?.label ?? -1
      out.push({ ...it, stroke: { ...it.stroke, color: hexOf(l >= 0 ? l : fallback) } })
      inkOfItem.push(l >= 0 ? l : fallback)
      continue
    }
    pieces.forEach((p, k) => {
      out.push({
        ...it,
        id: `${it.id}-${k}`,
        subPaths: [p.sp],
        stroke: { ...it.stroke!, color: hexOf(p.label >= 0 ? p.label : fallback) },
      })
      inkOfItem.push(p.label >= 0 ? p.label : fallback)
    })
  }
  return stackByInk(out, inkOfItem, inkOf, isInk, width, height)
}

/**
 * Stack the strokes the way the source does. Wherever strokes of two inks cover the same
 * pixels, the source shows which one is on top; every such pixel is a vote for that ink
 * over the other, and the inks are layered by the votes (a topological order of "A is
 * over B" wherever A won more of their shared pixels than B; a cycle — two inks woven
 * over and under each other — is broken at the weakest vote). Strokes keep their order
 * within an ink; everything that is not a stroke keeps its place around them.
 *
 * Per INK, not per stroke: art stacks its colours as layers far more often than it
 * weaves them, and a per-stroke order would have to be read off overlaps too small to
 * vote. A woven pair keeps whichever ink is on top more often.
 */
function stackByInk(
  items: PathItem[],
  inkOfItem: number[],
  inkOf: Int32Array,
  isInk: (i: number) => boolean,
  width: number,
  height: number,
): PathItem[] {
  const inks = [...new Set(inkOfItem.filter((l) => l >= 0))]
  if (inks.length < 2 || inks.length > 32) return items
  const bit = new Map(inks.map((l, k) => [l, k]))
  // Which inks' strokes cover each pixel: a disc of the stroke's half-width stamped along
  // its centreline, samples about a quarter width apart.
  const cover = new Uint32Array(width * height)
  items.forEach((it, j) => {
    const l = inkOfItem[j]
    if (l < 0 || !it.stroke) return
    const b = 1 << bit.get(l)!
    stampStroke(it, width, height, (i) => (cover[i] |= b))
  })
  // over[a][b]: shared pixels where the source shows ink a.
  const K = inks.length
  const over = Array.from({ length: K }, () => new Float64Array(K))
  for (let i = 0; i < cover.length; i++) {
    const m = cover[i]
    if ((m & (m - 1)) === 0 || !isInk(i)) continue // one ink or none here
    const top = bit.get(inkOf[i])
    if (top === undefined || !(m & (1 << top))) continue
    for (let k = 0; k < K; k++) if (k !== top && m & (1 << k)) over[top][k]++
  }
  // Bottom to top: repeatedly take the ink that the fewest remaining inks lose to — the
  // one with the least vote weight for being ABOVE anything left (ties: first seen).
  const left = new Set(inks.map((_, k) => k))
  const order: number[] = []
  while (left.size > 0) {
    let pick = -1
    let pickCost = Infinity
    for (const a of left) {
      let cost = 0
      for (const b of left) if (b !== a && over[a][b] > over[b][a]) cost += over[a][b] - over[b][a]
      if (cost < pickCost) {
        pickCost = cost
        pick = a
      }
    }
    order.push(pick)
    left.delete(pick)
  }
  const layer = new Map(order.map((k, z) => [inks[k], z]))
  // Only the strokes move: they are re-dealt, bottom layer first, into the slots strokes
  // held, so the paper stays under them and the fills over them.
  const strokeIdx = items.map((_, j) => j).filter((j) => inkOfItem[j] >= 0)
  const sorted = [...strokeIdx].sort((a, b) => layer.get(inkOfItem[a])! - layer.get(inkOfItem[b])! || a - b)
  const out = items.slice()
  strokeIdx.forEach((slot, k) => (out[slot] = items[sorted[k]]))
  return out
}

/** Every pixel a stroke covers, some more than once: discs of its half-width along the centreline,
 *  a quarter width apart. */
function stampStroke(it: PathItem, width: number, height: number, visit: (i: number) => void): void {
  const r = it.stroke!.width / 2
  const r2 = r * r
  for (const sp of it.subPaths)
    forSamples(sp, Math.max(0.5, r / 2), (cx, cy) => {
      const x0 = Math.max(0, Math.floor(cx - r))
      const x1 = Math.min(width - 1, Math.ceil(cx + r))
      const y0 = Math.max(0, Math.floor(cy - r))
      const y1 = Math.min(height - 1, Math.ceil(cy + r))
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r2) visit(y * width + x)
    })
}

/** Points about `step` apart along a sub-path's Béziers. */
function forSamples(sp: SubPath, step: number, visit: (x: number, y: number) => void): void {
  const { nodes, closed } = sp
  if (nodes.length === 1) visit(nodes[0].x, nodes[0].y)
  const segs = closed ? nodes.length : nodes.length - 1
  for (let s = 0; s < segs; s++) {
    const a = nodes[s]
    const b = nodes[(s + 1) % nodes.length]
    const c1 = a.hOut ?? a
    const c2 = b.hIn ?? b
    const len =
      Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y)
    const steps = Math.max(1, Math.min(4096, Math.ceil(len / step)))
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      const u = 1 - t
      visit(
        u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
        u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y,
      )
    }
  }
}

/** The change has to hold for this many stroke widths on both sides: a line crossing over covers
 *  one, or a few at a shallow angle. */
const CHANGE_W = 1.5

/**
 * The sub-path with a node wherever its ink changes for good along a segment. The curve does not
 * move. A segment is cut at the place that leaves the fewest samples of another ink on either side.
 */
function cutAtInkChange(sp: SubPath, strokeWidth: number, inkAt: (x: number, y: number) => number): SubPath {
  const nodes = sp.nodes.map((n) => ({ ...n }))
  const need = Math.max(2, CHANGE_W * strokeWidth)
  for (let s = 0; s < (sp.closed ? nodes.length : nodes.length - 1); s++) {
    const a = nodes[s]
    const b = nodes[(s + 1) % nodes.length]
    const c1 = a.hOut ?? a
    const c2 = b.hIn ?? b
    const len =
      Math.hypot(c1.x - a.x, c1.y - a.y) + Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(b.x - c2.x, b.y - c2.y)
    if (len < 2 * need) continue
    const steps = Math.min(512, Math.ceil(len))
    const seen: number[] = []
    for (let k = 0; k <= steps; k++) {
      const t = k / steps
      const u = 1 - t
      const [b0, b1, b2, b3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
      seen.push(inkAt(b0 * a.x + b1 * c1.x + b2 * c2.x + b3 * b.x, b0 * a.y + b1 * c1.y + b2 * c2.y + b3 * b.y))
    }
    const all = new Map<number, number>()
    for (const l of seen) if (l >= 0) all.set(l, (all.get(l) ?? 0) + 1)
    if (all.size < 2) continue
    // Samples each side's own ink wins, for a cut after every sample.
    const wins = (order: number[]): number[] => {
      const count = new Map<number, number>()
      let most = 0
      return order.map((l) => {
        if (l >= 0) {
          const n = (count.get(l) ?? 0) + 1
          count.set(l, n)
          if (n > most) most = n
        }
        return most
      })
    }
    const head = wins(seen)
    const tail = wins([...seen].reverse()).reverse()
    const least = Math.ceil((need / len) * steps)
    let at = -1
    let most = winner(all).n + least
    for (let k = least; k + least < seen.length; k++)
      if (head[k] + tail[k + 1] > most) {
        most = head[k] + tail[k + 1]
        at = k
      }
    if (at < 0) continue
    const t = (at + 0.5) / steps
    const mix = (p: { x: number; y: number }, q: { x: number; y: number }) => ({
      x: p.x + (q.x - p.x) * t,
      y: p.y + (q.y - p.y) * t,
    })
    const line = !a.hOut && !b.hIn
    const [q1, m, q2] = [mix(a, c1), mix(c1, c2), mix(c2, b)]
    const [h1, h2] = [mix(q1, m), mix(m, q2)]
    if (line) nodes.splice(s + 1, 0, { ...mix(a, b), hIn: null, hOut: null, kind: 'smooth' })
    else {
      a.hOut = q1
      b.hIn = q2
      nodes.splice(s + 1, 0, { ...mix(h1, h2), hIn: h1, hOut: h2, kind: 'smooth' })
    }
    s-- // both halves are read again
  }
  return { nodes, closed: sp.closed }
}

/** A sub-path cut into runs of one ink at the nodes where the ink changes. */
function inkRuns(
  sp: SubPath,
  strokeWidth: number,
  vote: (x: number, y: number, votes: Map<number, number>) => void,
): { sp: SubPath; label: number }[] {
  const { nodes, closed } = sp
  const segs = closed ? nodes.length : nodes.length - 1
  if (segs < 1) {
    const v = new Map<number, number>()
    if (nodes.length > 0) vote(nodes[0].x, nodes[0].y, v)
    return [{ sp, label: winner(v).label }]
  }
  // One label per segment; a segment that saw no ink takes its neighbour's.
  type Run = { from: number; to: number; votes: Map<number, number>; len: number; label: number }
  const runs: Run[] = []
  for (let s = 0; s < segs; s++) {
    const { votes, len } = segmentVotes(nodes[s], nodes[(s + 1) % nodes.length], vote)
    const { label } = winner(votes)
    const last = runs[runs.length - 1]
    if (last && (label === -1 || label === last.label)) {
      for (const [l, v] of votes) last.votes.set(l, (last.votes.get(l) ?? 0) + v)
      last.to = s + 1
      last.len += len
    } else runs.push({ from: s, to: s + 1, votes, len, label })
  }
  if (runs[0].label === -1 && runs.length > 1) {
    runs[1].from = runs[0].from
    runs[1].len += runs[0].len
    runs.shift()
  }
  // Short runs are a junction's overlap: fold each into the neighbour that shares
  // most of its votes, shortest first.
  for (;;) {
    let k = -1
    for (let j = 0; j < runs.length; j++)
      if (runs.length > 1 && runs[j].len < strokeWidth && (k < 0 || runs[j].len < runs[k].len)) k = j
    if (k < 0) break
    const prev = k > 0 ? runs[k - 1] : closed ? runs[runs.length - 1] : null
    const next = k < runs.length - 1 ? runs[k + 1] : closed ? runs[0] : null
    const into =
      prev && next
        ? (runs[k].votes.get(prev.label) ?? 0) >= (runs[k].votes.get(next.label) ?? 0)
          ? prev
          : next
        : (prev ?? next)!
    // Across a closed path's seam the neighbour is at the other end of the list: carry the
    // indices past `segs` (or below 0) — `at()` wraps them — instead of inverting the run.
    if (into === prev) into.to = runs[k].to + (k === 0 ? segs : 0)
    else into.from = runs[k].from - (k === runs.length - 1 ? segs : 0)
    into.len += runs[k].len
    for (const [l, v] of runs[k].votes) into.votes.set(l, (into.votes.get(l) ?? 0) + v)
    runs.splice(k, 1)
  }
  // Adjacent runs that now agree merge back (also across a closed path's seam).
  for (let j = runs.length - 1; j > 0; j--)
    if (runs[j].label === runs[j - 1].label) {
      runs[j - 1].to = runs[j].to
      runs[j - 1].len += runs[j].len
      runs.splice(j, 1)
    }
  if (runs.length === 1) return [{ sp, label: runs[0].label }]
  if (closed && runs[0].label === runs[runs.length - 1].label) {
    const tail = runs.pop()!
    runs[0].from = tail.from - segs
  }
  // Each run is an open path over its nodes; a closed path's indices wrap.
  const at = (i: number) => nodes[((i % nodes.length) + nodes.length) % nodes.length]
  const cut = runs.map((r) => {
    const ns: PathNode[] = []
    for (let i = r.from; i <= r.to; i++) {
      const n = at(i)
      ns.push({
        ...n,
        hIn: i === r.from ? null : n.hIn,
        hOut: i === r.to ? null : n.hOut,
        kind: i === r.from || i === r.to ? 'corner' : n.kind,
      })
    }
    return { sp: { nodes: ns, closed: false }, label: r.label }
  })
  cut.forEach((_, k) => closeLoop(cut, k, strokeWidth))
  return cut
}

const moveNode = (n: PathNode, to: { x: number; y: number }): PathNode => {
  const by = (h: { x: number; y: number } | null) => h && { x: h.x + to.x - n.x, y: h.y + to.y - n.y }
  return { ...n, ...to, hIn: by(n.hIn), hOut: by(n.hOut) }
}

function reverse(sp: SubPath): void {
  sp.nodes = sp.nodes.map((n) => ({ ...n, hIn: n.hOut, hOut: n.hIn })).reverse()
}

/** Start an open path at `c`: what its first segment does before it comes past there is left out. */
function startAt(sp: SubPath, c: { x: number; y: number }): void {
  const [a, b] = sp.nodes
  if (!b) return
  if (!a.hOut && !b.hIn) {
    sp.nodes[0] = moveNode(a, c)
    return
  }
  const [c1, c2] = [a.hOut ?? a, b.hIn ?? b]
  const mix = (p: { x: number; y: number }, q: { x: number; y: number }, t: number) => ({
    x: p.x + (q.x - p.x) * t,
    y: p.y + (q.y - p.y) * t,
  })
  let near = Infinity
  let start = a
  let end = b
  for (let k = 0; k <= 32; k++) {
    const t = k / 64
    const [q1, m, q2] = [mix(a, c1, t), mix(c1, c2, t), mix(c2, b, t)]
    const [h1, h2] = [mix(q1, m, t), mix(m, q2, t)]
    const p = mix(h1, h2, t)
    const d = Math.hypot(p.x - c.x, p.y - c.y)
    if (d >= near) continue
    near = d
    start = { ...a, ...p, hOut: h2 }
    end = { ...b, hIn: q2 }
  }
  sp.nodes[0] = moveNode(start, c)
  sp.nodes[1] = end
}

/** A run whose two ends are this many widths apart at most is a loop the other ink is tied to. */
const LOOP_GAP_W = 1.25
/** Sine of the angle its two sides have at least there. */
const LOOP_CORNER = 0.35

/**
 * Close a run that comes back to where it began: a kite whose string leaves from its corner is one
 * path in the union, open at the knot. The corner is where its two sides meet, and the run beside
 * it starts there.
 */
function closeLoop(runs: { sp: SubPath }[], k: number, strokeWidth: number): void {
  const { nodes } = runs[k].sp
  if (nodes.length < 4) return
  const reach = LOOP_GAP_W * strokeWidth
  const [f, l] = [nodes[0], nodes[nodes.length - 1]]
  if (Math.hypot(l.x - f.x, l.y - f.y) > reach) return
  const from = (n: PathNode, q: { x: number; y: number }) => {
    const d = Math.hypot(n.x - q.x, n.y - q.y) || 1
    return { x: (n.x - q.x) / d, y: (n.y - q.y) / d }
  }
  const u = from(f, f.hOut ?? nodes[1])
  const v = from(l, l.hIn ?? nodes[nodes.length - 2])
  const cross = u.x * v.y - u.y * v.x
  // Sides that run into each other head on have no corner between them: two arcs of rings that cross.
  if (Math.abs(cross) < LOOP_CORNER) return
  const t = ((l.x - f.x) * v.y - (l.y - f.y) * v.x) / cross
  const c = { x: f.x + t * u.x, y: f.y + t * u.y }
  if (Math.max(Math.hypot(c.x - f.x, c.y - f.y), Math.hypot(c.x - l.x, c.y - l.y)) > reach) return
  runs[k].sp = {
    nodes: [{ ...moveNode(f, c), hIn: moveNode(l, c).hIn, kind: 'corner' }, ...nodes.slice(1, -1)],
    closed: true,
  }
  const [prev, next] = [runs[k - 1]?.sp, runs[k + 1]?.sp]
  if (next && !next.closed) startAt(next, c)
  if (prev && !prev.closed) {
    reverse(prev)
    startAt(prev, c)
    reverse(prev)
  }
}
