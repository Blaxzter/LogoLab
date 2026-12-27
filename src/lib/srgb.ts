// The sRGB transfer curve, in arithmetic that gives the same bits on every machine.
//
// `Math.pow` and `**` are the platform's C library in V8, and their last bits differ between
// Windows and Linux Node (issue #73, benchmarks §48: a cube in curveFit.ts did the damage there,
// and this curve held the same kind of power). ECMAScript pins only + - * / and sqrt to the bit,
// so the curve is built from those. exp(2.4 * log(x)) agrees between the two x64 builds but not
// on arm64.
// `test/deterministic-math.test.ts` keeps other powers off the trace path.

/**
 * x^2.4 as (x · x^0.2)², the fifth root by Newton's method. The start is the tangent at 1,
 * which lies above the root everywhere, so the steps fall until rounding stops them.
 */
function pow24(x: number): number {
  let root = 0.8 + 0.2 * x
  let next = fifthRootStep(x, root)
  while (next < root) {
    root = next
    next = fifthRootStep(x, root)
  }
  const t = x * root
  return t * t
}

function fifthRootStep(x: number, y: number): number {
  const y2 = y * y
  return (4 * y + x / (y2 * y2)) / 5
}

/** sRGB channel → linear light, both 0..1. Exactly 0 at 0 and 1 at 1. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : pow24((c + 0.055) / 1.055)
}

/** Linear light per 8-bit level; the last entry repeats so that `i + 1` is always there. */
export const LINEAR_LEVELS = Float64Array.from({ length: 257 }, (_, v) => srgbToLinear(Math.min(v, 255) / 255))

/** sRGB channel 0..255 → linear light. Whole levels, which is what pixels are, are a lookup. */
export function levelToLinear(v: number): number {
  const i = v | 0
  return i === v && i >= 0 && i <= 255 ? LINEAR_LEVELS[i] : srgbToLinear(v / 255)
}
