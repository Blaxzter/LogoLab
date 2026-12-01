// Per-region gradient fitting: given the source pixels that fall inside one
// traced region, decide whether they read better as a solid color, a linear
// ramp, or a radial ramp, and for the gradient cases recover an SVG
// linear/radial gradient in viewBox coordinates. Fitting against the original
// pixel colours is what keeps a smooth ramp from posterizing into flat bands.
//
// The math is closed-form linear algebra: a least-squares plane fit per channel
// plus a structure-tensor axis for linear; a radius profile over a few candidate
// centers for radial. Deterministic and DOM-free. A field no single gradient holds
// goes on to the layered fit (paintLayers.ts); reading a gradient at a point lives in
// gradientSample.ts and is re-exported here.

import type { GradientFill, GradientStop, LinearGradient, RadialGradient } from '../path/types'
import { srgbToOklab, oklabDeltaE } from './oklab.ts'
import { srgbToLab, deltaE76 } from './lab.ts'
import {
  channelsToHex,
  clamp01,
  clamp255,
  interpStops,
  sampleGradient,
  sampleGlowStack,
  type GlowStack,
  type RegionSamples,
} from './gradientSample.ts'
import { DEFAULT_LAYER_FIT, fitLayers, type LayerFitOptions } from './paintLayers.ts'

export {
  channelsToHex,
  gradientParamT,
  radialParamT,
  sampleGradient,
  sampleGlowStack,
  type GlowStack,
  type RegionSamples,
} from './gradientSample.ts'

/** Tunables for the solid-vs-gradient decision. */
export interface GradientFitOptions {
  /** Fewer sampled pixels than this ⇒ never fit a gradient (too noisy). */
  minSamples: number
  /**
   * Solid RMS color error (0–441 RGB units) below this ⇒ the region is flat
   * enough; keep it solid regardless of how a gradient scores.
   */
  flatResidual: number
  /** A gradient must cut the solid residual to at most this fraction of it. */
  improveFraction: number
  /** …and its own residual must stay under this ceiling to be trusted. */
  maxGradResidual: number
}

export const DEFAULT_GRADIENT_FIT: GradientFitOptions = {
  minSamples: 48,
  flatResidual: 6,
  improveFraction: 0.7,
  maxGradResidual: 34,
}

/** Diagnostics + chosen fill from a region fit (handy for tests / tuning). */
export interface FitResult {
  kind: 'solid' | 'linear' | 'radial'
  /** Mean color of the region (the representative solid). */
  solid: [number, number, number]
  solidResidual: number
  linearResidual: number
  radialResidual: number
  /** The fitted gradient when kind !== 'solid', else null. */
  gradient: GradientFill | null
}

/** Concatenate several regions' samples into one (for group refitting). */
export function concatSamples(list: RegionSamples[]): RegionSamples {
  let n = 0
  for (const s of list) n += s.n
  const xs = new Float64Array(n)
  const ys = new Float64Array(n)
  const rs = new Float64Array(n)
  const gs = new Float64Array(n)
  const bs = new Float64Array(n)
  let k = 0
  for (const s of list) {
    for (let i = 0; i < s.n; i++) {
      xs[k] = s.xs[i]
      ys[k] = s.ys[i]
      rs[k] = s.rs[i]
      gs[k] = s.gs[i]
      bs[k] = s.bs[i]
      k++
    }
  }
  return { xs, ys, rs, gs, bs, n }
}

const luma = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b

// ---------------------------------------------------------------------------
// Multi-stop emission: bin the actual colours along the gradient parameter
// t∈[0,1], then RDP-simplify that profile with an Oklab-ΔE tolerance. A linear
// ramp collapses to two stops; an eased or hue-rotating ramp keeps the
// intermediate knots it needs.
// ---------------------------------------------------------------------------

/** Bin count for the 1-D colour profile sampled along a gradient parameter. */
const PROFILE_BINS = 24
/** Oklab ΔE below which a profile knot is redundant (multi-stop RDP tolerance). */
const STOP_OKLAB_TOL = 0.012

interface ProfilePt {
  t: number
  r: number
  g: number
  b: number
}

/** Mean position and colour per non-empty bin of t∈[0,1]. */
function binnedProfile(
  param: Float64Array,
  rs: Float64Array,
  gs: Float64Array,
  bs: Float64Array,
  n: number,
): ProfilePt[] {
  const st = new Float64Array(PROFILE_BINS)
  const sr = new Float64Array(PROFILE_BINS)
  const sg = new Float64Array(PROFILE_BINS)
  const sb = new Float64Array(PROFILE_BINS)
  const cnt = new Float64Array(PROFILE_BINS)
  for (let i = 0; i < n; i++) {
    let bin = Math.floor(param[i] * PROFILE_BINS)
    if (bin < 0) bin = 0
    else if (bin >= PROFILE_BINS) bin = PROFILE_BINS - 1
    st[bin] += param[i]
    sr[bin] += rs[i]
    sg[bin] += gs[i]
    sb[bin] += bs[i]
    cnt[bin]++
  }
  const pts: ProfilePt[] = []
  for (let bi = 0; bi < PROFILE_BINS; bi++) {
    if (cnt[bi] === 0) continue
    pts.push({ t: st[bi] / cnt[bi], r: sr[bi] / cnt[bi], g: sg[bi] / cnt[bi], b: sb[bi] / cnt[bi] })
  }
  return pts
}

