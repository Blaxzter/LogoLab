// The sub-pixel centreline and the stroke width, read from the anti-aliasing.
//
// A skeleton pixel says where the stroke's centre is to within a pixel. The raster says
// more: across the stroke, the ink COVERAGE rises from 0 to 1 and back, and the two
// iso-0.5 crossings of that profile are the stroke's edges to a fraction of a pixel —
// the same contour the outline tracer's sub-pixel pass places its edges on
// (planarSubpixel.ts), so a stroke traced as a centreline and the same stroke traced as
// an outline agree about where its edges are. The centre is the midpoint of the two
// crossings; the width is the coverage integral between them (plus a pixel of margin on
// each side), which is exact for a uniform stroke however its edges fall on the grid.
//
// A stroke too thin to reach 0.5 coverage anywhere (a hairline) has no crossings: its
// centre is then the coverage centroid and its width the integral over a small window —
// which is still the right width, e.g. 0.5 for a half-pixel line.

import type { Vec } from '../../path/types'
import type { SkelChain, SkeletonGraph } from './graph.ts'

/** Ink coverage per pixel, 0 (paper) … 1 (ink), from the mono cut's composited image. */
export interface CoverageField {
  width: number
  height: number
  cov: Float32Array
}

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b

/**
 * Build the coverage field. `image` is the source composited over the paper (mono.ts);
 * `labels`/`inkLabel` say which pixels the cut called ink. The ink and paper lumas are
 * read robustly from the two populations (5th / 95th percentiles), not from the label
 * means — the ink mean is dragged light by the anti-aliased pixels the cut includes.
 */
export function coverageField(
  image: { data: Uint8ClampedArray; width: number; height: number },
  labels: Int32Array,
  inkLabel: number,
): CoverageField {
  const { width, height, data } = image
  const n = width * height
  const L = new Float32Array(n)
  const inkH = new Uint32Array(256)
  const paperH = new Uint32Array(256)
  let nInk = 0
  let nPaper = 0
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const l = luma(data[p], data[p + 1], data[p + 2])
    L[i] = l
    const bin = Math.max(0, Math.min(255, Math.round(l)))
    if (labels[i] === inkLabel) {
      inkH[bin]++
      nInk++
    } else {
      paperH[bin]++
      nPaper++
    }
  }
  const percentile = (h: Uint32Array, total: number, q: number, fallback: number): number => {
    if (total === 0) return fallback
    const want = q * total
    let acc = 0
    for (let b = 0; b < 256; b++) {
      acc += h[b]
      if (acc >= want) return b
    }
    return 255
  }
  const paperL = percentile(paperH, nPaper, 0.5, 255)
  // Ink: the darkest 5% if the ink is darker than the paper, the lightest 5% otherwise.
  const inkDarker = percentile(inkH, nInk, 0.5, 0) < paperL
  const inkL = inkDarker ? percentile(inkH, nInk, 0.05, 0) : percentile(inkH, nInk, 0.95, 255)
  const span = paperL - inkL
  const cov = new Float32Array(n)
  if (Math.abs(span) < 1) return { width, height, cov }
  for (let i = 0; i < n; i++) {
    const c = (paperL - L[i]) / span
    cov[i] = c < 0 ? 0 : c > 1 ? 1 : c
  }
  return { width, height, cov }
}

/** Bilinear coverage at a point in pixel-corner coordinates (pixel (x,y)'s centre is x+0.5). */
export function covAt(f: CoverageField, x: number, y: number): number {
  const { width, height, cov } = f
  const fx = x - 0.5
  const fy = y - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const at = (px: number, py: number): number =>
    px < 0 || py < 0 || px >= width || py >= height ? 0 : cov[py * width + px]
  const a = at(x0, y0)
  const b = at(x0 + 1, y0)
  const c = at(x0, y0 + 1)
  const d = at(x0 + 1, y0 + 1)
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty
}

