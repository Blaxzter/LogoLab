// A paint for a colour field no single SVG gradient holds (issue #65): a freeform blend, two
// ramps crossing, a glow on a ramp. SVG has no mesh gradient, so the field is written the way
// such art is authored: an opaque base gradient and, over it, translucent gradients of ONE
// colour each whose opacity runs along a line or a radius. Composited, the layers are a blend
// of several colours with weights that vary in several directions at once.
//
// Why this form and not a split into sub-regions that each take a ramp: two ramps meeting
// along a seam agree on it only by accident, so a split draws an edge the art does not have;
// layers are smooth everywhere. And with the overlay's colour constant, the layer's whole
// effect is LINEAR in its opacity profile — out = under + a(t)·(C − under) — so for a given
// line or centre the profile is a small box-constrained least-squares solve, and the colour
// given the profile is a closed form. That makes the fit a search over geometry alone:
//
//   1. For each candidate geometry (12 directions, a 7×7 lattice of centres reaching past the
//      region: a glow's centre is often outside the shape it lights) and each starting colour
//      (where the composite is most wrong, and the region's own extreme colours) solve colour
//      and profile over the current composite, one round; solve the few that lead out in full,
//      slide each to a local optimum (pattern search), keep the best.
//   2. Backfit: with the new layer in, every layer is solved again UNDER the others (the base's
//      stop colours too), geometry included. A layer fitted to the error an earlier, cruder
//      stack left is not the layer the finished stack wants.
//   3. Stop when a layer no longer pays (`minGain`, and the caller's `accept`), then solve the
//      stack that stands until it stops moving.
//
// Deterministic: fixed candidate order, no PRNG. Everything is measured in sRGB, the space the
// renderer interpolates and composites in; the caller judges the result perceptually.

import type { GradientFill, GradientStop } from '../path/types'
import {
  channelsToHex,
  clamp01,
  clamp255,
  gradientParamT,
  hexToRgb3,
  sampleGradient,
  type GlowStack,
  type RegionSamples,
} from './gradientSample.ts'

export interface LayerFitOptions {
  /** Most overlays laid over the base. */
  maxOverlays: number
  /** Opacity knots per overlay, uniform over the stretch of its line or radius the region spans. */
  knots: number
  /** Smoothness of an opacity profile (first differences), relative to the data term. */
  smooth: number
  /** A new overlay must cut the squared error to this fraction of what it was. */
  minGain: number
  /** Rounds of solving every layer again under the others, after each overlay goes in. */
  backfitRounds: number
  /** At most this many more rounds on the finished stack, ended when one gains under 1%. */
  polishRounds: number
}

// Measured on logos-cc0 lovable-icon (four authored radial layers), region mean CIE76 ΔE
// against the source with four overlays: knots 7 / 9 / 13 / 17 read 2.35 / 2.29 / 2.40 / 2.11
// from the ladder's gradient and 2.70 / 1.96 / 1.76 / 1.81 from a plain base; smoothness 0.005
// and 0.02 within 0.4 of each other, 0.08 worse by 0.7 to 1.3. A fifth overlay bought about 0.3
// for one more outline. The polish took the whole picture from 1.85 to 1.68, and the fixture
// freeform-blend from 3.11 to 2.29 (docs/vectorization-benchmarks.md §47).
export const DEFAULT_LAYER_FIT: LayerFitOptions = {
  maxOverlays: 4,
  knots: 13,
  smooth: 0.01,
  minGain: 0.9,
  backfitRounds: 3,
  polishRounds: 8,
}

/** Directions tried for a linear overlay (over a half turn: the profile is free, so θ and θ+π are one). */
const DIRECTIONS = 12
/** Centres tried for a radial overlay, per axis, over the region's box grown by `CENTRE_REACH` each side. */
const CENTRE_GRID = 6
const CENTRE_REACH = 0.25
/** Colours an overlay may start from, at least this far apart (RGB units), each the mean of the
 *  samples within `SEED_BLUR` of the pick. */