/**
 * The stop colours that fit the samples best for these stop offsets: least squares over the
 * piecewise-linear profile the renderer draws, one tridiagonal system per channel. Writing a
 * bin's mean colour on the stop at the end of the ramp, as this used to, moves every ramp's ends
 * toward its middle: a corner-to-corner ramp from #ff5252 came back from #fb4d4e. The starting
 * profile only steadies a stop that no sample reaches.
 */
function leastSquaresStops(
  knots: number[],
  start: ProfilePt[],
  param: Float64Array,
  rs: Float64Array,
  gs: Float64Array,
  bs: Float64Array,
  n: number,
): ProfilePt[] {
  const k = knots.length
  const diag = new Float64Array(k)
  const upper = new Float64Array(k)
  const rhs = [new Float64Array(k), new Float64Array(k), new Float64Array(k)]
  for (let i = 0; i < n; i++) {
    const t = param[i]
    let seg = 0
    while (seg < k - 2 && t > knots[seg + 1]) seg++
    const span = knots[seg + 1] - knots[seg] || 1
    const w = clamp01((t - knots[seg]) / span)
    const u = 1 - w
    diag[seg] += u * u
    diag[seg + 1] += w * w
    upper[seg] += u * w
    rhs[0][seg] += u * rs[i]
    rhs[0][seg + 1] += w * rs[i]
    rhs[1][seg] += u * gs[i]
    rhs[1][seg + 1] += w * gs[i]
    rhs[2][seg] += u * bs[i]
    rhs[2][seg + 1] += w * bs[i]
  }
  const ridge = 1e-6 * (n || 1)
  const channel = (c: 0 | 1 | 2): Float64Array => {
    const pick = (p: ProfilePt): number => (c === 0 ? p.r : c === 1 ? p.g : p.b)
    const cp = new Float64Array(k)
    const dp = new Float64Array(k)
    for (let j = 0; j < k; j++) {
      const a = j > 0 ? upper[j - 1] : 0
      const m = diag[j] + ridge - a * (j > 0 ? cp[j - 1] : 0)
      cp[j] = upper[j] / m
      dp[j] = (rhs[c][j] + ridge * pick(start[j]) - a * (j > 0 ? dp[j - 1] : 0)) / m
    }
    const x = new Float64Array(k)
    for (let j = k - 1; j >= 0; j--) x[j] = dp[j] - (j < k - 1 ? cp[j] * x[j + 1] : 0)
    return x
  }
  const [r, g, b] = [channel(0), channel(1), channel(2)]
  return knots.map((t, j) => ({ t, r: clamp255(r[j]), g: clamp255(g[j]), b: clamp255(b[j]) }))
}

/** Oklab ΔE of a profile point from the sRGB-interpolated chord a→b at its t. */
function profileDeviation(p: ProfilePt, a: ProfilePt, b: ProfilePt): number {
  const span = b.t - a.t || 1
  const k = (p.t - a.t) / span
  const ir = a.r + (b.r - a.r) * k
  const ig = a.g + (b.g - a.g) * k
  const ib = a.b + (b.b - a.b) * k
  return oklabDeltaE(srgbToOklab(p.r, p.g, p.b), srgbToOklab(ir, ig, ib))
}

/** RDP-simplify a colour profile (deviation measured in Oklab ΔE). */
function rdpProfile(pts: ProfilePt[], tol: number): ProfilePt[] {
  if (pts.length <= 2) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = 1
  keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [lo, hi] = stack.pop()!
    let maxD = -1
    let idx = -1
    for (let i = lo + 1; i < hi; i++) {
      const d = profileDeviation(pts[i], pts[lo], pts[hi])
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (maxD > tol && idx >= 0) {
      keep[idx] = 1
      stack.push([lo, idx], [idx, hi])
    }
  }
  const out: ProfilePt[] = []
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i])
  return out
}

/** Stops from a per-sample parameter array (binned profile → Oklab RDP). */
function stopsAlong(
  param: Float64Array,
  rs: Float64Array,
  gs: Float64Array,
  bs: Float64Array,
  n: number,
): GradientStop[] {
  const profile = rdpProfile(binnedProfile(param, rs, gs, bs, n), STOP_OKLAB_TOL)
  if (profile.length < 2) {
    const c = profile[0] ?? { r: 0, g: 0, b: 0 }
    return [
      { offset: 0, color: channelsToHex(c.r, c.g, c.b) },
      { offset: 1, color: channelsToHex(c.r, c.g, c.b) },
    ]
  }
  const knots = profile.map((p) => p.t)
  knots[0] = 0
  knots[knots.length - 1] = 1
  return leastSquaresStops(knots, profile, param, rs, gs, bs, n).map((p) => ({
    offset: clamp01(p.t),
    color: channelsToHex(p.r, p.g, p.b),
  }))
}

