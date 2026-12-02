// Reading a gradient: the colour (and opacity) a linear or radial gradient paints at a point,
// and the composite of a base paint with translucent overlays above it. Shared by the fits
// (gradient.ts, paintLayers.ts), the segmenter's vetoes and the boundary solve, and written to
// agree with the rasterizer (render/raster.ts), so a fit's residual is what the render shows.

import type { GradientFill, GradientStop } from '../path/types'

/** Flat sample columns for a region (parallel arrays, length `n`). */
export interface RegionSamples {
  xs: Float64Array
  ys: Float64Array
  rs: Float64Array
  gs: Float64Array
  bs: Float64Array
  n: number
}

export const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v)
export const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t)

const hex2 = (n: number): string => {
  const s = Math.round(clamp255(n)).toString(16)
  return s.length < 2 ? '0' + s : s
}

/** Three 0–255 channels → '#rrggbb'. */
export function channelsToHex(r: number, g: number, b: number): string {
  return '#' + hex2(r) + hex2(g) + hex2(b)
}

const hexCache = new Map<string, [number, number, number]>()
/** Read per sample and per fit, so it is remembered: parsing alone was a third of a gradient trace.
 *  Callers read the result and never write to it. */
export const hexToRgb3 = (hex: string): [number, number, number] => {
  const known = hexCache.get(hex)
  if (known) return known
  if (hexCache.size >= 4096) hexCache.clear()
  const rgb: [number, number, number] = [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ]
  hexCache.set(hex, rgb)
  return rgb
}

/** Interpolate a stop list at parameter t∈[0,1] (sRGB, SVG-pad behaviour). */
export function interpStops(stops: GradientStop[], t: number): [number, number, number] {
  let a = stops[0]
  let b = stops[stops.length - 1]
  if (t <= a.offset) return hexToRgb3(a.color)
  if (t >= b.offset) return hexToRgb3(b.color)
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i].offset && t <= stops[i + 1].offset) {
      a = stops[i]
      b = stops[i + 1]
      break
    }
  }
  const span = b.offset - a.offset || 1
  const k = (t - a.offset) / span
  const ca = hexToRgb3(a.color)
  const cb = hexToRgb3(b.color)
  return [ca[0] + (cb[0] - ca[0]) * k, ca[1] + (cb[1] - ca[1]) * k, ca[2] + (cb[2] - ca[2]) * k]
}

/**
 * SVG radial-gradient offset t∈[0,1] at (x,y) for circle (cx,cy,r) with focal
 * point (fx,fy). Mirrors the rasterizer's `focalOffset` (raster.ts) exactly, so
 * a fit's measured residual matches what the renderer paints. With the focal at
 * the centre it reduces to `distance/r`.
 */
export function radialParamT(cx: number, cy: number, r: number, fx: number, fy: number, x: number, y: number): number {
  const rr = r || 1
  if (Math.hypot(fx - cx, fy - cy) <= 1e-6) return clamp01(Math.hypot(x - cx, y - cy) / rr)
  // Largest ω with P on the circle centred F+ω(C−F) of radius ω·r (the SVG focal
  // construction): the largest non-negative quadratic root.
  const cfx = cx - fx
  const cfy = cy - fy
  const pfx = x - fx
  const pfy = y - fy
  const A = cfx * cfx + cfy * cfy - rr * rr
  const Bc = -2 * (pfx * cfx + pfy * cfy)
  const C0 = pfx * pfx + pfy * pfy
  if (Math.abs(A) < 1e-9) {
    // Focal on the circle (rare): linear ramp along the ray.
    return clamp01(Math.abs(Bc) < 1e-9 ? 0 : C0 / -Bc)
  }
  const disc = Bc * Bc - 4 * A * C0
  if (disc < 0) return 1
  const sq = Math.sqrt(disc)
  const big = Math.max((-Bc + sq) / (2 * A), (-Bc - sq) / (2 * A))
  const small = Math.min((-Bc + sq) / (2 * A), (-Bc - sq) / (2 * A))
  return clamp01(big >= 0 ? big : small >= 0 ? small : 1)
}

/**
 * Scalar gradient parameter t∈[0,1] at (x,y) for any gradient, focal-aware for
 * radials. Shared by the fit-time samplers and the segmenter's profile-gap
 * test (segment.ts) so both agree with the rasterizer's `makeRadialPaint`.
 */
export function gradientParamT(g: GradientFill, x: number, y: number): number {
  if (g.type === 'linear') {
    const dx = g.x2 - g.x1
    const dy = g.y2 - g.y1
    const len2 = dx * dx + dy * dy || 1
    return clamp01(((x - g.x1) * dx + (y - g.y1) * dy) / len2)
  }
  return radialParamT(g.cx, g.cy, g.r, g.fx ?? g.cx, g.fy ?? g.cy, x, y)
}

/** Evaluate any fitted gradient's colour at point (x, y), in pixel space. */
export function sampleGradient(g: GradientFill, x: number, y: number): [number, number, number] {
  return interpStops(g.stops, gradientParamT(g, x, y))
}

/** Stop interpolation including opacity (alpha), matching raster.ts sampleStops. */
function interpStopsRGBA(stops: GradientStop[], t: number): [number, number, number, number] {
  const sorted = stops.length > 1 ? [...stops].sort((p, q) => p.offset - q.offset) : stops
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const at = (s: GradientStop): [number, number, number, number] => {
    const [r, g, b] = hexToRgb3(s.color)
    return [r, g, b, s.opacity ?? 1]
  }
  if (t <= first.offset) return at(first)
  if (t >= last.offset) return at(last)
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (t >= a.offset && t <= b.offset) {
      const span = b.offset - a.offset || 1
      const k = (t - a.offset) / span
      const ca = at(a)
      const cb = at(b)
      return [
        ca[0] + (cb[0] - ca[0]) * k,
        ca[1] + (cb[1] - ca[1]) * k,
        ca[2] + (cb[2] - ca[2]) * k,
        ca[3] + (cb[3] - ca[3]) * k,
      ]
    }
  }
  return at(last)
}

/** A gradient's colour and alpha at (x, y), alpha from per-stop opacity. Matches
 *  the rasterizer's `sampleStops`. */
export function sampleGradientRGBA(g: GradientFill, x: number, y: number): [number, number, number, number] {
  return interpStopsRGBA(g.stops, gradientParamT(g, x, y))
}

/**
 * A paint no single SVG gradient can hold: an opaque base and translucent gradients laid over
 * it, bottom to top. Each overlay is one colour whose opacity runs along its own line or
 * radius, so the stack blends several colours in several directions at once. SVG composites
 * it natively (each overlay is the region's shape again, filled with its gradient).
 */
export interface GlowStack {
  /** Opaque base paint. */
  base: GradientFill
  /** Translucent gradients layered above the base, bottom-to-top. */
  overlays: GradientFill[]
}

/** Composite a stack at (x, y): opaque base, then each overlay alpha-over. Mirrors raster.ts
 *  `compositeItem` (straight alpha-over), so a fit measures what is rendered. */
export function sampleGlowStack(stack: GlowStack, x: number, y: number): [number, number, number] {
  const base = sampleGradient(stack.base, x, y)
  let R = base[0]
  let G = base[1]
  let B = base[2]
  for (const ov of stack.overlays) {
    const [or, og, ob, a] = sampleGradientRGBA(ov, x, y)
    const ia = 1 - a
    R = or * a + R * ia
    G = og * a + G * ia
    B = ob * a + B * ia
  }
  return [R, G, B]
}