const SEED_COLOURS = 5
const SEED_APART = 24
const SEED_BLUR = 10
/** Candidates (geometry × starting colour) solved out in full per overlay, of all those tried for one round. */
const SHORTLIST = 3
/** A polish round that leaves the squared error above this share of what it was is the last. */
const POLISH_GAIN = 0.99
/** An opacity profile is written with the knots a chord misses by more than this. */
const ALPHA_TOL = 0.008
/** An overlay that never reaches this opacity paints nothing worth a layer. */
const MIN_PEAK_ALPHA = 0.02

type Geom = { type: 'linear'; ux: number; uy: number } | { type: 'radial'; cx: number; cy: number }

interface Overlay {
  geom: Geom
  /** Per-sample parameter, 0–1 over [lo, lo + span] (projection for a line, distance for a centre). */
  t: Float64Array
  lo: number
  span: number
  color: [number, number, number]
  /** Opacity at the knots. */
  alpha: Float64Array
}

interface OverlayFit {
  ov: Overlay
  /** Squared error of the composite with this overlay in. */
  rss: number
}

function paramOf(geom: Geom, s: RegionSamples): { t: Float64Array; lo: number; span: number } {
  const t = new Float64Array(s.n)
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i < s.n; i++) {
    const v =
      geom.type === 'linear' ? s.xs[i] * geom.ux + s.ys[i] * geom.uy : Math.hypot(s.xs[i] - geom.cx, s.ys[i] - geom.cy)
    t[i] = v
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const span = hi - lo || 1
  for (let i = 0; i < s.n; i++) t[i] = (t[i] - lo) / span
  return { t, lo, span }
}

const alphaAt = (alpha: Float64Array, t: number): number => {
  const last = alpha.length - 1
  const f = clamp01(t) * last
  const j = Math.min(last - 1, Math.floor(f))
  const w = f - j
  return alpha[j] * (1 - w) + alpha[j + 1] * w
}

/**
 * The opacity knots that fit best: min Σ |E_i − a(t_i)·D_i|² + smoothness, each knot in [0, 1].
 * The system is tridiagonal and positive definite, so projected Gauss–Seidel converges on the
 * constrained optimum; clamping an unconstrained solve does not (a knot pinned at 0 changes
 * what its neighbours should be).
 */
function solveAlpha(
  t: Float64Array,
  n: number,
  E: Float64Array,
  D: Float64Array,
  smooth: number,
  alpha: Float64Array,
): void {
  const K = alpha.length
  const diag = new Float64Array(K)
  const upper = new Float64Array(K)
  const rhs = new Float64Array(K)
  for (let i = 0; i < n; i++) {
    const f = clamp01(t[i]) * (K - 1)
    const j = Math.min(K - 2, Math.floor(f))
    const w = f - j
    const u = 1 - w
    const o = i * 3
    const dd = D[o] * D[o] + D[o + 1] * D[o + 1] + D[o + 2] * D[o + 2]
    const ed = E[o] * D[o] + E[o + 1] * D[o + 1] + E[o + 2] * D[o + 2]
    diag[j] += u * u * dd
    diag[j + 1] += w * w * dd
    upper[j] += u * w * dd
    rhs[j] += u * ed
    rhs[j + 1] += w * ed
  }
  let trace = 0
  for (let j = 0; j < K; j++) trace += diag[j]
  const lam = smooth * (trace / K || 1)
  for (let j = 0; j < K; j++) diag[j] += lam * ((j > 0 ? 1 : 0) + (j < K - 1 ? 1 : 0)) + 1e-9 * (trace || 1)
  for (let j = 0; j < K - 1; j++) upper[j] -= lam
  for (let sweep = 0; sweep < 60; sweep++) {
    for (let j = 0; j < K; j++) {
      let v = rhs[j]
      if (j > 0) v -= upper[j - 1] * alpha[j - 1]
      if (j < K - 1) v -= upper[j] * alpha[j + 1]
      alpha[j] = clamp01(v / diag[j])
    }
  }
}

/**
 * One overlay of geometry `geom`, between the composite below it (`U`) and the layers above:
 * out = A·((1−a)·U + a·C) + B, with A the transmittance of the layers above and B what they
 * add (both absent for the top layer). Alternates the opacity solve and the closed-form colour.
 * `warm` continues from a layer already in the stack instead of starting over.
 */