/** A gradient's colours along t∈[0,1], `size` entries of r, g, b in 0..1. */
export function gradientLut(g: GradientFill, size: number): Float32Array {
  const out = new Float32Array(size * 3)
  for (let i = 0; i < size; i++) {
    const [r, gr, b] = interpStops(g.stops, i / (size - 1))
    out[i * 3] = r / 255
    out[i * 3 + 1] = gr / 255
    out[i * 3 + 2] = b / 255
  }
  return out
}

/** RMS RGB error of a gradient model over the samples. */
function modelResidualRgb(g: GradientFill, s: RegionSamples): number {
  let sq = 0
  for (let i = 0; i < s.n; i++) {
    const [pr, pg, pb] = sampleGradient(g, s.xs[i], s.ys[i])
    const dr = s.rs[i] - pr
    const dg = s.gs[i] - pg
    const db = s.bs[i] - pb
    sq += dr * dr + dg * dg + db * db
  }
  return Math.sqrt(sq / s.n)
}

/** RMS Oklab ΔE of a gradient model over the samples (perceptual fit quality). */
export function modelResidualOklab(g: GradientFill, s: RegionSamples): number {
  let sq = 0
  for (let i = 0; i < s.n; i++) {
    const [pr, pg, pb] = sampleGradient(g, s.xs[i], s.ys[i])
    const d = oklabDeltaE(srgbToOklab(s.rs[i], s.gs[i], s.bs[i]), srgbToOklab(pr, pg, pb))
    sq += d * d
  }
  return Math.sqrt(sq / s.n)
}

/**
 * Fit the best paint for a region's sampled pixels. Coordinates of the returned
 * gradient are in the same space as the input `xs`/`ys` (the tracing pipeline
 * works in pixel == viewBox space).
 */
export function fitRegionFill(s: RegionSamples, opts: GradientFitOptions = DEFAULT_GRADIENT_FIT): FitResult {
  const { xs, ys, rs, gs, bs, n } = s

  // --- solid (mean) ---------------------------------------------------------
  let mr = 0
  let mg = 0
  let mb = 0
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    mr += rs[i]
    mg += gs[i]
    mb += bs[i]
    mx += xs[i]
    my += ys[i]
  }
  mr /= n
  mg /= n
  mb /= n
  mx /= n
  my /= n

  let solidSq = 0
  for (let i = 0; i < n; i++) {
    const dr = rs[i] - mr
    const dg = gs[i] - mg
    const db = bs[i] - mb
    solidSq += dr * dr + dg * dg + db * db
  }
  const solidResidual = Math.sqrt(solidSq / n)
  const solid: [number, number, number] = [mr, mg, mb]

  const result: FitResult = {
    kind: 'solid',
    solid,
    solidResidual,
    linearResidual: Infinity,
    radialResidual: Infinity,
    gradient: null,
  }

  if (n < opts.minSamples) return result

  const linear = fitLinear(s, mx, my, mr, mg, mb)
  if (linear) result.linearResidual = linear.residual

  const radial = fitRadial(s, mx, my)
  if (radial) result.radialResidual = radial.residual

  // Take a gradient only when the region is non-flat and the ramp explains it
  // markedly better than a single color.
  if (solidResidual >= opts.flatResidual) {
    let best: { residual: number; gradient: GradientFill; kind: 'linear' | 'radial' } | null = null
    if (linear) best = { residual: linear.residual, gradient: linear.gradient, kind: 'linear' }
    if (radial && radial.residual < (best?.residual ?? Infinity)) {
      best = { residual: radial.residual, gradient: radial.gradient, kind: 'radial' }
    }
    if (best && best.residual <= opts.maxGradResidual && best.residual <= solidResidual * opts.improveFraction) {
      result.kind = best.kind
      result.gradient = best.gradient
    }
  }

  return result
}

/** Oklab residual at which a linear fit needs no radial to compare with. */
const LINEAR_SETTLES = 0.004

/**
 * Fit the best gradient model (linear or radial, multi-stop) to a region's
 * samples, ranked by Oklab ΔE. Used by the union-refit merge to decide whether a
 * single gradient explains the combined samples of several regions. Unlike
 * fitRegionFill it applies no solid-vs-gradient test; the caller applies the ΔE
 * threshold.
 */
