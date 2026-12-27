// CROSS-RESOLUTION gate: the same artwork must produce the same SHAPE at every raster size.
//
//   node --test test/scale-invariance.test.ts
//
// ---------------------------------------------------------------------------
// The hole this closes
//
// truth-gate.test.ts scores @512. Its LOWRES lane scores @256. Both are ABSOLUTE gates
// against the authored SVG, and both are honest — but each grades ONE resolution against
// tolerances calibrated at THAT raster, in that raster's pixels. So nothing anywhere
// asserts that the two agree, and a tracer whose geometry is a function of the RASTER
// rather than of the ARTWORK passes both, at every size, forever.
//
// It is not a hypothetical. The planar engine places every boundary sample on the INTEGER
// crack lattice between label regions (planarNetwork.ts); only junctions are refined
// sub-pixel (planarJunction / planarThread). Measured at HEAD with `scaleDiag --lattice`,
// the raw crack chains sit 0.223 / 0.224 / 0.226 px from the authored geometry at
// 256 / 512 / 1024 — a CONSTANT in the lane's own pixels, which is precisely the
// quantization floor of integer-lattice sampling. In the artwork's units that error
// therefore falls 1:1 with the raster, and every downstream number follows it: tier-0
// median drift 4.69× over a 4× lattice, i.e. at the pure-lattice line.
//
// ---------------------------------------------------------------------------
// What it asserts, and the contract
//
// One number per case: `drift` = boundary error at the coarsest lane ÷ the same error at
// the finest, BOTH measured in one reference space (scaleScore.ts explains the affine that
// makes that comparison legitimate). 1.0 = a function of the artwork. 4.0 = a function of
// the lattice, over this 4× span.
//
// KNOWN_DEFECTS is the same BOOLEAN contract truth-gate.test.ts uses, and for the same
// reason: this gate is RED across the board on the day it lands (that is the finding), and
// a permanently-red gate gets switched off. So the failures are ENUMERATED, never
// accommodated:
//   • a case NOT listed must pass — a new failure breaks the build;
//   • a case listed must still FAIL — if it starts passing, the build breaks and tells you
//     to delete the entry.
// There is no tolerance band and no recorded "current value", so the tracer can improve
// without asking anyone's permission. SCALE_DRIFT_MAX is NOT to be widened to make a case
// pass — §0's rules exist because that is the failure mode that killed earlier benchmarks.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { ensureImageData } from '../bench/nodeHarness.ts'
import { measureScale, SCALE_CORPUS, SCALE_DRIFT_MAX, SCALE_SIGNAL_FLOOR } from '../bench/scaleScore.ts'

ensureImageData()
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The two ends of the span. Drift is defined by them; the middle lane is the CLI's job. */
const RESOLUTIONS = [256, 1024]

/**
 * Cases whose geometry is a function of the LATTICE today. Every entry is the same
 * mechanism — boundary samples quantized to the integer crack lattice before anything is
 * fitted (§0 #8) — measured per case with `scaleDiag --lattice`, not assumed.
 *
 * Landed 2026-08-04 with the instrument that produced the numbers. The values quoted are
 * @256 vs @1024 over the 3-lane sweep; the gate's own 2-lane run reproduces them.
 *
 * ⚠ `annulus` is deliberately NOT here, and that is the point of including it: at 1.69 it
 * already passes, because its boundary is fitted to a resolution-FREE primitive (the circle
 * snap) rather than to lattice samples. It is the existence proof that drift falls toward 1
 * when the representation stops being the lattice — and the guard that a fix elsewhere must
 * not cost it.
 */