function fitOverlay(
  s: RegionSamples,
  U: Float64Array,
  A: Float64Array | null,
  B: Float64Array | null,
  geom: Geom,
  opts: LayerFitOptions,
  warm?: Overlay,
  seed?: readonly [number, number, number],
  rounds = warm ? 2 : 4,
): OverlayFit | null {
  const { t, lo, span } = paramOf(geom, s)
  const n = s.n
  const K = opts.knots
  const E = new Float64Array(n * 3)
  const D = new Float64Array(n * 3)
  const T = new Float64Array(n * 3) // source − B
  for (let i = 0; i < n; i++) {
    const o = i * 3
    const a = A ? A[i] : 1
    T[o] = s.rs[i] - (B ? B[o] : 0)
    T[o + 1] = s.gs[i] - (B ? B[o + 1] : 0)
    T[o + 2] = s.bs[i] - (B ? B[o + 2] : 0)
    E[o] = T[o] - a * U[o]
    E[o + 1] = T[o + 1] - a * U[o + 1]
    E[o + 2] = T[o + 2] - a * U[o + 2]
  }
  let color: [number, number, number]
  const alpha = new Float64Array(K)
  if (warm) {
    color = [warm.color[0], warm.color[1], warm.color[2]]
    alpha.set(warm.alpha)
  } else if (seed) {
    color = [seed[0], seed[1], seed[2]]
  } else {
    // Start from the source colour where the composite is most wrong along this geometry.
    const binE = new Float64Array(K)
    const binC = new Float64Array(K * 3)
    const binN = new Float64Array(K)
    for (let i = 0; i < n; i++) {
      const j = Math.min(K - 1, Math.round(t[i] * (K - 1)))
      const o = i * 3
      binE[j] += E[o] * E[o] + E[o + 1] * E[o + 1] + E[o + 2] * E[o + 2]
      binC[j * 3] += s.rs[i]
      binC[j * 3 + 1] += s.gs[i]
      binC[j * 3 + 2] += s.bs[i]
      binN[j]++
    }
    let bj = -1
    for (let j = 0; j < K; j++) {
      if (binN[j] > 0 && (bj < 0 || binE[j] / binN[j] > binE[bj] / binN[bj])) bj = j
    }
    if (bj < 0) return null
    color = [binC[bj * 3] / binN[bj], binC[bj * 3 + 1] / binN[bj], binC[bj * 3 + 2] / binN[bj]]
  }
  const direction = (): void => {
    for (let i = 0; i < n; i++) {
      const o = i * 3
      const a = A ? A[i] : 1
      D[o] = a * (color[0] - U[o])
      D[o + 1] = a * (color[1] - U[o + 1])
      D[o + 2] = a * (color[2] - U[o + 2])
    }
  }
  for (let round = 0; round < rounds; round++) {
    direction()
    solveAlpha(t, n, E, D, opts.smooth, alpha)
    // Colour given the profile: T − A(1−a)U = (A·a)·C, least squares over the samples.
    let den = 0
    let nr = 0
    let ng = 0
    let nb = 0
    for (let i = 0; i < n; i++) {
      const a = alphaAt(alpha, t[i])
      if (a <= 0) continue
      const o = i * 3
      const Ai = A ? A[i] : 1
      const wa = Ai * a
      const under = Ai * (1 - a)
      den += wa * wa
      nr += wa * (T[o] - under * U[o])
      ng += wa * (T[o + 1] - under * U[o + 1])
      nb += wa * (T[o + 2] - under * U[o + 2])
    }
    if (den < 1e-9) break
    color = [clamp255(nr / den), clamp255(ng / den), clamp255(nb / den)]
  }
  direction()
  solveAlpha(t, n, E, D, opts.smooth, alpha)
  let rss = 0
  for (let i = 0; i < n; i++) {
    const a = alphaAt(alpha, t[i])
    const o = i * 3
    const dr = E[o] - a * D[o]
    const dg = E[o + 1] - a * D[o + 1]
    const db = E[o + 2] - a * D[o + 2]
    rss += dr * dr + dg * dg + db * db
  }
  return { ov: { geom, t, lo, span, color, alpha }, rss }
}