export function fitBestGradient(s: RegionSamples): { gradient: GradientFill; oklabResidual: number } | null {
  const { xs, ys, rs, gs, bs, n } = s
  if (n < 2) return null
  let mr = 0
  let mg = 0
  let mb = 0
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    mr += rs[i]
    mg += gs[i]
    mb += bs[i]
    mx += xs[i]
    my += ys[i]
  }
  mr /= n
  mg /= n
  mb /= n
  mx /= n
  my /= n

  let best: { gradient: GradientFill; oklabResidual: number } | null = null
  const lin = fitLinear(s, mx, my, mr, mg, mb)
  if (lin) best = { gradient: lin.gradient, oklabResidual: modelResidualOklab(lin.gradient, s) }
  // A union this well explained is settled, and a radial costs four more fits.
  if (best && best.oklabResidual <= LINEAR_SETTLES) return best
  const rad = fitRadial(s, mx, my)
  if (rad) {
    const o = modelResidualOklab(rad.gradient, s)
    if (!best || o < best.oklabResidual) best = { gradient: rad.gradient, oklabResidual: o }
  }
  return best
}

// ---------------------------------------------------------------------------
// Paint-model ladder (reference paper §3.3): per macro-region, pick the cheapest
// model under an MDL score (Oklab error + λ·complexity) from solid, linear
// multi-stop and radial multi-stop, with a rank-2 early-out for 2-D fields.
// Fits run on the segmenter's smooth (AA-free) samples, so a plain mean already
// approximates the paper's boundary-distance-weighted constant.
// ---------------------------------------------------------------------------

export interface PaintLadderOptions {
  /** Below this many samples a region is always solid (too little to fit). */
  minSamples: number
  /** Solid Oklab residual below this ⇒ flat; never graduate to a gradient. */
  flatResidual: number
  /** A gradient must fit under this Oklab residual to be chosen (else solid). */
  maxModelResidual: number
  /** MDL complexity weight λ: cost = residual + λ·(#params). */
  mdlLambda: number
  /** Structure-tensor anisotropy λ₂/λ₁ above which linear is doomed → prefer radial. */
  anisotropy2D: number
  /** Above this single-model Oklab residual, try a layered paint (paintLayers.ts). */
  glowTrigger: number
  /** A layered paint must beat the best single model by this CIE76 ΔE margin to win. */
  glowMinGain: number
  /** …and every overlay in it must cut the region's mean CIE76 ΔE by this much: a layer is
   *  the region's whole outline again in the file. */
  layerMinImprove: number
  /** Fewer full-region samples than this and the region keeps its single model: on a small
   *  shape one ramp is not told from a blend by eye, and the layers would be paid in paths. */
  layerMinSamples: number
  /** …and so does a region under this share of the image: what its layers could gain the
   *  picture is a rounding error, what they cost is its outline once more per layer. */
  layerMinShare: number
  /** What each layer must gain the PICTURE on average: the region's mean CIE76 gain times its
   *  share of the image, over the number of overlays. A fine gain on a small shape with a long
   *  outline is paid in nodes nobody sees back. When the whole stack does not pay, the longest
   *  stack on the way that did is kept. */
  layerMinPictureGain: number
  layers: LayerFitOptions
}

export const DEFAULT_PAINT_LADDER: PaintLadderOptions = {
  minSamples: 48,
  // Low on purpose: an orange ramp from #f9aa4b to #f7931a reads 0.016 and is plainly a gradient.
  // Noise cannot pass for one here, because a gradient must still beat the solid colour by MDL.
  flatResidual: 0.005,
  maxModelResidual: 0.14,
  // λ is in Oklab-ΔE units per parameter: ~0.0015 ≈ 0.15 CIE76 ΔE per stop, enough
  // to prefer the simpler model on a near-tie but never to overrule a real fit.
  mdlLambda: 0.0015,
  anisotropy2D: 0.12,
  glowTrigger: 0.012,
  // A layer is the region's outline once more in the file, so it has to buy something seen:
  // half a ΔE over its region each, one ΔE for the stack. At 0.3 / 0.5 (the old glow stack's
  // numbers) Safari took 7 overlays for 1.35 ΔE against 5 for 1.62, and a Fluent emoji went
  // past the truth gate's node economy (5.36 nodes per authored node, limit 5).
  glowMinGain: 1,
  layerMinImprove: 0.5,
  layerMinSamples: 600,
  layerMinShare: 0.01,
  // A Fluent emoji's two shaded face pieces took five overlays, 146 nodes more (past the truth
  // gate's node economy), for 0.23 ΔE over the picture: 0.05 a layer. Gmail's layers gain 0.35
  // each, Safari's 0.3, Lovable's 2.4. Not 0.1: since a shorter stack that pays is kept, the
  // same emoji took ONE overlay for 0.106 ΔE and 37 nodes (5.07 a node, limit 5); at 0.15 it
  // takes none and none of the issue's six marks moves.
  layerMinPictureGain: 0.15,
  layers: DEFAULT_LAYER_FIT,
}