/** A chain as a sub-pixel polyline with a width at every point. */
export interface Centreline {
  pts: Vec[]
  /** Stroke width (px) read at each point; NaN where the profile was unreadable. */
  w: Float32Array
  /** Distance transform at each skeleton pixel (px) — the inscribed radius there. */
  dtAt: Float32Array
  a: number
  b: number
  closed: boolean
  /** The chain this came from. */
  chain: SkelChain
}

const PROFILE_STEP = 0.25

/**
 * Read one profile across the stroke at `p` along unit normal `n`: the iso-0.5 edges,
 * the centre offset and the width. `rGuess` bounds the search (px).
 */
export function readProfile(
  f: CoverageField,
  p: Vec,
  n: Vec,
  rGuess: number,
  plus = 2.5,
): { offset: number; width: number; crossed: boolean; lopsided: boolean } {
  // The search reach: one half-width and a little. Measured wider (2.5 r + 3, to let
  // a point thinning drifted off-centre find its far edge) it made every case WORSE —
  // bell 0.48 → 0.88 px, star 0.88 → 1.57 — because at a concave corner or a crossing
  // the walk then runs far along the other arm before it finds paper, and reads a
  // centre and a width that belong to nothing. Capped at r + 2.5 the profile is
  // bounded by the stroke it is on.
  const R = Math.max(2, rGuess + plus)
  const sample = (s: number): number => covAt(f, p.x + s * n.x, p.y + s * n.y)
  const c0 = sample(0)
  let sPlus = NaN
  let sMinus = NaN
  if (c0 >= 0.5) {
    // Walk out on each side to the first 0.5 crossing.
    for (const dir of [1, -1]) {
      let prev = c0
      let s = 0
      let hit = NaN
      while (s < R) {
        const s2 = s + PROFILE_STEP
        const c = sample(dir * s2)
        if (c < 0.5) {
          hit = s + ((prev - 0.5) / (prev - c)) * PROFILE_STEP
          break
        }
        prev = c
        s = s2
      }
      if (dir > 0) sPlus = hit
      else sMinus = hit
    }
  }
  if (Number.isFinite(sPlus) && Number.isFinite(sMinus)) {
    // A profile far longer on one side than the other did not cross a stroke: it ran
    // along the ink of a concave corner or into a crossing arm. Thinning's drift at a
    // bend is a few px on a symmetric stroke; this is the other thing.
    const lopsided = Math.abs(sPlus - sMinus) > Math.min(sPlus, sMinus) + 2
    // Integrate over the edges plus a pixel of anti-aliasing on each side.
    const lo = -sMinus - 1
    const hi = sPlus + 1
    let sum = 0
    let mom = 0
    for (let s = lo; s <= hi; s += PROFILE_STEP) {
      const c = sample(s)
      sum += c
      mom += c * s
    }
    sum *= PROFILE_STEP
    mom *= PROFILE_STEP
    const offset = sum > 1e-6 ? mom / sum : (sPlus - sMinus) / 2
    return { offset, width: sum, crossed: true, lopsided }
  }
  // Hairline (or a point off the ink): centroid and integral over the search window.
  let sum = 0
  let mom = 0
  for (let s = -R; s <= R; s += PROFILE_STEP) {
    const c = sample(s)
    sum += c
    mom += c * s
  }
  sum *= PROFILE_STEP
  mom *= PROFILE_STEP
  return { offset: sum > 1e-6 ? mom / sum : 0, width: sum, crossed: false, lopsided: false }
}

/** Half-window of the tangent estimate, as a share of the local radius (at least 3 px). */
export const TANGENT_R = 0.15
/** σ, as a share of the largest local radius, that smooths the DISPLACEMENT along a chain. */
export const SETTLE_R = 0.08
/** Times the off-centre points are read again, each with the tangent the last read gave. */
const RIDGE_PASSES = 3
/** How far off the centre thinning is followed, as a share of the local radius. */
export const RIDGE_REACH = 0.35