/** Slide an overlay's direction or centre to a local optimum, colour and profile solved at each try. */
function refineGeometry(
  s: RegionSamples,
  U: Float64Array,
  A: Float64Array | null,
  B: Float64Array | null,
  start: OverlayFit,
  firstStep: number,
  levels: number,
  opts: LayerFitOptions,
  warm: boolean,
): OverlayFit {
  let best = start
  let step = firstStep
  for (let level = 0; level < levels; level++) {
    let moved = true
    for (let guard = 0; moved && guard < 12; guard++) {
      moved = false
      const g = best.ov.geom
      const tries: Geom[] = []
      if (g.type === 'linear') {
        const th = Math.atan2(g.uy, g.ux)
        for (const sign of [1, -1]) {
          tries.push({ type: 'linear', ux: Math.cos(th + sign * step), uy: Math.sin(th + sign * step) })
        }
      } else {
        tries.push(
          { type: 'radial', cx: g.cx + step, cy: g.cy },
          { type: 'radial', cx: g.cx - step, cy: g.cy },
          { type: 'radial', cx: g.cx, cy: g.cy + step },
          { type: 'radial', cx: g.cx, cy: g.cy - step },
        )
      }
      for (const geom of tries) {
        const f = fitOverlay(s, U, A, B, geom, opts, warm ? best.ov : undefined)
        if (f && f.rss < best.rss * 0.999) {
          best = f
          moved = true
        }
      }
    }
    step /= 2
  }
  return best
}

/**
 * The base's stop colours, solved again under the overlays: min Σ |S − B − A·G(t)|² over the
 * colours at the base's own stop offsets. The current colours steady a stop the overlays hide.
 */
function refitBase(s: RegionSamples, base: GradientFill, A: Float64Array, B: Float64Array): GradientFill {
  const knots = base.stops.map((st) => st.offset)
  const k = knots.length
  if (k < 2) return base
  const diag = new Float64Array(k)
  const upper = new Float64Array(k)
  const rhs = [new Float64Array(k), new Float64Array(k), new Float64Array(k)]
  for (let i = 0; i < s.n; i++) {
    const t = gradientParamT(base, s.xs[i], s.ys[i])
    let seg = 0
    while (seg < k - 2 && t > knots[seg + 1]) seg++
    const w = clamp01((t - knots[seg]) / (knots[seg + 1] - knots[seg] || 1))
    const u = 1 - w
    const a = A[i]
    const o = i * 3
    diag[seg] += u * u * a * a
    diag[seg + 1] += w * w * a * a
    upper[seg] += u * w * a * a
    const tr = s.rs[i] - B[o]
    const tg = s.gs[i] - B[o + 1]
    const tb = s.bs[i] - B[o + 2]
    rhs[0][seg] += u * a * tr
    rhs[0][seg + 1] += w * a * tr
    rhs[1][seg] += u * a * tg
    rhs[1][seg + 1] += w * a * tg
    rhs[2][seg] += u * a * tb
    rhs[2][seg + 1] += w * a * tb
  }
  const ridge = 1e-3 * (s.n || 1)
  const current = base.stops.map((st) => hexToRgb3(st.color))
  const channel = (c: 0 | 1 | 2): Float64Array => {
    const cp = new Float64Array(k)
    const dp = new Float64Array(k)
    for (let j = 0; j < k; j++) {
      const a = j > 0 ? upper[j - 1] : 0
      const m = diag[j] + ridge - a * (j > 0 ? cp[j - 1] : 0)
      cp[j] = upper[j] / m
      dp[j] = (rhs[c][j] + ridge * current[j][c] - a * (j > 0 ? dp[j - 1] : 0)) / m
    }
    const x = new Float64Array(k)
    for (let j = k - 1; j >= 0; j--) x[j] = dp[j] - (j < k - 1 ? cp[j] * x[j + 1] : 0)
    return x
  }
  const [r, g, b] = [channel(0), channel(1), channel(2)]
  const stops: GradientStop[] = base.stops.map((st, j) => ({ ...st, color: channelsToHex(r[j], g[j], b[j]) }))
  return { ...base, stops }
}