export interface PaintLadderResult {
  model: 'solid' | 'linear' | 'radial' | 'glow'
  /** The chosen gradient, or null when the region is solid. For a layered paint this
   *  is the base (the overlays live in `glow`). */
  gradient: GradientFill | null
  /** Base + translucent overlays when `model === 'glow'`, else undefined. */
  glow?: GlowStack
  /** Mean colour (the solid representative / swatch). */
  solid: [number, number, number]
  /** Oklab RMS residual of the chosen model. */
  residualOklab: number
  /** Diagnostics (per-model Oklab residuals + 2-D-ness) for tuning/tests. */
  debug?: { solidRes: number; linearRes: number; radialRes: number; anisotropy: number }
}

/** RMS Oklab ΔE of a constant colour over the samples. */
function solidResidualOklab(s: RegionSamples, mr: number, mg: number, mb: number): number {
  const mean = srgbToOklab(mr, mg, mb)
  let sq = 0
  for (let i = 0; i < s.n; i++) {
    const d = oklabDeltaE(srgbToOklab(s.rs[i], s.gs[i], s.bs[i]), mean)
    sq += d * d
  }
  return Math.sqrt(sq / s.n)
}

/**
 * Fit the cheapest adequate paint model for a macro-region's samples.
 * Selection is MDL: cost = Oklab residual + λ·#params, minimised over
 * {solid, linear, radial}. When the structure tensor says the field is 2-D, the
 * radial's extra parameter is waived so it wins a near-tie over linear. A
 * gradient is taken only if it fits under `maxModelResidual`; otherwise the
 * region stays solid. A region the winner still leaves visibly wrong is then tried
 * as LAYERS (model 'glow'): the field runs in more than one direction.
 */