/**
 * Half-width (px) up to which `readProfile`'s own 2.5 px slack is left to cover thinning's drift.
 * An icon's stroke at 512 px (21 px) is over it, and gains there too: 260 open icons @512, median
 * 0.358 ΔE with the step and 0.435 without. At every width it put la-score @2048 over `missed`.
 */
export const RIDGE_MIN_R = 12

/** Bilinear distance transform at a point (pixel centres at +0.5). */
export function dtBilinear(dt: Float32Array, w: number, h: number, p: Vec): number {
  const fx = p.x - 0.5
  const fy = p.y - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) return 0
  const tx = fx - x0
  const ty = fy - y0
  const i = y0 * w + x0
  return (dt[i] * (1 - tx) + dt[i + 1] * tx) * (1 - ty) + (dt[i + w] * (1 - tx) + dt[i + w + 1] * tx) * ty
}

/**
 * Offset along `n` from `p` to the ridge of the distance transform. Thinning leaves the ridge
 * on a tight bend by up to about a tenth of the half-width: 2 px at 512, 9 px at 2048, where the
 * profile's fixed 2.5 px of slack can no longer cross the far edge and falls back to a hairline's
 * centroid, which hardly moves the point. Widening the profile is the version that was
 * measured worse (see `readProfile`), so the POINT is brought back to the ridge and the profile is
 * read there, with one half-width of reach and a tenth more for a tilted normal.
 */
function climbRidge(dt: Float32Array, w: number, h: number, p: Vec, n: Vec, r: number): number {
  const reach = RIDGE_REACH * r
  let bestS = 0
  let best = dtBilinear(dt, w, h, p)
  for (const dir of [1, -1]) {
    let top = dtBilinear(dt, w, h, p)
    let at = 0
    for (let s = 0.5; s <= reach; s += 0.5) {
      const v = dtBilinear(dt, w, h, { x: p.x + dir * s * n.x, y: p.y + dir * s * n.y })
      if (v > top) {
        top = v
        at = s
      } else if (s - at > 2) break
    }
    if (top > best) {
      best = top
      bestS = dir * at
    }
  }
  return bestS
}

/**
 * The centre and the width read from the distance transform alone. Across a stroke the
 * distance to the paper rises at slope one from each edge, so the values the same step to the
 * left and to the right of a point differ by twice its offset from the centre, and add up
 * to the width. This is the read for a bend whose inner edge is a point (a corner arc no
 * wider than half the stroke): a chord across the stroke has to pass through that point
 * exactly, and one half a degree off runs along the next side instead. Null where the two
 * flanks are not that shape.
 */
function readFlanks(
  dt: Float32Array,
  w: number,
  h: number,
  p: Vec,
  n: Vec,
  r: number,
): { offset: number; width: number } | null {
  let left = 0
  let right = 0
  let spread = 0
  let u0 = 0
  let v0 = 0
  let m = 0
  for (let a = 0.35 * r; a <= 0.65 * r; a += Math.max(0.5, 0.05 * r)) {
    const u = dtBilinear(dt, w, h, { x: p.x + a * n.x, y: p.y + a * n.y }) + a
    const v = dtBilinear(dt, w, h, { x: p.x - a * n.x, y: p.y - a * n.y }) + a
    if (m === 0) {
      u0 = u
      v0 = v
    }
    spread = Math.max(spread, Math.abs(u - u0), Math.abs(v - v0))
    right += u
    left += v
    m++
  }
  if (m < 3 || spread > Math.max(1, 0.02 * r)) return null
  return { offset: (right - left) / (2 * m), width: (right + left) / m - 1 }
}

/**
 * The line the off-centre points settle on: the skeleton plus the displacement read at each
 * point, bridged across short unread stretches between two read ones and smoothed ALONG
 * the chain. The displacement is smoothed, never the position: smoothing a position
 * shrinks every curve.
 */