/**
 * The colours the region's blend is mixed FROM, as far as its own pixels show them: the sample
 * furthest from the mean, then, repeatedly, the one furthest from every colour taken so far
 * (each read as the mean of its near neighbours in colour, so one noisy pixel is not a seed).
 * A translucent layer shows its colour nearly pure somewhere, and starting an overlay from it
 * finds that layer; starting from the colour of the largest error finds a mixture of two.
 */
function extremeColours(s: RegionSamples): [number, number, number][] {
  const n = s.n
  let mr = 0
  let mg = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    mr += s.rs[i]
    mg += s.gs[i]
    mb += s.bs[i]
  }
  mr /= n
  mg /= n
  mb /= n
  const near = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const dr = s.rs[i] - mr
    const dg = s.gs[i] - mg
    const db = s.bs[i] - mb
    near[i] = dr * dr + dg * dg + db * db
  }
  const out: [number, number, number][] = []
  for (let k = 0; k < SEED_COLOURS; k++) {
    let at = -1
    for (let i = 0; i < n; i++) if (at < 0 || near[i] > near[at]) at = i
    if (at < 0 || near[at] < SEED_APART * SEED_APART) break
    let sr = 0
    let sg = 0
    let sb = 0
    let cnt = 0
    for (let i = 0; i < n; i++) {
      const dr = s.rs[i] - s.rs[at]
      const dg = s.gs[i] - s.gs[at]
      const db = s.bs[i] - s.bs[at]
      if (dr * dr + dg * dg + db * db <= SEED_BLUR * SEED_BLUR) {
        sr += s.rs[i]
        sg += s.gs[i]
        sb += s.bs[i]
        cnt++
      }
    }
    const c: [number, number, number] = [sr / cnt, sg / cnt, sb / cnt]
    out.push(c)
    for (let i = 0; i < n; i++) {
      const dr = s.rs[i] - c[0]
      const dg = s.gs[i] - c[1]
      const db = s.bs[i] - c[2]
      const d = dr * dr + dg * dg + db * db
      // The first pick is the furthest from the mean; from then on, from every pick so far.
      near[i] = k === 0 ? d : Math.min(near[i], d)
    }
  }
  return out
}

/** Indices of the profile's knots a piecewise-linear reading needs (Ramer–Douglas–Peucker on opacity). */
function profileKnots(alpha: Float64Array): number[] {
  const keep = new Uint8Array(alpha.length)
  keep[0] = 1
  keep[alpha.length - 1] = 1
  const stack: [number, number][] = [[0, alpha.length - 1]]
  while (stack.length) {
    const [lo, hi] = stack.pop()!
    let worst = -1
    let at = -1
    for (let j = lo + 1; j < hi; j++) {
      const chord = alpha[lo] + ((alpha[hi] - alpha[lo]) * (j - lo)) / (hi - lo)
      const d = Math.abs(alpha[j] - chord)
      if (d > worst) {
        worst = d
        at = j
      }
    }
    if (at >= 0 && worst > ALPHA_TOL) {
      keep[at] = 1
      stack.push([lo, at], [at, hi])
    }
  }
  const out: number[] = []
  for (let j = 0; j < alpha.length; j++) if (keep[j]) out.push(j)
  return out
}

