// Purpose-built demo scenes for the control info-dialog previews.
//
// The bundled example logos are clean vector-style art (no noise, no specks, no
// midtones), so they can't visibly demonstrate Despeckle, Fidelity, Threshold or
// (on the crisp engine) Smoothing. These scenes are tiny synthetic documents,
// rasterized to source pixels the way lineArtCorpus does — each crafted so ONE
// knob's effect is obvious in the before/after. The same source doc is also
// serialized to an SVG thumbnail so the dialog can show exactly what was traced.
//
// Deterministic (seeded PRNG, no Math.random) so regenerating is a no-op diff.

import type { EditableDoc, PathItem, SubPath } from '../src/lib/path/types.ts'
import { ellipseSubPaths } from '../src/lib/path/model.ts'

export type SceneKey = 'smoothing' | 'despeckle' | 'fidelity' | 'threshold' | 'overlaps'

export interface Scene {
  width: number
  height: number
  doc: EditableDoc
}

/** Small LCG — reproducible across builds (Math.random would churn the output). */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

const INK = '#27303f'
/** Mono traces come back black, so the scenes traced in Mono are drawn in it. */
const BLACK = '#000000'

function rect(x: number, y: number, w: number, h: number): SubPath {
  const corners: [number, number][] = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]
  return { closed: true, nodes: corners.map(([cx, cy]) => ({ x: cx, y: cy, hIn: null, hOut: null, kind: 'corner' })) }
}

function polygon(id: string, fill: string, pts: [number, number][], extra: Partial<PathItem> = {}): PathItem {
  return {
    kind: 'path',
    id,
    fill,
    fillRule: 'nonzero',
    subPaths: [
      { closed: true, nodes: pts.map(([x, y]) => ({ x, y, hIn: null, hOut: null, kind: 'corner' as const })) },
    ],
    visible: true,
    ...extra,
  }
}

/** Smoothing: a small leaf with a rough, pixelated edge, like a bad scan. On a clean
 *  edge every setting draws the same curve, so the edge itself has to be the problem:
 *  None follows each nick, Medium and High draw through more and more of them. */
function smoothingScene(): Scene {
  const N = 72
  const rand = rng(29)
  // The leaf is where two discs overlap; one byte per pixel, no anti-aliasing.
  const inside = (x: number, y: number) => {
    const u = x + 0.5
    const v = y + 0.5
    return (u - 66) ** 2 + (v - 66) ** 2 < 61 * 61 && (u - 6) ** 2 + (v - 6) ** 2 < 61 * 61
  }
  const clean = (x: number, y: number) => (inside(x, y) ? 1 : 0)
  const runs: [number, number, number][] = []
  for (let y = 0; y < N; y++) {
    let start = -1
    for (let x = 0; x <= N; x++) {
      let on = x < N && inside(x, y)
      if (x < N) {
        const around = clean(x - 1, y) + clean(x + 1, y) + clean(x, y - 1) + clean(x, y + 1)
        // Knock out or fill in some of the pixels right on the edge.
        if ((on ? around < 4 : around > 0) && rand() < 0.12) on = !on
      }
      if (on && start < 0) start = x
      if (!on && start >= 0) {
        runs.push([start, y, x - start])
        start = -1
      }
    }
  }
  const leaf = polygon('leaf', BLACK, [])
  leaf.subPaths = runs.map(([x, y, w]) => rect(x, y, w, 1))
  return { width: N, height: N, doc: { viewBox: [0, 0, N, N], items: [leaf] } }
}

/** Despeckle: a mug on a dusty scan. Two sizes of dust, one under the area Medium
 *  drops and one between Medium's and High's, so it clears in two steps. */
