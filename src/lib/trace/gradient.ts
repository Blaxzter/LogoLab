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

/** Every k-th sample, k chosen so at most `cap` are left; the samples themselves when they are no more. */
function strideOf(s: RegionSamples, cap: number): RegionSamples {
  if (s.n <= cap) return s
  const k = Math.ceil(s.n / cap)
  const n = Math.ceil(s.n / k)
  const out = {
    xs: new Float64Array(n),
    ys: new Float64Array(n),
    rs: new Float64Array(n),
    gs: new Float64Array(n),
    bs: new Float64Array(n),
    n,
  }
  for (let j = 0, i = 0; j < n; j++, i += k) {
    out.xs[j] = s.xs[i]
    out.ys[j] = s.ys[i]
    out.rs[j] = s.rs[i]
    out.gs[j] = s.gs[i]
    out.bs[j] = s.bs[i]
  }
  return out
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
 * threshold. A radial its candidate centres already fit under `settles` is not searched
 * further: the merge asks whether a union is one gradient, and four in five unions answer
 * that before the search would start (Safari: 2,937 of them, 9.8 s of a 19 s trace).
 */
export function fitBestGradient(
  s: RegionSamples,
  settles = 0,
): { gradient: GradientFill; oklabResidual: number } | null {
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
  const settled = best ? best.oklabResidual : Infinity
  const rad = fitRadial(s, mx, my, (c) => Math.min(settled, c ? modelResidualOklab(c.gradient, s) : Infinity) > settles)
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
  /** …and by this much per overlay, on average over the stack: a layer is a gradient more in
   *  the file and a fill more on the shape. */
  layerMinImprove: number
  /** What one overlay must gain the region to be tried at all; whether the stack it ends pays
   *  is asked of the stack (`layerMinImprove` per overlay on average). */
  layerMinStep: number
  /** Fewer full-region samples than this and the region keeps its single model: on a small
   *  shape one ramp is not told from a blend by eye. */
  layerMinSamples: number
  /** …and so does a region under this share of the image: what its layers could gain the
   *  picture is a rounding error. */
  layerMinShare: number
  /** What each layer must gain the PICTURE on average: the region's mean CIE76 gain times its
   *  share of the image, over the number of overlays. When the whole stack does not pay, the
   *  longest stack on the way that did is kept. */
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
  // Low, so the prices below decide and not this trigger: at 0.012 a radial whose centre was
  // searched for left kraken just under it, and the stack that rendered clearly closer was
  // never tried (0.81 → 1.24 ΔE).
  glowTrigger: 0.006,
  // Until §47.8 a layer was the region's outline once more in the file, and these read 1.0
  // for the stack and 0.5 for every overlay. A layer is now a gradient and a `<use>`, so the
  // stack has to buy half a ΔE over its region and 0.2 per overlay on average; one overlay is
  // tried when it gains 0.1, and whether the stack it ends pays is asked of the stack.
  glowMinGain: 0.5,
  layerMinImprove: 0.2,
  layerMinStep: 0.1,
  layerMinSamples: 600,
  layerMinShare: 0.01,
  // Set while a layer copied its outline (a Fluent emoji's two face pieces took five overlays
  // and 146 nodes for 0.23 ΔE over the picture). The nodes are gone (§47.8); what a layer
  // costs now is a fill more on the shape. On the 109 colour Fluent emoji 0.15 keeps about
  // 260 overlays at 1.00 ΔE, 0.05 keeps 474 at 0.89 and 0 keeps 900 at 0.84 (§47.9).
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
      return (
        gain >= opts.glowMinGain &&
        gain >= opts.layerMinImprove * count &&
        gain * Math.min(1, share) >= opts.layerMinPictureGain * count
      )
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
          if (lab - now < opts.layerMinStep) return false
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

/** The radial centre search (`radialCentre`): the samples it reads, the radius bins its
 *  criterion pools them in, the grid it starts from (per axis, over the samples' box widened by
 *  one box size on every side), and where its compass search stops. */
const CENTRE_SAMPLES = 512
const CENTRE_KNOTS = 24
const CENTRE_GRID = 9
const CENTRE_GRID_EVERY = 4
const CENTRE_STARTS = 2
const CENTRE_POLISH_FITS = 12
const CENTRE_POLISH_FIRST = 2
const CENTRE_POLISH_SAMPLES = 2048
const CENTRE_STEP_FLOOR = 0.25
const CENTRE_SEARCH_FLOOR = 1
const CENTRE_EVALS = 60
const COMPASS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
]

/**
 * Where a radial's centre is: the point from which the colour is a function of the distance
 * alone. The criterion is what a profile of any shape leaves of the colours around the point
 * (a linear spline of `CENTRE_KNOTS` knots over the radii the samples span, fitted by least
 * squares), so it needs no stops and costs one pass over a subsample. A grid over the box and
 * one box size beyond it ranks the starts; each start and the caller's best guess then runs a
 * compass search whose step doubles after a move and halves after none. The full fit (stops,
 * residual) is made by the caller, at the point this returns.
 */
function radialCentre(
  s: RegionSamples,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  guesses: readonly (readonly [number, number])[],
): [number, number] {
  const stride = Math.max(1, Math.floor(s.n / CENTRE_SAMPLES))
  const m = Math.ceil(s.n / stride)
  const xs = new Float64Array(m)
  const ys = new Float64Array(m)
  const cs = new Float64Array(m * 3)
  for (let j = 0, i = 0; j < m; j++, i += stride) {
    xs[j] = s.xs[i]
    ys[j] = s.ys[i]
    cs[3 * j] = s.rs[i]
    cs[3 * j + 1] = s.gs[i]
    cs[3 * j + 2] = s.bs[i]
  }
  // The profile is a linear spline over the radii the samples span, `CENTRE_KNOTS` knots, fitted
  // by least squares (hat basis: a tridiagonal system per channel); the criterion is what it
  // leaves. Piecewise-constant bins would charge a steep profile its slope across every bin.
  const K = CENTRE_KNOTS
  const d = new Float64Array(m)
  const diag = new Float64Array(K)
  const off = new Float64Array(K)
  const rhs = new Float64Array(K * 3)
  const cp = new Float64Array(K)
  const dp = new Float64Array(K)
  // `every` reads every k-th sample: the grid ranks its nodes on a quarter of them.
  const totals = [0, 0, 0, 0, 0]
  for (const every of [1, CENTRE_GRID_EVERY]) {
    for (let j = 0; j < m; j += every) {
      for (let c = 0; c < 3; c++) totals[every] += cs[3 * j + c] * cs[3 * j + c]
    }
  }
  const spread = (cx: number, cy: number, every = 1): number => {
    let lo = Infinity
    let hi = -Infinity
    for (let j = 0; j < m; j += every) {
      const dx = xs[j] - cx
      const dy = ys[j] - cy
      const v = Math.sqrt(dx * dx + dy * dy)
      d[j] = v
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    diag.fill(1e-6)
    off.fill(0)
    rhs.fill(0)
    const k = (K - 1 - 1e-9) / (hi - lo || 1)
    for (let j = 0; j < m; j += every) {
      const t = (d[j] - lo) * k
      const a = Math.floor(t)
      const f = t - a
      const g = 1 - f
      diag[a] += g * g
      diag[a + 1] += f * f
      off[a] += g * f
      for (let c = 0; c < 3; c++) {
        const v = cs[3 * j + c]
        rhs[3 * a + c] += g * v
        rhs[3 * (a + 1) + c] += f * v
      }
    }
    // Thomas: the least-squares fit leaves Σy² − bᵀx.
    let explained = 0
    for (let c = 0; c < 3; c++) {
      cp[0] = off[0] / diag[0]
      dp[0] = rhs[c] / diag[0]
      for (let q = 1; q < K; q++) {
        const den = diag[q] - off[q - 1] * cp[q - 1]
        cp[q] = off[q] / den
        dp[q] = (rhs[3 * q + c] - off[q - 1] * dp[q - 1]) / den
      }
      let x = dp[K - 1]
      explained += rhs[3 * (K - 1) + c] * x
      for (let q = K - 2; q >= 0; q--) {
        x = dp[q] - cp[q] * x
        explained += rhs[3 * q + c] * x
      }
    }
    return (totals[every] - explained) / Math.ceil(m / every)
  }

  const w = Math.max(maxX - minX, 4)
  const h = Math.max(maxY - minY, 4)
  const x0 = minX - w
  const y0 = minY - h
  const gx = (3 * w) / (CENTRE_GRID - 1)
  const gy = (3 * h) / (CENTRE_GRID - 1)
  // The best few grid nodes and the caller's own guesses each start a search: the criterion
  // has a long curved valley for a ring the region holds only a slice of, and one start in
  // the wrong valley stays there.
  const starts: { x: number; y: number; v: number }[] = []
  const offer = (x: number, y: number): void => {
    const v = spread(x, y, CENTRE_GRID_EVERY)
    if (starts.length < CENTRE_STARTS || v < starts[starts.length - 1].v) {
      starts.push({ x, y, v })
      starts.sort((a, b) => a.v - b.v)
      if (starts.length > CENTRE_STARTS) starts.pop()
    }
  }
  for (let a = 0; a < CENTRE_GRID; a++) for (let b = 0; b < CENTRE_GRID; b++) offer(x0 + a * gx, y0 + b * gy)
  let guess = { x: guesses[0][0], y: guesses[0][1], v: spread(guesses[0][0], guesses[0][1]) }
  for (const [x, y] of guesses.slice(1)) {
    const v = spread(x, y)
    if (v < guess.v) guess = { x, y, v }
  }
  const seeds = [...starts.map(({ x, y }) => ({ x, y, v: spread(x, y) })), guess]
  let cx = seeds[0].x
  let cy = seeds[0].y
  let best = seeds[0].v
  for (const seed of seeds) {
    let px = seed.x
    let py = seed.y
    let pv = seed.v
    // A pattern search that doubles its step after a move and halves it after none, so it
    // can follow the valley instead of crawling along it at the step it last shrank to.
    let sx = gx / 2
    let sy = gy / 2
    let evals = 0
    while (Math.max(sx, sy) > CENTRE_SEARCH_FLOOR && evals < CENTRE_EVALS) {
      let moved = false
      for (const [dx, dy] of COMPASS) {
        evals++
        const v = spread(px + dx * sx, py + dy * sy)
        if (v < pv) {
          pv = v
          px += dx * sx
          py += dy * sy
          moved = true
          break
        }
      }
      if (moved) {
        sx = Math.min(sx * 2, gx)
        sy = Math.min(sy * 2, gy)
      } else {
        sx /= 2
        sy /= 2
      }
    }
    if (pv < best) {
      best = pv
      cx = px
      cy = py
    }
  }
  return [cx, cy]
}

/**
 * Try a handful of candidate centers (centroid, bbox center, the extreme-luma
 * pixels), fit color as a 1-D linear function of distance-from-center at each,
 * and keep the best. A linear ramp is the limit of a radial whose center is far
 * away, so this also catches near-linear cases — model selection picks whichever
 * residual is lower.
 */
function fitRadial(
  s: RegionSamples,
  mx: number,
  my: number,
  search: (candidate: RadialFit | null) => boolean = () => true,
): RadialFit | null {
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
  if (!search(best)) return best
  // None of those is the centre of a ring the frame cuts off, or of a field whose brightest
  // sample sits on a plateau: radial-glow (one authored radial on a rect) fitted its rings at
  // (196, 379) against an authored (430, 430), left 0.08 Oklab on every union, and came back as
  // three regions and a layer where one rect and one gradient were drawn. So the centre is also
  // searched for, and kept when its full fit is the better one.
  const [sx, sy] = radialCentre(s, bbMinX, bbMaxX, bbMinY, bbMaxY, centers)
  const sub = strideOf(s, CENTRE_POLISH_SAMPLES)
  let searched = fitRadialAt(sub, sx, sy)
  // The search's criterion pools the profile in bins, so its optimum can sit a few pixels off
  // the full fit's; the last pixels are walked on the full fit itself.
  let fits = 0
  for (let step = CENTRE_POLISH_FIRST; searched && step >= CENTRE_STEP_FLOOR && fits < CENTRE_POLISH_FITS; ) {
    let moved = false
    for (const [dx, dy] of COMPASS.slice(0, 4)) {
      fits++
      const f = fitRadialAt(sub, searched.gradient.cx + dx * step, searched.gradient.cy + dy * step)
      if (f && f.residual < searched.residual) {
        searched = f
        moved = true
        break
      }
    }
    if (!moved) step /= 2
  }
  if (searched && sub !== s) searched = fitRadialAt(s, searched.gradient.cx, searched.gradient.cy)
  if (searched && (!best || searched.residual < best.residual)) best = searched
  return best

  function fitRadialAt(samples: RegionSamples, cx: number, cy: number): RadialFit | null {
    const n = samples.n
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
    const stops = stopsAlong(param, samples.rs, samples.gs, samples.bs, n)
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