function settle(sm: Vec[], pts: Vec[], moved: Uint8Array, dt: Float32Array, pixels: number[], closed: boolean): Vec[] {
  const n = sm.length
  const d: Vec[] = pts.map((p, k) => ({ x: p.x - sm[k].x, y: p.y - sm[k].y }))
  for (let k = 0; k < n; k++) {
    if (moved[k] !== 2) continue
    let j = k
    while (j < n && moved[j] === 2) j++
    if (k > 0 && j < n && j - k <= 2 * dt[pixels[k]])
      for (let i = k; i < j; i++) {
        const t = (i - k + 1) / (j - k + 1)
        d[i] = { x: d[k - 1].x + (d[j].x - d[k - 1].x) * t, y: d[k - 1].y + (d[j].y - d[k - 1].y) * t }
      }
    k = j
  }
  let r = 0
  for (const px of pixels) r = Math.max(r, dt[px])
  const s = gaussSmooth(d, SETTLE_R * r, closed)
  return sm.map((p, k) => (moved[k] ? { x: p.x + s[k].x, y: p.y + s[k].y } : pts[k]))
}

/**
 * Turn a skeleton chain into a sub-pixel centreline. The tangent at each pixel is read
 * over a short window of the (box-smoothed) pixel centres; each point is then moved
 * along its normal to the profile centre, and the widths are median-filtered. Points
 * whose normal reaches into a junction (within `r` of a node) keep their skeleton
 * position and a NaN width — assemble.ts re-derives that stretch from the arm lines.
 *
 * A point whose profile does not cross the stroke, or crosses it lopsided, may be a point
 * thinning left off the centre: it is read again from the ridge of the distance transform
 * (`climbRidge`). The skeleton's tangent is wrong there too, so those points are read
 * `RIDGE_PASSES` more times along the line they make.
 *
 * `close` reads the chain right up to its nodes (assemble.ts asks for it where the ink refuses the
 * pairing the first reading gave). A tight arc that starts beside a node has no reading that
 * holds there otherwise: its chords run past the inner point, some points move, their neighbours
 * do not, and the arc is a staircase. Near a node the flanks may be another stroke's, so there
 * they count only where they add up to this stroke's own width.
 */