/** The overlay as the SVG gradient that paints it. `cx`/`cy` place a linear overlay's axis through the region. */
function overlayGradient(ov: Overlay, cx: number, cy: number): GradientFill {
  const color = channelsToHex(ov.color[0], ov.color[1], ov.color[2])
  const last = ov.alpha.length - 1
  const knots = profileKnots(ov.alpha)
  if (ov.geom.type === 'linear') {
    const { ux, uy } = ov.geom
    // The parameter depends on the projection alone, so the axis may pass anywhere: through
    // the region's middle, where an editor's gradient handle is of use.
    const mid = cx * ux + cy * uy
    return {
      type: 'linear',
      x1: cx + ux * (ov.lo - mid),
      y1: cy + uy * (ov.lo - mid),
      x2: cx + ux * (ov.lo + ov.span - mid),
      y2: cy + uy * (ov.lo + ov.span - mid),
      stops: knots.map((j) => ({ offset: j / last, color, opacity: ov.alpha[j] })),
    }
  }
  // A radial gradient's offsets start at its centre; the knots cover only the radii the
  // region reaches, and pad behaviour holds the first knot's opacity inside them.
  const r = ov.lo + ov.span
  return {
    type: 'radial',
    cx: ov.geom.cx,
    cy: ov.geom.cy,
    r,
    stops: knots.map((j) => ({
      offset: j === last ? 1 : clamp01((ov.lo + (ov.span * j) / last) / r),
      color,
      opacity: ov.alpha[j],
    })),
  }
}

/**
 * Fit `base` plus up to `maxOverlays` translucent overlays to a region's samples. Returns null
 * when no overlay pays. `accept` (optional) sees the stack after each overlay has gone in and
 * the layers have been solved again; false takes that overlay back out and ends the fit — the
 * caller's perceptual test, on whatever samples it trusts, beside this function's own
 * squared-error one.
 */