export function fitPaintLadder(
  s: RegionSamples,
  opts: PaintLadderOptions = DEFAULT_PAINT_LADDER,
  glowSamples: RegionSamples = s,
  /** The region's share of the image's pixels (1 when the caller does not say). */
  share = 1,
): PaintLadderResult {
  const { rs, gs, bs, xs, ys, n } = s
  let mr = 0
  let mg = 0
  let mb = 0
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    mr += rs[i]
    mg += gs[i]
    mb += bs[i]
    mx += xs[i]
    my += ys[i]
  }
  if (n > 0) {
    mr /= n
    mg /= n
    mb /= n
    mx /= n
    my /= n
  }
  const solid: [number, number, number] = [mr, mg, mb]
  const solidRes = n > 0 ? solidResidualOklab(s, mr, mg, mb) : 0

  if (n < opts.minSamples || solidRes < opts.flatResidual) {
    return {
      model: 'solid',
      gradient: null,
      solid,
      residualOklab: solidRes,
      debug: { solidRes, linearRes: Infinity, radialRes: Infinity, anisotropy: 0 },
    }
  }

  const linear = fitLinear(s, mx, my, mr, mg, mb)
  const radial = fitRadial(s, mx, my)
  const anisotropy = linear ? linear.anisotropy : 0
  const linRes = linear ? modelResidualOklab(linear.gradient, s) : Infinity
  const radRes = radial ? modelResidualOklab(radial.gradient, s) : Infinity
  const debug = { solidRes, linearRes: linRes, radialRes: radRes, anisotropy }

  type Cand = { model: 'solid' | 'linear' | 'radial'; gradient: GradientFill | null; res: number; complexity: number }
  const cands: Cand[] = [{ model: 'solid', gradient: null, res: solidRes, complexity: 1 }]

  if (linear && linRes <= opts.maxModelResidual) {
    cands.push({ model: 'linear', gradient: linear.gradient, res: linRes, complexity: linear.gradient.stops.length })
  }
  if (radial && radRes <= opts.maxModelResidual) {
    // Rank-2 signal: on a 2-D field (high anisotropy) the radial is the right
    // model, so waive its extra centre-parameter cost and let it win a near-tie.
    // Keep this a soft preference: dropping linear outright can leave a worse
    // solid on a linearly shaded region. On a 1-D field the radial pays the +1.
    const twoD = anisotropy > opts.anisotropy2D
    cands.push({
      model: 'radial',
      gradient: radial.gradient,
      res: radRes,
      complexity: radial.gradient.stops.length + (twoD ? 0 : 1),
    })
  }

  // MDL: cost = Oklab residual + λ·#params, with λ sized so complexity only breaks
  // near-ties (it must never let a flat colour beat a markedly-better gradient).
  let best = cands[0]
  let bestCost = best.res + opts.mdlLambda * best.complexity
  for (let i = 1; i < cands.length; i++) {
    const cost = cands[i].res + opts.mdlLambda * cands[i].complexity
    if (cost < bestCost) {
      best = cands[i]
      bestCost = cost
    }
  }

  // Layered paint: when the best single model still leaves a sizeable residual, the field
  // runs in more than one direction (a freeform blend, crossed ramps, a glow on a ramp), which
  // no single SVG gradient holds. Fit a base and translucent overlays (paintLayers.ts), from
  // two starts — the winning gradient, and a plain ramp along the same axis, because a
  // many-stop base bent to explain a 2-D field is often the worse thing to build on — and
  // keep the layers only if the composite clearly wins. Judged in CIE76 on the full region
  // (anti-aliased pixels included), each overlay on its own and the stack as a whole: a
  // blue-violet correction is large in CIE76 and compressed in Oklab, and the smooth subset
  // leaves out the pixels a layer helps most.
  if (best.res > opts.glowTrigger && glowSamples.n >= opts.layerMinSamples && share >= opts.layerMinShare) {
    const flat = (): [number, number, number] => solid
    const paintOf = (g: GradientFill | null): ((x: number, y: number) => [number, number, number]) =>
      g ? (x, y) => sampleGradient(g, x, y) : flat
    const singleLab = meanLabResidual(glowSamples, paintOf(best.gradient))
    const stackLab = (st: GlowStack): number => meanLabResidual(glowSamples, (x, y) => sampleGlowStack(st, x, y))
    /** Does a stack of `count` overlays that leaves `lab` pay for its outlines? */
    const pays = (lab: number, count: number): boolean => {
      const gain = singleLab - lab
      return gain >= opts.glowMinGain && gain * Math.min(1, share) >= opts.layerMinPictureGain * count
    }
    const bases: GradientFill[] = best.gradient ? [best.gradient] : []
    bases.push(plainBase(linear ? linear.gradient : null, s, mx, my, solid))
    let win: { stack: GlowStack; lab: number; res: number } | null = null
    for (const base of bases) {
      const baseLab = meanLabResidual(glowSamples, paintOf(base))
      /** The fit with at most `cap` overlays, and the longest stack on the way that paid. */
      const fit = (cap: number): { stack: GlowStack | null; paid: number } => {
        let lab = baseLab
        let paid = 0
        const layers = cap === opts.layers.maxOverlays ? opts.layers : { ...opts.layers, maxOverlays: cap }
        const stack = fitLayers(s, base, layers, (st) => {
          const now = stackLab(st)
          if (lab - now < opts.layerMinImprove) return false
          lab = now
          if (pays(now, st.overlays.length)) paid = st.overlays.length
          return true
        })
        return { stack, paid }
      }
      let { stack, paid } = fit(opts.layers.maxOverlays)
      // The price is asked of the stack that is EMITTED: `fitLayers` solves on after the last
      // overlay went in, so the number `accept` last saw is not the returned stack's.
      let lab = stack ? stackLab(stack) : Infinity
      // The last overlays can raise the price past the gain (each adds 0.5 ΔE over the region
      // and costs 0.1 over the picture). Then the longest stack that did pay is the answer,
      // fitted to its own end, and not one plain gradient: a field at 1.2% of the image read
      // 27 ΔE as one ramp, 4.5 with two overlays, and lost both to the price of the fourth.
      if (stack && !pays(lab, stack.overlays.length) && paid > 0 && paid < stack.overlays.length) {
        stack = fit(paid).stack
        lab = stack ? stackLab(stack) : Infinity
      }
      if (!stack || !pays(lab, stack.overlays.length) || (win && lab >= win.lab)) continue
      // The ceiling every gradient passes holds for a stack too: a texture no gradient fits
      // under it stays solid rather than writing its ragged outline once per layer.
      const res = residualOklabOf(s, (x, y) => sampleGlowStack(stack!, x, y))
      if (res <= opts.maxModelResidual) win = { stack, lab, res }
    }
    if (win) {
      return { model: 'glow', gradient: win.stack.base, glow: win.stack, solid, residualOklab: win.res, debug }
    }
  }

  return { model: best.model, gradient: best.gradient, solid, residualOklab: best.res, debug }
}

/** A two-stop ramp of the region's mean colour along `axis` (or across the region when there
 *  is none): the plainest base a layered fit can start from. Its two ends are refitted. */
function plainBase(
  axis: LinearGradient | null,
  s: RegionSamples,
  mx: number,
  my: number,
  solid: [number, number, number],
): LinearGradient {
  const color = channelsToHex(solid[0], solid[1], solid[2])
  const stops: GradientStop[] = [
    { offset: 0, color },
    { offset: 1, color },
  ]
  if (axis) return { type: 'linear', x1: axis.x1, y1: axis.y1, x2: axis.x2, y2: axis.y2, stops }
  let x0 = Infinity
  let x1 = -Infinity
  for (let i = 0; i < s.n; i++) {
    if (s.xs[i] < x0) x0 = s.xs[i]
    if (s.xs[i] > x1) x1 = s.xs[i]
  }
  if (!(x1 > x0)) {
    x0 = mx - 1
    x1 = mx + 1
  }
  return { type: 'linear', x1: x0, y1: my, x2: x1, y2: my, stops }
}