export function refineChain(
  g: SkeletonGraph,
  c: SkelChain,
  f: CoverageField,
  dt: Float32Array,
  nodeRadius: (nodeId: number) => number,
  close = false,
): Centreline {
  const w = g.width
  const n = c.pixels.length
  const raw: Vec[] = c.pixels.map((p) => ({ x: (p % w) + 0.5, y: ((p / w) | 0) + 0.5 }))
  // Two passes of 3-tap box smoothing for the tangent estimate only.
  const sm = boxSmooth(raw, 2, c.closed)
  const pts: Vec[] = new Array(n)
  const width = new Float32Array(n)
  const dtAt = Float32Array.from(c.pixels, (p) => dt[p])
  const nearA = c.a >= 0 ? nodeRadius(c.a) : 0
  const nearB = c.b >= 0 ? nodeRadius(c.b) : 0
  const A = c.a >= 0 ? g.nodes[c.a] : null
  const B = c.b >= 0 ? g.nodes[c.b] : null
  // Points read off the skeleton's own place: 1 re-centred, 2 not read yet.
  const moved = new Uint8Array(n)
  let retry = 0
  const nearNode = (k: number, extra: number): boolean =>
    (A !== null && Math.hypot(raw[k].x - A.x - 0.5, raw[k].y - A.y - 0.5) < nearA + extra) ||
    (B !== null && Math.hypot(raw[k].x - B.x - 0.5, raw[k].y - B.y - 0.5) < nearB + extra)
  const normalAt = (line: Vec[], k: number): Vec | null => {
    const h = Math.min(Math.max(3, Math.round(TANGENT_R * dt[c.pixels[k]])), c.closed ? n >> 1 : Math.min(k, n - 1 - k))
    const p = line[c.closed ? (k - h + n) % n : k - h]
    const q = line[c.closed ? (k + h) % n : k + h]
    const l = Math.hypot(q.x - p.x, q.y - p.y)
    return l < 1e-6 ? null : { x: -(q.y - p.y) / l, y: (q.x - p.x) / l }
  }
  // The stroke's own width, where it is read close to a node.
  let own = NaN
  const agree = (a: number, b: number, r: number): boolean => Math.abs(a - b) <= Math.max(1, 0.02 * r)
  const readOffCentre = (k: number, p: Vec, nrm: Vec, rGuess: number): { offset: number; width: number } | null => {
    const at = climbRidge(dt, w, g.height, p, nrm, rGuess)
    const q = { x: p.x + at * nrm.x, y: p.y + at * nrm.y }
    const r = Math.max(rGuess, dtBilinear(dt, w, g.height, q) - 0.5)
    const prof = readProfile(f, q, nrm, r, Math.max(2.5, 0.1 * r))
    let flanks = nearNode(k, 1 + r) && !close ? null : readFlanks(dt, w, g.height, q, nrm, r)
    if (flanks && nearNode(k, 1 + r) && !agree(flanks.width, own, r)) flanks = null
    // Two reads of one stroke agree on its width; where the chord is the longer one it ran past
    // the inner point of a bend.
    if (prof.crossed && !prof.lopsided && !(flanks && prof.width > flanks.width + Math.max(1, 0.02 * r)))
      return { offset: prof.offset + at, width: prof.width }
    return flanks ? { offset: flanks.offset + at, width: flanks.width } : null
  }
  for (let k = 0; k < n; k++) {
    const nrm = normalAt(sm, k)
    if (!nrm) {
      pts[k] = raw[k]
      width[k] = NaN
      continue
    }
    const rGuess = Math.max(0.5, dt[c.pixels[k]] - 0.5)
    if (nearNode(k, 1)) {
      pts[k] = sm[k]
      width[k] = NaN
      continue
    }
    const prof = readProfile(f, sm[k], nrm, rGuess)
    if (rGuess > RIDGE_MIN_R && (!prof.crossed || prof.lopsided)) {
      const again = readOffCentre(k, sm[k], nrm, rGuess)
      if (again && Math.abs(again.offset) <= rGuess + 1) {
        pts[k] = { x: sm[k].x + again.offset * nrm.x, y: sm[k].y + again.offset * nrm.y }
        width[k] = again.width
        moved[k] = 1
        retry++
        continue
      }
      moved[k] = 2
      retry++
    }
    if (prof.lopsided) {
      // Not a stroke's profile (a concave corner, a crossing): keep the skeleton point
      // and read no width here.
      pts[k] = sm[k]
      width[k] = NaN
      continue
    }
    // A centre more than a radius off the skeleton is a profile that ran into a
    // neighbouring stroke; keep the skeleton point rather than jump.
    const off = Math.abs(prof.offset) <= rGuess + 1 ? prof.offset : 0
    pts[k] = { x: sm[k].x + off * nrm.x, y: sm[k].y + off * nrm.y }
    width[k] = prof.width
  }
  if (retry > 0 && close) {
    // A chord can only read too wide, so where the whole chain lies near nodes the stroke's width
    // is among the narrow ones.
    const read = (all: boolean): number[] =>
      Array.from(width)
        .filter((v, k) => Number.isFinite(v) && moved[k] !== 2 && (all || !nearNode(k, 1 + dt[c.pixels[k]])))
        .sort((p, q) => p - q)
    const clean = read(false)
    const any = read(true)
    own = clean[clean.length >> 1] ?? any[any.length >> 2] ?? NaN
    for (let k = 0; k < n; k++) {
      const r = dt[c.pixels[k]]
      if (!moved[k] && width[k] > own && !agree(width[k], own, r) && nearNode(k, 1 + r)) moved[k] = 1
    }
  }
  if (retry > 0) {
    for (let pass = 0; pass < RIDGE_PASSES; pass++) {
      const line = settle(sm, pts, moved, dt, c.pixels, c.closed)
      for (let k = 0; k < n; k++) {
        if (!moved[k]) continue
        const nrm = normalAt(line, k)
        if (!nrm) continue
        const rGuess = Math.max(0.5, dtBilinear(dt, w, g.height, line[k]) - 0.5)
        const again = readOffCentre(k, line[k], nrm, rGuess)
        const limit = pass === 0 ? RIDGE_REACH * dt[c.pixels[k]] + 1 : 0.02 * dt[c.pixels[k]] + 0.5
        if (!again || Math.abs(again.offset) > limit) {
          pts[k] = line[k]
          continue
        }
        pts[k] = { x: line[k].x + again.offset * nrm.x, y: line[k].y + again.offset * nrm.y }
        width[k] = again.width
        moved[k] = 1
      }
    }
  }
  medianFilterInPlace(width, 5, c.closed)
  return { pts, w: width, dtAt, a: c.a, b: c.b, closed: c.closed, chain: c }
}

