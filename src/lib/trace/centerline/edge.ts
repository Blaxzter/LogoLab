// The ink's edge as points: every pixel it runs through, as the point of the edge nearest its
// centre with the outward normal. A pixel covered by the share c is cut by a straight edge whose
// distance from the centre follows from c and the normal exactly, so on a stroke drawn without
// noise the points lie on the authored edge to a few hundredths of a pixel.

import type { CoverageField } from './profile.ts'

/** Points on the ink's edge, with its outward normal. */
export interface EdgePoints {
  n: number
  x: Float64Array
  y: Float64Array
  nx: Float64Array
  ny: Float64Array
}

/** Signed distance (inside positive) from a pixel's centre to a straight edge of unit normal
 *  (`a` ≥ `b` its absolute components) that covers `c` of the pixel. */
function edgeOffset(c: number, a: number, b: number): number {
  const m = c < 0.5 ? c : 1 - c
  // The coverage lost to the corner triangle, then the strip.
  const s = m < b / (2 * a) ? (a + b) / 2 - Math.sqrt(2 * a * b * m) : (0.5 - m) * a
  return c < 0.5 ? -s : s
}

/** Every pixel the edge runs through, as the point of the edge nearest its centre. */
export function edgePoints(f: CoverageField, skip: Uint8Array | null): EdgePoints {
  const { width: w, height: h, cov } = f
  const out: number[] = []
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : cov[y * w + x])
  const nearFill = (x: number, y: number): boolean => {
    if (!skip) return false
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const [px, py] = [x + dx, y + dy]
        if (px >= 0 && py >= 0 && px < w && py < h && skip[py * w + px]) return true
      }
    return false
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = cov[y * w + x]
      if (c <= 0.02) continue
      if (c >= 0.98) {
        // An edge that falls between two pixels leaves no partly covered one.
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ])
          if (at(x + dx, y + dy) <= 0.02 && !nearFill(x, y)) out.push(x + 0.5 + dx / 2, y + 0.5 + dy / 2, dx, dy)
        continue
      }
      const gx =
        2 * (at(x + 1, y) - at(x - 1, y)) + at(x + 1, y - 1) - at(x - 1, y - 1) + at(x + 1, y + 1) - at(x - 1, y + 1)
      const gy =
        2 * (at(x, y + 1) - at(x, y - 1)) + at(x - 1, y + 1) - at(x - 1, y - 1) + at(x + 1, y + 1) - at(x + 1, y - 1)
      const g = Math.hypot(gx, gy)
      if (g < 1.5 || nearFill(x, y)) continue
      const nx = -gx / g
      const ny = -gy / g
      const [ax, ay] = [Math.abs(nx), Math.abs(ny)]
      const s = edgeOffset(c, Math.max(ax, ay), Math.min(ax, ay))
      out.push(x + 0.5 + s * nx, y + 0.5 + s * ny, nx, ny)
    }
  const n = out.length / 4
  const e: EdgePoints = {
    n,
    x: new Float64Array(n),
    y: new Float64Array(n),
    nx: new Float64Array(n),
    ny: new Float64Array(n),
  }
  for (let i = 0; i < n; i++) {
    e.x[i] = out[4 * i]
    e.y[i] = out[4 * i + 1]
    e.nx[i] = out[4 * i + 2]
    e.ny[i] = out[4 * i + 3]
  }
  return e
}