/** RMS Oklab ΔE of any paint over the samples. */
function residualOklabOf(s: RegionSamples, paint: (x: number, y: number) => [number, number, number]): number {
  let sq = 0
  for (let i = 0; i < s.n; i++) {
    const [pr, pg, pb] = paint(s.xs[i], s.ys[i])
    const d = oklabDeltaE(srgbToOklab(s.rs[i], s.gs[i], s.bs[i]), srgbToOklab(pr, pg, pb))
    sq += d * d
  }
  return Math.sqrt(sq / (s.n || 1))
}

/** Solve the symmetric 2×2 system [[a,b],[b,c]]·x = (u,v); null if singular. */
function solveSym2(a: number, b: number, c: number, u: number, v: number): [number, number] | null {
  const det = a * c - b * b
  if (Math.abs(det) < 1e-9) return null
  return [(c * u - b * v) / det, (a * v - b * u) / det]
}

interface LinearFit {
  gradient: LinearGradient
  residual: number
  /**
   * Structure-tensor anisotropy λ₂/λ₁ ∈ [0,1]: 0 = a perfectly 1-D ramp (the
   * three channel gradients share one direction), →1 = a 2-D colour field
   * (channels ramp in different directions, e.g. a glow). The paint ladder reads
   * this to prefer radial over linear.
   */
  anisotropy: number
}

/**
 * Least-squares plane fit per channel (centered coords, so the intercept is the
 * channel mean), then the structure tensor of the three channel gradients gives
 * the dominant ramp axis. Stops are the fitted colors at the axis extremes.
 */
function fitLinear(s: RegionSamples, mx: number, my: number, mr: number, mg: number, mb: number): LinearFit | null {
  const { xs, ys, rs, gs, bs, n } = s

  let Sxx = 0
  let Sxy = 0
  let Syy = 0
  let Sxr = 0
  let Syr = 0
  let Sxg = 0
  let Syg = 0
  let Sxb = 0
  let Syb = 0
  for (let i = 0; i < n; i++) {
    const x = xs[i] - mx
    const y = ys[i] - my
    Sxx += x * x
    Sxy += x * y
    Syy += y * y
    Sxr += x * rs[i]
    Syr += y * rs[i]
    Sxg += x * gs[i]
    Syg += y * gs[i]
    Sxb += x * bs[i]
    Syb += y * bs[i]
  }

  const cr = solveSym2(Sxx, Sxy, Syy, Sxr, Syr)
  const cg = solveSym2(Sxx, Sxy, Syy, Sxg, Syg)
  const cb = solveSym2(Sxx, Sxy, Syy, Sxb, Syb)
  if (!cr || !cg || !cb) return null
  const [ar, br] = cr
  const [ag, bg] = cg
  const [ab, bb] = cb

  // Structure tensor T = Σ_channel grad·gradᵀ; dominant eigenvector = axis.
  const Txx = ar * ar + ag * ag + ab * ab
  const Txy = ar * br + ag * bg + ab * bb
  const Tyy = br * br + bg * bg + bb * bb
  if (Txx + Tyy < 1e-12) return null
  const [ux, uy] = dominantEigenvector(Txx, Txy, Tyy)
  // Eigenvalues of T = squared singular values of the 3×2 channel Jacobian; their
  // ratio is the field's 2-D-ness.
  const half = (Txx + Tyy) / 2
  const disc = Math.hypot((Txx - Tyy) / 2, Txy)
  const lam1 = half + disc
  const lam2 = half - disc
  const anisotropy = lam1 > 1e-12 ? Math.max(0, lam2) / lam1 : 0

  // Project pixels onto the axis to find the ramp extent.
  let tmin = Infinity
  let tmax = -Infinity
  for (let i = 0; i < n; i++) {
    const t = (xs[i] - mx) * ux + (ys[i] - my) * uy
    if (t < tmin) tmin = t
    if (t > tmax) tmax = t
  }
  if (!(tmax - tmin > 1e-6)) return null

  // Per-sample normalized position along the axis, then multi-stop emission from
  // the binned colour profile. The residual is measured against the emitted stops.
  const span = tmax - tmin
  const param = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    param[i] = ((xs[i] - mx) * ux + (ys[i] - my) * uy - tmin) / span
  }
  const stops = stopsAlong(param, rs, gs, bs, n)

  const gradient: LinearGradient = {
    type: 'linear',
    x1: mx + ux * tmin,
    y1: my + uy * tmin,
    x2: mx + ux * tmax,
    y2: my + uy * tmax,
    stops,
  }
  return { gradient, residual: modelResidualRgb(gradient, s), anisotropy }
}

/** Unit dominant eigenvector of the symmetric 2×2 [[a,b],[b,c]]. */
function dominantEigenvector(a: number, b: number, c: number): [number, number] {
  if (Math.abs(b) < 1e-12) return a >= c ? [1, 0] : [0, 1]
  const lambda = (a + c) / 2 + Math.hypot((a - c) / 2, b)
  const vx = b
  const vy = lambda - a
  const len = Math.hypot(vx, vy)
  if (len < 1e-12) return [1, 0]
  return [vx / len, vy / len]
}