export function fitLayers(
  s: RegionSamples,
  base0: GradientFill,
  opts: LayerFitOptions = DEFAULT_LAYER_FIT,
  accept?: (stack: GlowStack) => boolean,
): GlowStack | null {
  const n = s.n
  if (n < 2 || opts.maxOverlays < 1 || opts.knots < 2) return null
  let base = base0
  const basePx = new Float64Array(n * 3)
  const paintBase = (): void => {
    for (let i = 0; i < n; i++) {
      const c = sampleGradient(base, s.xs[i], s.ys[i])
      basePx[i * 3] = c[0]
      basePx[i * 3 + 1] = c[1]
      basePx[i * 3 + 2] = c[2]
    }
  }
  paintBase()
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    if (s.xs[i] < x0) x0 = s.xs[i]
    if (s.xs[i] > x1) x1 = s.xs[i]
    if (s.ys[i] < y0) y0 = s.ys[i]
    if (s.ys[i] > y1) y1 = s.ys[i]
    mx += s.xs[i]
    my += s.ys[i]
  }
  mx /= n
  my /= n
  const extent = Math.max(x1 - x0, y1 - y0, 1)

  const overlays: Overlay[] = []
  const U = new Float64Array(n * 3)
  const A = new Float64Array(n)
  const B = new Float64Array(n * 3)
  /** U ← the base under the first `count` overlays. */
  const compositeTo = (count: number): void => {
    U.set(basePx)
    for (let k = 0; k < count; k++) {
      const ov = overlays[k]
      for (let i = 0; i < n; i++) {
        const a = alphaAt(ov.alpha, ov.t[i])
        const o = i * 3
        U[o] += a * (ov.color[0] - U[o])
        U[o + 1] += a * (ov.color[1] - U[o + 1])
        U[o + 2] += a * (ov.color[2] - U[o + 2])
      }
    }
  }
  /** U ← what lies below layer k (−1: the base itself); A, B ← what the layers above it do. */
  const context = (k: number): void => {
    compositeTo(Math.max(0, k))
    A.fill(1)
    B.fill(0)
    for (let j = k + 1; j < overlays.length; j++) {
      const ov = overlays[j]
      for (let i = 0; i < n; i++) {
        const a = alphaAt(ov.alpha, ov.t[i])
        const o = i * 3
        A[i] *= 1 - a
        B[o] = B[o] * (1 - a) + a * ov.color[0]
        B[o + 1] = B[o + 1] * (1 - a) + a * ov.color[1]
        B[o + 2] = B[o + 2] * (1 - a) + a * ov.color[2]
      }
    }
  }
  const squaredError = (): number => {
    compositeTo(overlays.length)
    let sq = 0
    for (let i = 0; i < n; i++) {
      const o = i * 3
      const dr = s.rs[i] - U[o]
      const dg = s.gs[i] - U[o + 1]
      const db = s.bs[i] - U[o + 2]
      sq += dr * dr + dg * dg + db * db
    }
    return sq
  }
  const emit = (): GlowStack => ({
    base,
    overlays: overlays
      .filter((ov) => ov.alpha.some((a) => a >= MIN_PEAK_ALPHA))
      .map((ov) => overlayGradient(ov, mx, my)),
  })

  const candidates: Geom[] = []
  for (let a = 0; a < DIRECTIONS; a++) {
    const th = (a * Math.PI) / DIRECTIONS
    candidates.push({ type: 'linear', ux: Math.cos(th), uy: Math.sin(th) })
  }
  for (let gy = 0; gy <= CENTRE_GRID; gy++) {
    for (let gx = 0; gx <= CENTRE_GRID; gx++) {
      candidates.push({
        type: 'radial',
        cx: x0 - CENTRE_REACH * (x1 - x0) + ((1 + 2 * CENTRE_REACH) * (x1 - x0) * gx) / CENTRE_GRID,
        cy: y0 - CENTRE_REACH * (y1 - y0) + ((1 + 2 * CENTRE_REACH) * (y1 - y0) * gy) / CENTRE_GRID,
      })
    }
  }
  const firstStep = (g: Geom): number =>
    g.type === 'linear' ? Math.PI / (2 * DIRECTIONS) : ((0.5 + CENTRE_REACH) * extent) / CENTRE_GRID

  /** Every layer solved again under the others, the base's colours first. */
  const settle = (rounds: number): void => {
    for (let round = 0; round < rounds; round++) {
      context(-1)
      base = refitBase(s, base, A, B)
      paintBase()
      for (let j = 0; j < overlays.length; j++) {
        context(j)
        const again = fitOverlay(s, U, A, B, overlays[j].geom, opts, overlays[j])
        if (!again) continue
        overlays[j] = refineGeometry(s, U, A, B, again, firstStep(again.ov.geom) / 2, 3, opts, true).ov
      }
    }
  }

  const seeds = extremeColours(s)
  let current = squaredError()
  let accepted: GlowStack | null = null
  for (let k = 0; k < opts.maxOverlays; k++) {
    compositeTo(overlays.length)
    // Every geometry from every starting colour, one round each; the few that lead are then
    // solved out and slid, and the best of those goes in.
    const shortlist: OverlayFit[] = []
    for (const geom of candidates) {
      for (const seed of [undefined, ...seeds]) {
        const f = fitOverlay(s, U, null, null, geom, opts, undefined, seed, 1)
        if (!f) continue
        let at = shortlist.length
        while (at > 0 && shortlist[at - 1].rss > f.rss) at--
        if (at < SHORTLIST) {
          shortlist.splice(at, 0, f)
          if (shortlist.length > SHORTLIST) shortlist.pop()
        }
      }
    }
    let best: OverlayFit | null = null
    for (const lead of shortlist) {
      const solved = fitOverlay(s, U, null, null, lead.ov.geom, opts, lead.ov, undefined, 3) ?? lead
      const f = refineGeometry(s, U, null, null, solved, firstStep(solved.ov.geom), 4, opts, true)
      if (!best || f.rss < best.rss) best = f
    }
    if (!best) break
    if (best.rss > current * opts.minGain) break

    const before = { base, overlays: overlays.slice() }
    overlays.push(best.ov)
    settle(opts.backfitRounds)
    const next = squaredError()
    const stack = emit()
    if (next > current * opts.minGain || stack.overlays.length === 0 || (accept && !accept(stack))) {
      base = before.base
      overlays.length = 0
      overlays.push(...before.overlays)
      paintBase()
      break
    }
    current = next
    accepted = stack
  }
  // The stack that stands is solved on until it stops moving: three rounds between overlays
  // decide whether a layer pays, they do not finish it.
  if (accepted) {
    for (let round = 0; round < opts.polishRounds; round++) {
      settle(1)
      const now = squaredError()
      const settled = now > current * POLISH_GAIN
      if (now < current) current = now
      if (settled) break
    }
    const polished = emit()
    if (polished.overlays.length > 0) accepted = polished
  }
  return accepted
}
