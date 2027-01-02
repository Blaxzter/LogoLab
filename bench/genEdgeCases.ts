// Generates the HANDCRAFTED "difficult case" corpus for the tracer A/B view
// (/labs/ab — AbLab). Each case is authored as a SELF-CONTAINED SVG so the view can
// rasterize it at any input size (the resolution switch) — same vector content, varying
// raster resolution, which is the fair way to check whether the tracer's output is
// scale-stable. Re-run after editing a case:
//
//     node --experimental-strip-types bench/genEdgeCases.ts
//
// The cases split into (1) the tracer work in this repo — posterized-ramp background
// reunification, the colour-class over-merge DELETE risk, near-coincident junction
// crossings (the weld), the render gate; and (2) classic hard cases every tracer
// struggles with — sub-pixel strokes, aliasing, primitive snapping, corners, hole
// topology, translucent overlap. Dev/test only; never bundled.

import { writeFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { Resvg } from '@resvg/resvg-js'

const V = 256 // viewBox side; the file is resolution-independent, this is just the unit grid
const rgb = (r: number, g: number, b: number): string => `rgb(${r},${g},${b})`
const svg = (body: string, defs = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${V}" height="${V}" viewBox="0 0 ${V} ${V}">${defs ? `<defs>${defs}</defs>` : ''}${body}</svg>\n`

// palette
const WHITE = rgb(246, 246, 249)
const INK = rgb(26, 26, 34)
const NAVY = rgb(32, 46, 120)
const GOLD = rgb(226, 170, 40)
const RED = rgb(206, 44, 52)
const BLUE = rgb(42, 60, 200)

/** N-point star polygon points (outer/inner radii), first point up. */
function star(cx: number, cy: number, R: number, r: number, n = 5): string {
  const pts: string[] = []
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n
    const rad = i % 2 === 0 ? R : r
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`)
  }
  return pts.join(' ')
}

// ---------------------------------------------------------------------------
// FILLS, NOT STROKES — why these helpers exist
//
// These cases used to be authored with `stroke` (`<line stroke-width="44">`, `<circle
// fill="none" stroke-width="54">`). That renders identically, but it makes the file useless
// as GROUND TRUTH: a stroked element's visible boundary is the OUTLINE OF THE STROKE (an
// offset curve with joins and caps), not the path in the `d`/`x1..y2` attributes. A
// ground-truth reader handed the centerline would either have to reimplement stroke
// outlining, or — worse — score the centerline and report a confident wrong number.
//
// A stroked line IS a rectangle and a stroked circle IS an annulus, so we just author them
// that way. The pixels are unchanged; the ground truth becomes exact instead of
// approximate, and svgGround.ts can read it with no offset-curve maths at all.
// ---------------------------------------------------------------------------

/** The rectangle a butt-capped stroke of width `w` along (x1,y1)→(x2,y2) actually paints. */
function thickLine(x1: number, y1: number, x2: number, y2: number, w: number): string {
  const dx = x2 - x1,
    dy = y2 - y1
  const len = Math.hypot(dx, dy) || 1
  const px = (-dy / len) * (w / 2),
    py = (dx / len) * (w / 2)
  const p = (x: number, y: number): string => `${x.toFixed(2)},${y.toFixed(2)}`
  return [p(x1 + px, y1 + py), p(x2 + px, y2 + py), p(x2 - px, y2 - py), p(x1 - px, y1 - py)].join(' ')
}

/** A circle as an explicit path (two 180° arcs), so it composes into a multi-subpath ring. */
function circleD(cx: number, cy: number, r: number): string {
  return `M${(cx - r).toFixed(2)},${cy} A${r},${r} 0 1,0 ${(cx + r).toFixed(2)},${cy} A${r},${r} 0 1,0 ${(cx - r).toFixed(2)},${cy} Z`
}

/** The annulus a stroked circle actually paints: outer ring + inner hole, even-odd filled.
 *  A real hole in the winding, which is exactly what the `annulus` case is meant to test. */
function ring(cx: number, cy: number, rCenter: number, w: number, fill: string): string {
  const d = `${circleD(cx, cy, rCenter + w / 2)} ${circleD(cx, cy, rCenter - w / 2)}`
  return `<path d="${d}" fill="${fill}" fill-rule="evenodd"/>`
}

// --- cases ------------------------------------------------------------------
const CASES: { name: string; note: string; make: () => string }[] = [
  {
    name: 'bg-ramp',
    note: 'smooth ramp → posterization bands (backgroundGradient)',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="url(#ramp)"/>`,
        `<linearGradient id="ramp" x1="0" y1="0" x2="${V}" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${rgb(40, 66, 200)}"/><stop offset="1" stop-color="${rgb(206, 70, 44)}"/></linearGradient>`,
      ),
  },
  {
    name: 'bg-ramp-twin',
    note: 'a shape sharing a band colour (colour-class DELETE risk) + a distinct mark',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="url(#ramp)"/>` +
          `<circle cx="184" cy="128" r="33" fill="${rgb(40, 66, 200)}"/>` + // twin of the LEFT band, on the right
          `<circle cx="72" cy="128" r="26" fill="${rgb(30, 170, 70)}"/>`, // a genuinely distinct mark
        `<linearGradient id="ramp" x1="0" y1="0" x2="${V}" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${rgb(40, 66, 200)}"/><stop offset="1" stop-color="${rgb(206, 70, 44)}"/></linearGradient>`,
      ),
  },
  {
    name: 'cross-bars',
    note: 'crossing colour bars → near-coincident junction cluster (weld)',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          `<polygon points="${thickLine(20, 20, 236, 236, 44)}" fill="${RED}"/>` +
          `<polygon points="${thickLine(236, 20, 20, 236, 44)}" fill="${BLUE}"/>`,
      ),
  },
  {
    name: 'concentric',
    note: 'concentric rings → circle snap + concentric-centre / equal-radius solver',
    make: () => {
      const cols = [NAVY, GOLD, NAVY, GOLD, NAVY, GOLD]
      const circles = cols.map((c, i) => `<circle cx="128" cy="128" r="${124 - i * 21}" fill="${c}"/>`).join('')
      return svg(`<rect width="${V}" height="${V}" fill="${WHITE}"/>${circles}`)
    },
  },
  {
    name: 'hairlines',
    note: 'strokes stepping 3px → 0.25px → sub-pixel thin-feature preservation',
    make: () => {
      const ws = [3, 2, 1.5, 1, 0.75, 0.5, 0.25]
      const bars = ws
        .map((w, i) => {
          const cx = V * (0.12 + i * 0.11)
          return `<rect x="${(cx - w / 2).toFixed(2)}" y="25.6" width="${w}" height="204.8" fill="${INK}"/>`
        })
        .join('')
      const diag = `<polygon points="${thickLine(76.8, 0, 179.2, 256, 1)}" fill="${rgb(180, 40, 60)}"/>`
      return svg(`<rect width="${V}" height="${V}" fill="${WHITE}"/>${bars}${diag}`)
    },
  },
  {
    name: 'aa-seam',
    note: 'soft diagonal between two flats → nearest-colour crispness (the sliver)',
    make: () =>
      svg(
        `<polygon points="0,0 256,0 256,204.8 0,64" fill="${rgb(232, 128, 34)}"/>` +
          `<polygon points="0,64 256,204.8 256,256 0,256" fill="${rgb(22, 150, 150)}"/>` +
          `<circle cx="128" cy="128" r="23" fill="${rgb(150, 60, 160)}"/>`,
      ),
  },
  {
    name: 'checker',
    note: 'fine checkerboard (a 2× finer quadrant) → high-frequency aliasing',
    // AUTHORED AS FILLED RECTS, NOT A <pattern> — the pattern principle is the stroke
    // principle (see FILLS, NOT STROKES above): a pattern fill's visible boundary is the
    // TILING, not the host rect's outline, so the <pattern> version was unscorable ground
    // truth (docs/vectorization-benchmarks.md §8.2 — a tracer that correctly recovered the
    // checkerboard was charged with inventing 52px of boundary). Tile sizes are 16/8 (was
    // 18/9) so the coarse grid ALIGNS with the fine quadrant at x=y=128: no square straddles
    // the quadrant edge, nothing is occluded, and the authored outlines ARE the visible
    // edges — the two properties an answer sheet needs.
    make: () => {
      const BEIGE = rgb(220, 214, 198)
      const cell = (x: number, y: number, s: number): string =>
        `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="${INK}"/>`
      const parts: string[] = [`<rect width="${V}" height="${V}" fill="${BEIGE}"/>`]
      for (let ty = 0; ty < 16; ty++) {
        for (let tx = 0; tx < 16; tx++) {
          if (tx >= 8 && ty >= 8) continue // the fine quadrant replaces these tiles
          parts.push(cell(tx * 16, ty * 16, 8), cell(tx * 16 + 8, ty * 16 + 8, 8))
        }
      }
      for (let ty = 0; ty < 16; ty++) {
        for (let tx = 0; tx < 16; tx++) {
          parts.push(cell(128 + tx * 8, 128 + ty * 8, 4), cell(128 + tx * 8 + 4, 128 + ty * 8 + 4, 4))
        }
      }
      return svg(parts.join(''))
    },
  },
  {
    // The §10.1 companion to `checker`: where checker proves the CORNER-TURN veto, this makes
    // the SCALE argument visible. Four adjacent checkerboard bands, cell size shrinking left→
    // right (16 / 12 / 8 / 6px at the 512 default). Cells are ADJACENT — shared straight edges,
    // so they trace clean and square (an isolated <13px square instead traces to a concave
    // "pillow", a pre-existing tiny-loop artifact that would only confuse). With the §9.8 veto
    // OFF the tracer's only guard is gone and you SEE the threshold: the big cells stay sharp
    // (their deviation from a circle already exceeds 1.5px) while the small cells scallop into
    // blobs. Scale-relative ε (localScaleK, §10.1) alone re-sharpens exactly the small ones,
    // by SIZE, no turn test. See the AbLab "Veto off" vs "Veto off + scale-ε" variants.
    name: 'scale-blind',
    note: 'graduated checkerboard bands (16→6px cells) → scale-relative snap tolerance subsumes the corner-turn veto (§10.1)',
    make: () => {
      const BEIGE = rgb(220, 214, 198)
      const parts: string[] = [`<rect width="${V}" height="${V}" fill="${BEIGE}"/>`]
      // Each band is a checkerboard patch of one cell size `s`, viewBox units (×2 at 512px).
      const bands = [
        { x0: 10, x1: 66, s: 8 }, // 16px cells — above the snap threshold, stay sharp
        { x0: 74, x1: 130, s: 6 }, // 12px
        { x0: 138, x1: 194, s: 4 }, // 8px — the §9.8 scallop size
        { x0: 202, x1: 250, s: 3 }, // 6px cells — round hardest without the veto
      ]
      const y0 = 10
      const y1 = 246
      for (const b of bands) {
        const nx = Math.floor((b.x1 - b.x0) / b.s)
        const ny = Math.floor((y1 - y0) / b.s)
        for (let j = 0; j < ny; j++)
          for (let i = 0; i < nx; i++)
            if ((i + j) % 2 === 0)
              parts.push(
                `<rect x="${(b.x0 + i * b.s).toFixed(1)}" y="${(y0 + j * b.s).toFixed(1)}" width="${b.s}" height="${b.s}" fill="${INK}"/>`,
              )
      }
      return svg(parts.join(''))
    },
  },
  {
    name: 'radial-glow',
    note: 'radial vignette → 2-D gradient / glow paint model',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="url(#glow)"/>`,
        `<radialGradient id="glow" cx="0.42" cy="0.42" r="0.75"><stop offset="0" stop-color="${rgb(255, 238, 196)}"/><stop offset="0.5" stop-color="${rgb(198, 184, 162)}"/><stop offset="1" stop-color="${rgb(28, 20, 60)}"/></radialGradient>`,
      ),
  },
  {
    // A colour field no single SVG gradient holds (issue #65): one shape, a solid base and
    // three translucent radial layers lit from three sides, the way a "mesh" blend is written
    // in plain SVG. Every layer is the SAME outline, so the ground truth is one silhouette;
    // what the case tests is the paint — magenta top-left, amber top-right, cyan at the
    // bottom, indigo where none of them reaches. One linear or radial ramp gets one of those
    // directions and loses the other two; traced flat it is contour bands.
    name: 'freeform-blend',
    note: 'one shape under three translucent radial layers → a paint in several directions (layered paint, #65)',
    make: () => {
      const blob = 'M60 28C110 8 190 20 222 70C250 114 240 190 196 222C150 252 74 244 40 204C10 168 14 60 60 28Z'
      const fade = (id: string, cx: number, cy: number, r: number, colour: string, peak: number): string =>
        `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}">` +
        [
          [0, 1],
          [0.3, 0.9],
          [0.55, 0.5],
          [0.8, 0.12],
          [1, 0],
        ]
          .map(([o, a]) => `<stop offset="${o}" stop-color="${colour}" stop-opacity="${(a * peak).toFixed(3)}"/>`)
          .join('') +
        '</radialGradient>'
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          `<path d="${blob}" fill="${rgb(58, 48, 160)}"/>` +
          `<path d="${blob}" fill="url(#ff-a)"/>` +
          `<path d="${blob}" fill="url(#ff-b)"/>` +
          `<path d="${blob}" fill="url(#ff-c)"/>`,
        fade('ff-a', 62, 66, 170, rgb(235, 60, 150), 1) +
          fade('ff-b', 204, 58, 150, rgb(255, 176, 40), 0.95) +
          fade('ff-c', 150, 236, 132, rgb(40, 200, 220), 0.9),
      )
    },
  },
  {
    name: 'gradient-flat',
    note: 'linear gradient bg + crisp flat shapes → render gate (must not absorb)',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="url(#gf)"/>` +
          `<circle cx="87" cy="128" r="38" fill="${WHITE}"/>` +
          `<polygon points="100,87 248,87 174,169" fill="${INK}"/>`,
        `<linearGradient id="gf" x1="0" y1="0" x2="${V}" y2="${V}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${rgb(120, 40, 150)}"/><stop offset="1" stop-color="${rgb(235, 150, 40)}"/></linearGradient>`,
      ),
  },
  {
    name: 'sharp-star',
    note: 'sharp-pointed star → corner detection (points must stay sharp)',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/><polygon points="${star(128, 128, 115, 36)}" fill="${NAVY}"/>`,
      ),
  },
  {
    name: 'annulus',
    note: 'rings with a transparent hole → even-odd winding + alpha',
    make: () => svg(ring(128, 128, 83, 54, RED) + ring(128, 128, 27, 23, rgb(22, 150, 150))),
  },
  {
    // The §0 #10 / issue #10 driver, authored deliberately RED (2026-09-03, the gear-teeth
    // §10.5 pattern: author the missing red number, then fix). The reported witness is
    // `logo-olympic-rings`, whose ring boundaries bend where the black ring crosses yellow
    // and green — and that mark CANNOT be gated: it is authored with `stroke`, so its
    // visible boundary is the stroke OUTLINE and svgGround refuses it outright. Every claim
    // about it is therefore visual. This is the same mechanism authored as FILLED ANNULI,
    // which makes the ground truth exact (see the fills-not-strokes note above).
    //
    // WHY THIS ARRANGEMENT. The defect needs a ring whose FACE is cut by crossings: where a
    // band passes over another, the covered ring's annulus loses a chunk, and what is left
    // is a "C" whose single boundary loop runs outer arc → cap → inner arc → cap. That loop
    // draws its points from BOTH radii, which is precisely what the §1d co-circular snap
    // cannot fit to one circle. Three rings in a row, the middle one painted FIRST so it
    // goes under both neighbours, gives the middle ring 4 such faces and the outer two 2
    // each — the black ring's own regime (two crossing partners).
    //
    // The geometry is the witness's, to the pixel: at the gate's 512px raster this is
    // r 72px, band 16px (olympic-rings @512 is r 73.7, band 14.2), so an arc between two
    // crossings is the same length in the same units and the fit is asked the same question.
    //
    // IN-CASE CONTROL. The fourth ring is IDENTICAL (same rc, same band) and touches
    // nothing. Its loops are single closed edges that go to 1a's disc snap, never to 1d —
    // so it must stay a clean circle through any change here. A fix that buys the crossed
    // rings by loosening the ring test would show up as this one drifting.
    name: 'ring-cross',
    note: 'interlocking filled annuli → co-circular arc snap across crossings (§0 #10), + an untouched ring as control',
    make: () => {
      const RC = 36 // ring centerline radius; ×2 at the 512px gate raster
      const W = 8 // band width (16px @512 — the witness's 14.2px regime)
      const row: [number, number, string][] = [
        [72, 80, NAVY],
        [184, 80, GOLD],
      ]
      // Middle ring FIRST so both neighbours paint over it: its face is cut four times.
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          ring(128, 80, RC, W, RED) +
          row.map(([cx, cy, c]) => ring(cx, cy, RC, W, c)).join('') +
          ring(128, 190, RC, W, BLUE), // control: same ring, no crossings
      )
    },
  },
  {
    name: 'overlap',
    note: 'two translucent discs → layer decomposition (the lens)',
    make: () =>
      svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          `<circle cx="107" cy="128" r="61" fill="${RED}" fill-opacity="0.55"/>` +
          `<circle cx="148" cy="128" r="61" fill="${BLUE}" fill-opacity="0.55"/>`,
      ),
  },
  {
    // The §0 #6b driver — BAR-END CAPS, authored deliberately red (the gear-teeth §10.5
    // pattern: author the missing red number, then fix). The regime was located by a
    // real-pipeline sweep (angle × width × length × sub-pixel phase): at HEAD the loss
    // lives EXACTLY at the narrowest gradeable cap width — 7px @512, the CORNER_MIN_EDGE
    // floor itself — at NON-CRISP AA phases. There the 50%-isophote cap rasterizes
    // ~1px narrower than authored, the cap's staircase run degenerates, and one (or
    // both) cap corners bevel away: recall 0–3 of 4 per bar, while the SAME bar at a
    // crisp integer phase, or 1px wider, traces all 4 corners sub-px. Width 8px+ is
    // phase-robust green (8/8 phases at 0° and 35°) — so the rack pins w7 at MEASURED
    // failing (angle, phase) cells and keeps w10-crisp + w8-worst-phase bars as in-case
    // controls that must stay green through any fix. Phases are authored as center =
    // integer + phase/2 (both axes), the sweep's exact construction. The two narrow
    // bars on the right (6px / 4px @512) sit BELOW the grading floor on purpose: they
    // reproduce the user-visible pointed/nubbed-end regime (hairlines @512) without
    // adding gradeable corners — including the §10.2 anatomy (a ≤4px cap + both 90°
    // shoulders as ONE contiguous sub-threshold cluster → one apex).
    name: 'bar-caps',
    note: 'butt-capped 7px bars at AA-losing phases + w8/w10 controls → cap corner recall (§0 #6b)',
    make: () => {
      const bar = (x1: number, y1: number, x2: number, y2: number, w: number): string =>
        `<polygon points="${thickLine(x1, y1, x2, y2, w)}" fill="${INK}"/>`
      const rot = (cx: number, cy: number, deg: number, halfLen: number, w: number): string => {
        const a = (deg * Math.PI) / 180
        const dx = Math.cos(a) * halfLen
        const dy = Math.sin(a) * halfLen
        return bar(cx - dx, cy - dy, cx + dx, cy + dy, w)
      }
      // Rotated bars author w=3.51 (7.02px @512): at exactly 3.5 the GT polygon's
      // short side computes 6.99…px from float normalization and CORNER_MIN_EDGE 7
      // silently drops the whole cap from grading — the red bars would grade n/a.
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          // w7 @512 red rack — measured per-bar recall at HEAD in the comment
          rot(22.125, 60.125, 90, 15, 3.5) + // vertical, phase .25
          rot(150.125, 22.125, 0, 15, 3.5) + // horizontal, phase .25
          rot(75.065, 150.065, 15, 15, 3.51) + // 15°, phase .13 (verified: cap MELTS, 2 lost)
          rot(75.25, 105.25, 15, 15, 3.51) + // 15°, phase .5 (sweep's worst cell, 0/4)
          rot(75.44, 195.44, 15, 15, 3.51) + // 15°, phase .88
          rot(130.25, 105.25, 45, 15, 3.51) + // 45°, phase .5
          rot(185.315, 105.315, 65, 15, 3.51) + // 65°, phase .63
          rot(185, 185, 65, 15, 3.51) + // 65°, integer phase (not only AA phases lose)
          // in-case controls — green at HEAD, must STAY green through any fix
          rot(58, 60, 90, 25, 5) + // w10, crisp phase
          rot(130.25, 150.25, 35, 15, 4.01) + // w8 at the worst w7 phase
          // BELOW the grading floor — visual repro of the pointed-end regime only
          bar(222, 35, 222, 85, 3) + // 6px @512
          bar(236, 35, 236, 85, 2), // 4px
      )
    },
  },
  {
    // The CONTRAST-RANK driver (user-reported 2026-07-30 on the Affinity Designer mark in
    // /labs/gallery): a LOW-contrast boundary that terminates on a HIGH-contrast edge splits
    // it and pins it at a junction whose position was decided by the weak evidence — so the
    // strong edge tilts (a straight bar bends) or kinks (an arc grows bumps).
    //
    // Authored FLAT on purpose. The mark that exposed it is ramp art traced flat, where the
    // weak boundaries are POSTERIZATION bands — but a posterized ramp cannot be scored
    // against its own answer sheet (the bands are not in the authored SVG; that is why
    // bg-ramp-twin is registered gradients:true and why §13's bulge had no gate). The
    // mechanism does not need a ramp: it needs a weak boundary meeting a strong one. Four
    // FLAT near-colours reproduce exactly that and stay scorable — the bands ARE authored,
    // so every gate applies.
    //
    // The blues are the Affinity mark's own posterized band colours, so the ΔE ladder is the
    // measured regime, not an invented one: ~7.5–8.2 between neighbours against 47–58 for
    // the navy edges — the same clean bimodal split the diagnosis found (bandPullDiag.ts).
    //
    // The mark's tightest pair (#49c9fa/#43c5fa, ΔE 2.7) is deliberately NOT used: authored
    // flat, quantize merges it (MERGE_DISTANCE 10, and §9.7's evidence veto only protects
    // pairs ≥ ΔE 4), so the band would not exist in the trace at all and the case would go
    // red for a known, unrelated reason — measured at authoring, 4 fills instead of 5, p95
    // 25.7px of simply-missing boundary. A ramp supplies the extra evidence that lets 2.7
    // survive in the real mark; flat authored art does not.
    //
    // Rack, each subject crossed by shallow (~7.6°) band boundaries:
    //   bar    — 20px straight bar crossed 3× per flank; the segment pinned BETWEEN two weak
    //            junctions is the image-#3 anatomy (a straight edge fitted to two bad ends).
    //   disc   — rim split by one boundary into two arcs (the §1d co-circular interaction).
    //   plate  — one rounded corner crossed near its start: the arc is isolated between two
    //            weak junctions and joins its straight sides with a tangent break — image #2.
    //   square — the CONTROL: high contrast, no crossing, must stay green through any fix.
    name: 'band-cross',
    note: 'weak colour boundaries terminating on strong edges → contrast-ranked junctions',
    make: () => {
      // The four bands, painted back-to-front; each polygon covers everything below its
      // boundary line, so the visible seams are exactly the three authored diagonals.
      const below = (y0: number, y1: number, fill: string): string =>
        `<polygon points="0,${y0} ${V},${y1} ${V},${V} 0,${V}" fill="${fill}"/>`
      const B1 = rgb(90, 213, 251) // #5ad5fb
      const B2 = rgb(73, 201, 250) // #49c9fa   ΔE(B1,B2) = 7.5
      const B3 = rgb(56, 189, 250) // #38bdfa   ΔE(B2,B3) = 8.2
      const B4 = rgb(40, 176, 247) // #28b0f7   ΔE(B3,B4) = 7.6
      const DEEP = rgb(19, 72, 129) // #134881 — ΔE 47–58 against every band
      // Plate: three sharp corners + ONE quarter arc (r28) at the bottom-left, which
      // boundary C crosses ~4px below its start. Sharp corners: bar 4 + square 4 + plate 3
      // = 11, over the corner gate's CORNER_MIN_COUNT of 10, so that gate stays applicable.
      const plate = `<path d="M140,165 H240 V245 H168 A28,28 0 0,1 140,217 Z" fill="${DEEP}"/>`
      return svg(
        `<rect width="${V}" height="${V}" fill="${B1}"/>` +
          below(62, 96, B2) + // boundary A
          below(132, 166, B3) + // boundary B
          below(196, 230, B4) + // boundary C
          `<polygon points="${thickLine(40, 8, 96, 248, 20)}" fill="${DEEP}"/>` +
          `<circle cx="170" cy="80" r="40" fill="${DEEP}"/>` +
          plate +
          `<rect x="205" y="8" width="40" height="40" fill="${DEEP}"/>`,
      )
    },
  },
  {
    // The §0 #15 driver (the residue §14 named and left open): a junction that IS a real
    // CORNER of the art. §14 places a junction on a fit taken THROUGH it, which is only
    // defined where the strong boundary CONTINUES — at a corner the chord-turn gate
    // correctly refuses (a through fit would round the corner off), and the junction then
    // keeps its INTEGER lattice corner. An edge with one threaded end and one corner-pinned
    // end therefore trades a constant offset for a TILT: on the Affinity mark the 133px top
    // edge went from a uniform offset to 0.66px of swing (measured, §17).
    //
    // The anatomy at its smallest is a sideways WEDGE whose apex sits ON a shallow band
    // seam. The seam's direction lies INSIDE the wedge, so past the apex it runs into the
    // navy and is hidden: it TERMINATES on the corner. Three regions meet at one authored
    // corner (navy, band above, band below) with ΔE ≈ 42–52 / 42–52 / 7.7 — exactly §14's
    // rank, and exactly the branch it refuses. The same seam re-emerges through the wedge's
    // BASE, where §14 does thread it, so each flank is a long strong edge with a
    // corner-pinned end and a threaded end: the tilt anatomy, per unit.
    // (An UP-pointing triangle does not work and the reason is worth recording: a shallow
    // seam through its apex does not enter the downward wedge, so it passes THROUGH — the
    // vertex is degree 4, and on the lattice it splits into two degree-3 junctions ~2px
    // apart whose arms are 2px long. Measured while authoring: `arm 2px < 6`, no verdict.)
    //
    // Cells — the apex half-angle sets how much of the tip the raster erodes, and the two
    // columns put the apex at both ends of a chain (start vs end):
    //   right-pointing 32° / 17° / 45°   left-pointing 45° / 32° / 17°
    //   CONTROL row — the same 32° wedges whose apex is NOT on a seam (the seam crosses a
    //   flank instead): that corner is an interior vertex of one chain, which the §10.6
    //   snap already resolves. Same shape, same seam crossings, only the apex differs — so
    //   a fix that helps the six and moves the two controls is fixing the wrong thing.
    //
    // UNGATED (the `scale-blind` / `wedge-counter` arrangement: genEdgeCases + the A/B lane,
    // not TRUTH_CORPUS). A lattice pin is at most 0.71px by construction, and a whole-case
    // p95 dilutes that far inside tier 0's 2.5 — no case-level tolerance can be RED on this
    // mechanism. The red gate is test/planar-thread.test.ts, which measures the junction
    // against the authored corner it is supposed to be.
    name: 'seam-corner',
    note: 'a band seam terminating ON a corner of the art → the junction IS the corner (§0 #15)',
    make: () => {
      const below = (y0: number, y1: number, fill: string): string =>
        `<polygon points="0,${y0} ${V},${y1} ${V},${V} 0,${V}" fill="${fill}"/>`
      // The Affinity mark's own posterized band ladder (ΔE ≈ 7.5–8.2 between neighbours,
      // 42–52 against the navy) — the measured regime band-cross already uses, extended by
      // one step so four seams fit.
      const B1 = rgb(90, 213, 251)
      const B2 = rgb(73, 201, 250)
      const B3 = rgb(56, 189, 250)
      const B4 = rgb(40, 176, 247)
      const B5 = rgb(24, 163, 243)
      const DEEP = rgb(19, 72, 129)
      /** Sideways isoceles wedge: apex (x,y), body extending `dir` (−1 left / +1 right),
       *  half-angle `half`°, arm length `arm`. */
      const wedge = (x: number, y: number, dir: -1 | 1, half: number, arm: number): string => {
        const t = (half * Math.PI) / 180
        const dx = dir * arm * Math.cos(t)
        const dy = arm * Math.sin(t)
        const p = (px: number, py: number): string => `${px.toFixed(2)},${py.toFixed(2)}`
        return `<polygon points="${p(x, y)} ${p(x + dx, y - dy)} ${p(x + dx, y + dy)}" fill="${DEEP}"/>`
      }
      // All four seams share one shallow slope (0.0472, ~2.7°) — the same weak-boundary
      // regime band-cross uses. S1..S3 carry an apex in each column; S4 carries none.
      const SL = 0.0472
      const seamY = (y0: number, x: number): number => y0 + SL * x
      return svg(
        `<rect width="${V}" height="${V}" fill="${B1}"/>` +
          below(44, 44 + SL * V, B2) + // S1
          below(100, 100 + SL * V, B3) + // S2
          below(156, 156 + SL * V, B4) + // S3
          below(212, 212 + SL * V, B5) + // S4 — crosses the CONTROL wedges' flanks
          wedge(206, seamY(44, 206), -1, 32, 52) +
          wedge(206, seamY(100, 206), -1, 17, 52) +
          wedge(206.5, seamY(156, 206.5), -1, 45, 44) +
          wedge(50, seamY(44, 50), 1, 45, 44) +
          wedge(50, seamY(100, 50), 1, 32, 52) +
          wedge(50.5, seamY(156, 50.5), 1, 17, 52) +
          wedge(206, 228, -1, 32, 52) + // CONTROL — apex off every seam
          wedge(50, 228, 1, 32, 52), // CONTROL
      )
    },
  },
  {
    // The §15.8 driver (user-reported 2026-08-05, /labs/ab on the Instagram wordmark): the
    // top of a script 'a', where the bowl's crown and the stem converge into a thin white
    // COUNTER WEDGE. The wedge is sub-pixel for its last few px, so the lattice fuses its
    // tip into a 2px step — a sharp corner whose one arm is the crown, already turning
    // inside the [SNAP_GAP..SNAP_SPAN] window the §15 tangent pin measures its "arm line"
    // over. The line is then a CHORD, not the boundary's tangent, and pinning a long handle
    // onto it swings the crown px off its own samples (measured on the witness: 29.3° on a
    // 26px handle = 13.1px of control-point movement, ~2px of sag, the counter's white gap
    // closed). Thin converging counters are ordinary letterform anatomy — a, e, g of any
    // wordmark — which is why this is authored as a rack rather than left to the gallery.
    //
    // Each unit is a bowl RING (ink annulus + gold counter, so the counter is its own
    // scored region) whose rim a stem bar grazes as a NEAR-TANGENT chord: `depth` sets how
    // far the chord cuts in, which is what makes the wedge converge slowly enough to pinch
    // out sub-pixel. The three (R, depth, φ) cells are the ones a pipeline sweep measured
    // losing at HEAD (handle-tip movement 5.5 / 5.2 / 3.5px, boundary p95 2.1× worse than
    // with the pass off); the fourth is the in-case CONTROL — the same shape with the stem
    // meeting the rim STEEPLY, where the wedge never goes sub-pixel and the pin is right.
    //
    // NOTE, honestly, and this is why the case is UNGATED (the `scale-blind` arrangement:
    // in genEdgeCases + the A/B lane, not in TRUTH_CORPUS): (a) it is not RED at HEAD on its
    // own aggregate numbers — the worst sag is ~2px over a short arc, which a whole-case p95
    // dilutes to 1.19, inside tier 0's 2.5. The red gate for the mechanism is
    // test/planar-pin.test.ts, which measures the fit against its own evidence. And (b)
    // gating it would ALSO pin an unrelated open defect at a knife edge: @256 the §15
    // displacement pass costs this art 2 of its 20 authored corners (16/20 = exactly the
    // corner gate's 80% floor, both before and after §15.8 — the coarse-end residue named in
    // §15.7). What this rack is for is the pipeline-level and visual witness: measured @512,
    // boundary p95 1.19 → 0.45 and chamfer 0.24 → 0.16 across the fix.
    name: 'wedge-counter',
    note: 'converging counter wedge over a curved crown → tangent-pin arm-line extrapolation (§15.8)',
    make: () => {
      // One 'a'-like unit. `phi` is where the stem's chord meets the rim (deg from the top),
      // `depth` how deep it cuts, `crown` the ink left between counter and rim.
      const unit = (cx: number, cy: number, R: number, depth: number, phi: number): string => {
        const crown = Math.max(1.2, R * 0.16)
        const dy = -Math.max(1, R * 0.15)
        const r = R + dy - crown
        const stemW = Math.max(4, R * 0.45)
        const a = (phi * Math.PI) / 180
        const nx = Math.sin(a)
        const ny = -Math.cos(a)
        // The chord: offset R−depth from the centre along n, running along its perpendicular.
        const ox = cx + nx * (R - depth)
        const oy = cy + ny * (R - depth)
        const dx = -ny
        const dyv = nx
        const L = R * 2.2
        const p = (x: number, y: number): string => `${x.toFixed(2)},${y.toFixed(2)}`
        const stem = [
          p(ox - dx * L * 0.15, oy - dyv * L * 0.15),
          p(ox + dx * L, oy + dyv * L),
          p(ox + dx * L + nx * stemW, oy + dyv * L + ny * stemW),
          p(ox - dx * L * 0.15 + nx * stemW, oy - dyv * L * 0.15 + ny * stemW),
        ].join(' ')
        return (
          `<path d="${circleD(cx, cy, R)} ${circleD(cx, cy + dy, r)}" fill="${INK}" fill-rule="evenodd"/>` +
          `<circle cx="${cx}" cy="${(cy + dy).toFixed(2)}" r="${r.toFixed(2)}" fill="${GOLD}"/>` +
          `<polygon points="${stem}" fill="${INK}"/>`
        )
      }
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          unit(62, 62, 28, 0.8, 65) + // measured: 5.54px of handle-tip movement, p95 0.71 → 1.49
          unit(190.5, 58.5, 22, 0.6, 65) + // 5.22px, p95 0.59 → 1.34 (half-pixel phase)
          unit(62.5, 190.5, 22, 0.6, 75) + // 3.50px, p95 0.38 → 1.45
          unit(190, 190, 26, 2.6, 30), // CONTROL: a steep meeting, no sub-pixel wedge
      )
    },
  },
  {
    // The §10 "driver" case — small SHARP features on the same canvas as a large smooth
    // shape, so one absolute fit tolerance cannot serve both. A 14-tooth gear whose tooth
    // chords are all ≥ 7.5px @512 — above the answer sheet's CORNER_MIN_EDGE grading
    // floor, cleanly raster-resolved — yet whose corners sit 7.5–12.5px apart, inside
    // the wash zone of the fit's FIXED ±4px corner window + 5px apex-merge distance: the
    // detector melts most of them while every boundary px stays sub-tolerance (measured
    // at authoring: chamfer 0.22 / p95 0.78 GREEN, corner recall 21/60 = 35% RED — the
    // distance-blind corner gate is the only one that can see this failure). The corner-
    // turn VETO cannot help (it guards the beautify SNAPS; this loss happens in the FIT),
    // and localScaleK does not move it (snaps again) — this case gates the "still open"
    // bigger half of §10: scale-aware fit ε / detector windows. Where `scale-blind`
    // (ungated, veto-off A/B) argues the snap side, this one GATES the fit side. The big
    // navy disc is the control: same trace settings, generous scale, must stay clean.
    name: 'gear-teeth',
    note: 'small sharp gear teeth + large smooth disc → scale-blind fit ε / corner window (§10.5)',
    make: () => {
      // Trapezoid-tooth gear as one polygon: per tooth root→flank→tip→flank, then the
      // root arc chord to the next tooth. All corners sharp by construction.
      const gear = (cx: number, cy: number, rRoot: number, rTip: number, n: number): string => {
        const pts: string[] = []
        const step = (2 * Math.PI) / n
        for (let i = 0; i < n; i++) {
          const a = -Math.PI / 2 + i * step
          const at = (f: number, r: number): string =>
            `${(cx + r * Math.cos(a + f * step)).toFixed(2)},${(cy + r * Math.sin(a + f * step)).toFixed(2)}`
          pts.push(at(0, rRoot), at(0.15, rTip), at(0.45, rTip), at(0.6, rRoot))
        }
        return pts.join(' ')
      }
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          `<circle cx="168" cy="92" r="62" fill="${NAVY}"/>` +
          `<polygon points="${gear(78, 172, 22, 28, 14)}" fill="${INK}"/>`,
      )
    },
  },
  {
    // Issue #17's anatomy, which no existing fixture carries. `wedge-counter` was measured
    // for it first and does NOT reproduce (max overshoot 0.21px): its wedges pinch out
    // SUB-PIXEL and the lattice fuses them, which is §15.8's mechanism, not this one.
    //
    // Here the counter is fully resolved and still acute: a LENS of two circular arcs, so
    // both arms are CURVED and converge slowly. `snapCornerToArms` fits a straight line to
    // each arm over [SNAP_GAP..SNAP_SPAN] = [3..14]px and intersects them — on a curved arm
    // that line is a CHORD, it leans INTO the lens, and the two chords cross px past the
    // real tip. The shallower the tip, the harder the error multiplies (a slope error
    // divides by tan of the half-angle), which is why the rack sweeps the tip ANGLE as its
    // primary axis rather than size.
    //
    // Each unit is a GOLD lens counter inside an INK disc on white, so the counter is its
    // own scored region with a strong boundary on both flanks. Rotations are per-cell so
    // the tips land at different raster phases and no result is an axis-alignment artifact.
    //
    // The two CONTROLS matter as much as the cells, because the fix must not become "stop
    // reconstructing": the bottom row carries thin INK SPIKES whose tips the raster genuinely
    // ERODES — sharp-star's regime, where reconstructing px past the last labelled pixel is
    // the RIGHT answer (§10.2, corner recall 11/11). A veto that also silences these is
    // fixing the wrong thing.
    name: 'acute-counter',
    note: 'acute LENS counters (two slowly-converging CURVED arms) → apex reconstructed past the ink (#17)',
    make: () => {
      /**
       * A lens of two circular arcs of radius `R` meeting at a full tip angle of `tip`°.
       * Both tips lie on the local y axis, h apart; each arc bulges by sagitta s.
       * From (R−s)² + (h/2)² = R²:  h = 2R·sin(tip/2),  s = R·(1−cos(tip/2)).
       */
      const lens = (cx: number, cy: number, R: number, tip: number, rot: number, fill: string): string => {
        const half = (tip * Math.PI) / 360
        const h = 2 * R * Math.sin(half)
        const r = R.toFixed(3)
        const d =
          `M 0,${(-h / 2).toFixed(3)} A ${r},${r} 0 0 1 0,${(h / 2).toFixed(3)}` +
          ` A ${r},${r} 0 0 1 0,${(-h / 2).toFixed(3)} Z`
        return `<path d="${d}" fill="${fill}" transform="translate(${cx},${cy}) rotate(${rot})"/>`
      }
      /** One rack cell: the ink disc that carries the counter, plus the counter. */
      const unit = (cx: number, cy: number, R: number, tip: number, rot: number): string => {
        const h = 2 * R * Math.sin((tip * Math.PI) / 360)
        return (
          `<circle cx="${cx}" cy="${cy}" r="${(h / 2 + 7).toFixed(2)}" fill="${INK}"/>` +
          lens(cx, cy, R, tip, rot, GOLD)
        )
      }
      /** Isoceles spike, apex (x,y), pointing `rot`° — the ERODED-tip control. */
      const spike = (x: number, y: number, halfDeg: number, arm: number, rot: number): string => {
        const t = (halfDeg * Math.PI) / 180
        const p = (px: number, py: number): string => `${px.toFixed(2)},${py.toFixed(2)}`
        const pts = `${p(0, 0)} ${p(arm * Math.cos(t), -arm * Math.sin(t))} ${p(arm * Math.cos(t), arm * Math.sin(t))}`
        return `<polygon points="${pts}" fill="${INK}" transform="translate(${x},${y}) rotate(${rot})"/>`
      }
      // EVERY CELL MUST RESOLVE AT 256px, or it measures the wrong thing. A lens is
      // 2·R·(1−cos(tip/2)) wide at its middle, and the first draft's 24° cells came to
      // 1.5px @256 — they were dropped WHOLE (authored tip 120–143px from any fitted
      // node, a thin-feature loss, §12's territory) and would have scored this mechanism
      // with another one's failure. The cells below are all ≥ 3.7px wide @256, so the
      // counter survives at every resolution and the only thing under test is where its
      // tip lands.
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          // Row 1 — the tip-angle sweep at ~26 units of length, phases 0/23/47°.
          unit(46, 46, 48, 32, 0) +
          unit(128, 46, 40, 38, 23) +
          unit(210, 46, 34, 44, 47) +
          // Row 2 — the same angles SHORTER, so the [3..14]px arm window covers a larger
          // share of each arc and its chord leans further in (half-pixel phase offsets).
          unit(46.5, 128.5, 30, 38, 11) +
          unit(128.5, 128.5, 24, 44, 67) +
          unit(210.5, 128.5, 20, 56, 90) +
          // Row 3, CONTROLS — eroded ink spikes that MUST still reconstruct past the lattice.
          spike(24, 200, 5, 62, -8) +
          spike(24, 232, 8, 62, 4) +
          // …and the in-case blunt counter, where the chord lean is negligible.
          unit(210, 210, 30, 96, 31),
      )
    },
  },
  {
    // Issue #7's anatomy (the mastercard "needle"): a corner whose arms are CURVED but
    // whose tip is NOT acute — letterform joins. `snapCornerToArms` fits a straight line
    // per arm and intersects; on a curved arm that line is a chord, it leans into the
    // curve, and the intersection slides ALONG the other arm — measured on the mark as a
    // white needle piercing the 'e' stems (apex 2.1–2.9px out along the crossbar) and a
    // crotch apex pushed the WRONG way (away from the notch). §18 is structurally blind
    // here: the move is under its 2.5px floor, or the ray runs ALONG a real edge whose AA
    // fringe reads as coverage (reach ≈ moved). Verified to reproduce before authoring:
    // the same cells traced as a scratch rack show moved 2.81px along-chord at bow 0.92.
    //
    // Two rows, one mechanism each, both arms resolvable at 256 (this rack measures the
    // FIT's apex placement, not §12's thin-feature loss or §15.8's sub-pixel pinch):
    //   • D-COUNTERS (arc × line, the 'e' eye): a circular-segment counter in an ink
    //     block. The flat chord is one arm, the arc the other; the authored corner is the
    //     chord end. The defect is axial overshoot along the chord.
    //   • DISC-UNION CROTCHES (arc × arc, the 'm' crotch): one authored path whose two
    //     circle arcs meet at explicit crossing vertices, so corner recovery can score
    //     them. Both walls are curved; the chords' intersection lands off the bisector.
    // Controls: an eroded straight-arm spike (must KEEP reconstructing far past the
    // lattice — sharp-star's regime) and a right-angle square notch (straight arms, the
    // line model is exact, the fix must not move it).
    name: 'letter-joins',
    note: 'letterform joins — CURVED-arm corners displace the chord-intersection apex (#7)',
    make: () => {
      /** Circular-segment counter: chord `c` wide, bulge `h`, chord along local y=0.
       *  R = (c²/4 + h²) / 2h; corner interior angle at each chord end = asin((c/2)/R). */
      const dseg = (cx: number, cy: number, c: number, h: number, rot: number): string => {
        const R = (c * c) / 4 / (2 * h) + h / 2
        const d = `M ${(-c / 2).toFixed(3)},0 A ${R.toFixed(3)},${R.toFixed(3)} 0 0 1 ${(c / 2).toFixed(3)},0 Z`
        return `<path d="${d}" fill="${GOLD}" transform="translate(${cx},${cy}) rotate(${rot})"/>`
      }
      /** Union of two discs radius `r`, centres (±dc, 0), authored as ONE path whose two
       *  crossing points are explicit vertices (corner recovery needs authored vertices —
       *  a union computed by the renderer would leave the crossings implicit). */
      const lensPair = (cx: number, cy: number, r: number, dc: number, rot: number): string => {
        const yc = Math.sqrt(r * r - dc * dc)
        const d =
          `M 0,${(-yc).toFixed(3)}` +
          ` A ${r},${r} 0 1 0 0,${yc.toFixed(3)}` +
          ` A ${r},${r} 0 1 0 0,${(-yc).toFixed(3)} Z`
        return `<path d="${d}" fill="${INK}" transform="translate(${cx},${cy}) rotate(${rot})"/>`
      }
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          // Row 1 — D-counters at the witness's own scale (mastercard's 'e' eye is
          // 26×9 units @512-for-2) with per-cell rotation phases.
          `<rect x="14" y="18" width="72" height="46" fill="${INK}"/>` +
          dseg(50, 52, 26, 9, 0) +
          `<rect x="100" y="18" width="72" height="46" fill="${INK}"/>` +
          dseg(136, 52, 34, 12, 9) +
          `<rect x="186" y="18" width="60" height="46" fill="${INK}"/>` +
          dseg(216, 52, 20, 8, 31) +
          // Row 2 — disc-union crotches, ink interior angles ~94°/77°/89°.
          lensPair(52, 130, 30, 22, 0) +
          lensPair(140, 130, 24, 15, 17) +
          lensPair(216, 130, 20, 14, 43) +
          // Row 3 — controls.
          `<polygon points="24,236 86,214 86,222" fill="${INK}"/>` +
          `<path d="M 120,200 h 60 v 40 h -60 Z M 145,200 v 14 h 12 v -14 Z" fill="${INK}" fill-rule="evenodd"/>`,
      )
    },
  },
  {
    // Issue #8's anatomy (the ibm mark's dropped ▼): a SMALL SOLID FEATURE, isolated from
    // its neighbours by the art's own white gaps, whose connected component lands under
    // the palette path's `minRegionArea` floor — so despeckleComponents dissolves it into
    // the background and the trace loses a whole region. Measured on the reporting mark:
    // the ▼ is 24 exactly-ink px in a 32px component, eroded to 26 by the mode filter,
    // against a floor of 50 at the default Despeckle dial. It survives every palette
    // COLOUR stage (its ink entry is 11.7% of the image — nowhere near any share floor);
    // only the per-component area floor kills it.
    //
    // The rack sweeps component area ACROSS the floor rather than sitting on one point,
    // because the floor moves with the user's Despeckle dial: five peaks per row at ~20,
    // 30, 40, 48 and 64 raster-px² when rasterized at 512 (the gate's resolution), i.e.
    // four below the default 50px floor and one above it as the in-case control that must
    // be recovered either way. Two rows at a half-raster-pixel phase offset, because
    // §10.7 measured cap/corner survival to be an AA-phase lottery at this scale; row 2 is
    // GOLD so the evidence is exercised on a second accepted palette entry rather than
    // only on the ink↔paper pair.
    //
    // CONTROL, in-case: a shallow (~1.8°) diagonal seam across the bottom third. That is
    // the shrapnel generator the floor exists for — a near-horizontal AA staircase whose
    // pixels snap alternately to either flat, littering the boundary with tiny components.
    // Any rule that revives the peaks must leave those dead, and this case gates BOTH
    // sides at once: the peaks show up as region recovery + boundary error, the seam's
    // shrapnel as node parsimony.
    name: 'peak-drop',
    note: 'small isolated features under the despeckle area floor — dropped whole (#8)',
    make: () => {
      /** Downward triangle of `areaR` raster-px² at 512 (a 256-unit canvas doubles), at
       *  the reporting mark's base/height ratio (7.15 : 9.1). Top edge at y, apex below. */
      const peak = (cx: number, y: number, areaR: number, fill: string): string => {
        const bR = Math.sqrt(2 * areaR * (7.15 / 9.1))
        const bU = bR / 2 / 2 // half-base, authored units
        const hU = bR / (7.15 / 9.1) / 2
        return `<polygon points="${(cx - bU).toFixed(3)},${y} ${(cx + bU).toFixed(3)},${y} ${cx.toFixed(3)},${(y + hU).toFixed(3)}" fill="${fill}"/>`
      }
      const AREAS = [20, 30, 40, 48, 64]
      /** One stripe cell: a bar, a clear gap, the peak, a clear gap, another bar — the ibm
       *  stripe anatomy that isolates the peak into its own connected component. The gaps
       *  are ≥ 7 raster px @512 (the reporting mark's are 8), so no AA bridges them. */
      const cell = (x: number, yTop: number, areaR: number, fill: string, phase: number): string =>
        `<rect x="${x}" y="${yTop}" width="28" height="3.5" fill="${fill}"/>` +
        peak(x + 14 + phase, yTop + 8 + phase, areaR, fill) +
        `<rect x="${x}" y="${yTop + 18}" width="28" height="3.5" fill="${fill}"/>`
      // Four rows at quarter-unit (half raster px @512) phase offsets: §10.7 measured
      // small-feature survival to be an AA-phase lottery at this scale, and one phase would
      // gate one draw of it. Alternating INK/GOLD exercises the evidence on two accepted
      // palette entries rather than only on the ink↔paper pair. The bars are deliberately
      // SHORT: a rack padded with long straight edges measures its padding — the boundary
      // percentiles have to be dominated by the features under test for them to gate.
      const ROWS: [number, string, number][] = [
        [12, INK, 0],
        [56, GOLD, 0.25],
        [100, INK, 0.5],
        [144, GOLD, 0.75],
      ]
      return svg(
        `<rect width="${V}" height="${V}" fill="${WHITE}"/>` +
          ROWS.map(([y, fill, ph]) => AREAS.map((a, i) => cell(8 + i * 49, y, a, fill, ph)).join('')).join('') +
          // CONTROL — the shallow AA seam whose staircase the floor is there to sweep up.
          `<polygon points="0,204 ${V},196 ${V},${V} 0,${V}" fill="${INK}"/>`,
      )
    },
  },
  {
    // Issue #23's anatomy: a corner that IS authored sharp but whose TURN the detector
    // under-reads. `detectCorners` measures the turn as the angle between two CHORDS taken
    // +/-4 POINTS along the RAW integer lattice staircase (it runs in planarAssemble before
    // `presmooth`, which receives its verdict as `pinned`). A +/-4 chord on a staircase has
    // ~atan(0.5/4) = 7 degrees of endpoint quantization error PER ARM, and on a steep
    // diagonal — where a run of collinear lattice steps can fill the whole window — the
    // error is systematic rather than random: the chord snaps to the run's own direction.
    // The reporting witness (`affinity-designer.svg`'s Lambda apex, private corpus,
    // ungated) is authored at exactly 60.0 deg and reads 45.0, against a 60 deg threshold;
    // it is therefore never classified, never reaches `snapCornerToArms`, and keeps a
    // lattice-pinned node 1.54px out. The corpus census (`needleDiag --turns`, 2,934
    // visible authored corners over 128 marks) shows this is not one witness but a
    // monotonic CLIFF toward the threshold: 96.3% recovered at 90-105 deg of authored
    // turn, 55.1% at 60-65.
    //
    // The rack sweeps the one axis that census measured — AUTHORED TURN, 60->100 deg in 5
    // deg rungs — because the defect is a threshold effect and a single angle gates a
    // single draw of it. Each cell is a circular SECTOR, chosen so exactly ONE corner per
    // cell carries the swept angle:
    //   * the apex is the corner under test (turn = the rung, arms 30px @512 — well over
    //     the scorer's CORNER_MIN_EDGE, so it is graded);
    //   * the two arm ends, where a straight radius meets the arc, turn EXACTLY 90 deg in
    //     every cell regardless of the rung — the rack's own in-case control, sitting in
    //     the 96.3%-recovered band, so a fix that shatters or loses easy corners shows up
    //     in the same case;
    //   * the arc itself is tangent-continuous at both ends and contributes no corner.
    // Five bisector rotations per rung (0/18/36/54/72 deg, one lattice period at five
    // samples) put every rung's arms through a spread of staircase orientations, and each
    // cell carries its own quarter-unit (half raster px @512) translation phase, because
    // §10.6/§10.7 measured corner survival at this scale to be an AA-PHASE lottery — the
    // +/-4-point reading in §21.2 is non-monotonic in window size for exactly that reason,
    // so one phase would gate one draw of the lottery.
    //
    // CONTROL, in-case, for the FALSE-POSITIVE side: four plain discs of radius 8/12/18/26
    // px @512 along the bottom row. Reading the turn over a LONGER or evidence-bounded
    // span is the shape a fix is likely to take, and the failure mode of a longer span is
    // minting corners on smooth art — a small enough circle turns a lot over any fixed
    // window. `detectCorners` documents "a smooth shape — even a tiny circle — returns the
    // empty set at the default threshold"; these keep that promise gated, through node
    // parsimony and through the absence of traced sharp corners on them.
    // NOTE (2026-08-21): the reading this rack was authored to gate was measured and
    // REJECTED — see §22. The rack stays: the false-positive control below is exactly what
    // caught the rejected reading at @256, and the sweep is a good corner-recall case in
    // its own right. If a second attempt is made, the four DISCS are not a sufficient
    // smooth control — the defect that killed the first attempt was on ELLIPSES and
    // curvature-varying blends, which a circle-shaped guard cannot see.
    name: 'corner-turns',
    note: 'authored-turn sweep 60-100 deg on rotated sectors — the corner detector turn READING (#23)',
    make: () => {
      const f3 = (v: number): string => v.toFixed(3)
      /** Circular SECTOR with apex at (px,py), authored TURN `t` there, two straight arms
       *  of length `L` about bisector `beta`, closed by the radius-`L` arc between the arm
       *  ends. Interior angle at the apex is 180-t; the arc sweeps the same 180-t, and each
       *  arm end turns exactly 90 deg. */
      const sector = (px: number, py: number, L: number, t: number, beta: number, fill: string): string => {
        const h = (((180 - t) / 2) * Math.PI) / 180
        const b = (beta * Math.PI) / 180
        const ax = px + L * Math.cos(b - h)
        const ay = py + L * Math.sin(b - h)
        const bx = px + L * Math.cos(b + h)
        const by = py + L * Math.sin(b + h)
        return (
          `<path d="M ${f3(px)},${f3(py)} L ${f3(ax)},${f3(ay)}` +
          ` A ${L},${L} 0 0 1 ${f3(bx)},${f3(by)} Z" fill="${fill}"/>`
        )
      }
      // 61 rather than 60 for the lowest rung: an authored turn of exactly 60.0 sits ON
      // the SCORER's own sharp bar (`CORNER_MIN_TURN`), so whether such a corner is even
      // GRADED is a floating-point coin flip — measured, 3 of 5 rung-60 apexes made it into
      // the graded set. 61 is inside the census's 60-65 band and unambiguously gradable.
      // 100 is the high control: a turn no under-read can push below the bar.
      const TURNS = [61, 65, 69, 73, 77, 81, 100]
      const ROTS = [0, 11, 23, 34, 45, 56, 68, 79]
      const L = 13
      const PITCH = 32
      const ORIGIN = 16
      const COLS = 8
      const cells: string[] = []
      for (let i = 0; i < TURNS.length * ROTS.length; i++) {
        // 8 columns against 8 rotations would line up, so the ROTATION index runs on `i`
        // and the RUNG on `i / ROTS.length`: every row is one rung, every column one
        // rotation, and the quarter-unit translation phase below cycles on a period of 4
        // against both.
        const cx = ORIGIN + (i % COLS) * PITCH + ((i * 3) % 4) / 4
        const cy = ORIGIN + Math.floor(i / COLS) * PITCH + ((i * 5) % 4) / 4
        cells.push(sector(cx, cy, L, TURNS[Math.floor(i / ROTS.length)], ROTS[i % ROTS.length], i % 2 ? INK : RED))
      }
      // The four smooth controls fill out the last row.
      const discs = [4, 6, 9, 12].map(
        (r, k) =>
          `<circle cx="${ORIGIN + (1 + 2 * k) * PITCH}" cy="${ORIGIN + 7 * PITCH}" r="${r}" fill="${k % 2 ? INK : RED}"/>`,
      )
      return svg(`<rect width="${V}" height="${V}" fill="${WHITE}"/>` + cells.join('') + discs.join(''))
    },
  },
  {
    // §23's fixture: art with NO CORNERS AT ALL, so any sharp corner the trace asserts on it
    // is invented by construction and the precision gate reads as a plain count.
    //
    // WHY IT HAS TO EXIST, and why the existing corpus could not do this job. §22 shipped a
    // corner-detection change that was green on every gate here and put a visible C⁰ KINK in
    // smooth boundary across ordinary art. Two of the three reasons were metric holes (§22.3)
    // and are fixed by `geomScore.inventedCorners`. The third was a FIXTURE hole: the smooth
    // control that change was calibrated against is four plain DISCS, and a disc cannot
    // exhibit the failure. Measured on the marks that reported it, the sites a bad reading
    // kinks are where the AUTHORED art turns 12–45° per ±1px — a 1–5px radius — and they sit
    // on ELLIPSE ends and on the straight→arc BLEND of a rounded corner, where curvature
    // changes fast but is never discontinuous. A circle has neither property: constant
    // curvature, no blend. So this rack is built entirely out of the two anatomies a disc
    // lacks:
    //   • ELLIPSES at aspect 1:1 → 1:8. The end of a 1:8 ellipse has a ~2.5px radius of
    //     curvature at 512 while its flank is nearly straight — the whole curvature range in
    //     one closed path, with no corner anywhere on it.
    //   • ROUNDED RECTANGLES with corner radii 2 / 3 / 5 / 8 / 12 px @512. Each corner is a
    //     G¹ blend from a dead-straight edge into a tight arc and out again. The 2px radius
    //     is deliberately at the raster's own limit: it is the case where "corner or curve"
    //     is genuinely hard, and where the answer is still CURVE.
    //   • A curvature RAMP (an egg/teardrop) whose radius sweeps continuously, so the rack
    //     is not only testing discrete radii.
    // Two colours and quarter-unit phase offsets, for the same AA-lottery reason as
    // `peak-drop` and `corner-turns`.
    //
    // Read it with `kinkDiag --gate` / the `cornersInvented` term of the truth gate. The bar
    // is ZERO: there is nothing here for a corner to be recovered FROM.
    name: 'smooth-radii',
    note: 'art with no corners at all — ellipse ends and straight→arc blends (#23 precision)',
    make: () => {
      const f3 = (v: number): string => v.toFixed(3)
      /** Rounded rectangle as an explicit path: straight edges joined by quarter-arcs, so
       *  the ground truth carries the blend rather than a renderer-side `rx`. */
      const rrect = (x: number, y: number, w: number, h: number, r: number, fill: string): string => {
        const d =
          `M ${f3(x + r)},${f3(y)} H ${f3(x + w - r)} A ${f3(r)},${f3(r)} 0 0 1 ${f3(x + w)},${f3(y + r)}` +
          ` V ${f3(y + h - r)} A ${f3(r)},${f3(r)} 0 0 1 ${f3(x + w - r)},${f3(y + h)}` +
          ` H ${f3(x + r)} A ${f3(r)},${f3(r)} 0 0 1 ${f3(x)},${f3(y + h - r)}` +
          ` V ${f3(y + r)} A ${f3(r)},${f3(r)} 0 0 1 ${f3(x + r)},${f3(y)} Z`
        return `<path d="${d}" fill="${fill}"/>`
      }
      /** Egg: FOUR quarter-ellipse arcs, the upper pair with semi-minor `top` and the lower
       *  pair with `bot`. The joins are at the extremes — vertical tangent at (cx±rx, cy),
       *  horizontal at (cx, cy∓top/bot) — so every one of them is G¹ and the outline has no
       *  corner anywhere, while the radius of curvature sweeps continuously from the sharp
       *  end to the blunt one. A constant-curvature disc cannot provide that, and the
       *  two-arc version tried first is a LENS with a cusp at each end — exactly the corner
       *  this fixture must not contain. */
      const egg = (cx: number, cy: number, rx: number, top: number, bot: number, fill: string): string =>
        `<path d="M ${f3(cx)},${f3(cy - top)}` +
        ` A ${f3(rx)},${f3(top)} 0 0 1 ${f3(cx + rx)},${f3(cy)}` +
        ` A ${f3(rx)},${f3(bot)} 0 0 1 ${f3(cx)},${f3(cy + bot)}` +
        ` A ${f3(rx)},${f3(bot)} 0 0 1 ${f3(cx - rx)},${f3(cy)}` +
        ` A ${f3(rx)},${f3(top)} 0 0 1 ${f3(cx)},${f3(cy - top)} Z" fill="${fill}"/>`

      const body: string[] = []
      // Row 1–2: ellipses, aspect 1:1 through 1:8, two sizes, both colours.
      const ASPECT = [1, 1.6, 2.5, 4, 6, 8]
      ASPECT.forEach((a, i) => {
        const rx = 20
        const ry = 20 / a
        const cx = 24 + i * 40 + (i % 4) / 4
        body.push(
          `<ellipse cx="${f3(cx)}" cy="${f3(28 + (i % 3) / 4)}" rx="${rx}" ry="${f3(ry)}" fill="${i % 2 ? INK : RED}"/>`,
        )
        // …and the same aspect ratios rotated a quarter turn, so the tight end is scanned
        // along the other lattice axis (the under-read §21 measured is orientation-dependent,
        // and so is anything that replaces it).
        body.push(
          `<ellipse cx="${f3(24 + i * 40 + (i % 3) / 4)}" cy="${f3(76 + (i % 4) / 4)}" rx="${f3(ry)}" ry="${rx}" fill="${i % 2 ? RED : INK}"/>`,
        )
      })
      // Row 3–4: rounded rectangles, corner radius 1 → 6 units (2 → 12 px @512).
      const RADII = [1, 1.5, 2.5, 4, 6]
      RADII.forEach((r, i) => {
        body.push(rrect(14 + i * 48 + (i % 4) / 4, 122, 38, 30, r, i % 2 ? INK : RED))
        // A NARROW one too: 12 units tall, so the two corner blends nearly meet and the
        // straight run between them is only a few px — the regime where a reading that
        // reaches too far starts seeing one feature instead of two.
        body.push(rrect(14 + i * 48 + (i % 3) / 4, 164, 38, 12, Math.min(r, 5.5), i % 2 ? RED : INK))
      })
      // Row 5: curvature ramps.
      for (let i = 0; i < 5; i++)
        body.push(egg(28 + i * 48 + (i % 4) / 4, 214, 16 - i * 1.5, 26 - i * 2, 12 + i * 2, i % 2 ? INK : RED))
      return svg(`<rect width="${V}" height="${V}" fill="${WHITE}"/>` + body.join(''))
    },
  },
  {
    // SHADED SINGLE INK — issue #15. The colour path keeps ONE ink's shading as separate
    // palette entries and CARVES every shape along the line where the nearest-colour
    // assignment flips (measured on a real icon sheet: a disc lost its upper-left arc; 4
    // paths / 191 nodes through colour vs 1 path / 33 nodes through mono).
    //
    // The issue's protocol says this fixture has to exist and be RED before quantize.ts is
    // touched, and it says why a threshold move is almost certainly the wrong axis. This
    // case is built to make that argument MEASURABLE rather than rhetorical, by putting
    // both populations in one image at the same separation:
    //   • the SHADED shapes use the three tones measured on the real sheet — #0f1c13,
    //     #050f06, #15251b, pairwise ΔE76 4.44 / 6.80 / 11.09 — as two-stop ramps inside a
    //     SINGLE authored outline. The truth for each is one shape.
    //   • the CONTROL pair at the bottom is two GENUINELY distinct authored colours at
    //     ΔE 4.63 / RGB 13.4 — flute-flat's ΔE 4.5 regime, whose merge is a gated
    //     region-drop regression. The shaded knife-edge pair sits at ΔE 4.44 / RGB 13.5.
    // The two are within 0.2 ΔE and 0.1 RGB of each other, so any fix that separates them
    // by colour DISTANCE has to thread 0.2 ΔE — the case says so on its face. A real fix
    // needs a different evidence dimension (the issue's hypothesis: shading interleaves
    // within one connected ink mass, authored colours occupy disjoint regions).
    //
    // Each ramp holds its two tones FLAT over most of the shape and transitions across a
    // short band, so every tone keeps a flat interior: `scoreRegions` reads regions off the
    // RASTER and a smooth ramp would make it report dozens of phantom bands (its own
    // bg-ramp caveat). Traced flat (gradients OFF) — the colour path is where the defect is.
    name: 'shaded-ink',
    note: 'one ink with soft shading — the colour path carves it (#15); carries its own ΔE 4.63 distinct-colour control',
    make: () => {
      const f3 = (v: number): string => v.toFixed(3)
      // The three tones measured on the real sheet.
      const T = { mid: '#15251b', dark: '#0f1c13', deep: '#050f06' }
      const PAIRS: [string, string, string][] = [
        ['p0', T.mid, T.dark], // ΔE 4.44 — the knife edge
        ['p1', T.dark, T.deep], // ΔE 6.80
        ['p2', T.mid, T.deep], // ΔE 11.09
      ]
      // Two flat plateaus joined by a short soft transition: shading, not a ramp.
      const defs = PAIRS.map(
        ([id, a, b]) =>
          `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">` +
          `<stop offset="0%" stop-color="${a}"/><stop offset="40%" stop-color="${a}"/>` +
          `<stop offset="60%" stop-color="${b}"/><stop offset="100%" stop-color="${b}"/>` +
          `</linearGradient>`,
      ).join('')

      const body: string[] = [`<rect width="${V}" height="${V}" fill="${WHITE}"/>`]
      // Row 1 — discs. The reported casualty: a disc that loses an arc where the
      // assignment flips. One authored circle each.
      PAIRS.forEach(([id], i) => body.push(`<path d="${circleD(44 + i * 84, 46, 30)}" fill="url(#${id})"/>`))
      // Row 2 — rounded bars: a long shape whose shading band crosses it lengthwise, so the
      // carve (if any) cuts a straight run rather than a curve.
      PAIRS.forEach(([id], i) => {
        const x = 14 + i * 84
        const d =
          `M ${f3(x + 8)},100 H ${f3(x + 60)} A 8,8 0 0 1 ${f3(x + 68)},108 V 128` +
          ` A 8,8 0 0 1 ${f3(x + 60)},136 H ${f3(x + 8)} A 8,8 0 0 1 ${f3(x)},128 V 108` +
          ` A 8,8 0 0 1 ${f3(x + 8)},100 Z`
        body.push(`<path d="${d}" fill="url(#${id})"/>`)
      })
      // Row 3 — a RING: the shading crosses a shape with a hole, so a carve also threatens
      // the topology, not just the outline.
      body.push(`<path d="${circleD(44, 186, 32)} ${circleD(44, 186, 16)}" fill-rule="evenodd" fill="url(#p2)"/>`)
      // …and a FLAT single-tone control: same ink, no shading. It must stay one clean shape
      // at every stage, so a fix cannot take credit for what the case would show anyway.
      body.push(`<path d="${circleD(128, 186, 32)}" fill="${T.dark}"/>`)
      // Row 3 right — THE CONTROL PAIR. Two authored colours at ΔE 4.63 / RGB 13.4 meeting
      // on a straight seam. They must stay TWO regions: this is flute-flat's constraint,
      // authored in-case so a merge shows up right here instead of two corpora away.
      body.push(`<rect x="180" y="154" width="62" height="32" fill="${rgb(74, 106, 168)}"/>`)
      body.push(`<rect x="180" y="186" width="62" height="32" fill="${rgb(86, 112, 168)}"/>`)
      return svg(body.join(''), defs)
    },
  },
  {
    // BORDER CROSS — issue #9. Art that MEETS THE CANVAS EDGE, authored so the meeting is
    // scorable.
    //
    // Every other case in this corpus keeps its art clear of the frame, so the one zone the
    // scorer has always excluded (geomScore drops every query within BORDER_EPS 1.5px of the
    // canvas rect, both sides — a traced doc carries a background frame the authored art
    // does not) had no gated case at all. #9's §0.1 verdict says for #15 what applies here
    // too: author one first.
    //
    // TWO RULES the geometry obeys, and both are the point:
    //  1. NOTHING BLEEDS PAST THE viewBox. `wedge-counter`'s tip runs to x=257.09 of a 256
    //     box, and authored geometry outside the raster is unscorable by construction — the
    //     tracer cannot draw there, so every such sample reads as "missed" at a distance
    //     that grows with the bleed. That artifact alone doubles wedge-counter's band
    //     chamfer (0.19 -> 0.39px, 1.23x -> 2.53x its own interior; §34.1). Here every
    //     shape stops exactly ON the edge instead.
    //  2. EVERY BORDER SHAPE HAS AN INTERIOR TWIN. The headline number is the band chamfer
    //     over the case's OWN interior chamfer, and that ratio is only honest if the two
    //     populations are the same art. The top fan and the middle fan are the SAME four
    //     stems at the same four angles, one flush on y=0 and one in open canvas, so the
    //     ratio compares a tracer against itself on identical geometry.
    //
    // The flanks meet the edge at 90/70/55/40 degrees: shallow enough to reach the regime
    // where the sub-pixel estimator's ±(FAR+1) window hangs off the raster and `bilin`
    // clamps instead of reporting missing data (§34.3), steep enough to stay clear of the
    // 15-degree PARALLEL cut that holds the frame's own run out of the lane. The bottom
    // apexes put a CORNER on the edge, the left bar meets it square, and the right bump is
    // a curved boundary running into it — the four ways art can arrive at a frame. One
    // stem in each fan is split lengthwise into two INKS, so the lane also carries the
    // art-vs-art seam (mastercard's glyph stems) and not only art-vs-background.
    name: 'border-cross',
    note: 'art meeting the canvas edge at four angles, with an interior twin fan as the control (#9)',
    make: () => {
      const f2 = (v: number): string => v.toFixed(2)
      /** A stem as a parallelogram: `y0` is the end AT the edge, `y1` the far end, and the
       *  flank runs `dx` across that height — i.e. atan((y1-y0)/dx) from the edge. */
      const stem = (x: number, y0: number, y1: number, w: number, dx: number, fill: string): string =>
        `<polygon points="${f2(x)},${f2(y0)} ${f2(x + w)},${f2(y0)} ${f2(x + w + dx)},${f2(y1)} ${f2(x + dx)},${f2(y1)}" fill="${fill}"/>`
      const H = 40
      const W = 26
      // 90 / 70 / 55 / 40 degrees off the edge, as the horizontal run over H.
      const DEG = [90, 70, 55, 40]
      const RUN = DEG.map((d) => H / Math.tan((d * Math.PI) / 180))
      const X = [10, 46, 96, 160]
      const FILL = [INK, NAVY, INK, GOLD]
      /** One fan of four stems. The last is split lengthwise into two inks, so its middle
       *  flank is an art-vs-art seam arriving at the same angle as its outer ones. */
      const fan = (y0: number, y1: number): string[] => {
        const out: string[] = []
        for (let i = 0; i < 3; i++) out.push(stem(X[i], y0, y1, W, RUN[i], FILL[i]))
        out.push(stem(X[3], y0, y1, W / 2, RUN[3], INK))
        out.push(stem(X[3] + W / 2, y0, y1, W / 2, RUN[3], GOLD))
        return out
      }

      const body: string[] = [`<rect width="${V}" height="${V}" fill="${WHITE}"/>`]
      // TOP — flush on y=0. Held out along the edge itself (parallel), scored on the flanks.
      body.push(...fan(0, H))
      // MIDDLE — the control: the same four stems, no edge anywhere near them.
      body.push(...fan(104, 104 + H))
      // BOTTOM — a CORNER on the edge. Three apexes at 60 / 45 / 52 degrees of flank.
      const apex = (ax: number, b: number, fill: string): string =>
        `<polygon points="${f2(ax)},${V} ${f2(ax - b)},${f2(V - 44)} ${f2(ax + b)},${f2(V - 44)}" fill="${fill}"/>`
      body.push(apex(44, 25, INK), apex(128, 44, RED), apex(212, 34, NAVY))
      // LEFT — a square meeting: the bar's long sides run into x=0 at 90 degrees.
      body.push(`<rect x="0" y="168" width="52" height="32" fill="${INK}"/>`)
      // RIGHT — a CURVED boundary arriving at the edge: a half-ellipse whose minor axis lies
      // on x=V, so its tangent is perpendicular to the frame at both contacts and parallel to
      // it at the crown. One shape, the whole sweep of angles.
      //
      // ELLIPTICAL ON PURPOSE, and it was a circle first. `authoredCircles` fits a circle to
      // each closed authored subpath, and a semicircle closed by its own diameter passes that
      // fit: the straight closing run contributes only its two endpoints, which lie ON the
      // circle, so the lens reads a whole authored circle where the art has half of one. The
      // trace then scored 0.45 spread against a 0.25 limit, on the §0 #17 centre term — a
      // real open defect, but somebody else's, and a new case that arrives red on a gate it
      // was not authored for tells you nothing about either. rx != ry puts it outside the
      // circle lens and leaves the border question alone.
      body.push(`<path d="M ${V},96 A 44,34 0 0 0 ${V},164 Z" fill="${NAVY}"/>`)
      return svg(body.join(''))
    },
  },
  {
    // ROUNDED POLYGONS — §42's fixture (planarFit/fillet.ts, 2026-10-06). A rounded
    // rectangle is four lines and four arcs, each arc tangent to the lines it joins, and
    // until §42 no path through the fitter could say so: the general loop fit joined every
    // line to its arc with a hard node and a 3–24° tangent break. `smooth-radii` has ten
    // rounded rects but they are all axis-aligned, all 90°, and half of them sit under
    // 4px at 512 where "corner or curve" is the raster's question rather than the
    // tracer's. This rack is the shape family at the sizes an icon actually has, and it
    // holds BOTH sides of the reading in one picture:
    //   • rows 1–2 — rounded rects and stadiums, upright and at five rotations (a slanted
    //     side is certified on sub-pixel points; nothing here leans on the lattice);
    //   • row 3 — what "polygon" has to mean beyond four right angles: a tab with two
    //     round corners and two sharp ones, a rounded triangle (120° turns), a map pin
    //     whose head goes the LONG way round (a 245° arc tangent to both flanks), an L
    //     with a concave fillet in its elbow, and a rounded hexagon (60° turns, where the
    //     arc stands only 1.9px off its corner at 512);
    //   • row 4 — the controls that must NOT be read as rounded polygons, each the
    //     false positive one of the fit's rules exists for: a sharp rectangle, a disc
    //     (its flat extremes certify as "runs"), an ellipse, a sector (an arc meeting its
    //     lines at CORNERS, not tangents), a sharp octagon (shallow 45° vertices);
    //   • row 5 — the edge of the regime: r = 2 and r = 1.25 units (4 and 2.5px at 512,
    //     either side of the radius floor), a narrow rect whose corners leave 2 units of
    //     flat between them, a squircle (smooth, and not made of arcs), a chamfered rect.
    // Quarter-unit phases throughout, two colours, for the usual AA-lottery reason.
    //
    // Read it with the `tangentBreaks` term of the truth gate — kinks the trace asserts on
    // boundary the art draws smooth, at ANY size (`cornersInvented` only counts ≥ 60°) —
    // and with `bench/filletDiag.ts`, which prints every gap's reading.
    name: 'round-polys',
    note: 'rounded rects, stadiums, pin, tab, concave fillet — and the discs/sectors/squircles that must not be read as them (§42)',
    make: () => {
      const f3 = (v: number): string => v.toFixed(3)
      type P = [number, number]
      const rot = (pts: P[], cx: number, cy: number, deg: number): P[] => {
        const a = (deg * Math.PI) / 180
        const c = Math.cos(a)
        const s = Math.sin(a)
        return pts.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c])
      }
      /** A polygon with a tangent arc of radius `radii[i]` at vertex i (0 ⇒ sharp). The
       *  arcs are authored as arcs, so the ground truth carries the blend. */
      const rounded = (pts: P[], radii: number[], fill: string): string => {
        const n = pts.length
        let d = ''
        for (let i = 0; i < n; i++) {
          const [px, py] = pts[(i - 1 + n) % n]
          const [vx, vy] = pts[i]
          const [qx, qy] = pts[(i + 1) % n]
          const li = Math.hypot(vx - px, vy - py)
          const lo = Math.hypot(qx - vx, qy - vy)
          const ux = (vx - px) / li
          const uy = (vy - py) / li
          const wx = (qx - vx) / lo
          const wy = (qy - vy) / lo
          const r = radii[i] ?? 0
          if (r <= 0) {
            d += `${i === 0 ? 'M' : 'L'} ${f3(vx)},${f3(vy)} `
            continue
          }
          const cross = ux * wy - uy * wx
          const t = r * Math.tan(Math.acos(Math.max(-1, Math.min(1, ux * wx + uy * wy))) / 2)
          d += `${i === 0 ? 'M' : 'L'} ${f3(vx - ux * t)},${f3(vy - uy * t)} `
          d += `A ${f3(r)},${f3(r)} 0 0 ${cross > 0 ? 1 : 0} ${f3(vx + wx * t)},${f3(vy + wy * t)} `
        }
        return `<path d="${d}Z" fill="${fill}"/>`
      }
      const box = (cx: number, cy: number, w: number, h: number): P[] => [
        [cx - w / 2, cy - h / 2],
        [cx + w / 2, cy - h / 2],
        [cx + w / 2, cy + h / 2],
        [cx - w / 2, cy + h / 2],
      ]
      const ring = (cx: number, cy: number, R: number, k: number, a0: number): P[] =>
        Array.from({ length: k }, (_, i): P => {
          const a = a0 + (i * 2 * Math.PI) / k
          return [cx + R * Math.cos(a), cy + R * Math.sin(a)]
        })
      const col = (i: number): number => 28 + i * 50
      const ink = (i: number): string => (i % 2 ? INK : RED)
      const body: string[] = [`<rect width="${V}" height="${V}" fill="${WHITE}"/>`]

      // Row 1 — upright rounded rects and stadiums.
      body.push(rounded(box(col(0) + 0.25, 28, 40, 36), [10, 10, 10, 10], ink(0)))
      body.push(rounded(box(col(1), 28.5, 42, 30), [6, 6, 6, 6], ink(1)))
      body.push(rounded(box(col(2) + 0.5, 28.25, 40, 34), [4, 4, 4, 4], ink(2)))
      body.push(rounded(box(col(3) + 0.75, 28, 42, 20), [10, 10, 10, 10], ink(3)))
      body.push(rounded(box(col(4), 28.75, 18, 44), [9, 9, 9, 9], ink(4)))

      // Row 2 — the same family at five rotations.
      body.push(rounded(rot(box(col(0), 80, 38, 24), col(0), 80, 20), [6, 6, 6, 6], ink(1)))
      body.push(rounded(rot(box(col(1) + 0.25, 80.5, 30, 30), col(1) + 0.25, 80.5, 45), [7, 7, 7, 7], ink(2)))
      body.push(rounded(rot(box(col(2), 80.25, 44, 14), col(2), 80.25, 30), [7, 7, 7, 7], ink(3)))
      body.push(rounded(rot(box(col(3) + 0.5, 80, 40, 12), col(3) + 0.5, 80, -35), [6, 6, 6, 6], ink(4)))
      body.push(rounded(rot(box(col(4), 80.75, 36, 22), col(4), 80.75, 70), [5, 5, 5, 5], ink(5)))

      // Row 3 — beyond four right angles.
      body.push(rounded(box(col(0) + 0.25, 132, 40, 36), [9, 9, 0, 0], ink(0))) // tab
      body.push(rounded(ring(col(1), 135.5, 23, 3, -Math.PI / 2), [6, 6, 6], ink(1))) // rounded triangle
      {
        // Map pin: a head of radius 15 and two flanks tangent to it, meeting 28 below its
        // centre. The head's arc is the long way round: 180° + 2·asin(15/28).
        const cx = col(2) + 0.5
        const cy = 126.25
        const r = 15
        const dTip = 28
        const al = Math.asin(r / dTip)
        const px = r * Math.cos(al)
        const py = r * Math.sin(al)
        body.push(
          `<path d="M ${f3(cx)},${f3(cy + dTip)} L ${f3(cx + px)},${f3(cy + py)} ` +
            `A ${r},${r} 0 1 0 ${f3(cx - px)},${f3(cy + py)} Z" fill="${ink(2)}"/>`,
        )
      }
      {
        // L with a concave fillet in the elbow; every outer corner sharp.
        const x = col(3) - 20 + 0.75
        const y = 114
        body.push(
          rounded(
            [
              [x, y],
              [x + 16, y],
              [x + 16, y + 20],
              [x + 40, y + 20],
              [x + 40, y + 36],
              [x, y + 36],
            ],
            [0, 0, 7, 0, 0, 0],
            ink(3),
          ),
        )
      }
      body.push(rounded(ring(col(4), 132.5, 21, 6, 0), [6, 6, 6, 6, 6, 6], ink(4))) // rounded hexagon

      // Row 4 — controls: none of these is a rounded polygon.
      body.push(rounded(box(col(0), 184.25, 40, 30), [0, 0, 0, 0], ink(1)))
      body.push(`<circle cx="${f3(col(1) + 0.25)}" cy="184" r="18" fill="${ink(2)}"/>`)
      body.push(`<ellipse cx="${f3(col(2))}" cy="184.5" rx="22" ry="13" fill="${ink(3)}"/>`)
      {
        // Sector: two radii and the arc between them — the arc meets each line at a 90°
        // CORNER, which is exactly what a tangent arc is not.
        const cx = col(3) - 8
        const cy = 196
        const R = 26
        const a0 = (-80 * Math.PI) / 180
        const a1 = (-5 * Math.PI) / 180
        body.push(
          `<path d="M ${f3(cx)},${f3(cy)} L ${f3(cx + R * Math.cos(a0))},${f3(cy + R * Math.sin(a0))} ` +
            `A ${R},${R} 0 0 1 ${f3(cx + R * Math.cos(a1))},${f3(cy + R * Math.sin(a1))} Z" fill="${ink(4)}"/>`,
        )
      }
      body.push(rounded(ring(col(4) + 0.5, 184, 19, 8, Math.PI / 8), [], ink(5))) // sharp octagon

      // Row 5 — the edge of the regime.
      body.push(rounded(box(col(0) + 0.5, 232, 40, 24), [2, 2, 2, 2], ink(0)))
      body.push(rounded(box(col(1), 232.25, 40, 24), [1.25, 1.25, 1.25, 1.25], ink(1)))
      body.push(rounded(box(col(2) + 0.25, 232, 40, 13), [5.5, 5.5, 5.5, 5.5], ink(2)))
      {
        // Squircle |x/a|^4 + |y/a|^4 = 1 as a 96-gon: smooth, and not arcs.
        const cx = col(3)
        const cy = 232.5
        const a = 15
        const pts: string[] = []
        for (let i = 0; i < 96; i++) {
          const t = (i * 2 * Math.PI) / 96
          const c = Math.cos(t)
          const sn = Math.sin(t)
          pts.push(
            `${f3(cx + a * Math.sign(c) * Math.sqrt(Math.abs(c)))},${f3(cy + a * Math.sign(sn) * Math.sqrt(Math.abs(sn)))}`,
          )
        }
        body.push(`<polygon points="${pts.join(' ')}" fill="${ink(3)}"/>`)
      }
      {
        const cx = col(4) + 0.75
        const cy = 232
        const w = 20
        const h = 13
        const c = 6
        body.push(
          rounded(
            [
              [cx - w + c, cy - h],
              [cx + w - c, cy - h],
              [cx + w, cy - h + c],
              [cx + w, cy + h - c],
              [cx + w - c, cy + h],
              [cx - w + c, cy + h],
              [cx - w, cy + h - c],
              [cx - w, cy - h + c],
            ],
            [],
            ink(4),
          ),
        )
      }
      return svg(body.join(''))
    },
  },
  {
    // SMALL-DISC LADDER (planarFit `discExplainsLoop`, 2026-09-23). The ±win chord reading
    // minted 2–5 corners on the staircase of any disc under r ≈ 6px, so sheet music's
    // i-dots and repeat dots traced as lumpy polygons while their 13px neighbours were
    // round — a phase lottery. The veto that fixes it is a §9.8 hazard (a small square is
    // radially close to a circle), so this rack shows BOTH sides in one picture: the disc
    // rows should be round from the smallest rung, the polygon rows should keep every
    // corner they had.
    //
    // Sized for the A/B lanes, NOT the truth gate: 12 rungs 0.625–4 units are 5–32px at
    // the flat/mono cap (2048, 8×) and 2.5–16px on the gradient lane (1024). The truth
    // gate reads this viewBox @512, where the rack would be 1.25–8px — below what its
    // corner and region gates are calibrated for — so it is deliberately not registered
    // there. Each shape gets two rows at different sub-pixel phases, because the defect
    // was phase-dependent: one row alone can land on a lucky phase and look fixed.
    name: 'dot-ladder',
    note: 'discs vs squares/diamonds/triangles 5–32px @2048 — the small-disc corner veto, both sides',
    make: () => {
      const f3 = (v: number): string => v.toFixed(3)
      const SIZES = [0.625, 0.75, 0.875, 1, 1.125, 1.25, 1.5, 1.75, 2, 2.5, 3, 4]
      const PITCH_X = 20
      const PITCH_Y = 23
      const ORIGIN_X = 14
      const ORIGIN_Y = 18
      /** Regular n-gon of circumradius r about (cx,cy), first vertex at angle `rot`. */
      const ngon = (cx: number, cy: number, r: number, n: number, rot: number, fill: string): string => {
        const pts: string[] = []
        for (let k = 0; k < n; k++) {
          const a = rot + (2 * Math.PI * k) / n
          pts.push(`${f3(cx + r * Math.cos(a))},${f3(cy + r * Math.sin(a))}`)
        }
        return `<polygon points="${pts.join(' ')}" fill="${fill}"/>`
      }
      // `s` is the shape's WIDTH in units (disc diameter, square side); triangles use it as
      // the circumdiameter. Each row alternates ink so neighbouring rows read apart.
      const SHAPES: { fill: string; draw: (cx: number, cy: number, s: number, fill: string) => string }[] = [
        {
          fill: INK,
          draw: (cx, cy, s, fill) => `<circle cx="${f3(cx)}" cy="${f3(cy)}" r="${f3(s / 2)}" fill="${fill}"/>`,
        },
        { fill: RED, draw: (cx, cy, s, fill) => ngon(cx, cy, s / Math.SQRT2, 4, Math.PI / 4, fill) },
        { fill: NAVY, draw: (cx, cy, s, fill) => ngon(cx, cy, s / Math.SQRT2, 4, 0, fill) },
        {
          fill: INK,
          draw: (cx, cy, s, fill) => ngon(cx, cy, s / Math.SQRT2, 4, Math.PI / 4 + (20 * Math.PI) / 180, fill),
        },
        { fill: RED, draw: (cx, cy, s, fill) => ngon(cx, cy, s / 2, 3, -Math.PI / 2, fill) },
      ]
      // Sub-pixel phases in UNITS: at 8 px/unit these are ~0.3 / ~0.6 px, and the per-column
      // drift below walks each row through the rest of the pixel.
      const PHASES: [number, number][] = [
        [0.04, 0.02],
        [0.075, 0.09],
      ]
      const body: string[] = [`<rect width="${V}" height="${V}" fill="${WHITE}"/>`]
      let row = 0
      for (const shape of SHAPES) {
        for (const [px, py] of PHASES) {
          SIZES.forEach((s, col) => {
            const cx = ORIGIN_X + col * PITCH_X + px + col * 0.017
            const cy = ORIGIN_Y + row * PITCH_Y + py + col * 0.011
            body.push(shape.draw(cx, cy, s, shape.fill))
          })
          row++
        }
      }
      return svg(body.join(''))
    },
  },
  {
    // Issue #67: a polar chart's grid, after matplotlib's icon. The lines are 1.4 px wide at
    // the 512 the PNG twin below is written at, grey on white in art that also has black, so
    // to a palette segmenter their pixels are the anti-aliasing of a black edge. Some are
    // dashed, some solid, and they stop at outlined wedges of flat colour. The other half of
    // the report, the small blue wedge that comes back grey because the greys of the lines
    // crowd its colour out of the palette, happens on the real mark only: here it keeps its
    // blue with or without the lines (test/thin-ink.test.ts gates that rule on labels).
    name: 'thin-grid',
    note: '1.4px grey grid lines over flat wedges with black outlines -> lines a segmenter drops (#67)',
    make: () => {
      const C = 128
      const at = (r: number, deg: number): [number, number] => {
        const a = (deg * Math.PI) / 180
        return [C + r * Math.cos(a), C - r * Math.sin(a)]
      }
      const f = (n: number): string => n.toFixed(2)
      const GRID = rgb(129, 129, 133)
      const W = 0.7
      const line = (r0: number, r1: number, deg: number): string =>
        `<polygon points="${thickLine(...at(r0, deg), ...at(r1, deg), W)}" fill="${GRID}"/>`
      const dashedLine = (r0: number, r1: number, deg: number): string => {
        const out: string[] = []
        for (let r = r0; r < r1; r += 2.2) out.push(line(r, Math.min(r1, r + 1.3), deg))
        return out.join('')
      }
      const dashedRing = (r: number): string => {
        const n = Math.round((2 * Math.PI * r) / 2.2)
        const span = (360 / n) * 0.59
        const out: string[] = []
        for (let i = 0; i < n; i++) {
          const a = (360 * i) / n
          out.push(`<polygon points="${thickLine(...at(r, a), ...at(r, a + span), W)}" fill="${GRID}"/>`)
        }
        return out.join('')
      }
      const sector = (r: number, a0: number, a1: number): string => {
        const [x0, y0] = at(r, a0)
        const [x1, y1] = at(r, a1)
        return `M${C},${C} L${f(x0)},${f(y0)} A${f(r)},${f(r)} 0 0,0 ${f(x1)},${f(y1)} Z`
      }
      // An outlined wedge: the black sector, then the colour inset by the outline's width.
      const wedge = (r: number, a0: number, a1: number, fill: string): string => {
        const t = 1.3
        const half = (((a1 - a0) / 2) * Math.PI) / 180
        const [ox, oy] = [Math.cos((((a0 + a1) / 2) * Math.PI) / 180), -Math.sin((((a0 + a1) / 2) * Math.PI) / 180)]
        const shift = t / Math.sin(half)
        const [vx, vy] = [C + ox * shift, C + oy * shift]
        // Where the inset sides meet the inset arc.
        const reach = (deg: number): [number, number] => {
          const a = (deg * Math.PI) / 180
          const [dx, dy] = [Math.cos(a), -Math.sin(a)]
          const [qx, qy] = [vx - C, vy - C]
          const b = qx * dx + qy * dy
          const s = -b + Math.sqrt(b * b - (qx * qx + qy * qy) + (r - t) ** 2)
          return [vx + dx * s, vy + dy * s]
        }
        const [x0, y0] = reach(a0)
        const [x1, y1] = reach(a1)
        return (
          `<path d="${sector(r, a0, a1)}" fill="${rgb(0, 0, 0)}"/>` +
          `<path d="M${f(vx)},${f(vy)} L${f(x0)},${f(y0)} A${f(r - t)},${f(r - t)} 0 0,0 ${f(x1)},${f(y1)} Z" fill="${fill}"/>`
        )
      }
      return svg(
        `<rect width="${V}" height="${V}" fill="${rgb(255, 255, 255)}"/>` +
          [0, 90, 180, 270].map((a) => dashedLine(0, 118, a)).join('') +
          [45, 135, 225, 315].map((a) => line(0, 118, a)).join('') +
          dashedRing(98) +
          ring(C, C, 70, W, GRID) +
          dashedRing(42) +
          ring(C, C, 118, 4, rgb(17, 85, 124)) +
          wedge(106, 102, 130, rgb(255, 170, 112)) +
          wedge(90, 155, 190, rgb(255, 222, 112)) +
          wedge(80, 52, 70, rgb(228, 255, 135)) +
          wedge(66, 258, 281, rgb(182, 255, 180)) +
          wedge(28, 0, 18, rgb(112, 155, 255)),
      )
    },
  },
  // Thin lines that lie ON the pixel grid, which is what a chart, a table or a screenshot has.
  // Drawn at 512 px (half a unit is a pixel): a table in one-pixel #888 lines next to black, a
  // bar chart over #ccc lines that fall BETWEEN two rows of pixels (two rows at half the ink),
  // a cross with both diagonals (four lines through one point, 2.4 px, the axes' ink spread
  // over four rows), and rows of small letters. The lines have to come back straight, in their
  // colour; the letters are strokes too thin and too short to be read as lines, and three of
  // them joined into one squiggle are worse than none.
  {
    name: 'thin-table',
    note: 'one-pixel lines on the pixel grid: table, chart, cross with diagonals, small letters (#67)',
    make: () => {
      const GREY = rgb(136, 136, 136)
      const PALE = rgb(204, 204, 204)
      const bar = (x: number, y: number, w: number, h: number, fill: string): string =>
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
      const table = [0, 1, 2, 3, 4, 5]
        .map((i) => bar(16, 16 + 16 * i, 96.5, 0.5, GREY) + (i < 5 ? bar(16 + 24 * i, 16, 0.5, 80.5, GREY) : ''))
        .join('')
      const chart = [0, 1, 2, 3, 4].map((i) => bar(136, 23.75 + 18 * i, 104, 0.5, PALE)).join('')
      const cross = [0, 45, 90, 135]
        .map((deg) => {
          const a = (deg * Math.PI) / 180
          const [dx, dy] = [48 * Math.cos(a), 48 * Math.sin(a)]
          return `<polygon points="${thickLine(64 - dx, 184 - dy, 64 + dx, 184 + dy, 1.2)}" fill="${GREY}"/>`
        })
        .join('')
      // n, o, l, i as strokes of a pixel: 14 px high at 512.
      const letter = (k: number, x: number, y: number): string =>
        k % 4 === 0
          ? bar(x, y, 0.5, 5, GREY) + bar(x + 3, y + 1, 0.5, 4, GREY) + bar(x, y, 3, 0.5, GREY)
          : k % 4 === 1
            ? ring(x + 2, y + 2.5, 2.25, 0.5, GREY)
            : bar(x + 1, k % 4 === 2 ? y - 2 : y, 0.5, k % 4 === 2 ? 7 : 5, GREY)
      const words = [0, 1, 2]
        .map((r) =>
          Array.from({ length: 16 }, (_, k) => (k % 6 === 5 ? '' : letter(k + r, 144 + k * 6, 150 + r * 16))).join(''),
        )
        .join('')
      return svg(
        bar(0, 0, V, V, rgb(255, 255, 255)) +
          table +
          bar(16, 104, 96, 8, rgb(0, 0, 0)) +
          chart +
          bar(150, 42, 14, 54, rgb(17, 85, 124)) +
          bar(180, 60, 14, 36, rgb(17, 85, 124)) +
          bar(210, 30, 14, 66, rgb(255, 170, 112)) +
          cross +
          words +
          bar(144, 210, 90, 24, rgb(0, 0, 0)),
      )
    },
  },
]

// --- emit -------------------------------------------------------------------
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'public', 'examples', 'edge-cases')
mkdirSync(dir, { recursive: true })
for (const c of CASES) {
  writeFileSync(join(dir, `${c.name}.svg`), c.make())
  console.log(`  ${c.name}.svg  — ${c.note}`)
}
// These two are about lines a pixel or two wide, and the A/B lanes rasterize an SVG at 2048,
// where they are four times that. So the A/B corpus takes 512px rasters, the size the defect
// shows at.
for (const name of ['thin-grid', 'thin-table']) {
  const drawn = CASES.find((c) => c.name === name)!.make()
  const png = new Resvg(drawn, { fitTo: { mode: 'width', value: 512 } }).render().asPng()
  writeFileSync(join(dir, `${name}.png`), png)
}
console.log(`\n${CASES.length} edge-case SVGs written to public/examples/edge-cases/`)