interface RadialFit {
  gradient: RadialGradient
  residual: number
}

/**
 * Try a handful of candidate centers (centroid, bbox center, the extreme-luma
 * pixels), fit color as a 1-D linear function of distance-from-center at each,
 * and keep the best. A linear ramp is the limit of a radial whose center is far
 * away, so this also catches near-linear cases — model selection picks whichever
 * residual is lower.
 */
function fitRadial(s: RegionSamples, mx: number, my: number): RadialFit | null {
  const { xs, ys, rs, gs, bs, n } = s

  let minLuma = Infinity
  let maxLuma = -Infinity
  let loX = mx
  let loY = my
  let hiX = mx
  let hiY = my
  let bbMinX = Infinity
  let bbMinY = Infinity
  let bbMaxX = -Infinity
  let bbMaxY = -Infinity
  for (let i = 0; i < n; i++) {
    const L = luma(rs[i], gs[i], bs[i])
    if (L < minLuma) {
      minLuma = L
      loX = xs[i]
      loY = ys[i]
    }
    if (L > maxLuma) {
      maxLuma = L
      hiX = xs[i]
      hiY = ys[i]
    }
    if (xs[i] < bbMinX) bbMinX = xs[i]
    if (xs[i] > bbMaxX) bbMaxX = xs[i]
    if (ys[i] < bbMinY) bbMinY = ys[i]
    if (ys[i] > bbMaxY) bbMaxY = ys[i]
  }

  const centers: [number, number][] = [
    [mx, my],
    [(bbMinX + bbMaxX) / 2, (bbMinY + bbMaxY) / 2],
    [loX, loY],
    [hiX, hiY],
  ]

  let best: RadialFit | null = null
  for (const [cx, cy] of centers) {
    const fit = fitRadialAt(s, cx, cy)
    if (fit && (!best || fit.residual < best.residual)) best = fit
  }
  return best

  function fitRadialAt(samples: RegionSamples, cx: number, cy: number): RadialFit | null {
    let maxD = 0
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(samples.xs[i] - cx, samples.ys[i] - cy)
      if (d > maxD) maxD = d
    }
    if (maxD < 1e-6) return null

    // Multi-stop emission along the radius profile; residual vs the emitted stops.
    const param = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      param[i] = clamp01(Math.hypot(samples.xs[i] - cx, samples.ys[i] - cy) / maxD)
    }
    const stops = stopsAlong(param, rs, gs, bs, n)
    const gradient: RadialGradient = { type: 'radial', cx, cy, r: maxD, stops }
    return { gradient, residual: modelResidualRgb(gradient, samples) }
  }
}

/** Mean CIE76 ΔE of a per-sample colour evaluator vs the source samples. */
function meanLabResidual(s: RegionSamples, evalFn: (x: number, y: number) => [number, number, number]): number {
  let sum = 0
  for (let i = 0; i < s.n; i++) {
    const [pr, pg, pb] = evalFn(s.xs[i], s.ys[i])
    sum += deltaE76(srgbToLab(s.rs[i], s.gs[i], s.bs[i]), srgbToLab(pr, pg, pb))
  }
  return sum / s.n
}

// ---------------------------------------------------------------------------
// SVG emission (shared by the editor renderer and the serializer)
// ---------------------------------------------------------------------------

const fmt = (v: number, precision = 2): string => String(Number(v.toFixed(precision)))

function stopsMarkup(stops: GradientStop[]): string {
  let out = ''
  for (const st of stops) {
    out += `<stop offset="${fmt(st.offset, 4)}" stop-color="${st.color}"`
    if (st.opacity !== undefined && st.opacity < 1) out += ` stop-opacity="${fmt(st.opacity, 4)}"`
    out += '/>'
  }
  return out
}

/**
 * Serialize a gradient to its SVG paint-server element markup (the thing that
 * lives in <defs>), with the given id. userSpaceOnUse so the coordinates match
 * the path geometry directly.
 */
export function gradientToSvgDef(g: GradientFill, id: string, precision = 2): string {
  const p = (v: number) => fmt(v, precision)
  if (g.type === 'linear') {
    return (
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ` +
      `x1="${p(g.x1)}" y1="${p(g.y1)}" x2="${p(g.x2)}" y2="${p(g.y2)}">` +
      stopsMarkup(g.stops) +
      '</linearGradient>'
    )
  }
  let attrs = `id="${id}" gradientUnits="userSpaceOnUse" ` + `cx="${p(g.cx)}" cy="${p(g.cy)}" r="${p(g.r)}"`
  if (g.fx !== undefined && g.fy !== undefined) attrs += ` fx="${p(g.fx)}" fy="${p(g.fy)}"`
  return `<radialGradient ${attrs}>${stopsMarkup(g.stops)}</radialGradient>`
}