const KNOWN_DEFECTS: Record<string, string> = {
  // overlap ('drift 6.96× — two soft-edged discs, pure lattice staircase'), aa-seam ('drift
  // 4.98× — the diagonal blend band') and band-cross ('drift 3.69× — strong edges ride the
  // lattice') came off on 2026-11-07 with the boundary solve, which places every boundary on
  // the raster's coverage instead of the lattice: drift 1.19×, 1.46× and 0.34×.
  // concentric was here ("drift 4.28× — circle boundaries sampled on the lattice") until
  // 2026-08-04, the day §15's sub-pixel edge placement landed: @256 chamfer fell 0.045px
  // in-lane (0.179 ref-px), regularized drift 1.19×. Deleted by the CI contract.
  // sharp-star was here ("drift 4.69× — straight arms ride the lattice") until the same
  // day, closed by the same §15 pass once the anchor-flatness guard stopped its thin-arm
  // anchors being polluted: chamfer 0.264 → 0.068 ref-px, regularized drift 1.76×.
  // petals was here ('drift 3.98× — smooth flat multi-region art, the product target
  // shape') until 2026-09-04, closed by §24's co-circular family pass: its three discs are
  // each cut into arcs by the overlaps, and once those arcs are snapped back onto one
  // resolution-FREE circle the boundary stops being lattice samples. Drift 1.56×, chamfer
  // 0.410 → 0.263 ref-px — BOTH lanes improved, which is what a ratio gate requires. It
  // did not on the first attempt: with the family pass grouping on radius agreement alone,
  // @1024 improved to 0.263 while @256 stayed at 0.529 and the ratio went the WRONG WAY, to
  // 2.01. §24.7's sweep-gated join is what reached the coarse lane. This is the mechanism
  // `annulus` is kept here to demonstrate, on art the disc snap alone could not reach.
  // Back on 2026-11-07, and not for a worse trace: the boundary solve took @1024 from 0.260 to
  // 0.120 ref-px and left @256 where it was (0.409 → 0.417), so the ratio rose. The coarse lane
  // is what this gate asks for, and the solve does not reach it there.
  // Off again on 2026-12-27 (§49), and only half of that is a better trace. The arcs its three discs
  // are cut into now stay arcs of one circle through the solve: @256 0.41 → 0.269 ref-px, but
  // @1024 0.120 → 0.258. The authored outlines are Béziers up to a pixel off round, which the
  // solve used to follow at 1024 and Fidelity now takes for an unsteady circle at both sizes.
}

for (const c of SCALE_CORPUS) {
  test(`scale: ${c.name} @${RESOLUTIONS[0]} vs @${RESOLUTIONS[1]}`, async () => {
    const r = await measureScale(c.name, join(root, c.svg), { gradients: c.gradients, resolutions: RESOLUTIONS })
    const fine = r.lanes[r.lanes.length - 1]

    if (!(fine.samples > 0) || !Number.isFinite(fine.chamfer) || !Number.isFinite(r.lanes[0].chamfer)) {
      console.log(`    ${c.name}: not gradeable — no boundary samples`)
      return
    }

    // The REGULARIZED drift test — coarse ≤ MAX · max(fine, floor). scaleScore.ts derives
    // the floor from the kappa-circle representation error; without it a case whose fine
    // end reaches the representation floor fails on a ratio of two noise terms.
    const gatedDrift = r.lanes[0].chamfer / Math.max(fine.chamfer, SCALE_SIGNAL_FLOOR)

    const known = KNOWN_DEFECTS[c.name]
    const detail =
      `drift ${gatedDrift.toFixed(2)}× (raw ${r.drift.toFixed(2)}×) over a ${r.ratio}× lattice ` +
      `(chamfer ${r.lanes[0].chamfer.toFixed(3)} → ${fine.chamfer.toFixed(3)} ref-px; ` +
      `self ${r.selfChamfer.toFixed(3)}px)`

    if (known) {
      assert.ok(
        gatedDrift > SCALE_DRIFT_MAX,
        `${c.name} is listed in KNOWN_DEFECTS ("${known}") but now PASSES the scale gate: ${detail}.\n` +
          `      That is good news — the trace is no longer a function of the raster. Delete its\n` +
          `      entry from KNOWN_DEFECTS in test/scale-invariance.test.ts to lock the improvement in.`,
      )
      return
    }

    assert.ok(
      gatedDrift <= SCALE_DRIFT_MAX,
      `${c.name} fails the cross-resolution gate: ${detail}, limit ≤ ${SCALE_DRIFT_MAX}.\n` +
        `      Boundary error must improve LESS than proportionally to the raster — otherwise the\n` +
        `      geometry is being chosen by the lattice, not by the artwork. This is measured against\n` +
        `      the AUTHORED SVG at both sizes, so it is not drift from a baseline, it is wrong.\n` +
        `      Either fix the tracer, or (if understood and accepted for now) add ${c.name} to\n` +
        `      KNOWN_DEFECTS with a one-line reason. Do NOT widen SCALE_DRIFT_MAX.`,
    )
  })
}