function despeckleScene(): Scene {
  const W = 256,
    H = 256
  const rand = rng(5)
  const disc = (cx: number, cy: number, rx: number, ry = rx) => ellipseSubPaths(cx, cy, rx, ry)![0]
  const handle = polygon('handle', BLACK, [], { fillRule: 'evenodd' })
  handle.subPaths = [disc(178, 132, 34), disc(178, 132, 20)]
  const items: PathItem[] = [
    polygon('mug', BLACK, [
      [70, 84],
      [170, 84],
      [164, 196],
      [76, 196],
    ]),
    handle,
  ]
  const dust: { radius: number; count: number }[] = [
    { radius: 1.6, count: 26 },
    { radius: 3.4, count: 12 },
  ]
  for (const { radius, count } of dust) {
    for (let i = 0; i < count; i++) {
      let x = 0,
        y = 0
      // Keep the dust clear of the mug.
      for (let t = 0; t < 40; t++) {
        x = 14 + rand() * 228
        y = 14 + rand() * 228
        if (!(x > 56 && x < 226 && y > 70 && y < 210)) break
      }
      const speck = polygon(`dust-${items.length}`, BLACK, [])
      speck.subPaths = [disc(x, y, radius, radius * (0.8 + rand() * 0.4))]
      items.push(speck)
    }
  }
  return { width: W, height: H, doc: { viewBox: [0, 0, W, H], items } }
}

/** Fidelity: three rings drawn by an unsteady hand, small enough that a pixel shows. The
 *  default makes the outer two round, which strayed by about a pixel; High also the inner one,
 *  which strayed further, and puts all three on one centre. */
function fidelityScene(): Scene {
  const W = 112,
    H = 112
  const ring = (id: string, fill: string, cx: number, cy: number, radius: number, stray: number, turn: number) => {
    const pts: [number, number][] = []
    for (let i = 0; i < 96; i++) {
      const a = (i / 96) * Math.PI * 2
      const r = radius + stray * (0.6 * Math.sin(3 * a + turn) + 0.4 * Math.sin(5 * a + 2 * turn))
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r])
    }
    return polygon(id, fill, pts)
  }
  const items = [
    ring('outer', INK, 56, 56, 47, 1.3, 1),
    ring('middle', '#f4b740', 54, 57, 32, 1.2, 2.5),
    ring('inner', INK, 57, 55.4, 15, 2.2, 4),
  ]
  return { width: W, height: H, doc: { viewBox: [0, 0, W, H], items } }
}

/** Threshold (mono): a left→right grayscale ramp built from stepped-opacity
 *  black strips over white. A higher cutoff keeps more of the lighter side, so
 *  the solid region grows visibly wider. */
function thresholdScene(): Scene {
  const W = 256,
    H = 256
  const strips = 64
  const items: PathItem[] = []
  for (let i = 0; i < strips; i++) {
    const x0 = (i / strips) * W
    const x1 = ((i + 1) / strips) * W
    const opacity = i / (strips - 1) // 0 (white) → 1 (black), left → right
    items.push(
      polygon(
        `strip-${i}`,
        '#000000',
        [
          [x0, 0],
          [x1, 0],
          [x1, H],
          [x0, H],
        ],
        { fillOpacity: opacity },
      ),
    )
  }
  return { width: W, height: H, doc: { viewBox: [0, 0, W, H], items } }
}

/** Region markers: three translucent overlapping circles (like the bloom logo).
 *  With marker seeds on each lobe and overlap, the segmentation keeps every piece
 *  as its own shape instead of fusing the soft overlaps into a neighbour. */
function overlapsScene(): Scene {
  const W = 256,
    H = 256
  // Same colour, semi-transparent: the lobes read as one blue field and the
  // overlaps as darker bands, so the automatic merge fuses them WITHOUT markers
  // — markers then force each lobe + overlap back into its own shape.
  const circle = (i: number, cx: number, cy: number): PathItem => ({
    kind: 'path',
    id: `c${i}`,
    fill: '#3b82f6',
    fillRule: 'nonzero',
    fillOpacity: 0.55,
    subPaths: [ellipseSubPaths(cx, cy, 60, 60)![0]],
    visible: true,
  })
  return {
    width: W,
    height: H,
    doc: {
      viewBox: [0, 0, W, H],
      items: [circle(0, 128, 96), circle(1, 92, 160), circle(2, 164, 160)],
    },
  }
}

export const SCENES: Record<SceneKey, () => Scene> = {
  smoothing: smoothingScene,
  despeckle: despeckleScene,
  fidelity: fidelityScene,
  threshold: thresholdScene,
  overlaps: overlapsScene,
}
