// Where two traces differ most, for /labs/ab's "Zoom to change".
//
// The heat says it too, but on a 2048 raster a change of a few pixels is a speck in a 300 px box,
// and finding it by hand in every row is most of the work of a review. Pure (no DOM), so the
// search is testable headless.

import type { Pixels } from './abSource.ts'

/** A square part of a picture, in shares of its WIDTH: its middle, and its side. */
export interface Focus {
  x: number
  y: number
  size: number
}

/** The picture is read in this many cells across… */
const CELLS = 128
/** …and the change is the square of this many cells with most of it in. */
const WINDOW = 8
/** The square shown around it: wide enough to tell what part of the picture it is. */
const SHOWN = 0.22

/** The square around the place two renders of one size differ most; null where they do not. */
export function whereDifferent(a: Pixels, b: Pixels): Focus | null {
  if (a.width !== b.width || a.height !== b.height) return null
  const { width, height } = a
  const cell = Math.max(1, width / CELLS)
  const [nx, ny] = [Math.ceil(width / cell), Math.ceil(height / cell)]
  // Summed-area table over the cells.
  const sum = new Float64Array((nx + 1) * (ny + 1))
  for (let y = 0; y < height; y++) {
    const row = (Math.min(ny - 1, Math.floor(y / cell)) + 1) * (nx + 1)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const d =
        Math.abs(a.data[i] - b.data[i]) +
        Math.abs(a.data[i + 1] - b.data[i + 1]) +
        Math.abs(a.data[i + 2] - b.data[i + 2])
      if (d > 0) sum[row + Math.min(nx - 1, Math.floor(x / cell)) + 1] += d
    }
  }
  for (let y = 1; y <= ny; y++)
    for (let x = 1; x <= nx; x++)
      sum[y * (nx + 1) + x] += sum[y * (nx + 1) + x - 1] + sum[(y - 1) * (nx + 1) + x] - sum[(y - 1) * (nx + 1) + x - 1]
  const [wx, wy] = [Math.min(WINDOW, nx), Math.min(WINDOW, ny)]
  let most = 0
  let at: Focus | null = null
  for (let y = 0; y + wy <= ny; y++)
    for (let x = 0; x + wx <= nx; x++) {
      const v =
        sum[(y + wy) * (nx + 1) + x + wx] -
        sum[y * (nx + 1) + x + wx] -
        sum[(y + wy) * (nx + 1) + x] +
        sum[y * (nx + 1) + x]
      if (v > most) {
        most = v
        at = { x: ((x + wx / 2) * cell) / width, y: ((y + wy / 2) * cell) / width, size: SHOWN }
      }
    }
  return at
}