/** Box-smooth a polyline (3-tap, `passes` times), endpoints fixed unless closed. */
export function boxSmooth(pts: Vec[], passes: number, closed: boolean): Vec[] {
  let cur = pts.map((p) => ({ x: p.x, y: p.y }))
  const n = cur.length
  if (n < 3) return cur
  for (let pass = 0; pass < passes; pass++) {
    const next = cur.map((p) => ({ x: p.x, y: p.y }))
    const lo = closed ? 0 : 1
    const hi = closed ? n : n - 1
    for (let k = lo; k < hi; k++) {
      const a = cur[(k - 1 + n) % n]
      const b = cur[(k + 1) % n]
      next[k] = { x: (a.x + cur[k].x + b.x) / 3, y: (a.y + cur[k].y + b.y) / 3 }
    }
    cur = next
  }
  return cur
}

/** Median filter over the finite entries of `v` in a window of `win` (odd), in place. */
function medianFilterInPlace(v: Float32Array, win: number, closed: boolean): void {
  const n = v.length
  const src = Float32Array.from(v)
  const h = win >> 1
  const buf: number[] = []
  for (let k = 0; k < n; k++) {
    if (!Number.isFinite(src[k])) continue
    buf.length = 0
    for (let d = -h; d <= h; d++) {
      const j = closed ? (k + d + n) % n : k + d
      if (j < 0 || j >= n) continue
      if (Number.isFinite(src[j])) buf.push(src[j])
    }
    if (buf.length === 0) continue
    buf.sort((a, b) => a - b)
    v[k] = buf[buf.length >> 1]
  }
}

/** Gaussian smoothing of positions along the chain (σ in points), endpoints fixed unless closed. */
export function gaussSmooth(pts: Vec[], sigma: number, closed: boolean): Vec[] {
  const n = pts.length
  if (n < 3 || sigma <= 0.01) return pts.map((p) => ({ x: p.x, y: p.y }))
  const h = Math.max(1, Math.ceil(3 * sigma))
  const k: number[] = []
  for (let d = -h; d <= h; d++) k.push(Math.exp(-(d * d) / (2 * sigma * sigma)))
  const out: Vec[] = new Array(n)
  const lo = closed ? 0 : 1
  const hi = closed ? n : n - 1
  if (!closed) {
    out[0] = { x: pts[0].x, y: pts[0].y }
    out[n - 1] = { x: pts[n - 1].x, y: pts[n - 1].y }
  }
  for (let i = lo; i < hi; i++) {
    let sx = 0
    let sy = 0
    let sw = 0
    for (let d = -h; d <= h; d++) {
      let j = i + d
      if (closed) j = ((j % n) + n) % n
      else if (j < 0 || j >= n) continue
      const wgt = k[d + h]
      sx += pts[j].x * wgt
      sy += pts[j].y * wgt
      sw += wgt
    }
    out[i] = { x: sx / sw, y: sy / sw }
  }
  return out
}
