# Vectorization benchmarks & ground-truth corpora — research findings

**Date:** 2026-07-12. **Method:** multi-agent deep research, 26 primary sources (GitHub
repos, HuggingFace dataset cards, arXiv PDFs, LICENSE files), 129 extracted claims, 25
adversarially verified (3 independent refutation votes each). 12 confirmed, 4 **refuted**,
9 unverified (the verification pass hit a token limit).

This file exists so the findings are not lost. Anything marked ⚠️ REFUTED is a claim that a
naive reading of the docs would lead you to, and which the verification pass **killed** —
those are the expensive mistakes.

---

## 0. Open tracer defects — the ranked working list

**The rules that keep this list trustworthy** (hand-maintained lists rot; these are the
guardrails):
- `KNOWN_DEFECTS` in `test/truth-gate.test.ts` is the **authoritative, machine-checked
  status** for gated cases — CI breaks both when a new case fails and when a listed one
  starts passing. This section adds ranking and the defects that have **no gated case** and
  therefore cannot appear there.
- Every entry must name the **corpus case that reproduces it** and the section that measures
  it. No case, no entry.
- An entry leaves the list only with a measured before/after (like §9.4). Numbers are @512px.
- Ranked by relevance to the product: **flat vector / AI-generated icons** (gradient art is
  scoring infrastructure, not a goal).

| # | defect | reproducing case | number | details |
|---|---|---|---|---|
| 3 | **AA diagonal sliver** — blend band assigned to one side; visible at 1×, sub-tolerance since the scorer counts visible boundary only | `aa-seam` (tier 0, gated, **passes**) | chamfer 0.12px, p95 0.43px (was 0.22/0.74; §12's classify fixpoint routes the sliver's mid-blends to better endpoints — earlier 1.44/24.8 was the seam occluded under the circle, §9.6) | §7; §12 |
| 8 | **Sub-pixel edge placement** — PARTIALLY CLOSED 2026-08-05 (§15.7): `planarSubpixel.ts` displaces every edge chain onto the AA's iso-0.5 crossing before the fit (shared edges stay shared by construction), with three measured-in guards (corner self-guard, apex tangent pin, anchor flatness) — the tangent pin gained a fourth bound the same week, after it closed a letterform counter (§15.8, below). Fine-end error collapsed 2–3× (bar-caps 0.089, gear 0.080, sharp-star 0.068 ref-px @1024); `concentric` + `sharp-star` deleted from the scale gate's KNOWN_DEFECTS by the CI contract; gear-teeth corner recall 51→52/60. WHAT REMAINS OPEN: three coarse-end cases (`overlap`, `band-cross`, and `aa-seam`, which §30 re-files under #3; `petals` closed in §24). The written cause — "@256's AA is too wide for the guards' fixed sampling geometry" — was REFUTED by §30's histogram (issue #38, 2026-09-06): the displacement survives at 256 at the same share as at 1024 (82% / 64% of points) and to the same accuracy (0.080 vs 0.082 native px); the pass is a constant in native px, as the lattice was, and a constant cancels out of a ratio gate. What the coarse lanes lose now is in the FIT (band-cross: fit adds 1.35–1.51× on displaced input, the floor at every raster; overlap: the fit keeps the chain's gain at 512 / 1024 and not at 256 — gated drift 2.26× → 2.49× across the pass). Also open: two witness corners @512, and chupa-chups' small-feature zone trading 0.06px mean @1024 | `test/scale-invariance.test.ts` KNOWN_DEFECTS (3 entries left, only shrinks); witnesses in `examples/logos/` | gate: coarse ≤ 2.0 · max(fine, 0.15) ref-px; today 2.49× / 4.93× / 2.92× | **§15**, instrument `scaleDiag.ts --lattice`; **§30**, instrument `subpixelScaleDiag.ts` |
| 9 | **Gradient banding** — a stack of translucent gradients traced as regions the art does not contain. *Deprioritised: off the product target* | `fluent-olive` (tier 1, gated, in `KNOWN_DEFECTS`); `black-circle` (ungated) | olive p95 97px; black-circle 31.3px invented; 10.8× invented vs flat | §8.3, §8.5 |
| 10 | **Dropped gradient boundary** — verified-visible authored edges simply lost on gradient art. *Deprioritised, distinct from banding* | `speaker-low-volume`, `chart-decreasing` (tier 1, ungated) | missed 16.9 / 15.3px — re-verified 2026-07-15 under visibility-aware scoring (§9.6): survives occlusion exclusion, so it is REAL | §8.5 |
| 15 | **CLOSED — not planned** (2026-08-23). The turn IS under-read on the lattice (§21, unretracted: `detectCorners` reads two chords ±4 POINTS on the integer staircase, and recovery falls from 96.3% at 90–105° of authored turn to **55.1%** at 60–65°). The ISSUE is what closed, on four grounds: its target metric is corner RECALL, which has no precision term — so “find more corners” and “invent corners” are the same instruction, and §22 optimising it produced visible kinks; a missed 60° corner is a gentle bend drawn as a gentle curve while an invented one is a visible kink, so it spends the detector's budget on the invisible direction; row #16 shows the tracer already errs the OTHER way on the SAME knob (12 invented corners on art with none), so the two rows pulled one lever in opposite directions; and the framing was refuted twice (§21's seam truncation, §22's reading) with a named witness authored at exactly 60.0° — the detector's bar AND the scorer's bar — which no reading can reliably clear. The one defensible remnant is `gear-teeth` **53/60**, where the corners are unambiguous (67.3° roots on a mechanical shape); it carries on as a narrow case, not a corpus-wide detector change | `corner-turns` (tier 0, gated — kept: an authored-turn sweep is a good corner-recall case regardless); `gear-teeth` 53/60 | the cliff, unchanged and still measurable with `needleDiag --turns` / `turnDiag` | **§21**, **§22**, issue [#23](https://github.com/Blaxzter/LogoLab/issues/23) (closed not-planned). **Corner work continues at row #16** |
| 16 | **The trace kinks smooth art** — HALF CLOSED 2026-10-06 (§42). The row was filed on `cornersInvented`, a count of kinks ≥ 60°, and that count understated it threefold: at the flat cap `smooth-radii` carries 36 traced nodes with a tangent break ≥ 5° on art that has none, 35 of them under the bar — the line→arc joins of its rounded rectangles. `geomScore.tangentBreaks` is the lens for that (§42.4) and is gated beside `cornersInvented`. WHAT CLOSED: a closed loop that is straight runs joined by tangent arcs — rounded rect, stadium, tab, map pin, concave fillet — is read as exactly those primitives before the general fit (`planarFit/fillet.ts`); tier-0 flat @512 **101 → 33** breaks with three cases moving and no other number changing, `round-polys` 36 → 9 @512 and 40 → **0** at the flat cap. WHAT REMAINS, each named in §42.5: (a) **ellipse ends** — six of `smooth-radii`'s twelve invented corners, thin ellipses traced as lenses or chamfered tips; an ellipse is not a polygon and this fit does not touch it; (b) corners **under r = 3.5px** stay sharp (the other six @512); (c) the general fit's **line→curve joins on free-form outlines** are still C⁰ (`nebula` 3) — a G¹ line candidate in the DP is the fix; (d) **open edges**: a rounded rect cut by another shape; (e) **slanted sides on transparent art**: EXT-sided chains stay on the lattice, so only upright shapes read there | `smooth-radii` (tier 0, **gated**: ellipses 1:1→1:8, rounded rects 2–12px, eggs), `round-polys` (tier 0, **gated**, authored for §42: the polygon family at icon sizes, with the discs / sectors / squircles that must not be read as it) | invented: `smooth-radii` **12** (unchanged @512: six sub-floor corners, six ellipse ends), `hairlines` 4, `peak-drop` 2. Tangent breaks, allowed per case: `smooth-radii` 12, `round-polys` 9, `hairlines` 5, `nebula` 3, `peak-drop` 2, `corner-turns` 1, `border-cross` 1; sixteen flat cases read 0 | **§23**, **§42**; instruments `bench/kinkDiag.ts` (`--gate`, `--probe x,y`), `bench/filletDiag.ts` (census against the authored art, `--list`, `--breaks`), `bench/nodeLook.ts` (the nodes, drawn) |
| 18 | **Near-colour flats fused into a gentle "ramp"** (gradient lane) — the residue of §26. Two flat objects whose colours differ by a small Oklab step are still unioned by the Step-3c field merge and painted as one shallow gradient, because at the veto's window scale (1/24 of the fitted axis) a step of ≤ 0.09 is indistinguishable from a real steep ramp piece: the honest reunites in gradient-authoring art reach 0.078 (`logo-firefox`), the fakes in this family read 0.019–0.086, and the census found no scale-W separation. §26 raised the catch rate of the flat∪flat fusion family from 0 to 41 of 60 labelled rows; these are the 19 it does not reach. The product exposure is bounded: `suggestGradients` keeps flat art out of the lane, so this is the mixed-art case only | `flute-flat` (A/B fixture lane, ungated: 16 of its 19 flat∪flat unions read ≤ 0.080), `logo-chrome` (gallery, 0.086), `seam-corner` (0.030), `bloom` (0.019) | fakes 0.019–0.086 vs the real maximum 0.078 — no threshold separates them | **§26.6**; instrument `stepRampDiag --census` (labelled by the SOURCE's authored paint) |
| 17 | **A circle's whole boundary sits off its authored radius by a near-constant amount** — a BIAS, not a wobble: the trace is perfectly round and in the wrong place. Found by §24's circle lens on the day it landed, and only because that lens reports the mean residual SEPARATELY from the spread — the raw p95 reads 0.81 and looks exactly like the ring wobble, while the co-circularity spread is 0.03. Every other gate is blind: 0.8px is far inside chamfer/p95, and the shape is still round, so no corner or region lens sees it either. NOT a size law and not yet explained — the two worst circles are the same size and disagree in SIGN. Untouched by §24, whose family pass only reaches circles cut into arcs | `acute-counter` (tier 0, gated, passes — the gate is on spread, not bias) | seven authored circles read |bias| 0.09–**0.79**px: r=40.5 at **−0.79** (traced inside) against r=39.5 at **+0.19** (outside) and r=58.6 at +0.16 | **§24.3**, **§25.3**; instrument `ringDiag --circles` (the `bias` column, and since §25 the `centre` / `round` columns — a circle in the wrong PLACE is a third term `spread` folds in, and on `olympic-rings` it is now the whole residue: measured identical under an algebraic and a geometric fit, so the evidence is displaced and no estimator recovers it) |
| 19 | **The junction re-seat moves a junction AWAY from its authored crossing** — the residue of §29 after the through-pair veto: 16 of 62 gallery re-seats on scorable crossings (128 marks, 512/1024/2048) still land further from the crossing than the lattice corner they left. Three mechanisms, none of them the certification constant issue #39 was filed on: a cap-skip that drops a REAL short terminal (an authored r=6 curve, 11.6 px at 1024) and extrapolates the line beyond it to the junction — audit recipe 10, `CAP_MAX`'s zero-margin populations; two huge-radius circle arms (r≈535 × r≈1104) whose intersection is ill-conditioned; and stub arms of 8 native px paired at a 14° angle. Visible on the mark at 1×: the junction sits 1.8–3.1 px off a crossing the lattice had within 0.3 | `logo-brave-browser` @512 (258,474) and @1024 (259,474) artwork px (gallery, ungated — the §29 gate covers the witness junction only); the answer sheet is `authoredCrossings` | 3.12 px off vs 0.29 lattice (C+C @512); 1.78 vs 0.18 (cap-skip @1024); gallery-wide 16 / 62 | **§29.4**; instruments `reseatDiag --lanes` (census, `--json`) and `reseatSelect --worse` (offline, per pair) |
| 9c | **The border band residue, re-measured and mostly RETRACTED** (§35, 2026-09-07). §34.4 named `letter-joins` as a live residue and §30's fit-ε as the next lever; the corpus says otherwise. Over 35 gallery marks the displaced fit is BETTER at the border on 18 and worse on 7 (mean band-missed 0.333 lattice vs 0.331 displaced — a dead heat), so the residue is one case, not a family. Five hypotheses measured and refuted: the pinned terminal (the penalty grows AWAY from the frame), the knot budget (band node counts identical, 8→8 / 38→38 / 316→316), the segment span (grows on 2 of 33 marks, shrinks on 10), chain bias (both chains unbiased: −0.06 against |·| 0.28), and §30's ε (tightening 1.0 → 0.35 takes the interior 0.09 → 0.04 and the band 0.21 → 0.19). What `letter-joins` really has is art TANGENT to the canvas edge, rendered by both engines as a 20px flat run on x=0 where the authored arc stands off by ≤ 0.84px — a shared, pre-existing approximation no distance gate can call. Methodological residue worth keeping: the traced frame contaminates a NODE lane exactly as it contaminates a distance lane, so the transversal cut belongs to both | `letter-joins` (tier 0, gated, PASSES); `boeing-wm` 2.13× on 29 samples (gallery, ungated) is the only mark still unexplained, and is small-sample | gallery 18 better / 7 worse / 10 wash; means 0.333 vs 0.331 | **§35**; instrument `borderDiag --stages` (chain vs fit on both inputs, interior as control), `--profile`, `geomScore.signedNearestTo` |
| 9b | **The border band is worse than the case's own interior, and the §15 sub-pixel pass is part of why** — GATING HOLE CLOSED 2026-09-07 (§34): `scoreBorderBand` scores the TRANSVERSAL part of the band against authored truth and `evaluateTruthGates` gates it at `band ≤ 2.0 · max(interior, 0.15)`, flat art @512, with `border-cross` authored for the lane. Two of the issue's own claims fell on the way: its nominated fixture witness was mostly INSTRUMENT (`wedge-counter` 4.70× → 1.23× once the lens stopped dropping segments on the far canvas edge and stopped scoring authored art outside it), and its stated cause — "the border stays on the lattice while everything adjacent went sub-pixel" — is REFUTED by the one-flag counterfactual: the pass is active there and makes the border WORSE on 4 of 9 cases while improving the interior on nearly all. The measured mechanism is that `bilin` clamps out-of-raster samples instead of declaring them missing, which triples `contrast` refusals and drops anchor-flatness refusals to a third of the interior rate — the guard that should be strictest where the window is worst is the one the clamp disarms. `subpixelWindowGuard` closes that half. WHAT REMAINS: `letter-joins` reads 0.21 band-missed against a 0.08 lattice with its own band points no longer displaced, so the residue is downstream of the estimator — §30's "the loss is in the FIT" is the next reading | `border-cross` (tier 0, **gated**, authored for this — passes at 83% of its limit), `letter-joins` 2.37× and `aa-seam` 1.71× (gated, pass); `langchain` 0.41 vs 0.34 and `boeing-wm` 0.54 vs 0.50 (gallery, ungated, FAIL the bar) | band ÷ own interior: fixture median 0.78×, max 2.37×; gallery max 2.36× over 42 border-touching marks | **§34**; instrument `borderDiag` (`--worst`, `--outcomes`, `--keepoff`), scorer `geomScore.scoreBorderBand` |
| 22 | **CENTRELINE: an authored corner radius below the half-width rounds wider** — CLOSED 2026-12-31 (§51.4). The skeleton cannot see such a corner; the solve reads it from the ink's outer edge, an arc of ρ + r | `lucide-star` (line-art lane, **gated**) | centre 0.27 / p95 0.49 px @512 | **§39.4, §51.4** |
| 20 | **The flat lane's ENGINE is chosen per raster** — `dominantColors` (paletteSegment.ts) counts the palette entries with share ≥ `minShare` OR `real[i]`, and `real[i]` is a 3×3 flat-interior count against the absolute 50px² floor, so the SAME art clears the `FLAT_PALETTE_MAX_COLORS` (14) gate at one raster and falls to the Mumford–Shah segmenter at another. The audit had named the consequence ("counting into `dominantColors`, which selects the engine"); §33's census is the first time it was witnessed. No lane traces one case through the engine gate at two rasters, so nothing gates it. | gallery, production, no override: `auth-js`, `bing`, `kotlin`, `proton-vpn`, `ups-wm` trace on the palette path @256 and on Mumford–Shah @512; `swc` the reverse — 6 of 152 marks, all many-colour art sitting at dominant 12–14. No fixture (ungated). | dominant 14→22, 14→16, 12→15, 14→23, 14→19, 16→12 across 256→512 | **§33.5**; instrument `floorDiag --lane gallery --res 256,512` (the `ENGINE` column) |

### 0.1 Premise re-check of the four open issues (2026-08-23)

The issues were filed 2026-08-04/05, **before** §15, §17, §18, §19, §20 and §23 shipped.
§16 is the precedent for doing this first: §0 #14 had already been fixed by §15 and nobody
noticed until it was re-measured. Every claim below was re-run against the current tree;
the instruments named are new and live in `bench/`.

| issue | premise | verdict |
|---|---|---|
| **#14** THROUGH_SPAN | same junction reads 21.4° → 13.2° → 13.2° → 7.1° @256/512/1024/2048; line-vs-circle winner flips | **holds exactly** — junction (209,90)→(418,180)→(836,359)→(1671,718), turns and both dev pairs (circ 0.79/line 1.25 @256, circ 1.99/line 0.67 @2048) reproduce to the decimal (`threadDiag --case band-cross`). **FIXED 2026-09-05 (§28)**: the paired census measured that junction 0.73 artwork-px INSIDE its arc @256; the circle window now extends while co-circular and it threads to 0.18 |
| **#14** THROUGH_SPAN, *consequence* | "@256 it trips the 20° gate and the junction is DROPPED (15/16 move)" | **STALE** — @256 now moves **16 of 16**: 15 by §14 thread and **1 by §17 apex**. §17 landed 2026-08-06, the day after the issue, and catches exactly the junction the 20° gate refuses. The defect is now "same art routed down a different branch per raster", not a lost junction. **§28 measured the branch flip itself**: the apex branch was worse than the lattice on both arc junctions; the issue's scale-the-window prescription and its two-window-ratio hypothesis were both cut against the paired census and both fell |
| **#14** CHORD_MAX_LEN | dead above ~1024 on its own driver case (32.9px @512 → 130.7px @2048 > 80) | **holds** — `chordDiag`: gradient-flat has 3 candidates at every raster; 1 straightened @512 (len 32.0) and @1024 (65.2), then **0 straightened / 3 too-long @2048** (131.1). Counterfactual `--cap 400` recovers exactly the 1. **FIXED 2026-09-05 (§28)**: the cap is now the chord's own evidence (≤ the two line arms summed); the gallery census showed the absolute 80 separated nothing in 152 marks × 3 rasters |
| **#14** coarse-end tail | 4 scale KNOWN_DEFECTS remain (overlap, aa-seam, petals, band-cross) | **holds** — all four still listed, gate 7/7 green |
| **#10** rings | 69 edges / 46 junctions @512; §1d / §14 / §17 all aim here and none holds | **held; now CLOSED** (§24). The premise was right and §0.1's own explanation was half wrong — see the correction below |
| **#9** border | `collectBoundary` drops every query within BORDER_EPS 1.5px; no gate can see the border | **held; CLOSED 2026-09-07 (§34)** — the exclusion was intact and two-sided, and `borderDiag` measured the hole at **4,489 transversal band samples** on the fixtures alone. The exclusion STAYS; what the gate adds back is the transversal part only |
| **#9** symptom | "odd corners and ragged edges", witness `logo-mastercard` | **REFUTED twice.** The corner half fell in 2026-08-23's re-check (below). The distance half's own nominated witness then fell in §34: `wedge-counter`'s 4.70× was mostly two artifacts IN THE LENS and reads 1.23× once they are out |
| **#9** cause | "§15 skips border chains, so the border stays on the lattice while everything adjacent went sub-pixel" | **REFUTED** (§34.2) — the one-flag counterfactual has the pass ACTIVE at the border and WORSE than the lattice there on 4 of 9 cases, while it improves the interior on nearly all. The rule the issue quotes holds out EXT-sided CHAINS; the boundary that meets the frame is an interior chain whose last points lie in the band |
| **#15** knife edge | shaded tones ΔE 4.44–11.09 / RGB 13.5–34.4; flute-flat's authored pair at ΔE 4.5 must survive | **holds** — tones reproduce exactly (4.44 / 6.80 / 11.09), and `fluent-flute-flat` passes region recovery @512 today (truth gate 73/73), so it is a live constraint, not an already-failing one. **CLOSED 2026-09-05 (§27)** on the axis the issue predicted: WHERE the tones meet, not how far apart they are |
| **#15** "no gated case exists" | author one first | **held; now closed** — `shaded-ink` authored, gated, RED (2026-08-23); **green since §27** |

**#10 — CLOSED 2026-09-03 by §24.** The paragraph below is kept as written because its
correction is the useful part. Its first half stands: §14 and §17 are structurally inert on
this art, not mistuned. Its second half — "it is one gate", the corner veto, and the fixes
that follow from that — was **refuted by the counterfactual the option switch already
allowed**. `planarFit.cornerVeto: false` leaves `olympic-rings` BYTE-IDENTICAL (212 nodes,
69 edges, 46 junctions): all 24 loops simply fall through to `dev-exceeds-budget`, which
declines them too. The veto was only FIRST in the queue, and `ringDiag` reports the first
gate that declines — which is not the same as the gate that matters. The same switch snaps
992 of `checker`'s loops into discs, so the veto is doing its job and both prescriptions
below ("loop-local turn, or excluding junction corners") would have bought zero here while
re-opening the scalloping. What was actually wrong is that a ring is not a loop: its face
boundary carries TWO radii (outer arc → cap → inner arc → cap) and its arcs are spread over
several faces. §24 has the numbers.

**#10 — the answer to "why does none of it hold here" is measured, and it is one gate.**
`threadDiag` on `olympic-rings`: every edge on the mark is ΔE ≥ 60 (five saturated rings on
white), and the §14 rank only considers a junction with at least one **weak** arm (ΔE ≤ 12).
It therefore has **zero candidates**, and **0 of 46 junctions move** — §14 *and* §17 are
structurally inert on this art, not mistuned. `ringDiag` then settles the third mechanism:
of **24** candidate region loops, **24 are rejected by `corner-veto`** and not one reaches
the circle fit, at turns of 67–158°. The veto exists to stop a checker cell scalloping into
a disc, and it reads `maxTurnRad` over the WHOLE loop — on a crossing-dense mark the loop's
turn is dominated by its own junction corners, so a ring split by crossings is guaranteed to
read "polygon". That is a structural mismatch, not a calibration one, and it is a different
fix from the one the issue's "the snap's acceptance may not fire" line anticipated.

**#9 — the corner half of the symptom does not survive a like-for-like test.** The first
`borderDiag` draft scored 11 invented corners on `mastercard` at excess 87–120°, all on the
canvas rect. Every one was a **frame closure**: where art meets the canvas edge the traced
region legitimately turns to run ALONG the edge — a real ~90° corner in the doc, and no
corner at all in the authored art, which simply continues off-canvas. Requiring **both**
arms to be transversal (the first draft tested only the out-tangent) takes mastercard to
**0**, the fixtures to **0**, and the whole 152-mark gallery to **9**. This is the same trap
the issue itself named — re-admitting the framing artifact — reached from the corner side
instead of the distance side. What remains is the distance half, and there mastercard is
**not** the worst case: it reads **1.27×** its own interior, against `wedge-counter` 4.70×
(fixture) and `langchain` 2.38× / `boeing-wm` 2.12× / `visa` 1.82× (gallery). 42 of 152
gallery marks reach the border at all. Per §17's lesson, **measure which mechanism a witness
shows before trusting the issue's framing** — the named witness is mid-pack here.

**New instruments** (all purely diagnostic; two production out-sinks, `onChord` and
`onArcLoop`, are undefined in production and the passes are byte-identical without them):
`bench/borderDiag.ts` (#9), `bench/ringDiag.ts` (#10),
`bench/chordDiag.ts` (#14). `threadDiag` already covered #14's THROUGH_SPAN witness.
New corpus case `shaded-ink` (#15, tier 0, gated, in `KNOWN_DEFECTS` at 512 **and** 256).

Recently closed: **two absolute-px constants compared against spans of art** (issue #14,
the audit's two measured live bugs) — closed 2026-09-05, **§28** is the record. Phase 0
was a PAIRED per-junction census (`threadScaleDiag`: the same authored junction at
256/512/1024/2048, scored off the authored strong boundary in artwork px) that killed
both written hypotheses before any code moved: scaling `THROUGH_SPAN` with the raster is
worse than HEAD at every raster (at 256 it refuses four straight continuations on
staircase noise), and the two-window turn ratio does not separate an arc (1.24) from a
corner (1.12) at the coarse end. The defect it did measure is narrower than the issue's
framing: two junctions on the disc, placed WORSE than their own lattice corners at 256 —
one threaded onto a circle whose 12px window mis-read the radius (56 for 81), one refused
by the 20° turn gate and intersected 0.73px inside the curve. The circle window now grows
while the arms still fit one circle (`THROUGH_EXTEND`, 2–4×): an arc survives that at any
raster, a corner at none (its residual grows ~W·θ/2), and every circle placement takes the
widest surviving window — 0.63 → **0.07** and 0.73 → **0.18** artwork-px, the paired mean
0.249 → **0.138** @256 and 0.099 → **0.063** @512, byte-identical at 1024/2048 and on the
corner control. `CHORD_MAX_LEN` 80 became a bound on the chord's own evidence (≤ the two
certifying line arms summed, no free constant) after `chordDiag` showed the absolute cap
stopping 29 candidates across 152 marks × 3 rasters and separating none of them, and the
"junction-local tolerance" redesign was falsified at 512 (the driver's deviation is spread
along the whole chord). Both gates were red first: an r=30 arc fixture the apex branch
lands 0.35px inside, and gradient-flat's real raster at 2048 (the synthetic fixture cannot
be red — at 3× its straight chord outranks the disc arm in the re-seat's pair ranking, the
audit's `ARM_MAX` row demonstrated live). **The workstream closed the next day (§28.6):**
the re-seat's two rows were measured with a paired census (`reseatDiag`, keyed by the
pair's intersection so slid junctions pair) — `R_MIN` never flips, `ARM_MAX`'s saturation
flip lands on the same point, and what does change the winning pair with the raster (74 of
481 gallery junctions, 8 with a re-seat that fires, targets 0.4–2.7 artwork px apart) is
line-vs-circle certification over an ART-scaled arm, handed to its own issue with the
`logo-brave-browser` witness; the marker snap radius became a fraction of the image; the
corner-window family, the despeckle-floor contract and the coarse-end sub-pixel guards
each got a narrow issue with their Phase-0 instrument named.

Recently closed: **one ink carved along its own soft shading** (issue #15, from the
icon-sheet work — a shaded single-ink icon traced through the colour path came back cut
where the nearest tone flips) — closed 2026-09-05, **§27** is the record. The tones each
carry flat-interior evidence and sit at the same ΔE as two authored colours (the fixture
holds both populations 0.2 ΔE apart), so no distance rule could pass; what separates them
is WHERE they meet — a seam keeps ≥ half the colour jump across the label boundary by the
definition of nearest-colour assignment, a ramp keeps one 8-bit level. `fuseShadingTones`
(`shadingFuse.ts`) chains soft pairs and fuses a chain whose colour span stays within
`SHADE_SPAN` 16, leaving a gradient traced flat (`aurora`, span 49) to posterize as before.
Two things the first reading got wrong are in §27.1 (a halo in the raw share; softness
alone). `shaded-ink` 3.41/35.5 → **0.13/0.57** @512, deleted from `KNOWN_DEFECTS` at both
rasters; tier 2 437/437; 5 flat A/B traces moved, 0 gradient ones.

Recently closed: **a small isolated feature swept away by the despeckle area floor**
(issue #8, user-reported from /labs/ab on `logo-ibm` — the ▼ peak of the m's middle
stroke, dropped by the flat trace and kept by the gradient one) — closed 2026-08-21,
**§20** is the record. The flat lane's `despeckleComponents` sweeps up sub-`minRegionArea`
connected components so anti-alias shrapnel does not each become a traced loop; the ▼ is
its own 26px component, isolated by the art's white stripes, and the broom could not tell
it from shrapnel. Phase 0 moved the goalposts twice: the handoff's `--despeckle 0` proof
does NOT attribute (the dial moves `minShare` AND `minRegionArea` together — a `--floor`/
`--share` 2×2 shows `minShare` **inert**, the ink entry holding 11.74% of the image), and
the earlier "no palette stage kills it" reading was an artefact of a whole-image survival
FRACTION — 26px of a 40,000px ink mask reads flat at every stage. ROI-scoped, the
component census names the stage outright: 24 → 32 → 32 → 26 → 26 px, then GONE at
despeckle; `restoreErasedComponents` is blind because the mode filter ERODED it rather
than erasing it whole. The fix is §9.4's flat-interior criterion asked per COMPONENT: a
sub-floor component with at least one full 3×3 source block of exactly its palette hex is
SPARED. Calibrated on a joint distribution, not a hunch (`lowresDiag --census`, 2,394
sub-floor components over 174 marks against 4×-supersampled truth): it fires on 46 and
**none of them is fringe**, worst `cov4` admitted 0.797. The intuitive axis — the share of
a component's pixels that are exactly its palette hex — was built, measured and
**REJECTED**: it resurrects 40–54 fringe components at every threshold while missing over
half the real ones, because a k-means centroid need not equal any source pixel
(mercedes-benz's greys read 0.000 at `cov4` 0.96). Ships as a ONE-SIDED veto that can only
spare (§17's `ARM_BOW` shape). Witness: ibm missedMax **17.84 → 3.55**, corners 120 →
**122/127**, chamfer 0.2409 → **0.2064** — what `--despeckle 0` bought, without lowering
the floor. Corpus-wide only **12 of 152** gallery marks change at all, 8 better, no mark
loses a corner, and the single regression is named (`soundcloud` +0.0011px chamfer).
Corpus case `peak-drop` (authored for this, tier 0, verified reproducing first — a 20-peak
rack straddling the floor plus an in-case AA-seam control), gate
`test/planar-peak.test.ts`. Golden corpus byte-identical; watchlist byte-stable; A/B pair
`before-ibm-peak` ⇄ `after-ibm-peak` moves 3 of 114 outputs, the third (`scale-blind`) a
gain that was not designed for. Residue in §20.4: features under ~30px² carry no 3×3
evidence and are still dropped, 88 of the census's 98 SOLID components need a TOLERANT
flat-interior test this deliberately did not attempt, and `scoreRegions`' colour keying
means a monochrome mark can lose whole components with the region gate green.

Recently closed: **the mastercard needle — a curved arm fitted as a chord** (issue #7,
user-reported from /labs/ab on `logo-mastercard`'s wordmark) — closed 2026-08-11, **§19**
is the record. `snapCornerToArms` intersects two straight arm LINES; on a curved arm that
line is a chord and the intersection slides ALONG the other arm — under §18's 2.5px
overshoot floor, or with its reach probe blinded because the ray runs along a real edge
(reach ≈ moved). The 'e' eye grew 2.1px white needles into its stems; the 'm' crotch held
the mark's one unrecovered corner. A measurably-bent arm (bow > 0.5, n ≥ 12) is now
modelled as its ANCHORED TANGENT — the window box-smoothed, extended while co-circular,
half-split, the tangent read as the tip half's direction continued by half the measured
half-turn (φ ≥ 10°, the curvature test a staircase cannot pass) — with a convex-only 45°
tip floor (holds `acute-counter` @256 at exactly p95 2.130 and sharp-star at 11/11), a
70° pin-turn floor (a pin that leaves a corner's turn near the 60° sharp bar rotates it
into reading smooth — gear-teeth's regime), and a >150° near-parallel guard (census:
3.6–5.1px slides on staircase jogs; `parallel` refusals 3 → 122, every one of those
slides gone). Three models were built, measured and rejected on the way (§19.3): Kasa
circles (collapse on ~8px windows), a sagitta-parabola tangent (over-rotates under AA —
acute @256 read the very p95 §18 refused), a coherence gate (non-separable at any K).
Witness: mastercard corners 48/49 → **49/49**, chamfer 0.2735 → **0.2680**, worst
invented boundary 2.17 → **1.30px**; corpus-wide the bow 0.6–1.0 census bucket goes mean
0.843 → **0.639px**, worse-than-lattice 220 → **136**. Corpus case `letter-joins`
(authored for this, tier 0, verified-reproducing before authoring), gate
`test/planar-needle.test.ts`; golden corpus byte-identical, watchlist byte-stable except
**gear-teeth 52 → 53/60** (a gain). Residue in §19.4: the short-arm blunt notch (144
census records, the 'a'-join's 2.55px), and crotch corners that place sub-px but read
< 60° sharp.

Recently closed: **an acute counter's apex reconstructed PAST the ink** (issue #17,
user-reported twice from /labs/ab on `logo-instagram`) — closed 2026-08-08, **§18** is the
record. `snapCornerToArms` intersects the two fitted arm lines, which is right for a
raster-ERODED tip (sharp-star 11/11) and wrong on an acute CURVED counter, where each arm
line is a chord leaning into the lens and the crossing lands px inside solid ink. Geometry
cannot tell the two apart — §17.1 already measured `bow` as not separable — so the fit now
consults the RASTER: how far the corner's own coverage actually reaches along the
reconstruction ray. Two hypotheses died on the way (the overshoot distance alone, which cost
an eroded spike its reconstruction 0.50 → 7.07px; and the MEAN coverage, which reads *higher*
on the worst cases because they cross the ink and come out the other side), and so did the
obvious correction (falling back to the lattice vertex: `acute-counter` @256 p95 2.13 →
**3.46**, worse than the overshoot it removed — it CLAMPS to the evidence instead). Corpus
case `acute-counter` (authored for this, tier 0), gate `test/planar-apex.test.ts`. Worst
overshoot past an authored tip 6.85 → **2.63px**; on real marks `logo-instagram` p95 **2.633
→ 1.506**, `coca-cola` chamfer 0.3350 → 0.3193 with corners 8/12 → 9/12 and −22 nodes,
`chupa-chups` 54/62 → 55/62, `firefox` 21/33 → **25/33** — no mark loses a corner, five gain.
A/B: 14 of 70 outputs move, and the only fixture among them is `sharp-star` gradients-ON
(flat lane byte-identical). Residue, named: ~2.6px of overshoot survives at the worst tip,
because the raster's evidence stops just inside the authored tip.

Recently closed: **a junction that IS a real corner of the art** (the other half of #15) —
closed 2026-08-06, **§17** is the record. §14 places a junction on a fit taken THROUGH it,
which only exists where the strong boundary continues; where it CORNERS, the chord-turn gate
correctly refuses (a through fit rounds the corner off) and the junction kept its integer
lattice corner. It is now placed at the INTERSECTION of the two strong arms' own fitted lines
— §10.6's corner evidence, which the snap cannot reach at a junction because the chain ends
there. Phase 0 came first and moved the goalposts twice: a census of the 101 corner-verdict
junctions across the 128 GT-scorable private marks, scored against the AUTHORED outline,
showed the issue's named witness is a witness for the OTHER mechanism (the row above), and
the obvious arm-straightness gate is **not separable** (bow ≤ 0.79 holds 51 authored-straight
arms and 100 authored-bent ones) — so `ARM_BOW` ships as a one-sided veto that can only drop
an arm. Red gate first (`test/planar-thread.test.ts`: junction 0.620 → **0.143px** off the
authored apex, worst arm node 0.581 → **0.127px**), corpus case `seam-corner` (chamfer 0.242
→ **0.214** @512, 0.295 → **0.262** @1024, corners 40/40 and 38/38 throughout). The loudest
witness is `checker` traced with gradients ON, where every cell corner is a rank-firing corner
junction: chamfer **0.222 → 0.107**, p95 **0.829 → 0.411**, with node count, item count and
corner recall all byte-identical — 961 of 1024 cells better, 0 worse. A/B: 5 of 68 outputs
move, 4 better. The one-arm NORMAL correction was built, measured and REJECTED (§17.3).
**Scope it honestly** (§17.4's caveats, user-raised): that checker lane is one the rampiness
probe turns OFF for this art, no gallery mark exhibits the mechanism (their whole footprints
are 102–184 px), and what shipped is a closed, gated mechanism rather than a visible
improvement to any mark in the corpus today.

Recently closed: **a small region collapsing to a sliver @512** (`fluent-beverage-box-flat`'s
`#990838`, was #14) — closed 2026-08-06, **§16** is the record, and it closed the way this
list does not usually get to: the forward bisect the exit protocol demands found the defect
**already fixed**, incidentally and silently, by §15's sub-pixel edge placement (red at
88ef5a2, green at 7a740e9 — the commit that landed §15). Ink kept **13.5% → 98.3%**, regions
6/7 → **7/7**. The mechanism was still attributed rather than assumed: a flag matrix at HEAD
(`lowresDiag --fit`) isolates the pincher as §10.4's junction RE-SEAT — with the lattice
chains restored (`subpixelEdges:false`) the blob's two ends both re-seat against circle×circle
pairs and its loop self-crosses into a 77px² bowtie; turning `junctionReseat` off on top
restores it (101.7%). §10.4's chord straightening is exonerated — it never fires here. What
this exit actually BUILDS is the gate that was missing, because the fix arriving by accident
is the same hole as the regression arriving unnoticed: `truth regions @512:` gates the seven
tier-2 cases the @256 lane already runs, on region recovery plus a new **ink-kept** gate (the
area question — recovery is a MEDIAN and only flips past 50% loss). Verified RED on the
regressed tracer before being trusted green.

Recently closed: **the §15 tangent pin closed a letterform counter** (`logo-instagram`'s `a`,
user-reported 2026-08-05 from /labs/ab, a one-day-old regression of §15.7's guard 2) — closed
2026-08-05, **§15.8** is the record. The ranked hypothesis (the wedge's anchor sampling) was
FALSIFIED by the per-point dump — 229 of 306 point-outcomes in the ROI are `corner-revert`,
so the pass had already left that neighbourhood on the lattice; the mover was the pin, whose
"arm line" is fitted over [3..16]px and there measures a crown that has already turned 45°.
Rotating a 26px handle by the 29.3° that bought (just under the 30° cap) moved its control
point 13.1px and the crown left its own samples by ~2px. The pin now also honours the fit's
own tolerance — `(4/9)·handle-tip movement ≤ ε`, the cubic-basis bound — which is inert on
the 703-pin measured population below 1.9px and 5.8× tighter than the defect. Gate:
`test/planar-pin.test.ts` (crown sag 2.77 → **1.24px**, limit 1.6), corpus witness
`wedge-counter` (p95 1.19 → **0.45** @512), corner watchlist and every §15.7 witness number
unchanged.

Recently closed: **a weak colour boundary aiming a strong edge** (was #15) — closed 2026-08-01, **§14** is the record. A posterization band seam ending on a real edge pinned that edge to the seam's INTEGER lattice corner and rotated it ~1px end to end; the junction is now placed on a fit taken THROUGH it from both strong arms' raw lattice chains (`planarThread.ts`), before anything is fitted. Flank swing 0.98px → 0.24 (0.10 with gradients ON), tangent breaks 15.4°/9.5° → 0.7°/0.7°, and the `band-cross` control improves rather than moving. The §14.2 shape as WRITTEN — fit the chain through and split the fitted curve — was built and rejected on measurement: it fixes more (apex, a 150px arm) but bows a dead-flat 78px edge by 0.7px; §14.3 has both sets of numbers. What is left of #15 is the row above.

Recently closed (the pattern an exit should follow): **the LOW-RESOLUTION
scale-blindness family** (`hairlines` @256, was #6; `flute` @256, was #11 — plus two
UNDISCOVERED members the new lane's calibration sweep caught: `parachute` 9/10 and
`beverage-box` 6/7 @256) — closed 2026-07-29, **§12** is the record. Phase 0 first:
nothing below 512 was gated, so the family had no red number to beat — the @256 lane
(`LOWRES_CORPUS`/`LOWRES_TOL` in truthCorpus.ts, `truth @256:` tests, tolerances
calibrated at 256 the §9.6/§10.3 way) and the per-stage instrument
(`bench/lowresDiag.ts`) landed before any fix. The measured histogram then
FALSIFIED the written hypothesis — the absolute share/area floors were the proximate
killer for NONE of the four drivers. Four mechanisms, four fixes: (a) k-means starves
a small colour cloud of a centroid at 256², so two authored colours share ONE cluster
and §9.7's anchor veto has no merge event to refuse → the anchor-guided cluster SPLIT
in `quantize` (same evidence, same thresholds — flute 8/9 → **9/9**, parachute 9/10 →
**10/10**); (b) `classifyBlends`' greedy count-descending order INVERTS at low res
(the bars' blend cluster outweighs the pure bar colour) → fixpoint iteration + route
path-compression, plus a mode-snap census exclusion so a routed-in blend cannot
rename its endpoint's hex; (c) a thin 45° stroke is 4-DISCONNECTED by construction →
the modeFilter rescue is now 8-connected + erosion-aware (`RESTORE_MAX_SURVIVAL`)
with a pinch-fill (hairlines 0.93/9.69 → **0.31/0.74**, parsimony 1.3); (d) the §10.4
converged-junction weld deleted a LOLLIPOP region whole (beverage-box's straw: 129px
outline sharing its fused vertex pair with the 2.8px neck) → cluster-fuse veto in
`weldJunctionClusters` (6/7 → **7/7**; the same veto recovered the straw @512, where
§10.4 had silently broken it — §12.4, whose bisect also surfaced §0 #14). A/B corpus
0/42 variant files changed; @512 stable except aa-seam IMPROVING to 0.12/0.43; all
four `KNOWN_DEFECTS_LOWRES` entries deleted by the CI contract.
**bar-end caps render pointed /
domed, not square** (`hairlines` @512 bar ends, was #6b, user-reported 2026-07-20) —
closed 2026-07-28, **§10.7** is the record: the row's stored anatomy was STALE on both
halves (§10.6's short-arm bypass had already fixed the ≥7px caps the row described, and
the "one fused cluster" mechanism is only one of three failure families), so the driver
case was authored where the loss actually measures TODAY — `bar-caps`, 7px-wide bars
(the `CORNER_MIN_EDGE` grading floor itself) at the AA phases a real-pipeline sweep
showed losing: 30/43 = 69.8% corner recall, red, gear-teeth §10.5 pattern. The measured
root: inside a cap narrower than ~2·`CORNER_WINDOW` the ±4px turn test reads a MIXTURE
of both shoulders at every cap vertex, so apex count and placement are phase lottery
(1 apex → far corner bevels; 3 → every node blunt at 38–52°; 2 misplaced → tangent
wobble reads 45° at a true corner). The cap resolver (`resolveLoopCaps`) re-reads each
apex group with arm-anchored evidence and, when the group is a flat ~180° U-turn between
two long straight arms, emits exactly TWO corners snapped to arm∩cap-line and pins the
cap as a straight line: **43/43 (100%)**, chamfer 0.22 → 0.14, controls and the whole
corner watchlist (gear-teeth 51/60, sharp-star 11/11, cross-bars 10/10, checker 99.1%)
byte-stable. **soft-alpha feather survives as a
translucent sliver layer** (`100 years tour.png`, was #13, user-reported, HIGH product
relevance — soft-alpha is the default AI-generator export) — closed 2026-07-28, **§11**
is the record: the feather is a blend whose second endpoint is TRANSPARENCY, invisible
to the pairwise RGB segment model; the candidate fix's "RGB explainable as parent×t"
clause was KILLED by measurement (the 3-way mix extrapolates 18.8–101 RGB off the
parent — that unexplainability is the defect's own mechanism), and the shipped gate is
pure alpha-distribution evidence: `classifyBlends` gained a feather endpoint
(`αmode < 255 && αstd ≥ 10 && αmodeShare ≤ 0.15`, margins ≥ 1.5× both sides against
authored translucent flats and healthy AA fringes) routing the shells into the nearest
ACCEPTED colour by RGB — measured 100% unanimous with per-pixel routing. Repro traces
2 items / 230 nodes (the sliver layer was 66 subpaths / 264 nodes @2048; the
user-approved delete-the-swatch workaround measured 242) — the fix beats the manual
workaround. Categorically inert on opaque art (A/B corpus 0/42 files changed,
suite green); `test/palette-feather.test.ts` pins the discrimination both ways.
**Scale-blind corner detection /
snap melts well-resolved small sharp features** (`gear-teeth`, was #12 — §10's driver
case, authored deliberately red) — closed 2026-07-28, **§10.6** is the record: the
measured histogram FALSIFIED the §10.5 window/apex-merge hypothesis (fusion losses: 0;
ε-melts of a detected corner: 0) and located the loss in (a) the detector's 70° turn
threshold sitting above the 60° the scorer and planarBeautify both define as sharp —
the gear's 67.3° roots were structurally invisible — and (b) the corner snap's fixed
3px arm gap + unconditional arm-intersection reconstruction misplacing short-armed
corners whose raw lattice apex was already sub-px correct. One definition of sharp
(60°) + a scale-aware snap (armGap, short-arm bypass, displacement cap, arc-scaled
presmooth, `CORNER_MERGE` 3): corners **21/60 → 51/60 (85%)**, chamfer 0.22 → 0.18,
p95 0.78 → 0.50, entry deleted from `KNOWN_DEFECTS` by the CI contract. The same
change closed **#2b (notch chamfer)** — `sharp-star` corner recall 9/11 → **11/11**,
the two 80° notches now single sharp corners (their window-diluted 60–70° readings
clear the aligned threshold) — and lifted `cross-bars` 8/10 → **10/10**.
**Slid junction at a near-tangent crossing** (user-reported: gradient-flat's straight hypotenuse "pulled into the circle"
where it crosses the disc — an all-gates-green, sub-tolerance defect visible at 5×) —
closed 2026-07-21, **§10.4** is the record: the label-map junction slides up to 8.4px
along the shared tangent (the colour needle there is quantization-invisible), and the
junction re-seat pass (`planarReseat.ts`) moves it back to the intersection of the
incident FITTED primitives; gradient-flat p95 0.72 → 0.63, parsimony 1.62 → 1.48,
hairlines also improves. **Step-3c step-fit merge / gradient
corner sliver joins a flat class** (user-reported: nebula.png + gradient-flat corners
painted flat mid-gradient) + **no corner snap on OPEN edges** (gradient-flat's triangle
apex asymmetric, §10.2 follow-up (a)) — both closed 2026-07-21, **§10.3** is the record.
They compounded on `gradient-flat`: p95 **6.31 → 0.72px** (was §0 #4, "edge pull on flats
bordering a gradient bg" — the pull WAS the two of them), chamfer 0.81 → 0.23, corners
6/6, entry deleted from `KNOWN_DEFECTS`. The same open-edge snap closed **#2 junction
weld's measured face**: `cross-bars` corner recall 4/10 → **8/10 = 80%, the gate passes**,
entry deleted (chamfer/p95 unchanged 0.34/0.54 — the sub-tolerance wedge pull at 1× stays
watched in AbLab, but it no longer has a failing number, so per this list's rules it has
no row). **beveled star tips / heal-pinch
loop split** (`sharp-star`) — closed 2026-07-20: every tip traced as a flat 2-node cap 4px
short of the apex because `healColorSpikes`' 8-connected reassignment created 1px diagonal
pinches that junction-split the outline into OPEN edges (which get no corner snap); fixed
by restricting heal targets to 4-connected neighbours. Apex now 0.93px from authored; on
`headphones-flat` the same fix halves nodes (9632 → 5220) and junction clusters (282 → 121)
at identical meanΔE/SSIM — the old heal was manufacturing thousands of pinch junctions
there. Shipped with the corner gate made applicable (CORNER_MIN_COUNT 12 → 10) and the
tangent-based corner reading — **§10.2** is the record; the residue is #2b above.
**Near-colour palette cluster
fusion** (`flute`, was #5, the last tier-2 region drop) — closed 2026-07-15: k-means
separates the authored pair `#f5a165`/`#fea069` cleanly and `quantize`'s post-merge fused
the two centroids at distance 9.98 < `MERGE_DISTANCE` 10; fixed by an evidence-based merge
veto (flat-interior anchors + ΔE ≥ 4 floor), tier 2 now **437/437 regions (100.0%)** for
the first time, tier 0 and every golden byte-identical, render paints the exact authored
hex (ΔE 4.54 → 0.00) — **§9.7** is the record. **Missed boundary on flat art**
(`taco`/`mate`/`fortune-cookie`, was #1) — closed 2026-07-15 as an **answer-sheet artifact,
not a tracer defect**: the "missed" boundary is authored outline OCCLUDED by later-painted
shapes (taco 45.5% of its outline invisible), which the geometry-only GT reader counts as
scorable. Visible-only, missed 20.10 → 0.23px / 11.49 → 0.49 / 9.88 → 0.33, and the whole
tier-2 corpus is sub-pixel (mean missed 1.89 → 0.23px, max 0.63px); renders via resvg are
pixel-clean (p95 ΔE 0.00). The scorer fix (exclude invisible GT samples) SHIPPED 2026-07-15
with user sign-off; TIER_TOL[2] re-calibrated ~6–30× tighter — **§9.6** is the record.
**Thin features @512** (`hairlines`) —
chamfer 3.73 → 0.39px, p95 55.9 → 0.78px, bars recovered in the authored colours, root-caused
and measured in **§9.5** (2026-07-14); **dropped small flat regions** — 22 → 1 across tier 2,
`bloom`/`petals` 5/7 → 7/7, root-caused and measured in **§9.4** (2026-07-15); **`checker`
unscorable** — re-authored, now green (§8.2, 2026-07-15). **Checkerboard corner scalloping**
(`checker`, was #7) — closed 2026-07-18: NOT the mode filter or the tracer (both emit exact
8px squares); `planarBeautify`'s circle/ellipse snap rounded each cell to a blob because
radial-deviation acceptance is size-relative (an 8px square sits < 1px from its best-fit
circle). Fixed by a corner-turn veto on the snaps (a loop that turns a sharp corner is a
polygon, not a disc). chamfer 0.38 → **0.000**, p95 1.74 → **0.000**, corner recall 41.9 →
**97.2%** — **§9.8** is the record, and it shipped with a NEW distance-blind gate (below).

Feature verdicts (not defects): the experimental A/B flags (`refineJunctions`,
`backgroundGradient`) measured **non-mergeable as defaults** — §9.3. The plan is to expose
them as opt-in feature flags in the /vectorize studio instead. (`weldJunctions` was in this
list until 2026-07-21: re-measured against the §10.4 tracer it newly crossed two tier-2
gates and degraded its own target cases, so the flag was REMOVED — §10.4; its machinery
survives as the evidence-gated converged-pair weld's engine.)

Open research direction: the fit/snap tolerances are ABSOLUTE px and therefore
scale-blind — the root shape of the §9.8 checker bug. A scale-relative ε keyed to local feature
size (medial radius) is written up in **§10**; the SNAP half is now a measured prototype
(`PlanarFitOptions.localScaleK`, default OFF) — it SUBSUMES the §9.8 corner-turn veto (checker
corner recall 97.2% with the veto off, k ∈ [0.10, 0.20]) and regresses no round case, but is
byte-identical to the shipped veto on today's corpus, so it stays off pending a case that
distinguishes them (**§10.1**). The driver case for the fit half (`gear-teeth`, was #12,
§10.5) closed 2026-07-28 WITHOUT a scale-aware fit ε: the measured loss was in the corner
DETECTOR's threshold and the SNAP's fixed gaps, both now scale-aware/aligned (§10.6). The
literal fit-ε idea (openRDP / cubic-discard at `min(ε_abs, k·medial)`) remains unbuilt —
no gated case currently demands it (gear-teeth's remaining 9 lost corners are detection
tail + fit-tangent noise, not ε-melt; §10.6's histogram measured ε-melts at ZERO).

---

## 1. Why we built a ground-truth gate at all

The pre-existing gate (`test/trace-regression.test.ts` + `test/golden/trace-baseline.json`)
compares the tracer **to its own previous output**. It can detect that something *changed*.
It cannot detect that something is *wrong*, and its ±12% count bands actively **forbid**
improvement:

> `headphones-flat` is blessed at **9,632 nodes** with jaggedness 7.53 (every other case is
> under 0.7). The gate is `nodes within ±12%`, so the floor is 8,476. **Making the tracer
> three times more economical on that photo fails the build.**

Worse, raster fidelity is *structurally blind* to a dropped region. `bloom` scores SSIM
0.9922 / meanΔE 0.11 — near perfect — while silently dropping two of its seven composited
regions. A small, low-contrast region merged into its neighbour costs almost nothing in
mean ΔE while destroying the topology. See `docs/labs.md` (the `/labs/truth` view) and
`bench/truthCorpus.ts`.

---

## 2. What the field actually measures (hypothesis: raster only — **CONFIRMED**)

| Work | Evaluates with | Geometric metric vs. GT SVG? |
|---|---|---|
| **LIVE** (CVPR 2022) — the flagship flat-art vectorizer | MSE vs. path count, **against the input raster only** | **No.** Its test sets (134 emoji, 153 icons/clipart) were *rendered from SVGs that were available*, and it still didn't use them. Path count is a budget knob, not a score. |
| **StarVector / SVG-Bench** (2024–25) — current SOTA benchmark | MSE, SSIM, LPIPS, DinoScore | **No.** The paper even shows MSE correlates poorly with human judgement (Spearman 0.06–0.10) — and proposes a *better perceptual* metric, not a geometric one. |
| **Im2Vec** (CVPR 2021) | raster | **No** — and see the warning below. |
| **SGLIVE** (2024), the gradient-fitting LIVE descendant | pixel/perceptual reconstruction | **No.** States it is *"tested on various inputs… independent of datasets"* — there is no gradient GT corpus to score against. |

**Nobody in the image-vectorization line scores geometry.** That is the opportunity, and
also the reason to be suspicious of ourselves — see §3.

### ⚠️ The objection that can sink a geometric benchmark

**Im2Vec explicitly argues Chamfer distance is a BAD vectorization metric**: *"the Chamfer
distance varies wildly depending on the sampling pattern"*, and vector-supervised baselines
that regress the GT's own parameterization score **better** on Chamfer while looking
**worse**. This is the field's stated justification for retreating to raster metrics.

**How `bench/geomScore.ts` answers it** (do not regress this):
- query points are resampled at a **fixed arc-length spacing**, never per-node and never
  uniform-in-*t*, so point density depends only on curve length — not on where the tracer
  chose to put nodes;
- distance is measured to the nearest **segment** of the target polyline, not the nearest
  target *point*, so the target's own discretization density drops out too.

Neither side can be gamed by parameterization.

---

## 3. Where geometric GT scoring *is* standard — steal the metrics, not the data

| Work | Metrics | Fit for a region/flat-art tracer |
|---|---|---|
| **Deep Vectorization of Technical Drawings** (ECCV 2020, arXiv 2003.05471) | Hausdorff (max), Mean Minimal Deviation (mean), **primitive count**, IoU — computed by rendering vector GT → raster → vectorize → **score in geometry space** | The *exact* protocol we use. But: centerline strokes on a skeleton, not filled regions. PFP floorplan data is commercially sourced, **not redistributable**. **Take the metrics.** |
| **Polygonal building-footprint vectorization** (e.g. P3, arXiv 2505.15379) | **Chamfer** (mean boundary-to-boundary), **Hausdorff** (max), IoU, **vertex-count ratio** | The only branch whose GT is *closed regions with boundaries* — structurally what our planar tracer emits. Its vertex-count ratio is literally our node-economy metric. Aerial imagery, straight-line polygons, no Béziers. **Cleanest published template.** |
| **Single-Line Drawing Vectorization** (CGF 2025) | stroke-length delta, stroke count, and **undetected vs. hallucinated intersections** | The intersection bookkeeping is the closest published analogue to our **junction-weld** check — sharper than a raw cluster count because it is scored against truth. Data is Adobe Stock-licensed, **unusable**. **Take the metric.** |
| **CubiCasa5K** | segmentation metrics (mIoU) | Literally "raster in, authored SVG GT out" — but it is a *labelling* GT stored in SVG, not a tracing-fidelity GT. **CC-BY-NC-SA** → unusable anyway. |

---

## 4. Corpora — verdicts

### ✅ The gradient answer: Microsoft Fluent Emoji

**[microsoft/fluentui-emoji](https://github.com/microsoft/fluentui-emoji) — MIT.** The single
most valuable finding. Every emoji ships in three authored styles: **Color**, Flat, High
Contrast. The **Color** SVGs are gradient-heavy Figma exports — verified by fetching raw
files: `rocket_color.svg` carries **20 `linearGradient` + 34 `radialGradient`** references,
4 `<filter>` elements and 21 opacity attributes; `balloon_color.svg` 8 linear + 16 radial.

~1,500+ emoji × Color style ≈ **the only meaningful-scale corpus of clean, hand-authored,
multi-stop linear+radial gradient SVGs with real translucency that exists.** Root LICENSE is
plain MIT (verified via raw.githubusercontent) — safe to vendor into a public repo.

**Bonus:** the **Flat** variant of the same glyph is a built-in flat/gradient **A–B pair** —
same artwork, one with gradients and one without. Exactly the controlled experiment the
gradient union-merge and background-reunification work needs. The `<filter>` elements and
inner shadows are also precisely the soft-edge adversary a planar tracer must survive.

> **Outside of this, gradients are a desert.** No academic corpus has authored-gradient
> ground truth. SVG Repo (500k+, "mostly CC0") has gradient illustrations but mixes CC0 /
> CC-BY / MIT **per asset** — hand-curate, never bulk-pull.

### ✅ Twemoji — CC-BY 4.0, use the fork

**[jdecked/twemoji](https://github.com/jdecked/twemoji)** (the maintained community fork;
`twitter/twemoji` is abandoned post-acquisition). Graphics are **CC-BY 4.0** — permissive,
**non-viral**, needs only an `ATTRIBUTION` file. ~3,600 authored multi-colour **flat** SVGs
with real fill colours. Good for multi-region topology, hole correctness, authored-fill ΔE.

### ✅ Noto Emoji — mind the licence split

Fonts are **OFL 1.1**, but the tools and **image assets (the SVGs) are Apache 2.0** —
permissive, non-viral. Flat only.

### ✅ Material Design Icons — Apache 2.0, **filled**

The right pick for a silhouette/boundary/corner tier. **No brand trademarks.**

### ⚠️ REFUTED — Simple Icons is *not* the free lunch it looks like

The project LICENSE is CC0-1.0, but
[DISCLAIMER.md](https://github.com/simple-icons/simple-icons/blob/master/DISCLAIMER.md) says:

> *"Simple Icons is released under CC0 — though that doesn't mean to imply that all icons
> within the project are also CC0."*

The CC0 waives the **maintainers'** rights in the path data; it cannot waive third-party
**brand** rights. Vendoring ~3,300 brand marks into a public repo is **trademark exposure
that CC0 does not cure**.

Two further claims were killed 0-3 by the verifiers:
- ⚠️ "all icons are CC0, redistributable with no obligation" — **REFUTED** (above).
- ⚠️ "every icon is a single hand-authored `path` in a 24×24 viewBox, no groups/circles/rects"
  — **REFUTED.** Do not assume uniform structure.

Also: fills are **stripped** (icons default to black), so Simple Icons **cannot test
authored-fill colour error at all**. *Mitigation if you still want it: pull via npm at build
time rather than committing the SVGs, or hand-pick a non-brand subset.*

### ❌ Lucide / Feather — wrong shape entirely

ISC/MIT, no trademarks — but they are **stroke-based line icons with no fills**. A rasterized
stroke traces as a thin closed region, so the authored node count and hole topology will
**not correspond** to anything a region tracer recovers. Use Material Design Icons instead.

### ❌ DeepSVG / SVG-Icons8 — dead end, three ways

1. Distributed as **pre-augmented PyTorch tensors** (`icons_tensor.zip`, 3 GB), *not* SVG.
2. The repo tells you to get the originals from icons8, *"for which you will need a paid
   plan"*.
3. Preprocessing applies **Ramer-Douglas-Peucker and Schneider simplification** — so even the
   tensors are lossily-rewritten curves. **Unusable as node-economy or corner-fidelity GT by
   construction**, even if you paid.

### ❌ FIGR-8 — dead end

Headline release is 1.5M grayscale **192×192 PNGs** (raster). ⚠️ The claim that a clean
`FIGR-8-SVG` is readily obtainable was **REFUTED 0-3**. Licensing is a hazard regardless: MIT
wrapper over individually **CC BY 3.0 US** Noun Project files, with the README asserting
reproduction on material intended to be sold is *strictly prohibited*.

### ⚠️ StarVector SVG-Stack — the licence is **undeclared**

11 live HF datasets (`svg-stack` 2.28M, `svg-fonts` 1.93M, `svg-icons` 89.4k, `svg-emoji`
10k, `FIGR-SVG` 1.33M, `svg-diagrams` 183k; all updated Jan 10 2025). `svg-stack` is the only
one retaining the full range of SVG primitives, so gradients *do* appear — but incidentally
and unstratified (web icons, plots, logos, junk), and the **HF dataset card declares no
licence at all**. Scraped from The Stack → a mixture of upstream licences, **legally
unresolved** for redistribution.

- `starvector/svg-emoji` (10k) **does** contain real gradients — but it aggregates OpenMoji +
  Noto + Twemoji, so it **inherits OpenMoji's ShareAlike**.
- Every **`-simple`** variant is useless to us: the simplification *"consists of eliminating
  complex primitives… **color and shapes are abstracted only to use simple line strokes**."*

### ❌ OpenMoji — ShareAlike, avoid

**CC BY-SA 4.0.** The ShareAlike is viral and would infect a derived corpus. The proposal to
relicense to plain CC BY is an **open, undecided issue** as of June 2026.

### ❌ OmniSVG / MMSVG-Illustration — **CC-BY-NC-SA**

NonCommercial *and* ShareAlike. Also: every SVG is resized to 200×200 and rewritten through
**picosvg** — lossy, so node counts don't reflect authored structure anyway.

---

## 5. The recommended tiered corpus

| Tier | Source | Licence | Purpose |
|---|---|---|---|
| **0 — the gate** ✅ **BUILT** | **our handcrafted cases** (`bench/genEdgeCases.ts` → `TRUTH_CORPUS`) | ours | Each isolates a *named* failure mode of **this** tracer (bg-gradient reunification, colour-class DELETE risk, junction weld). **No public corpus covers these.** |
| **1 — gradients** ✅ **BUILT — see §8** | **Fluent Emoji "Color"**, **109 vendored** of 1,595 triaged | **MIT** | The only authored gradient GT that exists. Flat variants give a free A/B. |
| **2 — flat twins** ✅ **BUILT — see §9** | **Fluent Emoji "Flat"**, the 106 tier-1 A/B controls promoted to scored cases | **MIT** | Region recovery + boundary on flat multi-region art — the product's actual shape. |
| **3 — multi-colour flat** | **Twemoji** (jdecked fork), ~200–300 | **CC-BY 4.0** | Region topology, holes, authored fill ΔE. Needs an `ATTRIBUTION` file. |
| **4 — silhouettes** | **Material Design Icons**, ~200 | **Apache 2.0** | Boundary/corner/node-economy. Filled, no trademarks. |
| **5 — canaries** | the real PNGs (nebula, petals, schild, headphones) | ours | Loose "did we catastrophically collapse" gates only. Not a target. |

**Licence hygiene for a public repo:** CC0 needs nothing · MIT/Apache/ISC need a NOTICE ·
CC-BY needs an ATTRIBUTION file — all fine. **Anything `-SA` or `-NC` stays out.**

---

## 6. Implementation notes worth not rediscovering

- **Rasterizer: `@resvg/resvg-js`, not `sharp`.** When the rasterization *is* the ground
  truth, fidelity beats sharing a dependency — and Fluent Emoji's Color SVGs use `<filter>`
  elements, which resvg handles far more faithfully than librsvg. (Install with **pnpm**;
  this is a pnpm workspace and npm chokes on the `workspace:` protocol.)
- **`model.parseSvg` is unusable for GT**: it needs `DOMParser` (absent in Node) *and* it
  routes gradient-filled shapes into `RawItem`s that the rasterizer skips — lossy in exactly
  the dimension we want to score. Hence `bench/svgGround.ts`.
- **Counts are not comparable; boundaries are.** An authored primitive count ≠ the region
  count a planar tracer should recover. `bloom` is 3 translucent circles → **7** composited
  regions (correctly). `nebula` is 4 paths of which 2 share a fill → **3** merged paths
  (correctly). Scoring "recovered paths vs authored paths" marks both as failures. **Boundary
  distance is composition-invariant**; parsimony must be **nodes per unit boundary length**.
- **Stroked SVGs cannot be ground truth** without offset-curve maths. A stroked element's
  visible boundary is the *outline of the stroke*, not its centerline. We re-authored the
  generated edge cases as **fills** (`thickLine` / `ring` in `genEdgeCases.ts`) — exact GT,
  zero offset maths, pixel-identical output. `public/examples/aurora.svg` is still stroked
  (mitered chevrons) and therefore still unscorable.
- **Neither can filtered, clipped, masked or pattern-filled SVGs** — same principle, four more
  ways for the visible boundary to stop being the authored boundary. All are refused by
  `svgGround.refusals()`; see **§8.1–8.2**, which is where each was found the hard way. Note
  Figma hangs `filter=`/`clip-path=`/`mask=` on a **`<g>`**, so a reader that parses `<g>` only
  for its transform walks straight past them into the children.
- **A gradient `url(#…)` fill is fine; a pattern `url(#…)` fill is not.** The distinction is the
  whole of tier 1 — a gradient leaves the outline exactly where it was authored, a pattern
  replaces it with a tiling — so the check must **resolve the referenced id**, not match on
  `url(`.
- **Rasterize both consumers onto the same background.** resvg was compositing on white and the
  browser canvas on transparency, which moved the segmentation and made the lab and the CLI
  disagree about a real defect (**§8.7**).
- **Two false-pass traps we already fell into** (see `geomScore.ts` comments):
  1. a case with no interior boundary (`bg-ramp` is one full-canvas rect) yields zero sample
     points → `mean([]) === 0` → a **perfect score for measuring nothing**. Hence
     `GeomScore.samples` and `TruthGate.applicable`.
  2. **region recovery is meaningless on gradient art** — a smooth ramp's 8-bit quantisation
     bands read as 69 "flat regions", so a tracer that correctly fits *one* gradient looks
     like it dropped 60.
- **Match regions by LOCATION, not colour.** Rasterize the trace and ask what colour it paints
  at each true region's own pixels. Colour-matching can pair a dropped region with an
  unrelated path of coincidentally similar shade — `bloom`'s dropped A∩C lens (`#1e9feb`)
  sits only **ΔE 4.7** from the traced B∩C fill (`#309bdf`), a different region on the other
  side of the image.

---

## 7. First ground-truth findings about the tracer (2026-07-12) — historical record

**The live, ranked defect list is §0** — this section is the original record of what the
first ground-truth runs surfaced, kept because the *wrong characterisation* below (and how
the corpus corrected it) is itself a finding:

- ~~**Systematic low-contrast overlap merge.**~~ **FIXED 2026-07-15 — see §9.4.** `bloom` and
  `petals` dropped their overlap lenses; both now recover 7/7 at every resolution and pass
  every tier-0 gate (deleted from `KNOWN_DEFECTS`). The original characterisation below was
  *wrong in an instructive way*: the merge looked "colour-threshold driven, not area driven"
  (B∩C survived at 821px with ΔE 75.2 while 695px lenses with ΔE 11.0/13.5 dropped), but the
  real mechanism was `dropMinorColors`' **share threshold** — pure area, no colour term. The
  ΔE pattern was a coincidence of which *cluster counts* (region + its AA rim) landed either
  side of 0.6%. The lesson: a threshold inferred from two data points is a hypothesis, not a
  characterisation — the tier-2 corpus (22 drops, ΔE 4.5–115.2) broke it immediately.
  - **The old golden passed both** (bloom SSIM 0.9922, petals 0.9915) — raster-blindness
    confirmed.
- **`hairlines`: 56px Hausdorff** — the sub-pixel bars are simply gone.
- **`cross-bars`: 9.6px worst-case miss**, parsimony 2.7× — the junction-weld case now has a
  number.
- **Good news:** `nebula` (0.23px chamfer, parsimony 1.0×), `annulus` (0.09px chamfer — hole
  topology is nailed), `concentric`, `sharp-star`, `aa-seam`, `overlap` all clean.

---

## 8. Tier 1 (Fluent Emoji "Color") — built, and what it found

**Built:** `bench/vendorFluentEmoji.ts` (vendor + triage) → `public/corpus/fluent/`
(109 Color SVGs + 106 Flat twins + `NOTICE` + `manifest.json`) → `bench/fluentCorpus.ts`
(generated) → spread into `TRUTH_CORPUS`. Pinned at `microsoft/fluentui-emoji@62ecdc0d`.
Browse at `/labs/truth` (Set → *Tier 1*); CI gates a 10-case slice (`test/truth-gate.test.ts`).

### 8.1 Only 6.9% of the art is usable as ground truth — and that is the correct answer

Triaging all **1,595** candidate glyphs (skin-tone duplicates excluded) through
`parseGroundTruth` + `refusals()`:

| Refused because | Glyphs | Why it cannot be ground truth |
|---|---:|---|
| `filtered` | **1,417** | see below — **the big one** |
| `stroked` | 998 | the visible boundary is the stroke *outline*, not the path |
| `empty` | 312 | every shape in the file was refused, so nothing was left |
| `clipped` | 115 | the visible boundary is the intersection with the clip |
| `masked` | 15 | the visible boundary is the mask's alpha |
| **scorable** | **110** | of which **109** actually carry gradients → the tier-1 corpus |

(Columns sum to more than the total: a glyph is counted under every reason it fails.)

**`svgGround` had to learn to refuse three new things**, and finding that out was most of the
work. Before this, it checked only for strokes — so it would have handed back confident,
crisp geometry for **16 of the 24** glyphs it accepted, whose visible boundary it cannot
actually reproduce. Fluent puts `filter=` / `clip-path=` / `mask=` on a **`<g>`**, and a
transform-only reader walks straight past it into the children.

Both of Fluent's filter families break ground truth, **for opposite reasons** — which is
exactly why they are refused rather than approximated:
- **foreground blur** (`feGaussianBlur` on `SourceGraphic`, σ=0.5 in a 32-unit viewBox)
  **displaces the silhouette**: the authored path is nowhere near the visible edge;
- **inner shadow** (`SourceAlpha` → `feOffset` → blur → `feComposite k2=-1 k3=1`) leaves the
  silhouette intact but paints a **soft edge *inside* it that the authored path list does not
  contain**. A tracer that correctly reproduces that edge gets scored as having *hallucinated*
  it. The answer sheet is incomplete, and an incomplete answer sheet marks correct work wrong.

> **Teaching `svgGround` inner shadows is the single highest-value follow-up**: it alone would
> unlock a large share of those 1,417 glyphs. It needs the shadow's own geometry added to the
> GT, not just tolerance for the filter.

### 8.2 It also caught a live bug in tier 0: `checker` was never scorable

`checker.svg` was two rects with `fill="url(#pattern)"`. The visible boundary is the pattern's
**tiling** (~7,000 edges); the authored geometry is **two rectangles**. It was being scored
against those two rects and "failing" at **chamfer 26.7px, p95 114px, parsimony 32×**, with
52px of *invented* boundary — i.e. a tracer that correctly recovered the checkerboard was
being charged with inventing it. That was a bug in the **answer sheet**, not the tracer.
It reported *not scorable* (`patterned`), like `aurora` (`stroked`), until **2026-07-15**, when
it was re-authored as 896 explicit filled squares (patterns are to fills what strokes are to
fills; tiles resized 18/9 → 16/8 so the coarse grid aligns with the fine quadrant — no square
straddles it, so nothing is occluded). Scored for the first time, the tracer **passes**:
chamfer 0.38px / p95 1.87px / parsimony 1.0× / 2/2 regions @512, near-perfect 0.01px @1024.
One honest nuance the numbers under-sold, now CLOSED (2026-07-18, §9.8): in the FINE quadrant
the cells came out rounded into scalloped blobs — every deviation was sub-2px (hence the green
p95) but the texture visibly differed at 1×. It was NOT a corner-weld and NOT the mode filter:
`tracePlanar` emits exact 8px squares, but `planarBeautify`'s circle/ellipse snap then rounded
each cell (radial-deviation acceptance is size-relative — an 8px square is < 1px from its
best-fit circle). Fixed by a corner-turn veto on the snaps; chamfer 0.38 → 0.000, p95 1.74 →
0.000. The tell that no existing gate caught it — a shape wrecked while every distance stayed
sub-pixel — is exactly why §9.8 also added the **corner-recovery gate**.

### 8.3 The flat↔gradient A/B — the experiment nobody could run

`bench/fluentAbRun.ts`, 106 matched pairs @ 512px. The same glyph, authored flat and
authored with gradients, same rasterizer, same tracer, same scorer:

| | gradient (Color) | flat | |
|---|---:|---:|---|
| boundary error (mean) | 2.44px | 1.07px | 2.3× worse |
| …authored boundary **MISSED** | 2.63px | 1.93px | 1.4× worse |
| …boundary **INVENTED** | **2.26px** | **0.21px** | **10.8× worse** |

Gradient art scores worse on **92 of 106** pairs. **The tracer is not failing to find the
art — it is inventing art that is not there.** It recovers the authored silhouette on gradient
glyphs about as well as on flat ones (missed is only 1.4× worse; sub-pixel on 45 of 109), and
then **bands a smooth stack of translucent gradients into regions the art does not contain**.

`black-circle` is the pure case: **one circle**, painted with **five stacked translucent
gradients**. Its flat twin scores a near-perfect 0.14px. The gradient original scores 15.74px
— missed **0.18px**, invented **31.30px**, and 3 traced paths for a 1-circle glyph.

*Caveat, stated because it is load-bearing:* Flat is a separately **authored** drawing, not the
Color art with its gradients deleted (22 shapes vs 6 on average). It is a **matched pair, not
an ablation** — the direction is solid, the magnitude is an upper bound.

### 8.4 Ruled out: the answer sheet is NOT full of phantom edges

Before trusting any of the above, the obvious alternative explanation was tested: an authored
path that is **occluded** contributes boundary no tracer can recover, which would show up as a
fake "missed". Measured (step ±2px along the boundary normal, compare raster colour):
**only 1.9% of tier-1 authored boundary is invisible**, and excluding it moves the corpus mean
by 0.1px (5.67 → 5.57px). So `geomScore` needs no change and the failures below are real.

*(Superseded 2026-07-15: the conclusion held for tier 1's corpus MEAN but not per-case, and
not at all for tier 2 — the flat twins carry up to 45% hidden overdraw and the phantom
"missed boundary" defect §0 #1 was exactly this. The scorer now excludes occluded boundary
itself: geomScore.makeVisibleAt, §9.6.)*

### 8.5 New open findings about the tracer

- **Gradient banding on stacked overlays** (§8.3). The headline. `black-circle`, `olive`,
  `potato` — invents 9–31px of interior boundary.
- **Genuinely dropped boundary**, a *distinct* failure: `speaker-low-volume` misses **16.9px**
  of **verified-visible** authored boundary; `chart-decreasing` / `chart-increasing` ~15px.
  Not occlusion, not banding — the tracer simply loses those edges.
- **Parsimony is fine, and the intuition was wrong.** Fluent draws at 32 units, so the guess
  was that any tracer would look profligate against the artist. The opposite: the tracer spends
  **fewer** nodes than the artist (mean 151 vs 252) and **97 of 109** cases already pass tier
  0's strict 3× limit.

### 8.6 Per-tier tolerances (and why tier 0's were not touched)

`TRUTH_TOL` (chamfer 1.0 / p95 2.5 / parsimony 3.0) was calibrated on crisp flat art and only
**31 of 109** gradient cases pass it. Widening it would have quietly weakened the 16 cases tier
0 depends on, so the tiers now carry **their own limits** (`TIER_TOL`), each row in the lab
says which one it was held to, and tier 0's numbers are **unchanged**:

| | chamfer | p95 | parsimony |
|---|---:|---:|---:|
| tier 0 (crisp flat) | 1.0px | 2.5px | 3.0× |
| tier 1 (soft gradient) | 6.0px | 60.0px | 5.0× |

Tier 1's are **measured** (`bench/calibrateTier1.ts` prints the distribution), set just
above the corpus p90. They are **"do not get worse" numbers, not "this is correct" numbers** —
a green tier-1 gate does *not* mean the tracer is good at gradient art. Every one of them
should come **down** as §8.5 is fixed. The limits are px **at 512px**: the same trace scores
7.8px at 256 and 33.1px at 1024, so the gate pins the resolution.

### 8.7 The two consumers were tracing different pixels

`groundTruthRun.ts` rasterizes with resvg `background: 'white'`; the browser drew the SVG onto
a **transparent** canvas. Almost no corpus art carries a background rect of its own (bloom does
not; no Fluent glyph does), so the CLI and `/labs/truth` were handing the tracer **different
input** and comparing the results as though they were the same experiment.

Not a last-decimal difference — it **moved the segmentation**: the lab reported `bloom` at
**3 of 7** regions recovered where the CLI said **5 of 7**, and that gap was being read as a
real (and much worse) tracer defect. The lab now flattens onto white; both report **5/7**.
*If you see the CLI and the lab disagree, this is the first thing to suspect.*

---

## 9. Tier 2 (Fluent "Flat" twins) — the flat corpus, and what promoting it found

**Built 2026-07-14.** The 106 Flat variants had only ever been the `flatSvg` controls of the
tier-1 A/B (§8.3) — never scored in their own right. That left `regions recovered`, the
zero-tolerance dropped-region gate (the failure raster fidelity is structurally blind to, §1),
running on **12 cases**: it is `applicable: false` on all 109 gradient cases. Since flat
multi-region art is exactly what the product traces, the twins are now first-class tier-2
cases (`gradients: false`, browse at `/labs/truth` → *Tier 2*, not CI-gated). Derived in
`truthCorpus.ts` from `FLUENT_CORPUS` — not duplicated — so the pairing cannot drift.
`TIER_TOL[2]` (chamfer 3.0px / p95 35px / parsimony 4.5×) is measured, not guessed:
`calibrateTier2.ts` prints the distribution, limits sit just above the corpus p90 (parsimony:
above the max), same recipe as tier 1.

### 9.1 The headline: 22 dropped regions, and the ΔE story §7 told is incomplete

Across the 106 flat twins @ 512px: **91/106 recover every region; 22 regions dropped in the
other 15 cases** (415/437 = 95.0% overall). The §7 characterisation — a colour-threshold merge
that "sits above ΔE 13.5" — describes only the *low* end of the distribution. The dropped
regions' ΔE (truth colour vs what the trace paints at those pixels) is **p50 28.7, p90 70.9,
max 115.2**:

| case | dropped | painted instead | ΔE |
|---|---|---|---:|
| `parachute` | `#433b6b` backpack (661px) | `#00d26a` — the canopy green | **115.2** |
| `pencil` | `#402a32` graphite tip (412px) | `#f92f60` — the eraser pink | **76.4** |
| `taco` | `#6d4534` filling (1266px) | `#44911b` — the lettuce green | **70.9** |
| `flute` | `#f5a165` (2796px) | `#fea069` | 4.5 |

These are visually blatant (a pencil whose tip is eraser-pink) yet nearly invisible to raster
gates — 661px at ΔE 115 moves a 512² meanΔE by ~0.3. The region **shapes** survive; they are
assigned to a spatially distant, wildly wrong **colour class**. What looked like two failure
modes — absorption into a similar neighbour (bloom/petals, ΔE 9–14) and misassignment to a
distant class (ΔE 28–115) — turned out to be ONE mechanism whose apparent ΔE depends only on
which colours happened to survive: **§9.4, fixed 2026-07-15**.

### 9.2 Boundary: the tracer invents nothing on flat art, and loses real edges

The split (`calibrateTier2.ts`, mirrors §8.3's A/B means exactly — missed 1.93px / invented
0.21px):

|  | p50 | p75 | p90 | p95 | max |
|---|---:|---:|---:|---:|---:|
| chamfer | 0.42 | 1.33 | 2.80 | 4.10 | 10.20 (`taco`) |
| **missed** (GT→trace) | 0.72 | 2.41 | 5.43 | 7.93 | 20.17 (`taco`) |
| **spurious** (trace→GT) | 0.21 | 0.25 | 0.29 | 0.33 | **0.46** |
| parsimony | 0.83× | 0.96× | 1.37× | 1.60× | 4.29× |

Two of the three worst missed-boundary cases (`taco` 20.2, `mate` 11.7) are also dropped-region
cases (`fortune-cookie` 9.9 is not), consistent with — but not yet proof of — the obvious
mechanism: a region merged into an *adjacent* class erases the shared edge, so §9.1 and "missed
boundary on flat art" (§7) overlap substantially. Parsimony is a non-issue (p50 below 1× — more
economical than the artist).

**Resolved 2026-07-15, and the guess above was wrong: it was neither merging nor tracing —
the entire missed tail is authored boundary OCCLUDED by later-painted shapes, i.e. the answer
sheet, not the tracer. See §9.6.**

### 9.3 The AbLab's experimental features, measured against ground truth: none merges

The `/labs/ab` variants that are not in the default trace (`refineJunctions`, `weldJunctions: 3`,
`backgroundGradient`) were swept over tier 0, the gated tier 1, and all 106 tier-2 twins
(512px). Verdict — measured, and the reason each flag **stays off by default**:

| variant | tier 0 (16) | tier 1 gated (10) | tier 2 — the product corpus (106) |
|---|---|---|---|
| `refine` | cross-bars −0.22 / gradient-flat p95 −0.75, **but** aa-seam +0.14, bloom/petals worse | olive worse | **10 better / 14 worse** — a tradeoff, not a win |
| `weld3` | bloom p95 −0.25 (the X-crossing it was built for), nothing worse | neutral | **0 better / 5 worse, +1 dropped region** — `beverage-box-flat` p95 2.0→**22.0px**, 5/7→4/7: a ≤3px micro-edge is sometimes a *real thin feature* |
| `refine+weld3` | mixed | olive worse | 9 better / **21 worse**, +1 drop |
| `bgGrad` | overlap slightly worse | neutral | 0 better / 4 worse, +1 drop |

*(2026-07-21: `weld3` re-measured against the §10.4 tracer and REMOVED — the flag, its
AbLab/Profiler variants and the assemble-time call are gone; `planarWeld.ts` survives as
the §10.4 converged-pair weld's contraction engine. See the §10.4 removal note: it newly
crossed two tier-2 gates and degraded bloom/overlap, its own target cases, by preempting
the re-seat.)*

Two conclusions worth keeping:
- **`refineJunctions`' old verdict ("weaker + corpus-moving") survives contact with ground
  truth** — it was not an artifact of the self-referential golden gate.
- **None of the fit-stage features touches the real flat-art defects.** `hairlines` is
  *identical* under every variant (p95 55.94px each): the thin bars die at
  segmentation/paint — they survive geometrically but are painted **blend-grey** (the red
  diagonal is traced grey), because a sub-pixel feature's raster pixels never reach the
  authored colour. That is a thin-feature coverage/colour-class problem (§7 #3), in the same
  family as §9.1's misassignments — not a junction-geometry problem.

### 9.4 The fix: flat-interior protection in `dropMinorColors` (22 drops → 1)

§9.1's root cause, located by instrumenting `pencil`: **`dropMinorColors(minShare: 0.006)`**
in the flat-palette path (`paletteSegment.ts`). 0.6% of a 512² raster is 1,573px — larger
than every dropped region in the corpus — so each small region's palette entry was dissolved
into its *nearest surviving* colour, which for an isolated dark detail is arbitrarily wrong
(`pencil`'s `#402a32` tip → `#f92f60` eraser-pink, ΔE 76). The share threshold exists to kill
AA blend smears and cannot be simply lowered (a long edge's blend band out-counts a small
region).

The separating evidence is **flat-interior area** — pixels whose 8 neighbours carry the exact
same source colour (the criterion `scoreRegions` already used). Measured on the corpus the
separation is absolute: every real dropped region had **300+** flat-interior pixels, every
blend smear had **0** (worst real-region false negative seen: an 85px goggle-shine). So
`segmentFlatPalette` now protects entries with flat-interior ≥ `minRegionArea` (the existing
"real region" floor, which already scales with the Despeckle dial — anything smaller is
despeckled away regardless, so protecting it would be pointless).

Results @ 512px, before → after:
- **tier 2 regions: 22 dropped → 1** (95.0% → 99.8%; 91 → 105 of 106 cases clean). The
  remaining drop is a *different* mechanism: `flute` `#f5a165` vs `#fea069` sit 9.9 apart in
  RGB, inside `quantize`'s `MERGE_DISTANCE` 10 cluster-merge — ΔE 4.5, visually negligible.
- **tier 0: `bloom` 5/7 → 7/7** (chamfer 0.65 → 0.19, p95 3.17 → 0.47), **`petals` 5/7 → 7/7**
  (chamfer 1.15 → 0.25, p95 17.77 → 0.62) — both now pass every tier-0 gate; deleted from
  `KNOWN_DEFECTS`. Every other tier-0 case unchanged (aa-seam identical — the AA-sliver kill
  still works; the protection never fires on smears because they have no flat interior).
- **tier 1: untouched by construction** (the flat-palette path only runs with gradients off).
- **boundary means moved only slightly** (tier-2 missed 1.93 → 1.89px): the dropped shapes had
  mostly been traced with the wrong *fill*, which boundary metrics (colour-blind) and raster
  metrics (ΔE-diluted) both structurally miss. Region recovery was the only gate that saw it —
  the corpus paid for itself.
- Golden gate green without re-blessing; photo trace 4.67 → 4.28s flat / 25.3 → 22.7s gradient
  (no regression; the new pass is one O(8n) scan).

### 9.5 The fix: thin features (`hairlines`) — blend-line palette evidence + two exposed fit bugs

§0 #1, closed 2026-07-14. §9.3 had already proven every fit-stage feature a no-op on this
case ("the thin bars die at segmentation/paint"); instrumenting the flat-palette stage on
the 512px raster found **three separate mechanisms**, all in `paletteSegment.ts`'s
share-based palette cleanup — plus two fit-stage bugs the repaired segmentation then
exposed:

1. **The 50% blend-grey survives as a palette colour.** Seven parallel bars put the SAME
   exact coverage-blend value (`#88888d` — the exact sRGB midpoint of bg↔bar) on 1.5% of
   the raster, sailing over `minShare` 0.6%. The 1px/2px bars were then *assigned* to it —
   "painted blend-grey". Share cannot catch it; flat-interior evidence (§9.4) cannot
   either (it has none — but neither do the bars).
2. **The authored red is dropped and routed to that grey.** `#b4283c` (the diagonal, 620
   exact-colour pixels, 0.24% share, zero 3×3 flat interior — a 2px diagonal cannot
   contain one) failed every existing keep-test; `dropMinorColors` routed it to the
   nearest *surviving* colour — the grey (d² 17713 vs 35649 to its own bar colour). "The
   red diagonal traces grey."
3. **`modeFilter` deletes 1px features whole.** The 0.5px bar's single blend column loses
   the 3×3 majority vote (3 vs 6) at every one of its 408 pixels — the entire bar vanished
   in pass 1. Nearest surviving boundary: the next bar, 56px away = the p95 55.9.

The fix (all in the flat-palette path; MS/gradient path untouched by construction):

- **Blend-line classification** (`classifyBlends`): AA interpolates in sRGB, so a blend
  cluster sits ON the RGB segment between its two source colours (measured: ≤ 6.2 off;
  the authored red is ~100 off every line). An entry with no flat-interior evidence that
  is **edge-local** (≥ 60% of its pixels touch another class — a coverage blend is an
  edge phenomenon) and within `BLEND_LINE_EPS` 10 of a segment between two already-
  accepted entries is a blend — dissolved into its **nearer endpoint** — even when its
  share passes. An off-line entry that repeats one exact colour ≥ `minRegionArea` times
  (`modalColorCounts` — noise never repeats an exact RGB; authored thin features do) is
  kept even when its share fails. Edge-locality is load-bearing: without it, the middle
  band of a posterized ramp (collinear BY CONSTRUCTION, and wide) is dissolved —
  aurora-flat's golden caught exactly that on the first attempt.
- **Endpoint routing, not nearest-survivor routing.** Routing the grey to the globally
  nearest survivor floods 4059 pixels into the *red* entry, and the palette mode-snap
  then renames red to grey. A blend can only be a mixture of its two endpoints; it goes
  to the nearer of THEM.
- **`restoreErasedComponents`**: a ≥ `minRegionArea` connected component that
  `modeFilter` consumed WHOLE is a thin feature, not a stair-step (a 3×3 vote can shift
  a boundary ~1px; it cannot eat a 64px+ blob) — put it back verbatim, before despeckle.
- **`dominantColors` for the flat-vs-rich gate** (`index.ts`): blend dissolution shrank
  headphones' palette 16 → 11, *under* `FLAT_PALETTE_MAX_COLORS`, flipping a photo-like
  illustration from MS into palette-first (golden meanΔE 3.92 → 5.50). Continuous tone is
  full of colours that lie between other colours, so the richness gate now counts the
  survivors of share/real evidence alone — path decisions are exactly as before.
- **Ellipse snap: both Hausdorff directions** (`circleFit.ts maxEllipseToPolyDev`). With
  clean bars, the 6×408 bar-1 rectangle "fit" a 3.8 × 278 ellipse: every polygon point
  within ~1 radial unit (`maxEllipseDev` scales by r_min — a 74× underestimate along the
  long axis), while the ellipse poles overshoot the caps by 22px of EMPTY SPACE where the
  polygon has no sample to complain. The old grey rims had merely kept the bar ineligible
  for the snap. Acceptance now also samples the ellipse and measures back to the polygon
  (both engines).

Results, before → after (same protocol as §9.4):

- **`hairlines` @512 (the gate): chamfer 3.73 → 0.39px, p95 55.94 → 0.78, hausdorff
  56.61 → 2.80, missed 7.01 → 0.39.** @1024: 7.46 → 0.30 / 112.4 → 0.87. All seven bars
  survive full-height in the authored `#1a1a22` **and render** (see the amendment below —
  the first pass of this fix left two of them as pinched zero-/half-area paths that
  satisfied every gate); the diagonal traces `#b4283c`. Passes every tier-0 gate →
  deleted from `KNOWN_DEFECTS`.
- **tier 0, everything else**: `petals` improved (@512 chamfer 0.25 → 0.19), `nebula`
  improved (@512 0.24 → 0.15), `bloom` ±0.01. **`aa-seam` @512 chamfer 1.35 → 1.44
  (+0.09), p95 unchanged 24.77** — the sliver's blend entries now dissolve label-level to
  ONE side; already in `KNOWN_DEFECTS`, still the same defect (§0 #3). Region recovery
  unchanged everywhere. Node counts drift slightly (petals @512 64 → 76, ratio 1.0 → 1.2×,
  within the 3× gate).
- **tier 2 (106 flat twins)**: a wash, as it should be — chamfer p50 0.37 → 0.36, missed
  p90 5.43 → 5.50 / 1px-candidates 59 → 61, spurious max 0.46 → 0.49, parsimony max
  4.29 → 4.23; regions 105/106 unchanged (`flute` ΔE 4.5 remains, §0 #5); taco/mate/
  fortune-cookie unchanged (§0 #1 is a different defect). One case drifted across the
  informal 1px-chamfer mark (73 → 72 "would pass" — p75 sits at 1.30).
- **tier 1: untouched by construction.** Golden gate green **without re-blessing**
  (aurora-flat byte-identical after the edge-locality gate; headphones path-flip fixed by
  `dominantColors`); full suite 267/0/2. Headphones timing within run-to-run noise
  (2.2–2.6s both before and after, both configs, same loader).

Still open, honestly: **@256 the case still fails ungated** (chamfer 2.61, p95 28.81 —
there the bars are 0.25–3px and the thinnest leaves no evidence at all; now §0 #6); bar
end-caps show ~1px rounding at 1×; and a fully sub-pixel feature with NO pure-colour
pixel anywhere (e.g. a long 0.5px diagonal) would still trace in its strongest blend
shade rather than the authored colour — no case in the corpus isolates that yet.

**Amendment (same day, caught by the USER's eyes, not by any gate):** bar 7 was in the
traced doc but as a **degenerate 2-node loop** — both walls of the 1px-wide region fitted
onto the same vertical line (zero area → renders as NOTHING) — and bar 6 (2px) was a
**3-node triangle** pinched to a point at its bottom end (lost the lower ~150 rows of its
render; a one-end pinch of a rectangle keeps exactly 50% of the area). Mechanism, both: a
thin cap's two shoulder corners are 1–2px apart, `detectLoopCorners` fuses them to one
apex (its 5px merge is meant for redundant detections of ONE true corner), the wall-arcs
pin to the same apex point, and every boundary sample sits within ε of the pinched shape —
a fit "within tolerance" everywhere while destroying the region's width. **The truth gate
PASSED throughout**: chamfer/p95 measure distance to the traced *path*, which stayed
0.1–0.6px from both authored edges; region recovery cannot see it either (a 1–2px blend
bar has no 3×3 flat interior, so it is not a counted "true region"). A zero-area or
pinched path is a boundary-metric blind spot — renders are part of the exit protocol for
exactly this reason. FIX: an **area guard** on closed-edge fits in `planarAssemble` — if
the fitted loop keeps < 75% of the raw crack-loop's area (raw ≥ 4px²), the fit is replaced
by the exact staircase corners (direction-change points of the crack ring; an axis-aligned
bar = its 4 corners). For anything thin enough to trip it, exact beats smooth outright; a
real fit of a normal blob drifts area by a small fraction of ε·perimeter, nowhere near 25%
— tier 2 and every golden measured byte-identical under the guard. Verified at the PIXEL
level this time: all seven bars rasterize from the SERIALIZED SVG via resvg (not just
`rasterizeDoc`); bar 6's rendered rows exactly match its label map (only the 4
modeFilter-eroded end rows missing, ~1%); hairlines @512 essentially unchanged (0.39 / 0.78 — the
metric never saw the difference, which is the point).

### 9.6 Not a fix but a verdict: the tier-2 "missed boundary" was OCCLUDED authored outline — §0 #1 closes as an answer-sheet artifact

§0 #1 (`taco` missed 20.1px / `mate` 11.7 / `fortune-cookie` 9.9 @512), investigated
2026-07-15. **No tracer change came out of this section, and none is warranted: the tracer
was never missing anything.** The chain of evidence, in the order it was found:

1. **Locate first** (the §9.5 recipe): dump `scoreGeometry`'s worst missed samples
   (`probeMissed.ts`) and look at the pixels. Every hot blob sits in the INTERIOR of a
   solid region — taco's worst sample (306, 352) is 128px from any traced boundary, and
   the source pixel, the traced pixel, and every pixel ±2px around them are the same
   `#f9c23c`. There is no edge in the raster there. The "missed" boundary is authored
   outline that the composited render never shows: taco's orange back shell (`#FFB02E`)
   is a full closed path drawn almost entirely BEHIND the yellow front shell, the brown
   filling's dome is behind the front shell and the left tomato, and so on.
   `parseGroundTruth` reads geometry only — by design it "never reimplements painter's-
   algorithm occlusion" (svgGround.ts) — so every authored outline becomes GT boundary,
   visible or not. A tracer cannot recover an edge that made no pixels.

2. **Quantify** (`probeOcclusion.ts` — §8.4's audit, which had only ever run on tier 1,
   rebuilt for tier 2): a GT sample is *invisible* when the truth raster reads the same
   colour at ±2px along the boundary normal AND at the sample itself (the centre-pixel
   term keeps features thinner than 4px classified visible). The probe reproduces
   `scoreGeometry`'s all-sample `missedMean` exactly on all 106 cases, then re-scores on
   visible samples only:

   | case | invisible boundary | missed all → visible | chamfer | p95 |
   |---|---:|---:|---:|---:|
   | taco | **45.5%** | 20.10 → **0.23** | 10.17 → 0.23 | 88.06 → 0.76 |
   | mate | 21.9% | 11.49 → **0.49** | 5.83 → 0.33 | 84.65 → 2.47 |
   | fortune-cookie | 20.6% | 9.88 → **0.33** | 5.07 → 0.30 | 80.16 → 0.59 |

   Corpus-wide (106 flat twins @512): **8.7% of tier-2 authored boundary is invisible**
   (tier 1 measured 1.9% — the Flat style is simply authored with more overdraw: stacked
   full shapes for flag stripes put rainbow-flag at 37%, transgender-flag at 35%, lotus
   36%, teapot 30%). Visible-only, the whole corpus is sub-pixel: missed p50/p90/max
   0.52/5.50/20.10 → **0.22/0.34/0.63**, chamfer max 10.17 → **0.48**, p95 max 88.06 →
   **2.47**. The worst visible-only case is violin at 0.63px missed. **There is no
   missed-boundary defect on flat art.** The §9.2 "one-way error" observation (spurious
   p95 0.33px while missed p90 5.43px) was the artifact's signature all along: occlusion
   can only ever inflate the GT→trace direction.

3. **Falsify** (the audit must not dissolve real defects): run on tier 0,
   `gradient-flat` (6.31 → 6.31), `hairlines` (0.39 → 0.39), `bloom`/`petals`/`nebula`
   (0% invisible, unchanged) all keep their numbers — the audit is not a blanket eraser.
   But two gated KNOWN_DEFECTS numbers are themselves contaminated:
   - **`cross-bars`**: the red bar's edges pass UNDER the blue bar (6.2% invisible, up to
     ~22px deep). Visible-only: chamfer 1.04 → **0.34**, p95 9.58 → **0.54** — under
     tier-0 limits. The junction weld is still real and visible at 1× (like §0 #7's
     scalloping) but it is a sub-tolerance defect; its headline number was mostly the
     occluded under-bar.
   - **`aa-seam`**: the orange/teal seam passes UNDER the purple circle (r=23; 12.1%
     invisible, deepest occluded point ≈ 23px from the circle rim — exactly the reported
     p95 24.77). Visible-only: chamfer 1.44 → **0.22**, p95 24.77 → **0.74**. The
     blend-sliver side-assignment (§9.5) is real but sub-pixel in geometric terms.

4. **Render-verify** (the §9.5-amendment protocol — serialized SVG through resvg, not
   `rasterizeDoc`, `probeRenderCheck.ts`): taco meanΔE 0.19 / p95ΔE 0.00 / SSIM 0.9935;
   mate 0.09 / 0.00 / 0.9969; fortune-cookie 0.10 / 0.00 / 0.9963 against the truth
   raster; every located hot-spot pixel matches the source exactly; truth|trace
   side-by-sides are visually indistinguishable. A 10–20px genuinely-missing edge cannot
   hide under a p95ΔE of 0.00.

**What was NOT done, deliberately.** The fix belongs in the ANSWER SHEET — exclude
invisible GT samples from the missed side (the target segments, node counts and lengths
stay whole, so parsimony is untouched). That is a change to `geomScore.ts`, which was
explicitly fenced off for this session, and it re-defines the metric for every consumer —
so it is a decision, not a patch: it would tighten the honest tier-2 calibration
massively (visible-only corpus max chamfer 0.48 vs the current TIER_TOL[2] of 3.0), and
`cross-bars` + `aa-seam` would start PASSING tier-0 gates, forcing their KNOWN_DEFECTS
deletions with their real-but-small residuals re-filed as sub-tolerance defects like
§0 #7. Pending that decision, the scorer, the tolerances, KNOWN_DEFECTS and the tracer
are all byte-identical to a218d31; the probes (`probeMissed.ts`, `probeOcclusion.ts`,
`probeRenderCheck.ts`) stay in `bench/` as the measurement record.

One implication worth carrying forward: §0 #10's tier-1 numbers (`speaker-low-volume`
~17px missed) rest on §8.4's CORPUS-MEAN 1.9% — which does not rule out per-case
occlusion outliers (the same glyph's FLAT twin is 19.8% occluded and drops to 0.26px
visible-only). Re-run `probeOcclusion.ts` per-case on tier 1 before spending tracer work
on #10.

**Amendment (same day): Option A shipped with user sign-off** — after a visual walkthrough
(truth|trace side-by-sides, the missed heat drawn on the pixels, the authored layers pulled
apart, visible-vs-hidden classification) the user chose "count only the edges you can see".
What landed:

- **`geomScore.ts scoreGeometry` now requires the truth raster** and drops GT *query*
  samples that are invisible in it (`makeVisibleAt`: same colour at ±2px along the boundary
  normal AND at the point itself; off-canvas probes count visible). Only the missed-side
  queries are filtered — target segments, node counts and boundary lengths stay whole, so
  the spurious side and parsimony are untouched *by construction* (verified: tier-2 spurious
  0.21px, parsimony max 4.23×, regions 105/106 — all byte-identical before/after). The
  probes' audit logic moved INTO the scorer; the four temporary probe scripts were deleted.
- **Tier 2 re-calibrated** (same recipe: boundary just above corpus p90, parsimony just
  above max): `TIER_TOL[2]` chamfer 3.0 → **0.35** (p90 0.31, max 0.48 violin), p95 35 →
  **1.2** (p90 1.02, max 2.47 mate), parsimony 4.5 unchanged. The tier-2 corpus now sits
  entirely inside tier 0's own limits — the flat gate finally measures the tracer, not the
  answer sheet's overdraw.
- **Tier 0**: `cross-bars` (0.34/0.54) and `aa-seam` (0.22/0.74) pass every gate → deleted
  from `KNOWN_DEFECTS`; their real, visible-at-1× residues stay tracked as §0 #2/#3
  (sub-tolerance, like #7). `gradient-flat` unchanged (p95 6.31 — still a real defect,
  still listed). `hairlines` @512 unchanged (0.39/0.78); @256 the ungated defect §0 #6
  shrinks 2.44/27.81 → 0.88/9.77 (bar-crossing occlusion was inflating it) but remains
  real. Every other tier-0 number is byte-identical.
- **Tier 1** (full 109-case calibration): chamfer p50 1.87 → 1.35 / p90 5.65 → 4.51 —
  the modest shift §8.4's 1.9% predicted; `TIER_TOL[1]` limits deliberately unchanged.
  `fluent-olive` still fails (6.73/97.2) — the banding defect is real and stays in
  `KNOWN_DEFECTS`. And the §0 #10 caution above is now RESOLVED: `speaker-low-volume`
  still misses **16.9px** and `chart-increasing`/`chart-decreasing` **15.3px** *after*
  occlusion exclusion — those edges are genuinely visible and genuinely lost; #10 is a
  real tracer defect, correctly deprioritised as gradient-only.
- **Suite**: typecheck clean, 267 pass / 0 fail / 2 skipped, unchanged. The tracer itself
  is untouched — renders are the ones verified above (p95 ΔE 0.00 through resvg).

### 9.7 The fix: evidence-based merge veto in `quantize` — the last tier-2 region drop (§0 #5) closes, tier 2 reaches 100.0%

§0 #5, closed 2026-07-15. `flute`'s `#f5a165` (3,148 exact px, 2,796 flat-interior) was
painted `#fea069` (ΔE 4.5) — the only region drop left in the 106-case tier-2 corpus after
§9.4. The §0 entry blamed `quantize`'s `MERGE_DISTANCE`; instrumenting the merge confirmed
it **and pinned the exact event**: k-means separates the pair cleanly (centroid[2]
rgb(254,160,105) n=20,695 vs centroid[11] rgb(245,161,101) n=3,271 — both authored hexes,
verbatim), then the post-merge fuses them at centroid distance **9.98 < 10** into
`#fda069`, a colour the art does not contain. The warning on the §0 entry ("do NOT just
widen/lower MERGE_DISTANCE") was right: the merge exists to re-fuse k-means centroids that
split ONE colour's pixel cloud, and the fix has to tell that apart from two authored
colours that happen to sit 9.9 apart.

**The separating evidence is §9.4's flat-interior criterion, applied per cluster.** Every
distinct colour maps to exactly one cluster, so a split pixel cloud carries its
8-neighbour-exact block in ONE of the halves — while two authored colours each anchor
their own cluster with such a block. `quantize` now takes `keepDistinctMinArea` (the flat
path passes `minRegionArea`, the same floor §9.4 protects real regions with): each
cluster's **anchor** is its highest-flat-interior exact colour at ≥ that many px, and two
clusters with different anchors refuse to fuse. Zero disables — and the flat-palette path
is the only quantize caller, so the MS/gradient path is untouched by construction.

**Two measured counter-examples shaped the veto** (both would have shipped as regressions
had the first version landed):

1. **Anchors alone are not enough — schild.** The paper-white background of a real
   exported logo carries large exact-colour runs of *neighbouring tonal values*
   (`#f4f3f1` vs `#f5f4f2`, ΔE ≈ 0.5, thousands of flat-interior px EACH). The naive veto
   split them and speckled the background: golden `schild-flat` **180 → 546 nodes**. Tonal
   noise has flat-interior evidence; what it does not have is perceptual distance.
2. **A JND floor (ΔE ≥ 2) is still not enough — aurora.** A smooth ramp traced flat
   posterizes into wide, flat, genuinely-anchored bands ~ΔE 2.9 apart. Vetoing their
   merges left 2 extra palette entries, pushed `dominantColors` past
   `FLAT_PALETTE_MAX_COLORS`, and **flipped the whole image out of palette-first into MS**
   — visibly coarser banding (render meanΔE 2.11 → 3.58 on the A/B snapshot input). The
   flip risk is structural: the veto can only ever grow the palette, so any borderline
   rich-flat image sits one veto away from the path gate.

The landed floor is **`ANCHOR_DISTINCT_DE = 4.0` — `scoreRegions`' own `MATCH_DELTA_E`**:
a region painted within ΔE 4 of its truth counts as recovered, so a fusion below 4 is
invisible to the region gate (and, per §9.4, near-invisible to eyes); above it the fusion
is a scored drop. The veto defends exactly the fusions that would be scored. flute's pair
(ΔE 4.54) stays protected; aurora (2.9) and schild (0.5) merge exactly as before. The
honest dead zone: an authored pair in [JND, 4) still fuses — no corpus case sits there,
and if one ever does, the scorer cannot see it either; the render is within the product's
own colour tolerance.

Results, before → after (protocol as §9.4/§9.5):

- **tier 2: 436/437 → 437/437 regions (99.8 → 100.0%), 105 → 106 of 106 cases clean** —
  the corpus's region gate is fully green for the first time. Every boundary
  distribution number (chamfer/p95/parsimony/missed/spurious, p10 through max) is
  **identical to the last digit** — the veto touched nothing else.
- **tier 0: byte-identical** (full three-resolution table diff, all 16 cases — the veto
  never fires there).
- **goldens: byte-identical** — 0.00% of pixels assigned a different colour on
  schild-flat / headphones-flat / bloom-flat / aurora-flat (probe over quantize output;
  fingerprints show only the pre-existing §9.4/§9.5-era drift that was never re-blessed —
  hash pairs identical with the fix stashed).
- **flute across resolutions**: @512 8/9 → **9/9**, @1024 9/10 → **10/10**, @256 7/9 →
  **8/9** (the `#f5a165` drop is gone everywhere; the remaining @256 drop is a different,
  pre-existing defect — `#974827` 176px painted ΔE 8.0, now §0 #11: at 256² the region is
  under both the share floor and the flat-interior floor, so §9.4's protection cannot
  see it).
- **render, from the SERIALIZED SVG through resvg** (§9.5-amendment rule): the region's
  own 3,148 px paint the exact authored hex — ΔE 4.54 → **0.00**, exact-hit 98.8%
  (the rest is the AA rim); whole-image meanΔE 0.192 → 0.159, p95ΔE 0.00 both sides.
- **determinism**: two traces serialize byte-identical. **perf**: headphones-flat @1024
  1.58–1.72s vs 1.55–1.74s baseline (the flat census is one O(8n) pass, armed only in
  the flat-palette path). **suite**: typecheck clean, 267 / 0 / 2 — no KNOWN_DEFECTS
  change (flute is tier 2, ungated).

*(Follow-up 2026-07-29: the 437/437 figure ROTTED unnoticed — §10.4 (fc7b7e9,
2026-07-21) dropped beverage-box @512 to 5/7, and nobody re-ran this sweep because
tier 2 is ungated in CI. §12.4 recovered the straw (weld lollipop veto → 6/7); the
remaining drop is §0 #14. Current @512 figure: 436/437.)*

---

### 9.8 The fix: corner-turn veto in `planarBeautify` — `checker` scalloping (§0 #7) closes, and the gate that had to exist to prove it

The oldest "sub-tolerance but visibly wrong" entry, closed 2026-07-18 — but the interesting
part is that finding it meant discarding two wrong root causes in a row, each of which a
plausible reading of §8.2 ("corner-welded", "high-frequency aliasing") would lead you to.

**Root cause, third guess and correct.** The chain is segment → `tracePlanar` → `planarBeautify`.
- The label map is a clean checkerboard: `modeFilter` (the 3×3 majority pass) changes **0**
  pixels on a perfect 8px checkerboard, and only 32 at the coarse↔fine SEAM on the real one
  (a minor, separate thing). Not the cause.
- `tracePlanar` emits **exact 8×8 squares**: 4 `corner` nodes, no handles, bbox 8.0×8.0.
  Verified by dumping the fitted geometry. Not the cause either.
- `planarBeautify` then **rounds every cell to a blob.** Its disc snap (1a) and co-circular
  loop snap (1d) accept a circle/ellipse on max RADIAL deviation alone — a purely
  size-relative test. An 8px square is < 1px from its best-fit circle (dev ≈ 0.83px < the
  1.5px fidelity), so each cell is "close enough" and gets re-emitted as arcs: bbox
  8.0×8.0 → 9.5×8.0, 4 straight edges → 4 arcs. The rendered fine quadrant is a field of
  beige eggs in concave cushions — precisely the reported picture.

**The fix (`src/lib/trace/planarBeautify.ts`).** Radial deviation cannot tell a small square
from a small circle; TURNING can — a circle's 4-node kappa fit bends ~5.6° per flatten step,
a polygon spikes 90° at each corner. So both snaps gain a `CORNER_TURN` (60°) veto: a loop
that turns a sharp corner is a polygon, not a disc/ring, and is never rounded. Genuine round
art (nebula/annulus/concentric, the ring co-circular arcs) turns far below 60° and is
untouched — golden and full suite byte-identical.

**Measured (`checker` @512):** chamfer 0.379 → **0.000**, p95 1.738 → **0.000**, hausdorff
2.08 → 0.50, parsimony 1.02 → 1.05. The trace is now pixel-exact.

**The gate that had to exist.** Every prior gate PASSED the rounded output — chamfer 0.38 and
p95 1.74 are under tier 0's 1.0 / 2.5, region recovery is 2/2 (colour + topology intact), and
the blobs don't weld (diagonal cells stay ~1.8px apart), so no component metric catches it
either. A shape wrecked while every distance stayed sub-pixel is the exact blind spot §1
warns about, one dimension over. So the fix ships with a new **corner-recovery gate**
(`geomScore.scoreGeometry` → `evaluateTruthGates`): of the VISIBLE authored HARD corners (a
polygonal vertex, ≥60° turn between two STRAIGHT edges — occluded ones excluded via
`makeVisibleAt`, §9.6), what fraction does the trace reproduce as a hard corner within 2.5px.
Rounding a corner replaces its straight edges with arcs, so the node stops being hard and the
recall drops. Flat-art only (like region recovery); applicable only with ≥ 12 gradeable
corners, and a corner is gradeable only when BOTH its authored edges are ≥ 7px — so a
sub-pixel sliver's cap is exempt (this is what keeps `hairlines`, whose 0.5–6px bars the fit
legitimately curves, from tripping it — that is chamfer/p95's job, §9.5). Floor: 80% recall.
- `checker` rounded: **41.9%** (1504 / 3588) → **FAIL**. `checker` fixed: **97.2%** (3488 /
  3588) → PASS. The gate has teeth and the fix clears it with margin.
- No other gated case regresses: tier-0 flats pass, `hairlines` reports n/a (8 gradeable
  corners < 12), gradient tier-1 is n/a (not flat art).
- **suite**: typecheck clean, **267 / 0 / 2**; golden regression byte-identical (the veto
  fires only where a snap would have rounded a corner — nothing else in the corpus does).
  `checker` was never in `KNOWN_DEFECTS` and still is not: it passes, now honestly.

---

## 10. Scale-relative fit tolerance — prototype landed 2026-07-19 (§10.1)

**The observation.** The tracer's fit/beautify tolerances are ABSOLUTE pixels — the curve fit
runs at ε ≈ 1.0px, the circle/ellipse/line snaps accept within `fidelity` ≈ 1.5px. That is
scale-BLIND, and §9.8 is the proof it bites: an 8px checker cell sits 0.83px from its best-fit
circle, so `0.83 < 1.5` and the snap "rounded" it into a blob. The same 1.5px that is generous
on a 400px shape is loose enough to destroy an 8px one. A single absolute number cannot be
right at both scales.

**The idea (as raised).** Make the tolerance track LOCAL DETAIL: aggressive simplification
where the art is sparse/large, conservative where it is dense/small — a "heatmap" of local
node/feature density modulating how hard the fitter is allowed to push. Where features are
tiny (a checker's fine quadrant, fine text, a busy junction), tighten ε so nothing is
over-smoothed; on a big empty expanse, loosen it and spend fewer nodes.

**Refinement — the variable is SCALE, not density per se.** Density is a good proxy (dense ⇒
small features nearby), but two traps make raw node density the wrong primitive:
1. *Chicken-and-egg:* node density is an OUTPUT of the fit, so it cannot cleanly be an INPUT to
   it. Measure the driver from the SOURCE instead — the raw crack-polygon's local turning, or a
   multi-scale edge/corner response on the raster, computed before fitting.
2. *A lone small icon on a big canvas* is low global density yet still wants preservation.
   What you actually want is LOCAL FEATURE SIZE — how big is the thing this boundary bounds —
   which the planar tracer can get cheaply as the **medial radius** (distance to the nearest
   opposite boundary) or the region area.

So the concrete form is `ε_local = min(ε_abs, k · localScale)`. For the checker cell,
`localScale ≈ 8px` ⇒ `k·8 ≈ 0.8px`, which tightens ε below the square's 0.83px circle
deviation and the snap never fires — automatically, with no special-case.

**Precedent.** This is curvature-adaptive / scale-space simplification (mesh decimation with
curvature-weighted quadric error; scale-adaptive Douglas–Peucker). Not novel; the novelty here
would be wiring it to the medial radius the planar graph already exposes.

**Relationship to what shipped.** §9.8's corner-turn veto is a cheap SPECIAL CASE of this
("never round a polygon"). A full scale-relative ε would subsume it, plus catch the milder
size-blind cases the veto does not (a small blob rounded *without* a sharp corner). It is
strictly more work and more calibration risk, which is why the veto shipped first.

**Why it is now measurable.** Before the corner-recovery gate (§9.8) there was no automated way
to tell "helpfully simplified" from "destroyed the shape" — both stayed sub-pixel on chamfer.
Now the truth corpus + the corner gate can score a scale-relative-ε prototype and say whether it
improves small-feature fidelity without regressing the smooth cases. That is the prerequisite
this idea was waiting on; **§10.1 is that prototype, built and measured 2026-07-19.**

**Where the knobs live today:** `keyEpsilon`/`fidelity` in `src/lib/trace/index.ts`
(`crispOptionsFor`, `beautifyOptionsFor`), the snap gates in `src/lib/trace/planarBeautify.ts`
(`fid`, now modulated by `localScaleK` — §10.1), and the fit ε in `src/lib/trace/planarFit.ts`.
The medial radius the SNAP gate uses is the fitted primitive's own radius; the fit-ε half (still
open) would take it from the label map / planar network (`src/lib/trace/planarNetwork.ts`).

---

### 10.1 Prototype: scale-relative fidelity on the beautify snaps — built & measured (2026-07-19)

**What shipped (default OFF).** The `min(ε_abs, k·localScale)` gate of §10, realized for the
circle / ellipse / co-circular SNAPS in `planarBeautify` — the exact site of the §9.8 bite
(`tracePlanar` already emits exact squares; the fit ε was never the problem there). For each
snap the local scale is the fitted primitive's OWN radius — the disc/ring's medial radius, free
on hand, no distance transform, no chicken-and-egg. The gate `maxRadialDev ≤ fidelity` becomes
`maxRadialDev ≤ min(fidelity, k·r)`, so a big disc keeps the full 1.5px budget and a tiny one
must fit within a fraction of its own size. Behind `PlanarFitOptions.localScaleK` (0 = off =
byte-identical); the §9.8 corner-turn veto is exposed as `cornerVeto` so the two mechanisms can
be A/B'd head-to-head. `bench/scaleRelSweep.ts` is the sweep harness;
`test/planar-scale-fidelity.test.ts` pins the discrimination property.

**Subsumption — §10's central claim, CONFIRMED (`checker` @512, corner-turn veto turned OFF):**

| config (veto OFF)   | chamfer | p95  | corner recall              |
|---------------------|---------|------|----------------------------|
| k = 0 (absolute px) | 0.38    | 1.74 | **41.9%** ✗ — the §9.8 bug |
| k = 0.10 … 0.20     | **0.00**| **0.00** | **97.2%** ✓ — byte-identical to the veto |
| k = 0.25            | 0.38    | 1.74 | 41.9% ✗ — too loose, rounds again |

With the corner-turn veto removed, a scale-relative ε ALONE reproduces the checker fix exactly
for k ∈ [0.10, 0.20]. The veto is a special case of the scale gate, as predicted — the checker
cell (fitted r ≈ 3.7px, 0.83px from its best-fit circle) is caught because `k·r < 0.83` there,
automatically, with no turn test.

**No regression, and why it is structural.** Every round / corner / thin tier-0 case —
`concentric` `nebula` `annulus` `bloom` `petals` `sharp-star` `hairlines` `aa-seam` — is
BYTE-IDENTICAL across the whole k ∈ [0.10, 0.25] sweep, veto on or off. `min(fid, k·r)` tightens
below the absolute budget only when `k·r < fid`, i.e. radius < `fid/k` ≈ 15px at k=0.1; every
genuine circle in the corpus is larger, so the scale term never binds on them. The mechanism is
invisible to everything except sub-15px round-ish shapes — exactly the population §9.8 named.

**Where it GREIFT — two constructed cases (`bench/scaleRelDemo.ts`), one of them viewable:**

- *Substitution (veto OFF).* A field of small SQUARES beside small CIRCLES. With the §9.8 veto
  turned off the tracer has no guard: **9/9 squares round to blobs**. Scale-relative ε alone puts
  it back — **0/9 squares round, 9/9 circles stay round** — discriminating by SIZE, no turn test.
  The square is caught because its ~0.18·r deviation exceeds `k·r`; the circle survives because its
  ~0.02·r deviation does not (measured: a clean circle stays sub-`k·r` down to 8px diameter, so the
  control never regresses). `test/planar-scale-fidelity.test.ts` pins the invariant. This is a
  **viewable edge case** — `scale-blind.svg` (four checkerboard bands, cells 16→6px, so the scale
  THRESHOLD is visible: veto-off scallops only the small bands, scale-ε re-sharpens exactly those)
  and the classic `checker`, with the AbLab variants **`Veto off`** vs **`Veto off + scale-ε`**.
  The cells must be ADJACENT (a checkerboard), not isolated: a lone sub-13px square traces to a
  concave "pillow" (corner-pinned pre-smoothing bows its sides in) — a pre-existing tiny-loop
  artifact that muddies the demo, which shared straight edges avoid. NB the SHIPPED default (veto
  on) is byte-identical with or without scale-ε on these, so the effect shows only in the veto-off
  pair — the substitution, not an additive win.
- *The veto's BLIND SPOT (veto ON — the shipped default).* The veto discriminates by TURNING, so a
  small blob rounded WITHOUT a sharp corner slips past it. A **~10×6px flat ellipse** (ratio 0.55)
  turns only 49° (< 60°, veto blind) and is a hair too small for the ellipse snap (min-axis <
  2·fidelity), so the SHIPPED tracer rounds it to a **circle** (r ≈ 3.9) — a flat ellipse becomes a
  round dot, radial dev 1.41px > `k·r` = 0.59px. Scale-relative ε keeps it elliptical. This is the
  one place the scale gate does something the veto CANNOT, at the default setting — but it is a
  narrow population (sub-6px flat ellipses), which is why it does not by itself justify flipping the
  default.

**Verdict — landed default-OFF, like `refineJunctions` / `weldJunctions` (the latter since
removed entirely, §10.4).** Two honest facts
pull opposite ways: (a) scale-relative ε SUBSUMES the §9.8 veto and generalizes it to the
non-cornered small-blob case (measured + synthetic), but (b) on today's corpus the veto already
catches every real case, so additive (veto + scale) is byte-identical to shipped and there is no
case yet where scale does STRICTLY better. So the veto stays the default and the scale gate ships
as a measured, tested prototype behind `localScaleK` (nominal k = 0.15, mid of the [0.10, 0.20]
safe window). Flip it on — or drop the veto for it — the day a corpus case rounds a small blob
the veto's turn test misses. Suite 271/0/2, golden + truth-gate byte-identical.

**Still open (the bigger half of §10).** This prototype makes the SNAPS scale-aware; the FIT ε
(`planarFit.ts` RDP + cubic-discard at 1.0px) is still absolute. Making THAT scale-relative needs
the medial radius as a per-point field over open edges — a distance transform on the label map
(`planarNetwork.ts`), not just the fitted primitive's radius — which is strictly more work and
more calibration risk. The fit already emits exact squares, so the snaps were the right first cut.

### 10.2 The fix: sharp-star's beveled tips — a 1px heal pixel was splitting the loop (2026-07-20)

**Symptom.** Every one of `sharp-star`'s 10 points traced as a flat 2-node cap ~4px short of
the authored apex (top tip: authored (256,26), traced cap (255,30)–(257,30), hausdorff 4.0px
@512). Identical across EVERY AbLab variant — the break was upstream of every `planarFit`
flag. And no gate was red: boundary mean/p95 passed (tips are a tiny fraction of boundary
length) and the corner gate — built for exactly this defect class (§9.8) — reported **n/a**,
because the star has 10 visible authored corners and `CORNER_MIN_COUNT` was 12. The corpus's
corner-preservation case was exempt from the corner gate.

**Cause chain, measured stage by stage.**
1. *Raster (inherent, ~2px).* The sub-pixel tip anti-aliases below 50% coverage; the palette
   segmenter's 50%-isophote cut puts the tip at y=28 (authored 26).
2. *`modeFilter` erosion (~2px, self-inflicted).* A ≤2px-wide tip row has 4 own vs 5 foreign
   votes in the 3×3 majority window, so each pass eats one row: modePasses 0/1/2 → tip row
   28/29/30. (Same family as the §9.5 thin-bar erasure; `restoreErasedComponents` only rescues
   components erased WHOLE, not eroded tips.)
3. *The machinery that repairs both already exists — for closed loops.* `detectLoopCorners`
   finds the tip cluster and `snapCornerToArms` extends the two straight arms to their
   intersection: on the closed pre-heal loop the apex lands at **(255.92, 25.07)** — 0.93px
   from authored — and `planarBeautify` preserves it.
4. *Root cause: `healColorSpikes` split the loop.* At the 4 non-axis-aligned tips one fully-
   covered navy pixel survives beyond the eroded tip (e.g. (39,185), exact palette colour);
   heal flipped it back — but not the blend pixels connecting it, and its only navy contact
   was DIAGONAL. A checkerboard pinch is a junction in the planar network: the star outline
   went from ONE closed loop (2220 pts) to open edges + 5pt micro-edges.
5. *Open edges get no corner snap.* `planarAssemble` runs `fitCorneredLoop` only for
   `e.closed`; `fitOpenArc`'s DP places C⁰ joints at staircase key vertices but never extends
   arms. Result: every corner beveled, including tips far from any healed pixel.

**Fixes shipped (each one line of mechanism).**
- *`healColorSpikes` targets 4-connected neighbours only* (`index.ts`). The colour evidence
  comes from the PALETTE, not the neighbour pixel, so the 8-connected scan added nothing
  except the diagonal-only reassignments — which create a pinch by construction. A genuine
  wedge still heals inward edge-by-edge across passes. On sharp-star the heal drops from 4
  flipped px (all pinches) to 2 (both 4-adjacent, no topology change); the star loop stays
  closed, 12 nodes (was 17+2+2 across a junction-split graph), apex snapped to 0.93px.
- *`CORNER_MIN_COUNT` 12 → 10* (`truthCorpus.ts`). A 10-corner star is not "mostly-round
  art". With the gate applicable, the pre-fix defect measures 0 recovered — it would have
  been red on day one.
- *Tangent-based corner reading in `geomScore.sharpCorners`.* The old test only counted
  handle-free line-line joints. On the flat path `FLAT_LINE_COST` (4.5 > cubicCost 4) makes
  the DP PREFER a cubic wherever one fits within ε, so a genuinely sharp tip lands as a C⁰
  kink between two cubics — rendering identically sharp, scored as not-a-corner (the fixed
  star read 3/11 while all 10 tips were crisp). Tangents are strictly MORE accurate, not
  looser: a corner melted to a blob (§9.8's checker) is G¹ — tangents agree, turn ~0 — and
  still never reads as sharp. GT polygons carry no handles, so the GT side is unchanged;
  `checker` still passes at 97%+ recall.
- *Arc fits censor the cap remnants (`fitCorneredLoop`).* Found by eye after the heal fix:
  the RIGHT tip (authored slope −0.073, the shallowest) rendered as an S-hook with an extra
  node. Its top arm rasterizes to a 6px-long 1px plateau right next to the eroded tip, so
  the arc's first dense points sit laterally OFF the snapped-apex→arm line and the fit
  chased them, arriving at the apex from below. Those points are exactly the ones
  `snapCornerToArms` already skips (`SNAP_GAP` — "the rounded part"); now the ARC fit skips
  them too (trimmed before pinning the snapped endpoints, guarded to keep ≥ 2 interior
  points so a small checker cell's edge keeps its evidence). Right tip: one hard corner
  node, clean taper; sharp-star chamfer 0.30 → 0.19, hausdorff 4.0 → 2.73 @512, and one
  more notch returns as a hard line-line corner (recall 7 → 8/11).
- *Adaptive arm span in `snapCornerToArms` — the shallow-tip overshoot closes, and the gate
  flips green.* The LEFT tip still snapped 2.78px past the authored apex and its arc dove
  back with a visible kink (user-reported). Root cause is sampling, not fitting: at arm
  slope 0.073 the 14px `SNAP_SPAN` window contains LESS THAN ONE unit staircase step, so
  the fitted arm slope is step-phase noise — and at a ~4° tip angle every slope error
  multiplies ~1/tan(4°) ≈ 14× into AXIAL apex error. The window now grows up to
  `SNAP_SPAN_MAX` 40px while each next point stays within `SNAP_COLLINEAR` 0.75px of the
  current fit (and never past the neighbouring corner): straight arms earn 3 steps of
  evidence, curved arms fail the first extension and keep the old window — ring/blob
  corners unmoved. All five tips land 0.11–1.23px from authored (top 0.93 → 0.11, left
  2.78 → 1.23, kink node gone), corner recall 9/11 = 82% — **sharp-star passes the corner
  gate**, and CI forced the `KNOWN_DEFECTS` deletion (the list-can-only-shrink contract
  doing its job). Chamfer 0.19, p95 0.52 @512.

**After.** sharp-star corner recall 0 → 7 (heal fix) → 8 (arc trim) → **9/11 = 82%** with
the adaptive arm span — **the corner gate passes** and its `KNOWN_DEFECTS` entry is deleted.
The residue is cosmetic and enumerated as §0 #2b: two of five 80° notches trace as a 2-node
chamfer ~3.5px wide (`detectLoopCorners`' 70°/±4px window misses them — staircase phase
decides — so they never reach the snap). `cross-bars` became corner-gated for the first
time and fails (4/10) — that is the §0 #2 junction weld read through the corner lens, not
a new defect; it stays in `KNOWN_DEFECTS`. The rest of tier 0 + the tier-1 slice stays
green.

**Corpus effect (golden re-bless, reviewed).** The 8-connected heal was manufacturing pinch
junctions everywhere, not just on stars. `headphones-flat`: nodes **9632 → 5220 (−46%)**,
junction clusters **282 → 121 (−57%)** at identical fidelity (meanΔE 3.918 → 3.914, SSIM
0.7934 → 0.7940) — this is the §1 case whose 9632-node golden the doc itself calls
pathological. `aurora-flat`: clusters 3 → 0, nodes 193 → 173. `schild-flat` — the art the
heal was BUILT for — improves slightly (meanΔE 0.954 → 0.948, seam identical 68.54): the
wedge still heals, edge-by-edge. One number moved the wrong way: headphones-flat `seamMax`
51.61 → 57.64 — the worst single boundary pixel of the pre-existing thin-dark-ring family at
(509,717) (the old max, ΔE 51.6, sits 40px away in the same ring); a max-statistic on an
off-target photo case, accepted with the re-bless. `nebula`/`petals`/`bloom-flat` hashes:
bloom −2 nodes, the gradient pair untouched (heal is flat-only; the headphones-grad golden
diff in the same bless was pre-existing staleness — its old record predates a7239b2's
engine changes, verified by re-recording at HEAD with the fix stashed). The planar unit
test's 8-connectivity contract ("a diagonally-orphaned pixel must heal") is deliberately
REVERSED — that contract was the pinch generator.

**Follow-ups named.** (a) Open-edge interior corner snap in `fitOpenArc` — the class fix for
any outline genuinely junction-split by a third colour (this fix only rescues loops that
should never have been split); (b) the notch threshold/window (70°/±4px vs a real 80° turn);
(c) shallow-tip snap bias. All three live under the sharp-star `KNOWN_DEFECTS` entry (§0 #2b).
*(a) shipped 2026-07-21 as `fitCorneredOpen` — §10.3.)*

### 10.3 Two fixes: the Step-3c step-fit merge veto + open-edge corner snap (2026-07-21)

**Symptoms (user-reported, same screenshot).** (1) A section of a gradient background
"graded flat": nebula.png's bottom-left corner and gradient-flat's bottom-right corner
render as a flat sliver with an invented boundary arc mid-gradient. (2) gradient-flat's
triangle apex traced asymmetric — one smooth node above the apex plus a corner node
off-centre with a short curve, where the art has one sharp point.

**Cause 1 — the degenerate step-fit merge (`segment.ts` Step 3c).** `fitBestGradient` is
multi-stop, so the union {big flat region} ∪ {small far-away flat-ish sliver} fits as a
STEP function — flat, jump, flat — almost exactly: gradient-flat's white circle ∪ orange
corner band fit radial `#f6f6f9(t<0.73) → #ea9529(t>0.85)` at RMS residual **0.0012**;
nebula-png's white blob ∪ purple corner at **0.0022**. Both BEAT the honest adjacent
bg∪sliver merges (0.0037 / 0.0212 — a real ramp carries curvature; a step of two flats is
near-exact), so the greedy global-min hands the corner to the white class first, and the
sliver is then painted with the white region's model. Neither guard fired: `profileGap`
measured 0.083 / 0.125 (≤ 0.34) because the big host's own spatial extent fills the
t-profile to within 2–3 bins of the sliver, and the S>64 candidate gate wasn't running
(S₀ = 13 / 19; its "provable superset" comment is wrong — un-gated global-min DOES select
non-adjacent different-mean pairs). Calibration over tier 0+1 endpoint groups (409
multi-fine groups) showed the pattern is EPIDEMIC, not a corner case: nebula-svg's white
dot lives in the purple bg class as a radial step (res 0.0000 — pixel-perfect and
structurally wrong), hairlines' two dark bars in the white bg class, watermelon's pupil,
annulus' teal ∪ red, bg-ramp-twin's blue ∪ green shape pair (the case's designed trap).

**Fix 1 — the unwitnessed-jump veto** (`SegmentOptions.maxUnwitnessedJump`, default
0.12). A union is rejected when its fitted gradient makes an Oklab ΔE jump larger than
the threshold across a SAMPLE-FREE stretch of parameter t (flanking-bin pooled means)
**AND one of the two groups is itself a near-flat colour block** (`FLAT_FLANK_RES`
0.008 — the flat-flank condition, added after the user's /labs/ab review, below).
A genuine smooth field is witnessed everywhere along its own axis; a genuine reunite
(nebula's field outside the ring re-joining the hole) OVERLAPS in t; the step-paste
concentrates its full contrast in empty bins. This is NOT the reverted `profileCliff`
(that measured contrast at the pair's colour seam, inverted between real and fake; this
measures contrast across EMPTY parameter space). Calibration: honest ramp merges measure
**0.0000** (bg-ramp, bg-ramp-twin bg, radial-glow, aurora ×2; gradient-flat's 10-band bg
reunite 0.031); the step-pastes measure **0.22–0.75**. On tier-1 soft-gradient art the
band is continuous (0.05–0.24, no clean gap) — 0.12 passes every gate incl. the tier-1
slice, and the product target is flat icons. SCOPE: auto path only — Region detail > 0 or
keep-separate markers disable the veto (`segmentOptionsFor`), because the marker split
and the V6 translucent recovery CONSUME the fusion behaviour (an overlap must fuse into
its shape's class for the split to carve out; bloom's layers-integration test locks it,
and its load-bearing merge-time unions measure > 0.26 — no threshold serves both). FLAT
markers keep the veto (they exist to hand-fix fake regions; disabling on their account
would resurrect the fakes).

**The flat-flank condition (the /labs/ab review's catch).** The first cut vetoed on the
jump alone, and the user's review caught `radial-glow` REGRESSING: the glow re-centred
and grew ring artifacts — while every gate stayed green (on gradient art the gates score
boundary geometry, and radial-glow's authored geometry is just the frame; the PAINT is
gate-blind). Root cause is subtle: the veto did NOT change radial-glow's topology (one
region either way, verified) — it changed the greedy merge ORDER. The old sequence
freely merged far-apart pieces of the smooth field via near-exact step fits (harmless
there — everything fuses into one region regardless); vetoing them re-routed the
sequence, and since each merge re-strides the union's samples (`strideConcat`), the
final region carried a DIFFERENT sample subset — and Stage 2 fitted a different glow off
it. Instrumenting every res/gap-passing pair of the old sequences gave the separator:
the true pastes always have a FLAT side (min-side solid residual ≤ 0.0055: gradient-flat
white 0.0000 / sliver 0.0048, nebula-png 0.0000 / 0.0055, hairlines 0.0000 ×3) while
the smooth-field pairs never do (min side ≥ 0.0156 radial-glow, ≥ 0.0190 bg-ramp — a
~3× gap; `FLAT_FLANK_RES` 0.008 sits in it). With the condition, radial-glow @ 0.12 is
**byte-identical to the pre-fix baseline** and every step-paste veto still fires.
Physical reading: a flat block has no interior colour trend that could ever bridge the
gap (the step is pure invention); a ramped piece's own trend explains its side of it.

**Cause 2 — open edges never got the §10.2 corner snap.** `snapCornerToArms` + cap-trim
lived only in `fitCorneredLoop` (closed loops). gradient-flat's triangle outline is an
OPEN edge — the white circle overlaps it, junctions at (216,192)/(244,226) split it — so
the apex stayed a raw pinned lattice vertex at (350,337), 2.2px off authored (348,338),
and the DP fit around the AA-eroded cap remnants, arriving from the wrong side (the exact
S-hook pathology the §10.2 cap-trim note describes).

**Fix 2 — `fitCorneredOpen` + `detectOpenCorners`** (`planarFit.ts`, wired in
`planarAssemble`). detectLoopCorners' clustering (sub-threshold runs → one apex, fuse
≤5px) mirrored with clamped windows — the raw `detectCorners` set holds BOTH staircase
shoulders of a vertex and must not become two breakpoints. Each interior corner snaps to
its arm intersection (windows clamp at the open ends; the edge's endpoints are junction
anchors — never snapped, never trimmed, byte-coincident with siblings), pieces are
cap-trimmed at corner ends and fitted open, stitched with the corner as ONE hard node.
A prune-and-refit pass drops breakpoints whose FITTED turn is < 30° (a staircase jog near
a junction fires the ±4px 70° detector but fits nearly straight — asserting a hard corner
there is geometry the art doesn't have).

**After @512.** `gradient-flat`: chamfer 0.81 → **0.23**, p95 **6.31 → 0.72**, parsimony
2.2 → 1.62, regions 89/89, corners **6/6** — passes every gate, `KNOWN_DEFECTS` entry
deleted (was §0 #4; the "edge pull" was these two defects compounding). The apex is one
sharp node 0.4px from authored; all three triangle vertices single corners ≤ 0.55px.
`cross-bars`: corner recall 4/10 → **8/10 = 80%, the corner gate passes**, entry deleted
(chamfer/p95 unchanged 0.34/0.54 — §0 #2's measured face closes; the sub-tolerance wedge
visual stays watched in AbLab). sharp-star 9/11, checker 0.00/0.00 @ 99.1%, aa-seam
0.22/0.74 — unchanged. Full suite 273 green.

**Corpus effect (golden re-bless, for review).** `nebula` grad: the fake step gradient is
GONE — gradientCount 3 → 2, junctions 2 → 0, seamMax 26.1 → **12.7**, nodes 74 → 62,
jaggedness 0.43 → 0.41; meanΔE 2.94 → 3.20 (+0.26 — the step gradient reproduced the
sliver pixel-exactly; structure wins over raster fidelity here, per the product target).
`headphones-flat`: nodes 5212 → **5038**, jaggedness 8.77 → **7.47**, meanΔE +0.014.
`headphones-grad`: nodes 700 → 686, jaggedness 2.29 → 2.01, meanΔE +0.018.
`schild-flat`: 180 → 178 nodes. `petals`/`bloom-flat`/`aurora-flat`: byte-identical.
A/B snapshots: `before-stepfit-opencorner` (ba62a3b) frozen for the /labs/ab review.

**Follow-ups.** (a) The DP's own near-straight C⁰ joints on open edges remain (a ~4° kink
node where the boundary bends into a junction's AA neighbourhood — pre-existing
behaviour, now more visible next to snapped corners). (b) ~~flanking-population flatness
as the next discriminator~~ — RESOLVED same day as the flat-flank condition above, after
the user's review caught radial-glow. (c) ~~A gate for PAINT on gradient art does not
exist~~ — SHIPPED same day: the **paint-fidelity gate** (`PAINT_MEAN_MAX` 3.0 /
`PAINT_P95_MAX` 8.0 in `truthCorpus.ts`) renders the traced doc (`scoreboard.scoreDoc`,
the same harness rasterizer the goldens use) and scores mean/p95 CIE76 ΔE against the
source raster, on the four GRADIENT tier-0 cases — exactly the blind spot: there the
geometry gates score only boundary, and region/corner recovery are n/a by construction.
Calibrated healthy values 1.05–1.34 / 1.80–3.47; the regressed radial-glow measures
**9.14 / 23.95 — the gate goes red on the exact tracer state the user caught by eye**
(verified by re-running the gate with the flat-flank condition temporarily neutralized).
Wired into `test/truth-gate.test.ts` AND the Workbench gate table (`analysis.tsx`), same
`evaluateTruthGates` definition. Tier-1 paint stays ungated (§0 #9/#10 — the soft
multi-gradient banding family is a known, deprioritised defect; gating it adds red, not
information). Flat art stays ungated (regions + boundary + palette already pin its paint).

### 10.4 Junction re-seat on fitted-primitive intersection (2026-07-21)

**Symptom (user-reported, /labs/workbench on `gradient-flat` @521%).** The triangle's
straight hypotenuse gets "pulled into the circle": near where it crosses the white
disc, the traced line bends left off its own line, the disc bulges to meet it, and the
white|dark boundary between the crossings fits neither the line nor the arc — both
shapes look worse than the raster. Every gate was green (§10.3's exit numbers): the
whole defect lives inside the 1/2.5px limits, spread across the crossing zone.

**Cause — the lattice junction SLIDES along a near-tangent crossing.** The hypotenuse
crosses the disc at distance 74.2 from its centre (r = 76): a 12° incidence, sagitta
1.8px. Near the true crossings, the colour needle between the two boundaries (the bg
wedge past the exit, the white wedge before it) is sub-pixel thin for several px, so
AA + quantization hand its pixels to a neighbour class — the three-colour meeting
point in the LABEL MAP does not exist where the art crosses. Measured @512: the
lattice junction landed **8.4px past** the authored intersection (on the arc, 2.2px
off the line) at the exit, 3.1px early at the entry. `fitOpenArc` pins junction
endpoints, so the straight edge's last segment BENT off the line to reach the slid
vertex (the "pull"), and the chord edge between the junctions spanned a stretched gap
as a curve on neither primitive. No lattice-local scheme can find the true point —
the evidence is destroyed in the raster; `refineJunctions` (±10px raw-arm least
squares, 2px cap) is structurally blind to it.

**Fix — `planarReseat.ts`, a planarBeautify pre-pass (before §1d).** At each interior
degree-3 junction: extract each incident edge's terminal primitive from its FITTED
geometry (arm ≤ 110px, stopping at ≥30° fitted corners; line ≤ 0.8px dev, else circle
≤ 0.9px radial dev; a terminal segment ≤ 18px that breaks the fit is skipped as a
mangled cap and the neighbouring run carries the primitive). If the vertex lies
within 3px of TWO primitives whose intersection sits ≥ 1.5px away (≤ 12px, ≥ 5°
transversal), move it there: the correction slides ALONG both boundaries, so a
correct junction (intersection ≈ vertex) never moves — the 1.5px floor keeps generic
sub-pixel lattice noise untouched (the refineJunctions lesson). Terminal repair:
line-arm caps are deleted (the run extends straight to the vertex — the bend was the
defect), circle-arm terminals re-emit as `arcSlice`s, the third edge re-anchors. An
edge whose two endpoints were both re-seated against the SAME line is that occluder
continuing through the crossing — it re-emits as the straight CHORD, and §1d is
vetoed from absorbing its loop into a circle (a disc cut by a chord is a "D"; without
the veto, 1d's now-valid circle fit re-invents the occluded sliver — observed while
building this). Border junctions are excluded (the frame must stay). Rides the
fidelity dial like all of planarBeautify; `planarFit.junctionReseat: false` = the
pre-§10.4 baseline.

**After @512.** `gradient-flat`: chamfer 0.23 → **0.20**, p95 0.72 → **0.63**,
parsimony 1.62 → **1.48** (the bent cap node and its breakpoint are gone); both
junctions land ≤ 0.35px off BOTH primitives (residual is tangential fit noise —
invisible); hypotenuse straight end-to-end (max 0.33px), chord an exact 2-node
straight on the line, sagitta-inside the disc as authored. `hairlines`: 0.44/0.89 →
**0.41/0.86**, parsimony 1.74 → 1.68. `overlap` p95 −0.01, `fluent-flute` −0.01
chamfer. `nebula`/`petals`/`bg-ramp-twin`/`flute-flat` byte-changed, scores identical
(sub-tolerance anchor moves). 14/21 A/B cases byte-identical incl. every gradient
case the §10.3 flat-flank protects (`radial-glow`, `bg-ramp`), `aa-seam` (border
guard), `checker`, `cross-bars`, `sharp-star`, `concentric`. Suite 277 (4 new:
`test/planar-reseat.test.ts` — a hand-annexed needle fixture reproducing the slide
deterministically). A/B snapshot `before-gradient-flat-pull` (e549b29) frozen for the
/labs/ab review.

**Second half (same day, user-reported from the /labs/ab review): the converged-pair
weld.** Measuring node spacing on `overlap` after the re-seat showed the smallest gap
had gone 4.0px → **0.31px**: at a lens tip ALL four regions meet in one authored
point (a degree-4 crossing), rasterization splits it into two degree-3 junctions +
a micro-edge, and the re-seat — via the circle×circle intersection — had correctly
converged both onto the true crossing but left two near-coincident vertices and a
0.31px edge. Completion: `weldConvergedJunctions` (planarReseat.ts) contracts a
micro-edge (fitted length ≤ 2px) when at least one endpoint was RE-SEATED — the
evidence gate that separates it from the blanket ≤3px weld §9.3 measured as a
corpus regression (a bare-short micro-edge is sometimes a real thin feature;
beverage-box-flat). Reuses `weldJunctionClusters` (planarWeld.ts, new optional
`eligible` filter) for the graph work: fuse to centroid, re-anchor incident edges,
excise from loops. Runs in index.ts after planarBeautify (contracting rewrites the
region loops, which beautify treats as read-only; `SnapOptions.onReseat` carries the
moved-vertex ids out). Two enabling tweaks in the arm extraction, both found on
overlap's bottom tip: `CAP_MAX` 18 → 24 (the cap breakpoint sat 20px out), and the
corner-stop is bypassed at the first interior node behind a ≤ 8px cap (`CAP_STOP_
BYPASS`: a 3px cap kinking ≥30° into a long arc IS the mangle — the stop starved the
arm and the cap-skip never had a candidate; a real short terminal like
gradient-flat's 24px hypotenuse piece stays protected by the bound). After @512:
`overlap` lens tips are ONE vertex each — flat 0.33/0.34px from authored, grad
0.92/0.33px — parsimony 1.99 → **1.75** (p95 0.38 → 0.41, sub-noise), both X
crossings render as a clean point; the pre-existing 1.4/2.2px band-junction
clusters are untouched (no re-seat evidence — exactly the gate working). Changed
A/B set unchanged at 7/21. Suite 279 (6 reseat/weld tests).

**Blanket-weld retirement (same day).** With the converged-pair weld in place, the question
"is the experimental `weldJunctions: 3` blanket weld now obsolete?" was answered by
RE-MEASURING it against today's tracer (tier 0 + tier 2, 122 cases @512, default vs
`weldJunctions: 3`): **10 better / 6 worse / 106 same — including two NEW tier-2 gate
crossings** (`fluent-peanuts-flat` boundary-mean 0.25→0.46, `fluent-custard-flat` p95
1.00→1.50) that did not exist in the §9.3 sweep, and — decisive — its own target cases now
DEGRADE under it: `bloom` p95 0.41→**0.63** (was −0.25 better in §9.3), `overlap`
0.41→0.46. Cause: the blanket weld ran in `assemblePlanar`, BEFORE the §10.4 re-seat, and
fused clusters onto blind centroids — destroying the junction pairs whose fitted-primitive
intersections the re-seat would have recovered exactly. The §9.3 objection (bare shortness
is not evidence — beverage-box) still stands on top. So the flag was REMOVED 2026-07-21:
`PlanarFitOptions.weldJunctions`, the assemble-time call, and the AbLab/Profiler variants
are gone (the Profiler slot now measures `junctionReseat` instead); `planarWeld.ts` remains
as the machinery behind `weldConvergedJunctions`, and `test/planar-weld.test.ts` drives it
directly. The §9.3 sweep rows above stay as the historical record.

**Ghost-disc arc lap (same day, user-reported on real logo art).** A soft-alpha PNG
("100 years tour": AI-export with a 3–6px alpha feather, which survives as a translucent
sliver layer — §0 #13) rendered with a large translucent CIRCLE floating over the
letters. Repro @2048: `applyEnd`'s circle-arm re-emit turned a **5.9px** terminal cap
into a **356° arc** of its r≈81 fitted circle — a ghost disc ballooning out of a sliver
edge. Cause: the sweep-side hint passed to `arcSlice` is the ORIGINAL cap's sampled
midpoint, and on a mangled cap that points AWAY from the corrected vertex the hint
lands on the wrong angular side of the tiny from→to span — which `arcSlice` faithfully
honours as the near-full-circle way around. Fix: `junctionLocalMid` — a TERMINAL
re-emit is junction-local by definition, so a hinted sweep > π is itself the mangle;
the hint is replaced by the minor arc's own midpoint (chord midpoint projected
radially onto the circle). §1d's arcSlice call is untouched (a ring arc between two
junctions may legitimately sweep > π, and its hint comes from the full polyline).
Corpus A/B vs `before-reseat-arc-cap`: **1/21 changed — `nebula.flat`**, where the
same lap had been silently mangling the white ring into blobby ghost discs (flat is
nebula's ungated A/B variant, so no gate saw it); it now renders as the clean ring +
dot. Everything else byte-identical. Suite green (`planar-reseat.test.ts` + 1: a
synthetic wrong-side-cap fixture that fails on the pre-fix code).

### 10.5 The §10 driver case exists now: `gear-teeth`, authored deliberately red (2026-07-21)

§10.1 ended on "there is no case yet where scale does STRICTLY better", and the fit-ε half
of §10 stalled on the same missing evidence ("no red case demands it"). The case was
CONSTRUCTED instead of waited for: `gear-teeth`
(`public/examples/edge-cases/gear-teeth.svg`, genEdgeCases) — a 14-tooth trapezoid gear
next to a large smooth navy disc (the control). The geometry is TUNED into the exact
window that separates "the raster can't resolve it" from "the tracer won't":

- every tooth chord is ≥ 7.5px @512 — above the answer sheet's own `CORNER_MIN_EDGE` 7px
  grading floor, and comfortably raster-resolved (a commercial tracer keeps these teeth);
- but the corners sit 7.5–12.5px apart — inside the wash zone of the fit's FIXED ±4px
  corner window (`CORNER_WINDOW`, spanning 8px) + 5px apex-merge distance, so
  `detectLoopCorners` fuses/washes most of them and ε=1.0 melts what is left.

**Measured @512 (authoring-time):** chamfer 0.22 / p95 0.78 / parsimony 1.20 — every
boundary gate GREEN — while corner recall is **21/60 = 35%** (< 80%): the §9.8 lesson
again, a shape can be destroyed while every px stays sub-tolerance, and only the
distance-blind corner gate sees it. Sweep across tooth counts (n=24 → gtCorners 4, below
the grading floor, fails p95 instead 5.08; n=12–18 all fail corner recall 35–62%) — the
shipped n=14 sits mid-window with margin on both sides. Verified non-movers: the
corner-turn veto (guards the SNAPS; this loss is in the FIT) and `localScaleK = 0.15`
(byte-identical scores — same reason). Registered: tier-0 truth corpus + `KNOWN_DEFECTS`
+ §0 #12. NOT added to `AB_CORPUS` yet — AbLab's snapshot compare throws on a case absent
from a frozen manifest, and re-generating old baselines would falsify them; add it at the
next natural re-bless.

Closing #12 is the "still open (the bigger half)" §10.1 work item, now with a number to
beat: scale-aware fit ε and detector windows — the corner window / apex-merge / ε keyed to
local feature size (medial radius per point, from a distance transform on the label map),
instead of absolute px. The user's original framing (a detail "heat map" multiplying the
hard px gates) is exactly this; §10's refinement (measure SCALE from the source, not node
density) still applies. *(Closed 2026-07-28 — §10.6. The measured mechanism was NOT the
one §10.5 predicted; the histogram below is why the diagnosis pass ran before any design.)*

### 10.6 gear-teeth closes: one definition of sharp + a scale-aware corner snap (2026-07-28)

**The diagnosis falsified §10.5's mechanism.** Instrumenting every stage on the gear loop
(`bench/gearDiag.ts`, kept as the repro artifact) gave the histogram — of the 39
lost corners: **32 never detected**, **0 lost to cluster fusion or the 5px apex-merge**
(mergeDist 2/3/5 byte-identical apex sets at the old threshold), **0 ε-melted after
detection**, **7 misplaced by the snap** (apex evidence 0.2–1.3px from authored, fitted
sharp node 2.6–4.4px — just past the scorer's 2.5px radius). The 32 detection losses
decompose by authored geometry: the roots turn **67.3°** and the detector demanded
**70°** — while `geomScore.sharpCorners` and planarBeautify's `CORNER_TURN` both define
sharp as **60°**. The pipeline graded 60° and detected 70°: every 60–70° authored corner
was structurally invisible, at every scale. The tips (80.1°) clear 70° on paper but the
±4px window dilutes the measured turn (min 53°, median 72° across staircase phases) —
phase decides. Shrinking the window ALONE measures WORSE (win ≤ 3 quantizes turns into
~45°/63° buckets below even 60°).

**What shipped (`planarFit.ts`).**
- **`cornerTurnDeg` 70 → 60** — the one sharpness definition, aligned with the scorer
  and beautify. The smooth-disc control (992-pt loop, r=124) emits zero apexes down to
  55°/win3, so the change is invisible to clean round art.
- **Scale-aware snap arm gap (`armGap`)** — the fixed `SNAP_GAP` 3 discarded 3 of an
  ~8-step arm's points, leaving phase noise; the gap now scales with the inter-corner
  arc (≥13 steps keep the full 3, an 8-step chord drops to 1), and the cap-trim before
  each arc fit mirrors it.
- **Short-arm reconstruction bypass** — arm-intersection reconstruction exists to
  recover ERODED apexes (shallow star tips) and needs long-arm evidence to earn its
  move; when either arm is shorter than `SNAP_GAP+4` steps the raw cluster apex is kept
  (measured median error 0.99px — better than its own reconstruction). SWEPT: raising
  the bypass to 11/14 collapses recall to 57–62% — medium arms genuinely profit from
  reconstruction; only the shortest do not.
- **Displacement cap** — an accepted reconstruction may move the apex at most
  `max(2, 0.5·shortSpan)` px (full-span arms keep the legacy `max(inSpan,outSpan)`), so
  a noisy intersection can never carry a corner out of tolerance.
- **Arc-scaled presmooth (`arcSmoothPasses`)** — 2 smoothing passes on a sub-16-step
  inter-corner arc bend its few interior points inward and rotate the fitted end
  tangents (a 67° joint reads < 60° = not-a-corner off invented geometry); full passes
  from 16 steps, one from 9, raw below.
- **`CORNER_MERGE` 5 → 3** — the apex-fuse distance now sits between the two scales it
  must separate: above a rasterized tip's shoulder pair (≤ ~2px), below the smallest
  corner spacing the corpus keeps (7.5px chords). At 5 it fused real 3–5px corner
  pairs; 3 measured +5 corners on gear-teeth, no spurious apexes.

**Tried and MEASURED WORSE (the full 36-config sweep ran on the real pipeline —
union × mergeDist × bypass-span × line-preference):** a two-scale win∪(win−1) apex
UNION (fine-scale extras poison their neighbours' fitted tangents: 85.0% → 81.7%); a
±2px fine-turn apex re-localization (a staircase reads ~90° at ordinary step vertices
too: → 68.3%); a short-arc LINE preference undoing `FLAT_LINE_COST` below 16/24px
(→ 78.3–80.0%). The winning config is the sweep's global optimum, and each rejected
mechanism is one line of history here so it is not re-invented.

**After @512.** `gear-teeth`: corners **21/60 → 51/60 (85.0%, gate passes, margin 5)**,
chamfer 0.22 → **0.18**, p95 0.78 → **0.50**, parsimony 1.20 → 1.3 (+30 true corner
nodes), `KNOWN_DEFECTS` entry deleted by the CI contract. `sharp-star`: corner recall
9/11 → **11/11** — the two 80° notches of **§0 #2b** now trace as single sharp corners
(their window-diluted 60–70° readings clear the aligned threshold); the #2b row is
deleted. `cross-bars`: 8/10 → **10/10**. `hairlines`: chamfer 0.41 → **0.38**.
`gradient-flat` 6/6 at p95 0.63, `checker` 99.1% at 0.00/0.00 — unchanged. Tier 1
slice: all green, paint gate incl. `radial-glow` green. Suite 279/0/2.

**Corpus effect (golden re-bless, for review).** The cost lands on the one pathological
photo case: `headphones-flat` seamMax 57.64 → **79.47** (a max-statistic in the §10.2
thin-dark-ring family), jaggedness 7.47 → **10.60**, nodes 5038 → 5498 (+9%) — while
its meanΔE (3.928 → 3.922), SSIM (0.7923 → 0.7940) and junction clusters (121 → 119)
all IMPROVE: at 60° the detector pins more of its noisy AA boundaries as corners, so
the trace follows the staircase more faithfully instead of smoothing it. Accepted per
the §10.2 precedent (off-target case, fidelity metrics improve, max-statistic noted).
*(Follow-up 2026-07-28: `headphones-flat` was RETIRED from the golden corpus at user
direction — the photo-derived case is off the product target and kept forcing exactly
these accept-the-trade re-blesses; `headphones-grad` (same fixture, slow-gated) stays
as the Step-3c perf + complex-input guard. See the `traceCorpus.ts` corpus comment.)*
Flat-icon corpus: `nebula` 62 → 59 nodes, `aurora-flat` 171 → 163 nodes and
meanΔE −0.013, `petals`/`bloom-flat`/`schild-flat` metric-identical. A/B vs the frozen
`before-scale-eps` snapshot: 20 of 42 variant files changed, dominated by node-count
SHRINK (cross-bars 1066 → 720 bytes, sharp-star 701 → 545 — single hard corners
replacing beveled pairs); review in /labs/ab → Vs snapshot → `before-scale-eps`.

**Open residue (not gated red anywhere).** gear-teeth still loses 9 corners: ~5 in the
detection tail (window dilution at unlucky phases — the two-scale union that would find
them costs more than it recovers) and ~4 to fit-tangent noise at correctly-placed
nodes. The literal scale-aware fit-ε (openRDP / cubic-discard at `min(ε_abs,
k·medial)`) remains unbuilt and currently undemanded — this fix measured ε-melts at
ZERO. §0 #6b (bar caps) is untouched by design: a cap's two shoulders sit in ONE
contiguous sub-threshold run, which no mergeDist change splits. *(Closed same day —
§10.7. Both halves of that sentence turned out stale on measurement: this fix's own
short-arm bypass had already healed the ≥7px caps, and the fused-run anatomy is only
one of the three failure families the cap regime actually exhibits.)*

### 10.7 Bar-end caps close: the cap resolver (§0 #6b, 2026-07-28)

**The re-measurement rewrote the row — twice.** The stored anatomy (§10.2 exit note:
"≤4px cap + both shoulders in ONE ±4px-window cluster → one apex → pointed; 7px cap →
slanted shoulder snaps → shallow dome") was measured FALSE at HEAD before any design:
a probe rack of 7–12px bars traced 36/36 corners sub-px — §10.6's short-arm bypass +
`CORNER_MERGE` 3 had closed the ≥7px regime as an unnoticed side effect (the same rack
run against the pre-§10.6 tree in a worktree: 32/36, the only loss being a 45° bar the
70° threshold never detected). The defect was NOT gone though — a real-pipeline sweep
(angle × width × length × sub-pixel phase, `traceImage` + the scorer's own corner
match) located where it lives TODAY: **7px-wide caps — the `CORNER_MIN_EDGE` grading
floor itself — at non-crisp AA phases**, every angle, most phases (recall 0–3 of 4 per
bar; the same bar at a crisp integer phase, or 1px wider, traces 4/4 sub-px; w8+ is
phase-robust at 8/8 phases). At an unlucky phase the 50%-isophote cap rasterizes ~1px
narrower than authored, into the window-confusion zone.

**The driver case** (`bar-caps`, genEdgeCases, gear-teeth §10.5 pattern): eight w7 bars
pinned at MEASURED-failing (angle, phase) cells — phases authored as center =
integer + phase/2, the sweep's exact construction — plus a w10-crisp and a w8-at-worst-
phase control that must stay green through any fix, plus two below-grading-floor bars
(6px/4px) that keep the user-visible pointed-end regime in the picture without grading.
At HEAD: **30/43 = 69.8% corner recall, RED** (gate ≥80%), boundary gates green.
Registered tier 0 + `KNOWN_DEFECTS` for the span of one commit. (Authoring trap worth
one line: rotated bars authored at width exactly 3.5 viewBox units compute a 6.99…px GT
short side from float normalization and `CORNER_MIN_EDGE` 7 silently drops their caps
from grading — the red bars graded n/a until authored 3.51 = 7.02px.)

**Measured loss anatomy (capDiag.ts, kept as the repro artifact).** Stages A/B are
nearly clean — apex evidence sits 0.4–1.9px from every authored corner — and the loss
is three families with ONE root: inside a cap narrower than ~2·`CORNER_WINDOW`, every
cap vertex sees BOTH shoulders through the ±4px window and reads a diluted 60–90°
mixture, so the run structure (and with it apex count + placement) is staircase-phase
lottery. (1) ONE apex — the 45°/fused regime, the row's original mechanism: the far
corner bevels away. (2) THREE apexes — a spurious mid-cap staircase vertex survives
`CORNER_MERGE` 3 at 3.6px spacing, the fit pins all three, and the cap's turn splits
38–52° per node: every corner present, none reads ≥60° sharp (the exact "extra apexes
poison joints" failure §10.6 measured when it rejected the two-scale union). (3) TWO
apexes ~1px off the true corners: the cubic fitted over the ≤7-point cap arc bends its
end tangents and a true 90° corner reads 45°.

**What shipped (`planarFit.ts`: `resolveLoopCaps` + cap-aware snap + cap line pin,
inside `fitCorneredLoop` — API unchanged).** Sub-threshold runs join across gaps ≤ 6
into apex GROUPS; each group is re-read with ARM-ANCHORED evidence: seed a 6-vertex
line fit 10 steps outside the group center on each side (the long edges are the most
reliable objects in the neighbourhood), reject unless both seeds are collinear within
`SNAP_COLLINEAR` (a checker cell or gear tooth wraps other corners into the seed
window and fails HERE — that guard, not a size threshold, is what keeps the resolver
off working art), then extend each line inward RE-FITTING as vertices join (fixed seed
slope is step-phase noise on low-angle staircases) until deviation > 1.2px — the stop
lands at the true corner. Classify as CAP iff the arms are anti-parallel ≥150° (a bar
end U-turns; a gear root→tip zigzag nets ~13°), the stop-to-stop chord is cap-sized
(3–10px; a rasterized tip plateau is ≤2px and stays a tip), and the interior is FLAT
(≤1.3px from the chord — a sharp-star tip V dips far below its shoulder chord; this is
what makes a cap a cap). A classified cap contributes exactly TWO corners, each
snapped to the intersection of its long-arm line with the cap-chord line (fitted over
the whole group interior — both corners' evidence pooled), displacement-capped at
2.5px, and the cap arc is emitted as a straight LINE (§10.6 swept a blanket short-arc
line preference and measured it WORSE on gear-teeth; this one is evidence-gated to
classified caps only). Any classification failure leaves the detector's apexes exactly
as they were.

**Calibration (swept one-at-a-time on the real pipeline, watchlist in the columns).**
Every ±1-notch variation of the constants measured IDENTICAL across bar-caps,
gear-teeth, sharp-star, checker, cross-bars and hairlines — the values sit on a
plateau — except the arm-extension tolerance, whose sweep bounds are real: 1.0 costs
bar-caps chamfer (0.14 → 0.16, extension stops early on phase-.5 chatter — an AA edge
at a half-pixel phase CHATTERS ±1px about its mean line, which is noise, not a
corner), 1.4 starts eating gear-teeth corners (51 → 49/60). Resolver OFF reverts
bar-caps to 30/43.

**After @512.** `bar-caps`: corners **30/43 → 43/43 (100%)**, chamfer 0.22 → **0.14**,
in-case controls 7/7 unchanged; `KNOWN_DEFECTS` entry deleted by the CI contract. The
watchlist is measurement-identical: gear-teeth 51/60 (85%, margin 5) at chamfer 0.18,
sharp-star 11/11, cross-bars 10/10 at 0.34/0.54, checker 3556/3588 (99.1%) at
0.00/0.00, gradient-flat 6/6, radial-glow paint gate green. Suite 282/280/0 (2
skipped), golden byte-stable — no re-bless. A/B corpus vs the frozen `before-caps`
snapshot: **2 of 42 variant files changed — hairlines.flat + hairlines.grad, the one
corpus case with sub-7px caps** (its 6px bar ends now square; chamfer 0.41 vs 0.38
before, both far inside the 1.0 gate); everything else byte-identical. Review in
/labs/ab → Vs snapshot → `before-caps`.

**Residue (not gated red anywhere).** (a) `hairlines`' 4px bar at phase .76 still ends
in a 1px nub: its fused-apex fit pinches, the planarAssemble AREA GUARD (correctly)
emits the exact staircase, and that staircase faithfully includes a 1px AA notch in
the raster cap — the resolver declined the 3–4px cap at that phase, and chasing it
below `chordMin` 3 is the measured guard against splitting eroded star-tip plateaus
(§10.2's 1–2px shoulder pairs) into false corner pairs. Sub-floor thin bars are the
§0 #6 family. (b) Caps on OPEN edges (a bar ending at a junction, the
`fitCorneredOpen` path) never enter the resolver — no case demands it (cross-bars is
10/10); the class fix would mirror `resolveLoopCaps` there. (c) `bar-caps` is NOT in
`AB_CORPUS` (same §10.5 reasoning: a case absent from frozen manifests breaks AbLab's
snapshot compare; add at the next natural re-bless).

---

## 11. Soft-alpha feather (§0 #13) — the alpha-aware blend endpoint (2026-07-28)

**The defect (user-reported 2026-07-21, §0 #13).** An AI-export PNG ("100 years tour",
2510×1074) surrounds its opaque letters with a 3–6px alpha feather. quantize slices that
ramp into a family of translucent shell clusters (10 of 12 clusters on the repro);
they merge into one surviving RGBA palette entry that traces as a translucent sliver
layer hugging every letter edge — at HEAD before this fix: **66 subpaths / 264 nodes,
α-mode 222, share 0.93%** (the §0 row's original 54/208/α188 had drifted with
§10.3–10.5; same mechanism). No dial removed it: `minShare` cleared, modal protection
held (75 exact repeats ≥ minRegionArea 50).

**Why classifyBlends could not see it.** The blend model explains an entry as a point
ON the RGB segment between two accepted colours. A feather's second endpoint is
TRANSPARENCY — there is no second colour — and its RGB is a 3-way mix (parent hue ×
under-glow × alpha ramp) measured **13.5–21.2 RGB** off every accepted-pair segment
(eps 10). The candidate fix's other clause ("RGB explainable as parent×t toward the
local composite") was killed by the same measurement: a per-pixel RGB(α) ramp fit
extrapolated to α=255 lands **18.8–101 RGB off the parent**. RGB cannot gate this
class; it is only good for ROUTING (nearest-RGB sends every feather cluster's pixels
100% unanimously to one survivor).

**The shipped gate is pure alpha-distribution evidence** (`paletteSegment.ts`):
`regionAlphaStats` (per-label α mode / mode-share / std over kept pixels) feeds a
`feather[]` flag — `αmode < 255 && αstd ≥ FEATHER_ALPHA_STD(10) && αmodeShare ≤
FEATHER_MODE_SHARE(0.15)` — and `classifyBlends` gained a second acceptance path: an
entry that is edge-local, has no real-region evidence, is NOT pair-explainable, and
carries the feather signature dissolves into the nearest ACCEPTED entry by RGB
(count-descending order guarantees the opaque parents are accepted before their own
shells). The existing pre-drop relabel machinery absorbs the pixels; the modal
exemption auto-drops with `blend=true`.

**Calibration (the separator, measured with margins).** A feather RAMPS; an authored
translucent flat is ONE alpha. Repro feather clusters: αstd min 16.1 (survivors
30.7/25.7), αmodeShare max 0.06. Healthy side (synthetic control: authored flats at
opacity 0.55 over transparency, plus their AA fringes): authored flats αstd 0.0–0.3 /
modeShare 1.00, worst healthy fringe αstd 6.6 / modeShare 0.38. The thresholds sit in
the gaps: **10** is 1.6× below the defect's min and 1.5× above the worst healthy
fringe; **0.15** has 2.5× margin both sides. Fully-opaque art has αmode 255 everywhere
⇒ the gate is categorically inert on every gated corpus (truth gate rasterizes on
white).

**After.** Repro: **2 items / 230 nodes** (`#73dbff` + `#ffffff`, both opaque) — the
sliver layer is GONE, and the result beats the user-approved delete-the-swatch
workaround (locked 2-colour palette: 242 nodes). Control: both authored translucent
flats survive at exactly α140. Corpus: A/B vs `before-feather` **0/42 variant files
changed**; suite green (281 tests incl. the new `test/palette-feather.test.ts`, which
pins the discrimination BOTH ways — the feather fixture documents that colour and
alpha must be decorrelated, and that a constant-colour rim manufactures flat-interior
`real` evidence from its own sub-α-mask neighbours). `bench/featherDiag.ts` is
the calibration instrument (per-cluster table + fix simulation on repro & control).

**Open risks (named at ship).** (a) A genuinely AUTHORED soft glow/drop-shadow over
transparency shares the feather signature and now dissolves into its parent — same
output as the manual workaround, but a behavioural change for such art; the locked
palette (PaletteEditor) bypasses `classifyBlends` and remains the override. (b) Single
repro: no second alpha-feather PNG exists in the corpus (Headphones/Schild measured
fully opaque); the healthy side is calibrated on the synthetic control + the
categorical opaque-art guarantee. (c) The α≥128 mask clamps measured dispersion; a
sub-1px feather could dip toward the 16.1 floor — 10 keeps 1.6× margin there.

---

## 12. The low-res lane, and the scale-blindness family closes (§0 #6 + #11, 2026-07-29)

Closed together because they were WRITTEN as one disease — "the segmentation floors are
absolute pixel counts, blind to resolution" — and the first thing this exit did was gate
and then MEASURE that claim. The measurement (the §10.5→§10.6 lesson, third time now)
falsified it: the absolute floors were the proximate killer for NONE of the four driver
cases. Four distinct mechanisms, all resolution-LINKED but none "just scale the floor".

### 12.1 Phase 0 — the lane: nothing below 512 was gated

Every boundary limit is in pixels and was calibrated @512, so the whole family below 512
had no red number to beat. `truth-gate.test.ts` now runs a second loop — `truth @256:` —
over `LOWRES_CORPUS` at `LOWRES_RES` 256 with `LOWRES_TOL`, all defined and documented in
`truthCorpus.ts`; `calibrateLowres.ts` is the calibration artifact (tier 0 in full + all
106 flat twins swept @256, the §9.6/§10.3 recipe: read limits off the healthy population,
let the failures land red).

- **Tier 0 @256** (hairlines excluded): chamfer max 0.46, p95 max 1.10, parsimony max
  1.77 — the @512 limits (1.0/2.5/3.0) hold with ≥ 2× margin, so the lane keeps the same
  absolute numbers, derived from @256 data rather than inherited.
- **Tier 2 @256** (the three droppers excluded): chamfer max 0.60, p95 max 2.53 (rugby-
  football), parsimony max 1.43 → lane limits 1.0/4.0/3.0. NOT tier 2's @512 numbers
  (0.35/1.2): at 256 the same art carries 2× the relative AA and the whole population
  shifts up.
- The sweep DISCOVERED two unlisted members of the family — `parachute` 9/10
  (#00a6ed 99px painted #5092ff, ΔE 28.7) and `beverage-box` 6/7 (#d3f093 481px painted
  #c3ef3c, ΔE 36.4, p95 8.24) — exactly the "there may be undiscovered ones" prediction.
  Lane = 16 tier-0 cases + 3 drivers + 4 healthy controls (pencil — the §9.4
  protected-tip case, rugby-football / nazar-amulet / violin — the calibrated tails).
- The corner gate is tier-0-only in the lane: tier-2 corner recall is ungated at EVERY
  resolution and measures poorly at both (flute 3/10 @256, 0/9 @512) — a
  resolution-INDEPENDENT behaviour that a low-res lane would misattribute.

### 12.2 Phase 0 — the instrument, and the histogram that killed the hypothesis

`bench/lowresDiag.ts` (gearDiag's recipe one stage earlier) replays
`segmentFlatPalette` tap by tap — assign / blends / share / mode / restore / despeckle /
heal — then the doc build (fit → beautify → weld → materialize), and reports per authored
colour the fraction of its pixels still labelled within ΔE 4 (the region gate's own
MATCH_DELTA_E) after each stage. Where each driver ACTUALLY died @256:

| case | written hypothesis | measured mechanism |
|---|---|---|
| flute `#974827` | share floor + flat-interior floor | dead at `assign`: k-means starves a 355px cloud of a centroid — both browns land in ONE cluster (`#8c3c26`), so §9.7's anchor VETO has no merge event to refuse. The floors never even saw it (flat-interior 176 ≥ 50 would have protected the entry, had it existed). |
| parachute `#00a6ed` | (undiscovered) | same: the cyan lands inside `#5092ff`'s cluster (`#4a95fd` centroid) |
| hairlines bars | floors eat sub-pixel bars | `classifyBlends`' greedy count-descending ORDER inverts: the bars' 25%-grey blend cluster (1,009px) outranks the pure bar colour (816px), is processed first, cannot be explained (its second endpoint is not accepted yet), and survives as a fake palette colour; then the mode-snap census renames the bar entry to that grey (the §9.5 "renames red to grey" failure one stage later); then the 45° diagonal — 4-DISCONNECTED by construction — fragments into ~6px pieces under the restore/despeckle grouping and vanishes |
| beverage-box `#d3f093` | (undiscovered) | segmentation KEEPS the straw (~700px, entry protected); the §10.4 converged-junction weld deletes the region: the straw is a LOLLIPOP (outline 129px and neck 2.8px between the SAME vertex pair), the neck is contracted, and the "both endpoints fused ⇒ self-loop ⇒ contract too" rule then deletes the 129px outline — the label's only loop — so index.ts silently skips the label |

### 12.3 The fixes (each validated against its histogram row)

**(a) Anchor-guided cluster SPLIT in `quantize` — the dual of §9.7's merge veto.** The
veto can only refuse a merge event; at low res there is none. Same evidence, same
thresholds: a cluster holding ≥ 2 flat-interior anchors (≥ `keepDistinctMinArea` px
each, §9.4's criterion) with pairwise ΔE ≥ `ANCHOR_DISTINCT_DE` (4.0) is two authored
colours — split it, each member colour to its nearest anchor, centroids rebuilt as
count-weighted means (the mode-snap picks the final hex regardless). When k-means
separates properly every cluster holds one anchor and the split is a no-op — schild's
tonal noise (ΔE 0.5) and aurora's ramp bands (ΔE 2.9) sit under the ΔE floor and merge
exactly as §9.7 calibrated. flute 8/9 → **9/9**, parachute 9/10 → **10/10** @256.

**(b) `classifyBlends` fixpoint + census guard.** After the unchanged greedy pass, the
classification iterates to a FIXPOINT (pass-synchronous, the accepted set only
shrinks): each still-accepted entry is re-tested against segments between two OTHER
currently-accepted entries — so an entry accepted only because its endpoint came later
in count order still dissolves. Routes are path-compressed (chains are acyclic — a
route target always dissolves in a strictly later pass than its source), preserving
§9.5's endpoint-routing principle transitively: hairlines' mid-grey → 25%-grey → the
BAR colour. And `snapPaletteToModes` now excludes pixels that arrived via blend
dissolution from the mode census — a routed-in coverage mixture is not a candidate
design hex, and at 256 it OUT-COUNTS the entry's own colour (1,006 vs 816). When the
greedy order was already right, pass 2 finds nothing and the output is byte-identical;
the §11 feather clause runs in pass 1 only, its calibration untouched.

**(c) Restore for 4-disconnected thin features.** `restoreErasedComponents` now groups
8-connected (a 45° chain touches itself corner-to-corner only — under 4-connectivity
the diagonal was ~45 fragments of ~6px, under any floor), measures erasure as an
EROSION FRACTION (`RESTORE_MAX_SURVIVAL` 0.3 — one surviving pixel would otherwise
poison a whole chain's rescue; §9.5's own argument quantifies the gap: a majority vote
melts ~a perimeter's worth of a real blob, survival stays ≥ ~0.7, while a thin feature
keeps almost nothing — the diagonal keeps ~2%), and 4-CONNECTS what it restores
(pinch-fill: at each diagonal step, claim the side pixel whose source colour is nearer
the component's mean — without it the restored chain is a checkerboard-pinch junction
storm: hairlines parsimony 1.1× → 4.7×). `despeckleComponents` deliberately STAYS
4-connected — see §12.5. hairlines @256: chamfer 0.93 → **0.31**, p95 9.69 → **0.74**,
parsimony **1.3**; @512 byte-stable (restored bars are axis-aligned — no diagonal
steps, the pinch-fill is inert by construction).

**(d) Lollipop veto in `weldJunctionClusters`.** A cluster whose fusion would pinch
together the endpoints of an edge LONGER than the weld radius is a lollipop neck, not
a rasterized crossing — the fuse is skipped and its micro-edges stay real edges (the
same safe fallback the over-spread span rule already uses). A true §10.4 crossing is
unaffected: its second edge between the fused pair is itself micro (overlap 4/4 at
both resolutions, cross-bars 10/10). beverage-box 6/7 → **7/7** @256 — and the same
deletion turned out to exist @512 (§12.4).

### 12.4 Discovered while verifying: §10.4 had already broken beverage-box @512

The @512 watchlist run showed beverage-box 6/7 — and a worktree probe at HEAD showed it
was **5/7 BEFORE this work**: §9.7's "tier 2 = 437/437" had silently rotted. Bisect:
green at e549b29 (§10.3c), red at fc7b7e9 (§10.4, 2026-07-21) — the straw (`#d3f093`,
the weld lollipop deletion, fixed here by (d): 6/7 @512 now) and `#990838` (522px
painted white: its doc item exists but collapses to a ~77px² sliver, 88px rendered).
The `#990838` collapse is §10.4 reseat/chord territory, distinct from this family — it
gets its own §0 row (#14) instead of a drive-by fix. Tier 2 being ungated in CI is how
a 2-region regression survived five commits unnoticed; the @256 lane now gates
beverage-box-flat (and would have caught the straw half of this).

A first version of (d) kept the long edge but let the cluster fuse (both endpoints
dragged onto the fused point) — beverage-box @256 went green and the @512 watchlist
exposed the flaw before it shipped: a small blob's two ~33px arcs pinched into a
sliver. The cluster-fuse veto replaced it.

### 12.5 Rejected alternatives (measured, so they are not re-invented)

- **Scale-relative floors** (minShare / minRegionArea ∝ image area) — the WRITTEN fix
  direction, NOT BUILT: the histogram showed the floors were not the proximate killer
  for any driver. minShare is a FRACTION (scale-free by construction); minRegionArea
  feeds the Despeckle dial contract ("absolute px², reads the same across engines"),
  and scaling it would change every non-512 user trace for zero demonstrated wins. The
  honest residual: hairlines' diagonal survives the palette by a knife edge (modal
  count 50 vs floor 50 at despeckle 25) — if a future case lands on that edge, this is
  where to look, and the scale-relative floor is the first candidate.
- **8-connected `despeckleComponents`** — kept 8-chained AA shrapnel that survives the
  mode filter; each 4-fragment still becomes its own planar face: pencil-flat @256
  shattered into 166 fringe loops, parsimony 1.5× → **10.1×**. Reverted to
  4-connectivity; restored thin diagonals don't need it (the pinch-fill 4-connects
  them before despeckle runs).
- **Keep-as-self-loop lollipop guard** — §12.4; replaced by the cluster-fuse veto.

### 12.6 After (the numbers)

@256 lane (limits in `LOWRES_TOL`): every case green — hairlines **0.31 / 0.74 / 1.3×**
(was 0.93 / 9.69 / 1.1), flute-flat **9/9**, parachute-flat **10/10**, beverage-box-flat
**7/7** (0.23 / 1.02), controls byte-stable (pencil at exactly its pre-change
0.51 / 1.45 / 0.7). All four `KNOWN_DEFECTS_LOWRES` entries deleted by the CI contract —
the map is EMPTY. @512: the whole lane unchanged except `aa-seam` chamfer 0.22 →
**0.12**, p95 0.74 → **0.43** (the fixpoint routes the sliver's mid-blends to better
endpoints — the §0 #3 residue shrinks) and beverage-box 5/7 → 6/7 (§12.4). Corner
watchlist stable: gear-teeth 51/60, bar-caps 43/43, sharp-star 11/11, cross-bars 10/10,
checker 99.1%, hairlines @512 0.41/0.86. Paint gates green at both resolutions
(radial-glow 1.12/2.22 @512, 1.18/2.41 @256). A/B vs `before-lowres`: **0 of 42 variant
files changed** — the A/B corpus (all ≥ 512 native) is categorically untouched. Full
suite green (305 pass / 2 skip incl. the 22 new `truth @256:` tests); goldens untouched,
no re-bless.

### 12.7 Open residue (named, not hidden)

- The **0.25px bar** (hairlines @256) stays untraced: at 25% coverage its pixels are
  paler than healthy AA fringes — a palette segmenter recovering it as a solid 1px bar
  would render DARKER than the source does. The truth gate's visibility filter (§9.6)
  already excludes its boundary as invisible, which is the same verdict from the
  scorer's side: a fully sub-half-pixel feature is below the information floor of this
  representation.
- **flute-flat corners 4/10 @256 / 0/9 @512** — resolution-independent tier-2 corner
  behaviour, ungated everywhere, out of this family (§12.1).
- **`#990838` @512** — §0 #14, the remaining §10.4 damage.

## 13. The rim-cap bulge — a re-seated third edge kept handles sized for its old span (2026-07-29)

**Symptom (user-reported, /labs/ab on `bg-ramp-twin`, flat variant).** The left disc is
not round: a pointed "beak" pushes out of its right rim exactly where a posterization
band boundary crosses. The right disc, same image, same trace, is perfectly round.

**Not a regression.** The flat trace is byte-identical to the `before-lowres` snapshot
@5143c64 — the A/B row's "unchanged" tag is honest. §12 did not cause it; it had simply
never been looked at, because **no gate scores it**: `bg-ramp-twin` is registered
`gradients: true` (a flat trace of ramp art is bands the authored SVG does not contain,
so boundary agreement against the answer sheet is meaningless there). With gradients ON
the disc is ONE closed edge and 1a snaps it to a circle (r 52.16 vs authored 52). The
defect exists only on the path nothing measures.

**Cause — §10.4's third edge is anchor-shifted with frozen handles.** Flat mode
posterizes the ramp, so two band boundaries plant junctions on the disc's rim and the
rim becomes four open arcs. `reseatJunctions` correctly re-seats the two junctions
bounding the right cap onto the line∩circle intersection (both land on the true circle):

```
v9  (191.00,234.00) → (194.00,240.91)  move 7.53px   line x=194 conf 230 × circle r=52.22 conf 108
v10 (189.00,282.00) → (192.00,277.71)  move 5.23px   line x=192 conf 230 × circle r=52.72 conf 105
```

At each junction the pass re-emits only the **two strongest** arms from their primitives.
The cap edge loses both votes — its own circle arm scores conf 50 at v9 and is too short
to claim a primitive at all at v10, against the long rim arc's 108 — so it falls to
`applyEnd`'s third-edge branch: `shiftNodeTo`, anchor moved, handles translated rigidly.
Its chord shrinks 48px → 37px while the handles keep their old length, and the cubic
balloons. Measured on the 41° cap, radial error against the authored circle:

| `edge#18` | anchors | fitted curve |
|---|---|---|
| baseline | 0.68px | **3.26px** |
| re-seat off (`planarFit.junctionReseat: false`) | 0.12px | 0.12px |

**Why the repair that exists could not fire — and why only ONE disc is affected.** §1d
(`snapCoCircularLoops`) is built for exactly this shape: a rim split into arcs, fitted to
one circle. It gates on max radial deviation of the **flattened fitted** loop, so it eats
the self-inflicted bulge:

```
green loop  turn 32.6° ok   circle (144.7,256.1) r=52.35   dev 2.234 > tol 1.500  → VETOED
blue  loop  turn 50.2° ok   circle (368.0,256.1) r=65.93   dev 1.453 ≤ tol 1.500  → snapped
```

The blue disc has the identical defect (its own worst arc bulges 1.53px pre-snap) and
clears the fidelity by 0.05px. Green misses by 0.73px and keeps four independently fitted
arcs. One image, two discs, opposite outcomes from the same mechanism — the tolerance
edge is the only difference. With the re-seat off, green's loop deviates 0.682 and 1d
fits (144.1, 256.1) r=51.97 against the authored (144, 256, 52).

**The fix — `reshapeTerminalTo` in `planarReseat.ts`.** A moved anchor re-maps its
terminal segment instead of dragging it: the control polygon is carried by the similarity
taking the old endpoint onto the corrected one about the inner anchor, with the component
PERPENDICULAR to the chord scaled by k² rather than k. A circular arc's sagitta goes as
chord²/radius, so a pure similarity preserves the segment's *shape* when what must be
preserved is the *curve it is a piece of* — it would inflate the radius as the chord
shrinks. Exact for a straight segment, exact for a circular arc.

Two guards keep the blast radius small, and **both were forced by measurement, not
foresight**:

- **A terminal segment with no handles takes the plain shift unchanged** — most edges,
  untouched.
- **Only the SHRINKING case is corrected (k < 1).** See "Rejected" below: applying k² on
  GROWTH regressed `hairlines`.

**Rejected — k² on a lengthening span (caught by the user in /labs/ab, not by any gate).**
The first version scaled the perpendicular component by k² in both directions, clamped to
k ≤ 2. It put a visible S-kink in `hairlines`' straight diagonal where it crosses a bar:
the crossing leaves a 9.9px edge whose fit carries a sub-pixel wobble, the correction
LENGTHENED it, and k² multiplied that wobble by up to 4×. Worse, the bend then failed 1b's
straightness test, so the edge kept handles it had previously had *dropped* — the kink
survived to the output:

```
edge#8  (9.9px, across the bar crossing)
before      (229.00,184.00) hOut=-               (232.11,193.41) hIn=-           ← straight
k² on grow  (229.00,184.00) hOut=3.0px@perp0.04  (232.11,193.41) hIn=3.5px@perp-1.50
```

The asymmetry is the point: a shortened span leaves handles too LONG — the segment bulges
outward past its own curve, visible and gate-poisoning. A lengthened span leaves them too
SHORT — the segment flattens toward its chord, the conservative direction, and near-straight
fits depend on that. Correct the over-long case; leave the under-long case alone. With the
guard, `hairlines` is byte-identical to the baseline again and the disc fix is unaffected
(both ends of the rim cap shrink: k = 0.86 and 0.89).

**After.** The cap's curve error drops 3.26px → **0.40px**; the loop then deviates 1.155
< 1.5, so 1d fires and the whole rim becomes one circle (every arc ≤ 0.40px). Blue
improves too (1.453 → 1.303), i.e. it stops riding the tolerance edge.

| | cap curve err | 1d loop dev | outcome |
|---|---|---|---|
| before | 3.26px | 2.234 (> 1.5) | four fitted arcs, beak |
| probe (linear handle rescale) | 0.69px | 1.155 | 1d fires |
| shipped (k² perpendicular) | **0.40px** | **1.155** | 1d fires, rim = one circle |

**Collateral (A/B, 21 cases × flat+grad vs `before-reseat-cap`).** **4 cases moved**
(6 before the shrink-only guard; `hairlines` and `nebula` returned to byte-identical):
`bg-ramp-twin` (−6 path commands — the snapped circle is cheaper), `petals`,
`gradient-flat`, `flute-flat`. No path-count change anywhere; the three collateral ones
are sub-pixel nudges on smooth arcs, rendered and inspected at 9× (total |Δ| vs the
baseline render: petals 18, gradient-flat 42, flute-flat **1** px-equivalents). Full suite
**307 tests, 0 fail**. Tier-0 ground truth: every case byte-identical in score except
**`gradient-flat` @256 — the case §10.4 itself was built for — which IMPROVES** (width
0.68 → 0.67, hausdorff 2.09 → 2.08). No `KNOWN_DEFECTS` movement in either direction.

**Open (named, not hidden).** The mechanism has **no gated witness**. `bg-ramp-twin`'s
flat trace is unscorable against ramp art by construction, so this fix is protected by
nothing: the driver case that *would* gate it is flat art where a plain disc is crossed
by a plain bar — authored circle + rect, fully scorable, the §10.5 `gear-teeth` recipe.
Until that case exists, the regression that produced the beak can return silently.

## 14. Contrast rank — a weak boundary aiming a strong edge (2026-07-30, FIXED 2026-08-01)

**Symptom (user-reported, /labs/gallery, `affinity-designer.svg` traced flat).** Two
complaints on one mark: a straight bar edge that *bends* where a colour band boundary
reaches it, and a rounded corner that grows *bumps*. The banding itself was explicitly
accepted ("I don't expect a gradient"); what is not acceptable is the banding damaging the
logo's real edges.

**The contrast spectrum is cleanly bimodal.** Per shared edge, ΔE76 between the two regions
that own it (`bench/bandPullDiag.ts`, derived post-hoc from the doc's own topology):

```
posterization band seams:  ΔE  2.7 – 10.2
real logo edges:           ΔE 47   – 79
```

Nothing in between. So "prefer the high-contrast boundary" is not a heuristic on this art —
it is a clean separation, and 13 T-junctions have a band edge landing on real edges.

**Measured, against the authored path data** (`affinity-designer.svg` is 1020 bytes of plain
`d` attributes, so the truth is exact rather than sampled — `bench/apexProbe.ts`):

| | flat trace | gradients ON (no band junctions) |
|---|---|---|
| inner flank, displacement at s=6 → s=90 | −0.37 → **+0.61** (0.98px swing) | −0.35 → −0.27 (**0.08px**) |
| triangle apex error | 1.54px | 0.97px |
| inner-panel arc, tangent break at its two ends | **11.0° / 10.7°** | — |
| outer plate corners (no band junction) | 0.03–0.06 mean, 0.40 swing | — |

The flank does not step, it **rotates**: it is one fitted edge pinned at the apex and at a
band junction, and the two ends carry different errors. (Scanned with BILINEAR sampling —
nearest-neighbour quantizes the scan and reports a gradual tilt as a sudden step, which
points at the wrong mechanism entirely.)

**Root cause.** A junction is an INTEGER lattice corner; the edge it lands on is sub-pixel.
Pinning a 116px edge to that corner costs ~1px at that end, against 100+px of staircase
evidence that would have placed it far better. The band boundary decides where the pin goes,
so the weak boundary aims the strong edge.

**Not beautify.** `junctionReseat: false`, `arcSnap: false` and `fidelity: 0` are each
byte-identical to the shipped output. §10.4's re-seat cannot help by construction: it
corrects to the INTERSECTION of two primitives and requires transversality, while here the
strong boundary runs *straight through* the junction; and its `MIN_MOVE` is 1.5px while this
correction is 0.5–1px.

### 14.1 Three approaches measured and rejected — read before re-attempting

- **A flat-authored driver case does not reproduce it.** `band-cross` (new, gated, tier 0 —
  four flat near-colours, ΔE 7.5/8.2/7.6, crossed by a bar, a disc, a quarter arc and an
  uncrossed control square) scores **chamfer 0.14 / p95 0.49 @512: GREEN**. A weak boundary
  alone does not bend a strong edge. The case is kept as a CONTROL — it pins that flat weak
  boundaries are harmless, so a future fix that starts damaging them fails the build.
  (Authoring note: the mark's tightest pair, ΔE 2.7, is not usable — quantize merges it, so
  the band would be missing from the trace entirely and the case would go red for a known,
  unrelated reason. Measured: 4 fills instead of 5, p95 25.7px.)
- **Nor does a ramp version, nor sub-pixel phase.** Same geometry over a linear ramp, swept
  across 10 sub-pixel phases against a no-bands control (`bench/bandCrossProbe.ts`):
  worst flank deviation **none 0.82 / flat bands 0.83 / ramp 0.94** — the control reaches the
  same magnitude. Whatever the extra ingredient in the real mark is, it is not "bands crossing
  a bar", and it is not phase alone.
- **A post-fit contrast-ranked re-seat CANNOT work, and this is structural.** The obvious fix
  — a sibling pass to `reseatJunctions` that projects the junction onto the strong edge's
  fitted primitive, gated on the ΔE split — was built, and it correctly identified the
  junction (`ends=3 de=[2.7,50.5,52.3]`, strong=2, weak=1, continuation confirmed). It then
  moved it **0.000px**. The primitive is fitted from the arm of the ALREADY-PINNED edge: the
  99px flank is a single straight fitted segment ending at the vertex, so its line passes
  through the vertex by construction and projecting onto it is a no-op. By the time
  `planarBeautify` runs, the tilt is baked in and the evidence that would correct it is gone.
  (Two continuation tests were also measured along the way: comparing the two arms' fitted
  LINES fails because a 17px arm's direction is noise; a tight corridor around the primitive
  is circular, since the stretch being corrected is itself displaced. A chord-direction test
  at 15° works — worth keeping if this is re-attempted.) The code was reverted rather than
  shipped dead.

### 14.2 Where the fix lives: BEFORE the fit, in the junction itself

In `assemblePlanar`, which still holds each edge's raw lattice chain (`net.edges[].pts`) —
the evidence the pin destroys. `planarThread.ts` ranks every junction's incident boundaries
by contrast, and where a WEAK one ends on a STRONG one that CONTINUES through, it joins the
two strong arms' raw chains into one window across the junction, fits that window (one line,
or one circle where the boundary curves through), and moves the junction onto it. Every
incident edge — including the band seam, whose endpoint follows — is then fitted pinned to
that one point, so both regions still reference one shared edge and the planar
byte-coincidence invariant is untouched.

The correction is purely NORMAL to the strong boundary, and that is the whole point. The
lattice quantizes the junction ACROSS the edge, which is what tilts it; where the junction
sits ALONG the edge is the weak boundary's business, and an error there is invisible.

**Measured on the driver** (`affinity-designer.svg` @512 flat, `apexProbe.ts` — the rendered
scan is bilinear, see the trap above):

| | before | after | gradients ON (no band junctions) |
|---|---|---|---|
| inner flank, rendered displacement s=6 → s=108 | −0.37 → **+0.61**, swing **0.98** | −0.41 … −0.17, swing **0.24** | −0.37 … −0.27, swing 0.10 |
| inner flank vs the authored line (fitted geometry) | 0.03 → 0.75 ramp | 0.01 → 0.21 | 0.10 → 0.21 |
| arm B→C mean / max | 0.41 / 0.86 | **0.10 / 0.21** | 0.16 / 0.22 |
| tangent break at the panel's two seam junctions | **15.4° / 9.5°** | **0.7° / 0.7°** | — |
| whole mark, render vs source | ΔE mean 1.361, p99 8.69 | ΔE mean **1.332**, p99 **7.50** | — |
| triangle apex A | 1.54px | 1.54px (unchanged — see below) | 0.97px |
| outer plate corners (no band junction) | 0.03–0.06 mean, 0.40 swing | unchanged | — |

The flank stops rotating: it lands at a uniform −0.3px, which is where gradients-ON puts it.
20 of the mark's 34 junctions move, none by more than 0.84px (`threadDiag.ts`).

**Blast radius.** On the flat-authored tier-0 corpus — `checker` (1837 junctions),
`sharp-star`, `gear-teeth`, `bar-caps`, `hairlines`, `cross-bars`, `aa-seam`, `concentric`,
`annulus`, `overlap` — **zero** junctions move: ordinary flat art has no weak boundaries, so
the rank never fires. `band-cross`, the authored weak-boundary control, moves all 16 and gets
BETTER (chamfer 0.14 → 0.12, p95 0.49 → 0.34 @512; 0.19 → 0.13, 0.70 → 0.57 @256). Of the 42
`/labs/ab` outputs, 4 move — `aurora`, `bg-ramp-twin`, `nebula`, `petals`, all FLAT traces of
ramp art, i.e. exactly this family — and rendered against their source they are neutral to
better (aurora ΔE p95 20.90 → 19.99; nebula and bg-ramp-twin unchanged to 3 decimals; petals
mean 0.971 → 0.979). With `planarFit.fitThrough: false` all 42 are byte-identical, so the
pass is fully gated and the refactor it rides on is exact.

### 14.3 Calibration, and the three things that died on the way

`bench/threadDiag.ts` prints what the rank sees per junction — the ΔE census, the arm
lengths, the through-fit residual against one line and one circle, the chord turn, and the
verdict. Every gate below is read off that table, not assumed.

- **ΔE 12 / 25 (weak / strong).** The spectrum is bimodal on every case that fires: the
  widest gap is 10.2 → 47.0 on the Affinity mark, 8.3 → 42.0 on `band-cross`, 15.0 → 60.2 on
  `bg-ramp-twin`. The gates sit inside a gap 30–45 wide. A junction with anything in between
  is not classified and is left alone.
- **The residual test ALONE threads a real corner — measured, and it is why the chord-turn
  gate exists.** A 40° corner of the navy plate fits a CIRCLE to 1.11px over the ±12px window
  (a 40° bend over 24px *is* an arc of radius ~35), so it passes any residual gate loose
  enough to accept the plate's genuine radius-50 corners (0.75–0.84) — and would be rounded
  off. The chord TURN separates them cleanly where the residual cannot: continuations and
  radius-50 corners read 0–13.2°, real corners 39.8–105.3°. The gate is 20°, 1.5× from both
  sides; anything in [14°, 39°] is identical on this corpus. The residual gate is KEPT at
  1.2px but is not load-bearing: across tier 0 it never fires once the turn gate is in. It
  guards the shape the turn cannot see — two arms that each bend but net ~0°.
- **The §14.2-as-written CHAIN FIT was built and rejected on measurement.** Threading the
  strong edges into one chain, fitting THAT, and splitting the fitted curve at each junction
  (exact de Casteljau, both regions still on one shared edge) does fix the flank — and it
  fixes MORE: apex 1.54 → 1.23 and the P0→A arm's stray 0.76 → 0.12, because a longer chain
  gives the fit room to absorb a pin error locally instead of tilting a 150px run. But
  re-fitting the chain re-decomposes geometry that had nothing wrong with it: the inner
  panel's dead-flat 78px bottom edge (y = 308.00 at every sample, a constant −0.47px offset)
  came out BOWED by 0.7px (y → 308.7 mid-span, swing 0.57), and the A→P1 arm grew a 0.77px
  excursion where it had 0.29. Trading a 1px tilt for a 0.7px sag is not an improvement —
  §10.4 and §13 are both in this file because sub-tolerance geometry the gates do not see is
  still a defect. Junction placement alone gets the reported defect and touches nothing else.
  - A sub-experiment that ALSO died: the sag was first blamed on the chain becoming a CLOSED
    loop and so reaching a different fitter (`fitCorneredLoop`, ≥2 loop corners). Cutting the
    loop open at its weakest junction and fitting it as an open chain reproduced the sag
    node-for-node. The cause is the re-fit itself, not which fitter runs.
- **What the chain experiment DID establish, and is now a named follow-up:** the apex error
  (1.54px, target ~1.0) is NOT the pin. It is the corner snap's arm evidence being CUT by the
  band junction — `snapCornerToArms` can only sample up to the neighbouring junction, so a
  seam landing 20px from an apex halves the arm the apex is reconstructed from (§10.6's
  short-arm regime). That is a corner-recovery mechanism, and fixing it there would keep the
  apex win without the sag.

**Known residual, measured and named.** Correcting a junction whose edge's OTHER end is a
real corner — also a junction, and still pinned to its integer lattice corner — converts a
constant offset into a tilt: the mark's 133px top edge went from a uniform 1.06px offset to
mean 0.69 with 0.71px of swing. Across the mark's 29 strong edges the mean error improves
(−0.43px total) and the swing is a wash (9 better, 10 worse, 10 unchanged, +1.57px total),
while the whole-mark render ΔE improves. The fix is the same one the follow-up above needs: a
junction that IS a real corner deserves the same sub-pixel placement, from its arm
intersection rather than from a through fit. Until then this is the honest cost of the trade.

**Gated by** `test/planar-thread.test.ts` (the mechanism at its smallest: a sub-pixel diagonal
cut by a weak seam — the junction lands on the true edge, a 65° corner under the same seam
does not move, equal contrast moves nothing, and no palette is byte-identical) and by
`band-cross`, which stays a CONTROL: it pins that flat weak boundaries are harmless, and it
must stay green.

## 15. Cross-resolution consistency — the lattice floor, measured (§0 #8, Phase 0: 2026-08-04)

**Symptom (user-reported, /labs/gallery, five marks at once).** Every visible defect the
user named — chupa-chups' ® disintegrating, cnn's uneven gap, coca-cola's bump on a smooth
curve, ahrefs' arch flattening to a trapezoid, bluetooth's rune — shrinks 3–4× when the
SAME artwork is rasterized at 1536 instead of 512, with nodes rising only 8–20%. Not one
of them is a fit-logic bug: output quality is a function of raster resolution rather than
of the artwork. That is §0 #8, and this section is its Phase 0 — the instrument and the
numbers, landed BEFORE any fix (the §12 discipline).

### 15.1 The hole: no gate compares two resolutions

Every gate scores ONE resolution independently — truth-gate @512, the LOWRES lane @256 —
each against tolerances calibrated at THAT raster, in that raster's pixels. Both honest,
and structurally blind to the question "is this the same shape at two sizes?": a tracer
whose geometry is chosen by the lattice passes all of them, at every size, forever.

`bench/scaleScore.ts` (the arithmetic) + `scaleDiag.ts` (the CLI) close it. Each
case is traced at 256/512/1024; every lane's doc is affine-scaled into the FINEST lane's
space (exact on Bézier control points — nothing resampled or re-fitted) and scored there
against the authored SVG, with the reference raster driving the §9.6 visibility filter.
The only thing that differs between lanes is the resolution the tracer saw.

  drift = chamfer(coarsest) / chamfer(finest), both in reference px.
  1.00 = the trace is a function of the ARTWORK.  4.00 = of the LATTICE (over this span).

Traps the instrument is built against, all three of which produced confident wrong
conclusions the day the witnesses were measured: rasterizeDoc silently CROPS an enlarged
doc (geometry-only end to end, nothing renders); meanΔE PREFERS a structurally broken
trace (headline numbers are structural); a mean hides a destroyed small glyph (p95 +
worst-cell always reported).

### 15.2 The numbers: the corpus sits AT the pure-lattice line

Tier 0 @256/512/1024 (16 scorable): median drift **4.69×** over a 4× lattice. Every
curved case lands in 3.7–7.2 (overlap 6.96, cross-bars 7.40, bar-caps 7.16, aa-seam 4.98,
sharp-star 4.69, nebula 4.40, concentric 4.28, gradient-flat 4.02, petals 3.98,
band-cross 3.69, bloom 2.67). The witnesses, same sweep: cnn **5.10×**, chupa-chups
**5.30×**, coca-cola **6.11×** (chamfer 1.41 → 0.23 ref-px). bluetooth (`<use>`) and
ahrefs (clipped) have no readable answer sheet — the self-consistency lane (coarsest
geometry vs finest geometry directly, no answer sheet needed) reads 1.95/19.6 and
1.42/3.5 px (μ/p95; ideal 0).

Two structural findings ride along: corner recovery on the witnesses CLIMBS with
resolution (75% @256 → 87.8% @512 → 94.7% @1024 — the product traces at 2048, the lab
judges at 512, §0's lab-bias note), and `checker` reads 0.003px error at every size —
axis-aligned art is EXACTLY representable on the lattice, which is why the whole family
stayed invisible on fixtures and shows on curved brand art.

### 15.3 Attribution: the error is in the samples, not the fit

Drift alone confirms the consequence, not the cause — and two causes predict the same
drift: samples quantized to the crack lattice, or absolute-px fit tolerances meaning
different things at different sizes. `scaleDiag --lattice` separates them: score the RAW
crack chains (`net.edges[].pts`, exactly what the fitter is handed — via an inert
`onPlanarLabels` tap in index.ts, A/B verified 0/33 files changed) against the authored
SVG in the same reference space.

Measured, in each lane's OWN pixels:

```
median lattice error:  @256 0.223px   @512 0.224px   @1024 0.226px
```

A CONSTANT — the quantization floor of integer-lattice sampling (the theoretical mean
|error| of a uniform ±0.5px quantizer along both axes lands exactly in this range). And
"fit adds" ≤ 1.0× on most cases (concentric 0.40×, annulus 0.35× — the circle snap
AVERAGES lattice noise away; sharp-star 0.67×, petals 0.89×, gear-teeth 0.85×). The fit
is already extracting more accuracy than its input carries. **No tolerance change can
recover what the samples never had** — the Phase-0 audit's scale-relative-ε workstream is
therefore SECOND-order for #8 (it still matters for feature-size-dependent melting, §10).

The sub-pixel information exists and the engine ignores it: the CRISP engine (subpixel.ts)
builds a continuous coverage field and places marching-squares vertices at true iso-0.5
crossings — but a coverage field is per-region, and two neighbouring regions must agree on
ONE shared boundary. Making edges sub-pixel while keeping them SHARED is the open design
problem; the icon-sheet measurement (same pixels, 3× finer lattice: ink-area drift
0.75pp → 0.13pp, SSIM 0.864 → 0.946) bounds the available win from below.

### 15.4 The gate

`test/scale-invariance.test.ts` — 7 cases (curved/diagonal boundary only; `checker`-style
axis-aligned art reports INAPPLICABLE below a 0.05px signal floor, per the
evaluateTruthGates "n/a is not a pass" discipline), @256 vs @1024, `SCALE_DRIFT_MAX 2.0`.
The limit is derived, not fitted: there is NO healthy population to calibrate on (the
corpus sits at the pure-lattice line), so 2.0 encodes "boundary error must improve less
than proportionally to the raster — the trace must be at least half a function of the
artwork". It sits below today's whole population and above `annulus`' 1.69, so it is
demonstrably reachable. Six cases land in `KNOWN_DEFECTS` (the truth-gate boolean
contract: listed must fail, unlisted must pass, the list only shrinks); `annulus` passes
on merit and doubles as the control a fix must not cost. Contract verified in both
directions before landing.

### 15.5 What Phase 0 rules out / defers

- **An ML super-resolution upscaler in front of the tracer** — rejected in the mission
  brief: it hallucinates edges the tracer then faithfully traces, and plain bilinear 3×
  already recovers most of the measured win. If SR is ever added it belongs in Cleanup,
  opt-in.
- **Fixing via wider tolerances** — the drift is in the samples; tolerances only decide
  how faithfully the fit reproduces the quantized input.
- **The /labs/gallery raster cap** (512 vs the app's 2048, hardcoded gradients:false) —
  real lab bias, understates the tracer, but fixing the lab is not a tracer fix; noted,
  not a workstream.

Residue, named: `aa-seam`'s @1024 error stalls at 0.228 (the §0 #3 sliver residue, so its
drift ratio UNDERSTATES the lattice share); `hairlines` drift 24.9× is the thin-feature
family compounding on top of #8, not pure lattice; aurora (ramp art traced flat) shows
self 15.8/113.5px — band boundaries are unstable across resolution, expected for
posterization and out of #8's scope.

### 15.6 The absolute-px constant audit (Phase 0.2)

`docs/absolute-px-audit.md` — 122 constants classified ART (must scale with raster) /
SENSOR (must NOT — the AA ramp is ~1px at every size) / CAP / UNCLEAR, each from its
actual comparand with quoted evidence; 25 initial classifications were refuted by an
adversarial verification pass and corrected. Highlights that are FINDINGS, not just
classification: `THROUGH_SPAN` 12px (planarThread) reads the same authored junction's
chord turn as 21.4° @256 but 7.1° @2048 and FLIPS the line-vs-circle winner — §14's
threading silently degrades off-512; `CHORD_MAX_LEN` 80px (planarReseat) is measured DEAD
on its own §10.4 driver above ~1024 (the authored chord is 130.7px @2048 > 80); the
`minRegionArea` px²-floor family compares res²-growing areas against a fixed 50 (measured
0/80/176/922 across 128→512 for one colour — the §12.5 knife edge, now with numbers). The
tripwire list (SENSOR constants and what breaks if scaled) is the do-not-touch map for
every fix in this family. Per the audit's own honesty note, the segment-lane rows are
single-auditor evidence, and the witness ranking is mechanism inference, not measurement —
each candidate still needs its own gated case before any change.

### 15.7 The fix: sub-pixel edge displacement + the three guards it needed (2026-08-05)

**The pass** (`planarSubpixel.ts`, `PlanarFitOptions.subpixelEdges`, default ON; OFF or an
imageless `tracePlanar` call is byte-identical — every label-only caller is unchanged by
construction). Before fitting, each edge chain's interior points move from the integer
crack lattice to the iso-0.5 crossing of the LOCAL two-colour coverage profile, read from
the source raster along the chain normal: two far anchors at ±1.75px (validated against
the LABEL MAP — one guard covers junctions, thin features and the border), the local
contrast axis farL−farR (no palette needed), linear interpolation of the projected
profile, and skip-don't-guess guards (contrast ≥ 12 RGB, blend-segment residual ≤ 16,
monotone profile, |δ| ≤ 0.75). Sharedness is free — the chain is stored once and both
regions reference it (the §14 threadJunctions move, applied to whole chains). Corner
detection, the area guard and the staircase fallback all stay on the LATTICE chain
(index-preserving displacement makes that a one-line distinction).

**The three guards, each measured in, none designed in advance:**
1. **Corner self-guard** (in-pass): the AA iso-line ROUNDS every apex, and fitting that
   rounding melts corners — gear-teeth's 67.3° roots fell 28→6 recovered (recall 51/60 →
   36/60) while its 80° tips kept their margin. Windowed detection on the lattice cannot
   see small corners (§10.6's dilution), but on the DISPLACED chain staircase noise is
   gone, so local turn IS corner evidence at any scale: turn > 35° over ±4 steps reverts
   ±5 steps to the lattice.
2. **Tangent pin** (`pinCornerTangents`, per-displaced-edge): the arc fits' end tangents
   are free within ε and rotate toward the bisector on smooth displaced evidence — a 91°
   authored corner read 77° from the lattice fit and 51° displaced, crossing the 60°
   sharp bar (chupa-chups, six letterform corners at once). Apex HANDLES now rotate onto
   the fitted arm-line directions (the same evidence the apex position already trusts,
   via `snapCornerToArmsFull`), capped at 30°. In `fitCorneredOpen` the pin is doubly
   load-bearing: the weak-turn prune reads those tangents to decide if a corner is real.
   Side effect: gear-teeth 51/60 → **52/60**, one better than the pre-§15 baseline.
3. **Anchor flatness** (in-pass): an anchor inside a ~3.5px bar carries the right label
   but never pure colour (the opposite wall's AA reaches it), biasing both walls INWARD —
   bar-caps @256 narrowed three bars past the area guard into the staircase fallback
   (82/36/72 nodes, parsimony 5.99×), and coca-cola's thin script corners shifted ~1.8px.
   |I(±FAR) − I(±(FAR+1))| ≤ 10 RGB or skip. Plus: an area-guard trip on a displaced
   chain now refits from the LATTICE chain first (the pre-§15 path) before any staircase.

**After (all gates green, suite 344/0):** tier-0 fine-end chamfer collapses — bar-caps
0.181 → **0.089**, gear-teeth 0.177 → **0.080**, sharp-star 0.125 → **0.068**, concentric
0.081 → **0.039** ref-px @1024 — and two scale-gate cases pass outright: **concentric**
(drift 4.28× → reg. 1.19×) and **sharp-star** (4.69× → reg. 1.76×), both deleted from
KNOWN_DEFECTS by the CI contract. Witnesses: ahrefs self-consistency 1.42 → **1.24**
(p95 3.53 → 3.33), bluetooth 1.95 → 1.90, cnn @1024 0.237 → **0.212**; corner recovery
@256 **75.0 → 76.4%**, @1024 equal, @512 **87.8 → 85.4%** (−2 corners — see residue).
gear 52/60, bar-caps 43/43, cross-bars/checker/hairlines all green at both lanes.

**Residue, named:** (a) two witness corners @512 (chupa-chups 54/55's one, plus one
more across the marks) still soften or shift ≤ ~3px — small-corner apex placement on
mixed lattice/displaced arms; (b) chupa-chups @1024 chamfer 0.236 → 0.301 (the guards
revert most displacement on its small-feature-dense ® zone, and what remains trades a
little mean error there); (c) the four remaining scale-gate KNOWN_DEFECTS (overlap,
aa-seam, petals, band-cross) improved at the fine end but their COARSE ends still ride
the lattice — the @256 lane's AA is too wide relative to the guards' sampling geometry
for displacement to survive its own safety checks there. The next lever for those is
resolution-aware guard geometry, which is workstream-2 territory (the audit's ART list),
not more displacement.

### 15.8 The regression the pin caused, and the bound that fixes it (2026-08-05, issue #11)

**Symptom (user-reported, /labs/ab ◆ gallery lane, `logo-instagram` @512).** The `a` of the
Instagram wordmark loses the thin white gap at the top of its counter: the frozen
`before-subpixel` stamp keeps it, the working tree closes it, and the gradient trace grows a
notch at the same place. Attribution was clean by construction — `before-subpixel` differs
from the working tree only by the §15 pass.

**Phase 0, the instrument.** `bench/counterDiag.ts` — per-point displacement dump for a
chosen ROI (reading `planarSubpixel`'s own observational hook, so there is no second copy of
the estimator), the tangent-pin candidates that fired there, and the INTERIOR white run per
raster row measured three ways in the same units: source raster, trace with the pass off,
trace with the pass on. `bench/pinDiag.ts` histograms the pin across a corpus.

**The measured cause — and it is NOT the ranked hypothesis.** The issue ranked the anchor
sampling geometry inside a converging wedge first (suspect 1). The dump refutes it: in the
ROI **229 of 306 point-outcomes are `corner-revert`** — the pass's own corner self-guard has
already put that whole neighbourhood back on the lattice, and the surviving displacements are
≤ 0.5px. The chain the fitter sees there is, to within half a pixel, the pre-§15 chain.

What changed is the FIT, through guard 2. At the wedge tip (a 2px-deep V, the quantized tip
of the counter's white sliver) the corner's outgoing arm is the bowl's crown, which turns 45°
→ 0° within ~4px — i.e. INSIDE the [SNAP_GAP..SNAP_SPAN] = [3..16]px window
`snapCornerToArmsFull` fits its "arm line" over. The line is therefore a CHORD of a turning
boundary, not the boundary's tangent at the apex, and the pin rotated the handle onto it:

```
apex (323,121) out   rot 29.3°   handle 26.0px   → control point moves 13.1px
   (the same neighbourhood's other five pins: ≤ 0.93px)
```

29.3° sits just under `PIN_ROTATE_MAX_DEG` 30, so the shipped cap allowed it. The fitted
crown then left its own samples by ~2px, the bowl's arch thinned to a smear, and the counter's
white tip merged with the page. Confirmed by isolation: with the pin disabled and the
displacement kept, the crown is restored exactly (`counterDiag --ascii`).

**Why an angle cap is the wrong quantity.** Rotating a handle moves the curve in proportion
to the handle's LENGTH. The same 29° is a 1px nudge on a 2px handle and a 13px swing on a
26px one. Measured over tier 0 + the gallery witnesses (703 applied pins, `pinDiag`), the
handle-tip movement is where the population separates and the angle is not:

```
applied pins by handle-tip shift   <0.25  <0.5   <1   <1.5   <2    <3    <5   ≥5
  tier 0 (162)                       118    27    14     2     1     0     0    0
  gallery witnesses (541)            271   139    90    31     4     4     1    1  ← 13.1px
```

**The fix (one clause).** The pin exists to correct a TANGENT, so bound its side effect by
the fit's own tolerance: moving one cubic control point by `d` moves the curve by at most
max{3t(1−t)²} = 4/9 of `d`, and a correction that moves the curve further than ε is not a
tangent correction — it is a re-fit onto evidence the fit itself rejected. `pinHandle` now
also requires `(4/9)·2·|h|·sin(rot/2) ≤ epsilon`. Derived, not calibrated: the whole tier-0
corpus stays under 1.9px of handle-tip movement, so the bound is inert on the population it
was not aimed at, and the witness's 13.1px is 5.8× outside it.

**The gate (red before the fix).** `test/planar-pin.test.ts` — the witness's anatomy built
from two analytic strokes and quantized onto the crack lattice (curved crown, the 2px pinch
step, shoulder, straight stem), handed straight to `fitCorneredLoop`. It asserts the fitted
curve still explains the crown samples it was fitted to: **2.77px before, 1.24px after**
(limit 1.6 = ε + the staircase's own ±0.5). Two companions keep it honest: the same fixture
UNPINNED is inside the bar (so the pin is what moves it), and a lens whose tips are sharp
corners between gently curved arms keeps all four of its pins applied — guard 2's own win
(chupa-chups' letterform corners) must not be switched off by the bound.

**The corpus case.** `wedge-counter` (`genEdgeCases.ts`, A/B lane, deliberately UNGATED —
the `scale-blind` arrangement): a rack of three bowl+stem units at the (radius, cut depth,
meeting angle) cells a pipeline sweep measured losing, plus a steep-meeting control. @512
its boundary p95 goes **1.19 → 0.45** and chamfer **0.24 → 0.16** across the fix, and its
three pathological pins (5.5 / 5.2 / 3.6px of handle-tip movement) are refused while the
control's stay applied. It is ungated for two honest reasons: its worst sag is ~2px over a
short arc, which a whole-case p95 dilutes to 1.19 — inside tier 0's 2.5 — and gating it
would ALSO pin §15.7's coarse-end residue at a knife edge (@256 the displacement pass costs
this art 2 of 20 corners, exactly the 80% floor, before AND after this fix).

**After.** Suite 347/0 (+3 new), truth gate 55/55, scale gate 7/7 with its four
KNOWN_DEFECTS unchanged. Corner watchlist byte-stable: gear-teeth **52/60**, bar-caps
**43/43**, sharp-star **11/11**, cross-bars **10/10**, checker **3556/3588 (99.1%)**.
Witnesses unchanged where §15.7 measured them (corner recovery @256 76.4% / @512 85.4% /
@1024 95.8%, cnn @1024 0.212, ahrefs self 1.24, bluetooth 1.90) and better where the bound
bites: coca-cola @512 chamfer 0.347 → **0.335**, p95 0.962 → **0.905**; nike 0.239 →
**0.235**. A/B vs `before-counter`: **7 of 33 cases moved** — one fixture (`nebula`, the
gradient photo, Δmean 0.026) and six gallery marks, `logo-instagram` flat among them.

**The gradient half of the report is a DIFFERENT defect — measured, not assumed.** The issue
also names a notch at the counter tip in the gradients-ON trace. Attribution first: a
worktree at the pre-§15 commit (88ef5a2) confirms the issue's premise — `subpixelEdges:false`
reproduces that commit BYTE-IDENTICALLY on this mark, in both lanes. But in the gradient lane
the crown is already broken there: pre-§15, HEAD and the fixed tree render that neighbourhood
the same way (Δmean 1.70 in the 34×22px ROI between pre-§15 and HEAD, and **0.000 between
HEAD and the fix** — the pins there are ≤ 0.41px of handle-tip movement, far under any
bound). So the gradient notch is not this regression: it is the gradient segmentation
splitting the wedge, present before §15, and it stays open. Flat art is the product target
and the flat lane is what this fixes.

**Residue, named:** the pin is still gated by an ANGLE as well (30°), which remains a
proxy — a short handle can rotate far on evidence that does not support it and stay inside
both bounds. Nothing in the corpus measures that today. And the arm window itself is still
fixed at [3..16]px: the honest fix for a turning arm would be to shorten the window until its
own samples are collinear (`bow` is already computed and carried on `ArmFit` for exactly
that), which is worth doing when a case demands it — the `bow` distribution measured here is
NOT separable (straight arms read 0.5–0.75px on a lattice staircase, the pathological arm
1.01px), so it is not a gate on its own.

## 16. The tier-2 @512 region lane, and how §0 #14 was already fixed (2026-08-06, issue #12)

§0 #14 was a 522px region of `fluent-beverage-box-flat` whose doc item survived with the
right fill while its GEOMETRY pinched to a ~77px² sliver, so the region rendered white.
§12.4 found it while verifying the low-res family, bisected it to §10.4 (green at e549b29,
red at fc7b7e9), and left it a row instead of a drive-by fix. The issue's own plan put the
gate first — and following that order is what turned up the surprise.

### 16.1 The instrument first, and what it measured

`bench/lowresDiag.ts` gains two things, both extensions of what was already there:

- the doc-level autopsy runs for **every** authored colour, not only the ones
  `scoreRegions` already calls missing, and reports **ink** — source px vs rendered px of
  that colour. #14 is an ink collapse; a missing-only autopsy cannot see one coming, and
  (as it turned out) cannot see one go either.
- `--fit k=v,k2=v2` overrides `PlanarFitOptions` for the final trace, so a mechanism can be
  switched off at runtime instead of in a worktree.

The first run at HEAD did not reproduce the defect:

```
#990838  src 634px  render 640px  ink 100.9%   ← the row says 88px rendered
```

Healthy at 256 / 384 / 512 / 640 / 768 / 1024 — not a resolution accident. A forward bisect
(worktree + the same probe) dated the repair exactly:

```
fdf6f48 (§13 rim-cap)     ink 13.9%   88px    anchor-polygon 76.8px²
c5eba6a (§14 contrast)    ink 13.9%   88px
88ef5a2 (§15's parent)    ink 13.9%   88px
7a740e9 (§15 sub-pixel)   ink 100.9%  640px   anchor-polygon 513.6px²   ← fixed here
```

**§15 closed #14 as a side effect, and nobody knew.** Not one number in §15.7 mentions it,
because nothing in CI was measuring tier 2 at 512.

### 16.2 The mechanism, attributed rather than assumed

The issue asked which §10.4 sub-mechanism pinches the blob. A 2×2 flag matrix at HEAD @512
answers it without a worktree — `subpixelEdges:false` restores the pre-§15 lattice chains:

| planarFit | regions | `#990838` ink |
|---|---|---|
| (default) | 7/7 | 100.9% |
| `subpixelEdges:false` | **6/7** — painted `#ffffff`, ΔE 88.6 | **13.9%** |
| `subpixelEdges:false, junctionReseat:false` | 7/7 | 101.7% |
| `junctionReseat:false` | 7/7 | 101.1% |

(Ink here is the autopsy's EXACT-colour count, which is what `lowresDiag` prints; the gate
counts both sides at ΔE ≤ 4 and reads the same collapse as 13.5% of 651px. Same measurement,
two fringe conventions — quoted as printed rather than silently reconciled.)

So the pincher is §10.4's junction **re-seat**, and §15 removed its trigger rather than the
fault. A log inside `reseatJunctions` shows what differs. The blob is a two-edge loop between
v0 (272,48) and v1 (268,79):

- **lattice chains:** BOTH ends re-seat against circle×circle pairs (v0 +1.74px, v1 +2.81px),
  and the terminal re-emit leaves the closed subpath self-crossing — its six anchors run down
  the left arc and then back up further LEFT again (x 256–259), with the right arc out to
  x≈287 simply gone. Shoelace 76.8px². RENDERED, that is not two lobes but a **~4px-wide
  crescent hugging the blob's left rim** — the return curve runs back along the outbound one,
  so the enclosed area is the gap between them and the other 86% of the region paints white:

  ```
    source (#990838)                     traced, lattice chains
      .......+###+.........                ....++#++............
      ...+#############+...                ..+##+...............
      +##################..                #####................
      #####################                +###.................
      ##################### ×32 rows       +###.................  ×32 rows
      #####################                #####................
      +##################..                ..+##+...............
      ...+#############+...                 ....++................
  ```
- **displaced chains (shipped):** only v1 re-seats, and the blob is a clean five-anchor loop
  spanning x 259–287, 513.6px².

`chords` is empty in both runs, so §10.4's occluder-chord straightening — the other half of
the "reseat/chord territory" the row named — is **exonerated**.

### 16.3 The gate that was actually missing

§12.4 wrote the diagnosis plainly: *"Tier 2 being ungated in CI is how a 2-region regression
survived five commits unnoticed."* The repair arriving unnoticed is the same hole. So the
deliverable here is the lane, not a fix.

**`truth regions @512:`** — `TIER2_REGION_CORPUS` in `truthCorpus.ts`, the SAME seven tier-2
cases the @256 lane runs (three region-fragile drivers + four healthy controls, selected in
§12.1 by sweeping all 106 twins for region loss — the same question, so the selection carries
over rather than being re-argued). Two gates, both tolerance-free:

- **region recovery** — zero tolerance, as everywhere else;
- **ink kept** (new) — `worstInk` from `scoreRegions`: rendered px / source px per region,
  both counted at ΔE ≤ 4. Recovery asks its question with a MEDIAN at the region's own
  pixels, so it flips only once more than half the region is gone; #14 tripped it only
  because the collapse was near-total. A region pinched to 45% keeps its median AND its
  boundary numbers, because the boundary that survives is traced accurately. Ink degrades
  continuously.

`INK_MIN` = 0.5, measured (`calibrateLowres.ts`, worst region per case over the healthy
population):

| population | min | p05 | p50 |
|---|---|---|---|
| tier 2 @512 (106 twins) | 89.8% (ginger-root) | 93.7% | 99.7% |
| tier 2 @256 (106 twins) | 81.7% (donkey) | 86.5% | 99.1% |
| tier 0 + controls @512 | 93.4% (flute) | 95.9% | 99.4% |
| tier 0 + controls @256 | 86.1% (flute) | 92.5% | 98.9% |

The defect measures **13.5%**. The floor sits 1.6× below the healthiest-worst case and 3.7×
above the failure — the paint gate's recipe (§10.3), and being a RATIO it is the first limit
in this corpus that is resolution-free, so all three lanes share it.

**Why this lane gates no boundary numbers.** `TIER_TOL[2]` is a calibrated catastrophe gate
that deliberately leaves ~10% of the twins red, and beverage-box's own p95 sits in that tail
(1.28 vs 1.20). Gating boundary here would need either a `KNOWN_DEFECTS` entry — which would
make the lane BLIND to #14's return, since a listed case only has to fail *something* — or a
second, looser p95 at the same resolution as `TIER_TOL[2]`, which is precisely the
tolerance-widening this corpus exists to prevent.

**Red before green.** The gate files are byte-identical between 88ef5a2 and HEAD, so the new
lane was copied verbatim into a worktree at 88ef5a2 and run against the tracer that HAD the
defect:

```
✖ truth regions @512: fluent-beverage-box-flat
    ✗ regions recovered: 1 vs all
    ✗ ink kept (worst region): 0.14 vs ≥ 50%
  dropped: #990838 (522px) painted #ffffff, ΔE 88.6
  worst ink: #990838 13.5% (88 rendered px of 651)
```

The other six cases pass there too, so the lane is discriminating, not uniformly angry. At
HEAD: 7/7 and **98.3%** (640 of 651).

### 16.4 After (the numbers), and the residue

Zero files under `src/lib/**` changed — the tracer is byte-identical, so the A/B corpus
cannot have moved and no snapshot needed judging. What changed is `bench`, the gate,
and one labs gate-row renderer.

- Suite **347 → 354 pass / 2 skip** (+7, the new lane); truth gate 55 → 62 tests.
- The ink gate is evaluated in ALL THREE lanes (it is part of `evaluateTruthGates`), and no
  pre-existing case fails it — 55 cases gained a gate for free.
- Corner watchlist byte-stable, as it must be: gear-teeth **52/60**, bar-caps **43/43**,
  sharp-star **11/11**, cross-bars **10/10**, checker **3556/3588 (99.1%)**.
- `KNOWN_DEFECTS_TIER2_512` landed **empty**, and it is the one case where an empty defect
  list is not a claim of virtue — §16.1 explains why it was already green.

**Residue, named.** §10.4's re-seat still mis-reads this geometry; §15 masks it by moving the
chains off the lattice, and that mask is *not* categorical — `planarSubpixel` declines points
one at a time (label guard, contrast, flatness, corner revert), so a neighbourhood it declines
is a neighbourhood where the pinch is still reachable. There is no shipped configuration that
reproduces it today (the one production `tracePlanar` call always passes the image, so
`subpixelEdges` is always live), which is why this is a residue and not a row: per §0's rules
a defect needs a case that reproduces it. The repro, for whoever meets it again:

```
node --experimental-strip-types bench/lowresDiag.ts fluent-beverage-box-flat \
  --res 512 --fit subpixelEdges=false
```

## 17. The junction that IS a corner (§0 #15, 2026-08-06, issue #13)

§14 places a junction on a fit taken THROUGH it — which is only defined where the strong
boundary CONTINUES. Where it CORNERS, §14's chord-turn gate refuses (correctly: one line or
circle across the bend rounds the corner off, and §14.3 measured a 40° corner passing the
residual test), and the junction then kept its INTEGER lattice corner. That is the residue
§14.3 named and left open, and it is what this section closes — half of it.

### 17.1 Phase 0: the census, and the thing it found before any code changed

`threadDiag.ts` gained a CORNER lane: for every junction the rank rejects with a `corner`
verdict it now prints each strong arm's own line residual (`bow`) and which rule placed the
junction. A throwaway census scored the same population against the AUTHORED outline —
101 corner-verdict junctions across the 128 GT-scorable marks of the private corpus, each
placement measured as its distance off the authored boundary, which is the right score
because it is blind to the ALONG-edge freedom (that position is the weak boundary's
business, §14.2).

**The finding that re-scoped the issue.** The issue's named witness is `affinity-designer.svg`,
whose five corner-verdict junctions the issue treats as corners. They are not. Measured
against the authored path data, every one of them sits **1.8–2.9px from the nearest authored
corner** — they are junctions ON a straight edge with a real corner just inside the 12px arm
window, which is why their arm bows split 1.20/0.77, 0.77/1.58, 1.21/0.77, 1.33/0.77 and
0.66/1.40: one arm is the flat top edge, the other is a chord across a bend. §0 #15 is
therefore TWO mechanisms, not one:

- **(a) the junction IS the corner** — three regions meeting at an authored corner. This is
  what the issue prescribes a fix for, and what §17 builds.
- **(b) a corner NEAR a junction** — the seam truncates the arm `snapCornerToArms`
  reconstructs the apex from (§10.6's short-arm regime). §14.3 already named this as a
  separate follow-up. It stays open, and it is the mechanism the row's Affinity numbers
  measure.

The Affinity mark is a witness for (b), not (a), so **it does not move under this fix** — it
is byte-identical, its five junctions all refused by the arm gate. Saying so is the point of
having measured it.

**A second measurement, and it killed the obvious gate.** The natural way to ask "is this arm
a tangent?" is its own line residual. Scoring all 202 arms against whether the ART runs
straight over that same window (authored sagitta ≤ 0.15px):

```
bow ≤ 0.79    51 authored-STRAIGHT   100 authored-bent
bow > 0.79     0 authored-STRAIGHT    51 authored-bent
```

So `bow` is **not separable** — exactly what §15.8's residue predicted for a lattice
staircase, re-measured here rather than assumed, and not separable in this population either.
It is bounded on ONE side only: no straight arm in the corpus reaches 0.8. `ARM_BOW = 0.8` is
therefore only ever used to DROP an arm, never to certify one.

Two more candidates died in the same census, so they are not re-attempted:

- **A gap before the arm window** (skip the first `g` px, the §10.6 `armGap` idea) is worse
  at every value: off-outline mean 0.581 (g=0) → 0.746 (g=2) → 0.831 (g=3) → 0.937 (g=4).
  The points nearest the junction carry the most information about where the junction is.
- **Fitting the arms on the §15 DISPLACED chains** instead of the lattice is a wash (mean
  0.559 vs 0.581), because `planarSubpixel`'s own guards revert the first ~12px next to a
  junction anyway — its far anchors land in the third region there and fail the label check.
  The displaced bow equals the lattice bow to two decimals on the Affinity junctions.

### 17.2 The fixture, and the gate that was red first

`seam-corner` (`genEdgeCases.ts`, A/B lane, **ungated** — the `scale-blind` / `wedge-counter`
arrangement): eight sideways WEDGES, six with their apex sitting ON a shallow band seam. The
seam's direction lies inside the wedge, so past the apex it runs into the navy and is hidden:
it TERMINATES on the corner, and three regions meet at one authored corner with ΔE ≈ 42–52 /
42–52 / 7.7 — §14's rank exactly, on the branch it refuses. The same seam re-emerges through
the wedge's base, where §14 does thread it, so every flank is a long strong edge with one
corner-pinned end and one threaded end: the tilt anatomy, per unit. Two CONTROL wedges have
the same shape and the same seam crossings but their apex on no seam, so it is an interior
vertex of one chain that §10.6's snap already resolves.

An UP-pointing triangle does not work, and the reason is worth keeping: a shallow seam
through its apex does not enter the downward wedge, so it passes THROUGH — the vertex is
degree 4, and on the lattice it splits into two degree-3 junctions ~2px apart whose arms are
2px long (measured while authoring: `arm 2px < 6`, no verdict at all).

It is ungated because a lattice pin is at most 0.71px by construction and a whole-case p95
dilutes that far inside tier 0's 2.5 — **no case-level tolerance can be RED on this
mechanism**. The red gate is `test/planar-thread.test.ts`, which measures the junction
against the authored corner it is supposed to be. Its fixture samples the label at pixel
CENTRES, so the staircase is an unbiased quantization and the authored apex is exact in
lattice coordinates rather than a blessed number:

| | before | after |
|---|---|---|
| seam junction, off the authored apex (48, 48.380) | (48.000, 49.000) — **0.620px** | (48.017, 48.522) — **0.143px** |
| worst arm node vs its authored line | **0.581px** | **0.127px** |

Three companions keep it honest: the corner must not be ROUNDED by being placed (the reason
§14 refused it — the fitted arms' opening must survive), a CONTINUATION under the same seam
must still take §14's through fit, and `cornerJunctions: false` must be byte-identical to
the no-palette trace.

### 17.3 The fix, and the half of it that was measured and rejected

`planarThread.ts`, in the same rank, on the other side of the same turn gate: fit each strong
arm's own line over the window the turn gate already used (junction-first, `THROUGH_SPAN`
12px, no gap), and place the junction at their INTERSECTION. Both arms must clear `ARM_BOW`
or the junction keeps its lattice corner — a bowed arm's "line" is a chord of something
turning, and intersecting against a chord throws the apex px ALONG the other arm (measured,
with the veto removed: moves reach 10.4px). §14's `MAX_MOVE` 2.0 is shared unchanged.

**REJECTED, so it is not rebuilt: the one-arm NORMAL correction.** With only one usable arm
the junction can still be corrected in that arm's normal direction — §14's own rule, since
the along-edge position is the weak boundary's business. It is geometrically right, it is the
only branch that fires on the Affinity witness, and it does improve the junction itself
(0.50px → 0.27px off the authored outline, all five). It was built, measured, and dropped:
the correction has a component ACROSS the OTHER arm, whose chain is still on the lattice, so
it tilts that one instead.

| | apex only | apex + normal |
|---|---|---|
| chamfer better / worse, over the 110 GT-scorable marks | **6 / 3** | 8 / 6 |
| `affinity-designer` corners recovered (was 5/7) | **5/7** | **4/7** |
| Affinity authored-straight-run swing, Σ over 22 runs (was 7.39px) | 7.39 (inert) | 7.57 |
| Affinity Σ mean offset (was 3.66px) | 3.66 (inert) | 3.37 |

The mean improves and the swing does not, which is the signature of trading one arm's error
for another's. Fixing it properly means propagating the endpoint correction into the first
few lattice points of the arm that turns — §15 territory, not this one.

**Also measured and NOT taken: a wider move cap for the apex branch.** An acute apex is the
one place a bigger move is legitimate (the raster erodes a narrow tip, so the true corner
sits px past the lattice), and `seam-corner`'s 17° wedge is refused at 2.16px. But the sweep
saturates instantly — every value from 3 to 12px does exactly the same thing, that one
junction and nothing else, for @512 chamfer 0.214 → 0.209 against @256 0.196 → 0.200. A knob
that trades one lane against another for 0.005px does not earn its place.

### 17.4 After (the numbers)

`seam-corner`, the driver, at all three resolutions — corner recovery perfect throughout, so
nothing is being bought by melting a corner:

| | chamfer | p95 | corners | nodes |
|---|---|---|---|---|
| @256 | 0.214 → **0.196** | 0.639 → 0.664 | 37/37 | 110 |
| @512 | 0.242 → **0.214** | 0.661 → **0.642** | 40/40 | 110 → **108** |
| @1024 | 0.295 → **0.262** | 0.646 → **0.608** | 38/38 | 106 → **104** |

Five of the six seam apexes are placed (`◆ APEX`); the sixth is the 17° wedge refused by
`MAX_MOVE` above. Five more corner junctions — the wedge BASE corners, where the 12px window
crosses the base — are refused by the arm gate reading 1.08–1.57 bow on one side.

**Blast radius: 5 of the 68 A/B outputs move**, and the biggest of them is the strongest
evidence in this section. `checker` traced with GRADIENTS ON posterizes its own AA into weak
bands, so every one of its 3588 cell corners becomes a rank-firing corner junction with two
straight arms — and there the fix is measurable at case level:

```
checker, gradients ON:  chamfer 0.222 → 0.107   p95 0.829 → 0.411
                        corners 3556/3588 unchanged, nodes 10466 unchanged, items 1760 unchanged
                        961 of 1024 16px cells better, 0 worse
```

Identical topology, identical node count, boundary error halved — which is what a pure
sub-pixel junction placement is supposed to look like, and the reason to trust the number
rather than the mean-ΔE trap. The other four: `scale-blind` grad ΔE mean 12.450 → **11.635**,
`logo-fedex` grad 0.9238 → **0.9117** (−2 nodes), `logo-coca-cola` grad 4.2316 → **4.2229**
(p99 55.99 → 55.72), and `logo-instagram` FLAT 1.3444 → 1.3458 — a +0.1% local trade confined
to nine 16px cells in one glyph (3 better / 6 worse), p99 unchanged, −2 nodes. It is not the
§15.8 counter: that ROI does not move.

**Two caveats on that evidence, because the numbers above read stronger than the change is**
(both user-raised from /labs/ab — "I don't really see any improvements" — and both measured
rather than conceded):

- **The loudest witness is in a lane the product never chooses.** `suggestGradients(checker)`
  returns **false**: the rampiness probe (§ the gradients auto-default) correctly traces that
  art FLAT, and the flat lane has been byte-perfect — ΔE 0.000 against its own input — since
  §9.8 landed on 2026-07-20. So `checker` gradients-ON is a lab lane the A/B stamps freeze on
  purpose (so a change cannot hide in the setting you were not looking at), not a picture any
  user gets. The halving is a real measurement of the mechanism; it is not a product win.
- **No mark in the gallery slice exhibits mechanism (a) at all**, so on real art this fix
  buys nothing visible. Measured from the frozen stamps, the total footprint of every gallery
  change is: `logo-instagram` flat **102 px**, `logo-fedex` grad **104 px**, `logo-coca-cola`
  grad **184 px** — each out of ~131k. Cropped at 10×, the instagram change is a wash with a
  slight local regression (ROI mean ΔE 2.815 → **2.876**, p99 29.17 → 27.89). The accurate
  claim for this section is *the mechanism is closed and gated*, not *the marks look better*;
  the marks that would benefit are the ones this corpus does not yet contain.

The tier-0 FLAT lane is untouched, as §14's zero-blast-radius property predicts — ordinary
flat art has no weak boundaries, so the rank never fires. Corner watchlist byte-stable:
gear-teeth **52/60**, bar-caps **43/43**, sharp-star **11/11**, cross-bars **10/10**, checker
**3556/3588 (99.1%)**, and `band-cross` — §14's control — byte-identical at 25/25.

Suite **354 → 358 pass / 2 skip** (+4, all in `test/planar-thread.test.ts`); truth gate
62/62, scale gate 7/7 with its four KNOWN_DEFECTS unchanged.

**Residue, named.**
- Mechanism (b) above — a corner NEAR a junction, its arm truncated by the seam — is
  untouched, and it is what the §0 row now carries. `affinity-designer` is its witness and is
  byte-identical under this fix.
- `THROUGH_SPAN` is still a fixed 12 absolute px, so the arm window and therefore `ARM_BOW`
  are resolution-blind. §15.6's audit already flagged this constant (it flips §14's
  line-vs-circle winner between 256 and 2048); §17 inherits the problem rather than adding to
  it, and the honest fix is the same one — shorten the window until its own samples are
  collinear, which needs a case that demands it.
- The arm gate is a one-sided veto by construction (§17.1), so a junction whose corner is
  real but whose two arms are both gently curved is left on the lattice. Nothing in the
  corpus measures the cost of that today.

---

## 18. The apex that outran its evidence (issue #17, 2026-08-08)

`snapCornerToArms` places a corner at the INTERSECTION of the two lines fitted to its arms.
On a raster-ERODED tip that is the whole point — a shallow star point genuinely sits px past
the last labelled pixel, and reconstructing it is what §10.2 measured as `sharp-star`'s 11/11
corner recall. On an ACUTE CURVED counter the same arithmetic misfires: each "arm line" is a
CHORD leaning into the lens, and the two chords cross px past the real tip. The reported
witness (`logo-instagram`'s script 'a', @512, user-reported twice) put the counter's apex
3.4px above its own tip, in pixels whose luminance is 57 — solid ink.

### 18.1 Phase 0: the instrument, and the two hypotheses it killed

`bench/apexDiag.ts` — an observational sink in the fit (`PlanarFitOptions.apexDiag`,
the `pinDiag` pattern) joined to the source raster. Per reconstructed apex it walks the ray
from the lattice vertex to the apex and recovers the OWN region's coverage α by projecting
the sampled colour onto the own↔other line **in sRGB** (where the rasterizer composited it;
Lab curves the mixing line), sampling BILINEAR (§14's trap: nearest-neighbour quantises the
very trail being measured). `own` is read from the raster 2.5px BEHIND the vertex, so convex
and concave corners need no separate treatment. Census @512: **3582 scored apexes over 142
gallery marks, 531 overshooting the raster's own coverage by > 1px and 297 by > 2px.**

**Killed hypothesis 1 — the overshoot distance alone.** The obvious rule, and the one the
issue proposes: refuse a reconstruction landing more than X px past the coverage. Not
separable. `acute-counter`'s own eroded 10° spike @256 overshoots **2.57px** while landing
**0.50px** from its authored apex, and a `gear-teeth` tooth @256 overshoots **3.55px** — both
RIGHT, and both inside the range of the lens tips the rule exists to refuse (6.23–10.25
@256). Shipped as-is it cost the spike its reconstruction: 0.50px → **7.07px**.

**Killed hypothesis 2 — the MEAN coverage along the ray.** The natural repair, and wrong for
a reason worth keeping: the worst reconstructions travel so far that they cross the ink and
re-enter the own colour on the far side, so their mean reads **0.303 / 0.252** — *higher*
than the legitimate spikes' 0.284. Any statistic averaged over the whole segment inherits
that. Only the CONTIGUOUS run from the lattice vertex (`reach`) is immune.

**What does separate** is the FRACTION of the distance the raster's own material covers.
Erosion only hides the last sub-pixel sliver of a tip, so its trail runs most of the way
(spikes: 5.00/7.57 = 0.66, 3.75/5.98 = 0.63, past 1.0 at finer rasters). An over-reconstruction
leaves the shape at the lattice vertex and keeps going (lens tips: 0.00–0.53, median 0.20).

### 18.2 The fixture, and what it took to make it measure ONE thing

No existing case carries this anatomy. `wedge-counter` was measured for it FIRST and does not
reproduce (max overshoot **0.21px**): its wedges pinch out sub-pixel and the lattice fuses
them, which is §15.8's mechanism. So `acute-counter` (genEdgeCases, TRUTH_CORPUS tier 0) —
lens counters of two circular arcs, both arms curved, sweeping the tip ANGLE as the primary
axis because a slope error divides by the tangent of the half-angle. Its bottom row is the
CONTROL that makes it a test rather than a target: eroded ink spikes whose reconstruction is
RIGHT.

The first draft was **wrong in a way only measurement caught**: its 24° cells came to 1.5px
of width @256, were dropped WHOLE (authored tip **120–143px** from any fitted node), and
would have scored this mechanism with a thin-feature loss (§12's territory). Every cell is
now ≥ 3.7px wide @256.

Two cheaper gates were also tried and are recorded as dead ends: a chain-only anatomy (the
`test/planar-pin.test.ts` shape) cannot exercise a rule whose only input is the raster, and a
hand-rendered two-colour lens UNDER-reconstructs instead (3.21px short, unchanged by the
rule) — below ~6px of width a lens's tips erode faster than its arms converge.

### 18.3 The rule, and the sweep that chose it

`bench/apexSweep.ts` sweeps both terms against BOTH sides at once — the authored-tip
error on `acute-counter`, and corner recall on every control whose recall this snap buys.

**The control side does not constrain the choice at all**: `sharp-star` 11/11, `gear-teeth`
52/60, `bar-caps` 43/43, `cross-bars` 10/10, `band-cross` 25/25, `checker` 3556/3588 are
**byte-identical under every rule in the sweep, at 256 and 512 both**. What picks the rule is
the eroded-spike control, and it is a knife edge on the reach fraction:

| rule | acute-counter Σ tip error @512 | worst | **SPIKE control** |
|---|---|---|---|
| off (pre-§18) | 53.7 | 6.87 | 2.01 |
| overshoot > 2.5 alone | 19.5 | 2.64 | **7.07 ✗** |
| overshoot > 2.5 & reach < 0.70·moved | 19.5 | 2.64 | **7.07 ✗** |
| overshoot > 2.5 & reach < **0.60**·moved | **19.5** | **2.64** | **2.01 ✓** |

0.6 is the middle of the measured gap (defect ratios top out at 0.53, surviving spikes start
at 0.63). `APEX_OVERSHOOT_MAX` 2.5 leaves every @512 survivor untouched; 2.0 buys 3px of Σ
and starts clipping `gear-teeth` and `fedex`, which is not worth the blast radius.

**REJECTED, so it is not rebuilt: falling back to the lattice vertex.** The four existing
refusals in this snap all do that, so it was the first thing built — and it is the wrong
correction. Where a tip is genuinely if partly eroded the truth lies BETWEEN the two, and
pinning to the lattice drags the whole adjacent arc in: `acute-counter` @256 boundary p95
**2.13 → 3.46**, worse than the overshoot it removed. CLAMPING to `reach` instead — the point
where the raster's own material actually stops — is better everywhere and worse nowhere:

| acute-counter | chamfer | p95 |
|---|---|---|
| @256 | 0.479 → **0.443** | 2.13 → 2.13 |
| @512 | 0.304 → **0.267** | 0.80 → **0.78** |
| @1024 | 0.211 → **0.190** | 0.97 → **0.96** |

Region recovery 3/3 and corner recovery unchanged at all three.

The probe lives in `planarAssemble` (the layer that holds both the raster and the palette)
and reaches the fit as a per-edge closure, so `planarFit` stays pure geometry and every
label-only caller — tests, diagnostics, synthetic label maps, an EXT-sided border edge — is
byte-identical by construction.

### 18.4 After (the numbers)

Gate: `test/planar-apex.test.ts` (5 tests). It is red-before-green **structurally** rather
than historically — each test measures `apexEvidence:false` against the default in the same
run, and its preconditions assert the pre-§18 state (Σ > 40px, worst tip > 5px, worst
overshoot > 4px), so the gate cannot pass by the rule silently never firing.

| | before | after |
|---|---|---|
| worst OVERSHOOT past an authored tip, `acute-counter` @512 | **6.85px** | **2.63px** |
| Σ over its 14 authored lens tips @512 | 53.7px | **19.5px** |
| the eroded-spike control | 2.01px | **2.01px** (untouched) |

**On the real marks**, scored against the AUTHORED SVG (flat lane, @512) — this is where §18
differs from §17, which closed a mechanism no gallery mark exhibited:

| mark | chamfer | p95 | corners | nodes |
|---|---|---|---|---|
| `instagram` — **the reported witness** | 0.4411 → **0.4000** | **2.633 → 1.506** | 8/9 | 368 → 368 |
| `coca-cola` | 0.3350 → **0.3193** | 0.905 → **0.817** | 8/12 → **9/12** | 256 → **234** |
| `chupa-chups` | 0.2232 → **0.2110** | 0.652 → **0.639** | 54/62 → **55/62** | 526 → 520 |
| `mastercard` | 0.2817 → **0.2735** | 0.668 → 0.666 | 48/49 | 308 → 306 |
| `ibm` | 0.2428 → **0.2414** | 0.678 → **0.674** | 119/127 → **120/127** | 374 |
| `mercedes-benz` | 1.2284 → 1.2308 | 8.225 | 11/32 → **13/32** | 574 → 576 |
| `firefox` | 4.2128 → **4.2046** | 35.150 → 35.156 | 21/33 → **25/33** | 576 |
| `fedex` | 0.2104 (inert) | 0.710 | 37/37 | 131 |

No mark loses a corner; five gain. `mercedes-benz` trades 0.0024 of chamfer for two corners.
Corpus-wide over the 42 gallery marks the census slice covers: apexes overshooting their
evidence by > 1px **221 → 128**, 97 clamped, and the worst overshoot collapses from 6–13px to
under 2.5px on a dozen marks (`soundcloud` 12.82 → 2.33, `reddit` 11.93 → 2.08, `whatsapp`
11.33 → 2.18, `snapchat` 9.11 → 1.51, `tripadvisor` 7.93 → 0.34).

**Blast radius: 14 of 70 A/B outputs move**, 13 of them gallery marks. The only fixture that
moves is `sharp-star` **gradients-ON** — and the flat lane, which is the gated one and the one
the product chooses, is **byte-identical**. The gradient lane improves (chamfer 0.3263 →
0.3132, corner recall 11/11 unchanged, p95 0.911 → 0.921): its bottom-left point's near-tip
node lands 2.00px from the authored tip instead of 2.89px.

Suite **364 → 371 tests** (369 pass / 2 skip); truth gate green at 256 and 512 including the
new `acute-counter`, scale gate unchanged.

**Scope it honestly.** What remains is the rule's own resolution: a residual overshoot of
~2.6px at the worst tip, because the bound is on the overshoot past the RASTER's evidence and
that evidence stops a little inside the authored tip — the last sub-pixel sliver of an acute
counter carries no measurable coverage. Closing that needs a model of the tip, not a probe.

---

## 19. The arm that was measurably a curve (issue #7, 2026-08-11)

`snapCornerToArms` fits a straight LINE to each arm and intersects. §18 already named what
that does on a curved arm — the line is a CHORD leaning into the curve — and closed the
far face of it (reconstructions outrunning the raster by > 2.5px). This issue is the near
face: the chord intersection slides ALONG the other arm by 1–3px, under §18's floor, or
with the reach probe blinded because the ray runs ALONG a real edge whose AA fringe reads
as coverage (reach ≈ moved). The reported witness is `logo-mastercard`'s wordmark: the
'e' eye's flat bottom overshoots both authored corners laterally (2.14 / ~1px), poking
white needles into the stems — the "needle" the issue circled — and the 'm' left crotch
keeps the mark's ONE unrecovered corner (48/49), its apex pushed 3.4px AWAY from the
notch by two bent chords (bows 0.90/0.77).

### 19.1 Phase 0: the instrument, and what it ruled out

`bench/needleDiag.ts` — locate (hot-sample clustering over the geomScore
diagnostics), attribute (a fit-flag matrix, §16's `lowresDiag --fit` shape), inspect
(label-map and crop-sheet panels, per-apex records via the §18 `apexDiag` sink), and
census (all 128 svgGround-scorable gallery marks @512 flat, every apex record joined to
its nearest visible authored corner within 4px).

- **The fit-flag matrix is inert** on all three witness sites: `subpixelEdges`,
  `junctionReseat`, `apexEvidence`, `arcSnap`, `smoothPasses=0` — none moves the needle
  or the notch. The mechanism sits in the corner snap itself.
- **The label map already truncates a notch tail** ~1–2px (the AA majority vote cannot
  keep a sub-pixel white wedge), and the fit then rounds the blunt lattice V further.
- **The census stratifies by arm bow** — reconstruction quality degrades continuously:

  | max arm bow | n | mean errApex | mean errLattice | worse-than-lattice |
  |---|---|---|---|---|
  | < 0.3 | 583 | 0.283 | 0.599 | ~0% |
  | 0.3–0.6 | 442 | 0.420 | 0.836 | 6% |
  | 0.6–1.0 | 830 | 0.843 | 1.000 | **27%** |
  | ≥ 1.0 | 36 | 1.875 | 0.993 | **67%** |

- A second family fell out of the worst-15: **near-parallel fitted tips** (147–163°),
  where the intersection is ill-conditioned ALONG the boundary and slides 3.6–5.1px off a
  lattice vertex that was 0.35–1.0px correct (`instagram` 5.05 vs 0.35). §18 cannot
  refuse these — the ray runs along a real edge, so `reach ≈ moved`.
- **Short-arm refusals at authored corners** (n=144, 29 beyond 1.5px — a blunt truncated
  notch presents as two shoulder corners 3 steps apart, both refused) are a THIRD
  mechanism, measured and left open — see the residue below.

### 19.2 The fixture, and the scorer hole it exposed

`letter-joins` (genEdgeCases, tier 0): three D-segment counters at the witness's own
scale (arc × line — the 'e' eye), three disc-union crotches authored as ONE path so the
crossing vertices are explicit (arc × arc — the 'm' crotch), a straight-arm eroded spike
and a right-angle square notch as controls. Verified to REPRODUCE before authoring
(§18.2's lesson): the scratch rack shows moved 2.81px along-chord at bow 0.92, and the
crotch apexes pushed off the bisector exactly like the mark.

The fixed counter fits to a 2-NODE closed loop (two corners, two arcs — more parsimonious
than before), and `geomScore.sharpCorners` skipped any subpath under 3 nodes: a perfectly
placed corner scored as MISSING. The scorer now reads closed 2-node loops (GT-side inert:
authored arcs arrive as multi-node cubics). That is the honest direction — the tracer
output got better and the scorer had to catch up.

### 19.3 The model, the sweep, and the three that died

The shipped arm model (`planarFit.ts`, flag `arcArms`, default true): where an arm's
samples measurably bow off their line (bow > 0.5, n ≥ 12), the window is box-smoothed,
extended while CO-CIRCULAR (the line path's collinear extension, translated to curves —
a kinked gear window breaks circle-consistency at once and extends nothing), split at its
middle, and each half gets its own LSQ direction. The two half-directions disagree by
half the window's arc turn (the φ ≥ 10° gate is the curvature test a staircase cannot
pass); the tangent at the tip END is the tip half's direction continued by φ/2, anchored
at the denoised tip-end sample. The apex is the intersection of the two arm models; §18's
evidence veto applies unchanged on top.

Measured and REJECTED on the way (each by the sweep, `needleDiag --sweep`, judged on the
fixture AND mastercard AND acute-counter at 256+512 AND the corner watchlist at once):

- **Fitted circles as the arm model.** Kasa on a ~8px letterform window collapses to a
  noise-hugging circle (r 1.7–4.1 where the authored arc is r≈14); with smoothing it
  broke the other way (a 3.35px circle×line slide at the 't'; spike control 2.01 → 4.51,
  `letter-joins` control worst 12.46). Kept behind `arcArmModel:'circle'` as the record.
- **A parabola-sagitta tangent** (rotate the chord by the sagitta-implied angle):
  over-rotates where AA fattens the sagitta — an acute @256 tip landed 2.2px PAST its
  authored apex and `acute-counter` @256 read p95 3.44, the very number §18 refused.
- **A 2·|s̄|/bow coherence gate** for staircase-vs-arc: non-separable at every K (it even
  cost gear-teeth corners) — §17.1's bow lesson repeating on a different statistic.

Four guards shipped WITH the model, each with its measured reason: a near-parallel
conditioning guard (fitted tip > 150° keeps the lattice — the census family above;
`parallel` refusals go 3 → 122 corpus-wide and every 3.6–5.1px slide in the worst-15
disappears); a tip floor (chord-estimated tip < 45° keeps the chords — at an acute tip
the intersection amplifies tangent noise by 1/sin(tip) and the chord errs SHORT, the
safe side; this is what holds `acute-counter` @256 at exactly p95 2.130 and sharp-star
at 11/11) that CONCAVE corners are exempt from (a notch's chord-tips under-read — a 77°
authored crotch reads 37.6° — and every population the floor protects is convex; the
loop winding supplies the sign); and a pin-turn floor (corrected turn ≥ 70° before the
§15 pin consumes the model tangents — a pin that leaves the turn near the 60° sharp bar
rotates a real corner into reading SMOOTH, which is how gear-teeth's marginal 67° roots
first flipped).

### 19.4 After (the numbers)

Gate: `test/planar-needle.test.ts` (5 tests, red-before-green structurally — each
measures `arcArms:false` against the default in the same run, §18.4's contract).

| letter-joins @512 | chords only | §19 |
|---|---|---|
| Σ over the 12 authored join corners | 14.07px | **8.84px** |
| worst join corner | 1.84px | **1.22px** |
| Σ over the 6 crotch vertices | 5.91px | **3.64px** |
| square-notch corners / spike control | 0.00 / 2.02 | 0.00 / 2.02 (byte-identical) |

**On the witness**, `logo-mastercard` @512 flat, scored against the authored SVG:

| | before | after |
|---|---|---|
| corners | 48/49 | **49/49** — the 'm' crotch, recovered |
| chamfer | 0.2735 | **0.2680** |
| worst invented boundary (the needle) | 2.17px | **1.30px** |
| the 'e' needle site / 'm' crotch miss | 2.17 / 2.49 | **1.05 / 0.46** |
| nodes | 306 | 294 |

Corpus-wide (the census re-run): the bow 0.6–1.0 bucket's mean error 0.843 → **0.639px**
with worse-than-lattice 220 → **136**; bow ≥ 1.0 mean 1.875 → **1.066**. The bow < 0.3
bucket is untouched to the third decimal — straight arms never enter the new code.

Controls: `acute-counter` Σtip 19.5 → 18.4 @512 with the worst tip and both spike
controls unchanged, and @256 p95 exactly 2.130 with corners 11/13 — §18's case is
preserved to the digit. Corner watchlist: sharp-star **11/11**, bar-caps **43/43**,
cross-bars **10/10**, band-cross **25/25**, checker **3556/3588** all byte-stable;
**gear-teeth 52 → 53/60** — one root corner GAINED (the pin-turn floor also stops a
pre-existing marginal pin), the only watchlist number that moves, and it moves up.
`mastercard` @1024: 61/61 both ways, worst invented 1.65 → 1.45. The 20-case golden
corpus is byte-identical (the hash gate passed unchanged), so the blast radius on
ordinary art is nil; the A/B pair for review is `before-needle` ⇄ `after-needle`.

Suite **371 → 378 tests** (376 pass / 2 skip): +5 in `test/planar-needle.test.ts`,
+2 truth lanes for `letter-joins` (green at 256 and 512 on landing).

**Residue, named.**
- The **short-arm blunt notch** (mechanism 3 of Phase 0) is untouched: mastercard's
  'a'-bowl join still misses 2.55px of notch tail — the label map truncates the wedge and
  the two shoulder corners both take the `short-arm` refusal, so nothing reconstructs.
  §10.7's cap resolver is the template for a fix (a V-turn analog emitting ONE corner);
  144 census records, mean 1.1px.
- `letter-joins` cell 2's crotch pair (authored turn 77.4°) PLACES within ~0.9px but
  still READS < 60° sharp to the corner scorer under either model — corner recall stays
  29/31 pre and post. The gate holds placement; the sharpness classification of
  moderately-turned concave corners is open.
- The census tail that remains (`ubuntu`/`chupa-chups` 3.4–4.7px) has errLattice ≈
  errApex — the LATTICE is already that far out, a segmentation-side loss no apex rule
  can reach.

---

## 20. The feature that was smaller than the broom (issue #8, 2026-08-21)

The flat lane assigns every pixel to a palette colour and then sweeps up the tiny
connected components the assignment leaves behind — anti-alias shrapnel that would
otherwise each become their own traced loop (`despeckleComponents`, paletteSegment.ts).
The broom is a plain area floor, `minRegionArea`, 50px² at the default Despeckle dial of
25. It cannot tell shrapnel from a SMALL REAL FEATURE that happens to be isolated, and
the reported witness is exactly that: `logo-ibm`'s ▼, the peak of the m's middle stroke,
cut off from the rest of the mark by the art's own white stripes and therefore its own
26px connected component. The flat trace lost it whole; the gradient trace (a different
segmenter) kept it.

### 20.1 Phase 0: which knob, and which of its five consumers

The handoff arrived with a measured proof that `--despeckle 0` recovers the ▼ (ibm
missedMax 17.84 → 3.55) and the reasonable conclusion that the 50px floor is the killer.
That is **not what the dial proves**. `paletteOptionsFor` moves TWO knobs at once:

    despeckle 25  ⇒  minShare 0.007, minRegionArea 50
    despeckle  0  ⇒  minShare 0.006, minRegionArea 24

so the experiment confounds a share floor with an area floor. Sweeping the dial narrows
it — the output is a STEP between dial 18 (`area 26`) and 20 (`area 32`) while `minShare`
climbs continuously through it — but a monotone knob can also cross a floor, so the step
alone does not attribute. `lowresDiag` gained `--floor N` / `--share F` to move them
independently, and the 2×2 is unambiguous:

    share 0.006 floor 24 → ▼ kept (26px)     share 0.007 floor 24 → ▼ kept (26px)
    share 0.006 floor 50 → ▼ GONE            share 0.007 floor 50 → ▼ GONE

**`minShare` is inert.** It was never a candidate on this art: the ▼'s ink entry holds
11.74% of the image, three orders of magnitude clear of any share floor.

The second Phase-0 residue was WHICH of `minRegionArea`'s consumers fires. It has five
(quantize's merge veto, the share-drop `real` protection, the `protect` modal clause,
`restoreErasedComponents`, `despeckleComponents`), and the earlier palette replay had
reported "no palette stage kills it" — because that replay's survival table is a
whole-image FRACTION, and 26px of a 40,000px ink mask reads as flat at every stage.
`lowresDiag --roi` scopes the lens to the feature, and the component census then names
the stage outright:

    assign 24px → blends 32px → share 32px → mode 26px → restore 26px → despeckle GONE

`restoreErasedComponents` cannot help: the mode filter ERODED the component (26 of 32
kept) rather than erasing it whole, and the restore is blind to erosion by construction.
It is `despeckleComponents`, alone, at the area floor. Note also that `segment.ts`'s
`mergeSmallRegions` — the other `minRegionArea` consumer, and the one the AA-transition-
sliver fix was built for — **is not on this path at all**: flat art goes through
`segmentFlatPalette`, not the Mumford–Shah segmenter.

### 20.2 The joint distribution, and the axis that failed

The floor exists for a reason, so the rule that spares the ▼ has to be measured on both
sides before it is written. `lowresDiag --census` replays the palette path to the exact
input of `despeckleComponents` on every tier-0 fixture and gallery mark, enumerates every
component the floor is about to eat, and scores each against an INDEPENDENT truth: `cov4`,
the mean 4×-supersampled coverage of the component's own colour over its footprint, read
off a higher-resolution render so it is not a restatement of the 1× floors.

**2,394 sub-floor components over 174 marks:**

| truth bucket | n | size p10/p50/p90 | flat3 ≥ 1 | exactFrac p50 |
|---|---|---|---|---|
| SOLID  (cov4 ≥ .90) | 98 | 1 / 11 / 31 | **10** | 0.000 |
| MIXED  (.50–.90) | 540 | 1 / 1 / 16 | **36** | 0.000 |
| FRINGE (cov4 < .50) | 1,756 | 1 / 1 / 8 | **0** | 0.000 |

The obvious axis was tried first and **REJECTED on measurement**: `exactFrac`, the share
of the component's pixels that are exactly its palette hex. At every threshold it
resurrects 40–54 FRINGE components while still missing more than half the SOLID ones —
because a k-means centroid need not equal any source pixel at all (mercedes-benz's four
grey shades read `exactFrac 0.000` at `cov4 0.96`). It is not separable.

`flat3` — §9.4's flat-interior criterion asked per COMPONENT instead of per LABEL — is.
It fires on 46 of the 2,394, and **not one of them is fringe**; the lowest `cov4` it
admits anywhere in the population is 0.797. The structural reason is the same one §9.4
gives: nine adjacent pixels all at full coverage of one authored colour is solid ink by
definition, and a coverage ramp cannot produce it, because consecutive AA pixels differ —
that is what makes them a ramp. It also carries an implicit floor worth naming: a 3×3
block needs nine pixels, so nothing under 9px can ever be spared and true salt-and-pepper
is structurally out of reach.

So it ships as a **one-sided veto that can only SPARE a component**, never dissolve one —
§17's `ARM_BOW` shape, and the right shape for a rule calibrated on 46 positives.

### 20.3 The gate, and the fixture authored for it

The reporting mark is private-corpus and cannot gate CI, so `peak-drop` is authored for
this (tier 0, verified reproducing before the gate was written): 20 downward peaks of
20/30/40/48/64 px² @512 — four sizes below the floor and one above it as the in-case
control — in four rows at quarter-unit phase offsets and two palette colours, each
isolated between two bars the ibm way. The bottom third is a ~1.8° seam whose staircase
is precisely the shrapnel the floor exists for: the OTHER control, gating the rule's
false-positive side through node count.

Two things the fixture taught, both worth keeping:

- **The region gate is colour-keyed.** `scoreRegions` buckets by RGB, so a monochrome
  mark losing a whole component is structurally invisible to it — `logo-ibm` scores
  `2/2 regions, ink 102.6%` with the ▼ gone. The first draft of the rack passed every
  @512 gate while dropping 8 of 10 peaks. This is the same all-gates-green class §10.4
  named, and the corpus-level lens that DOES see it is boundary p95 plus corner recall —
  but only once the rack's own features dominate its boundary samples rather than its
  bars. The shipped rack is deliberately short-barred for that reason.
- **A fixture cannot straddle an ABSOLUTE floor at two rasters two octaves apart.**
  Quartering the raster sixteenths the area, putting the whole rack at 5–16 px² @256 with
  no evidence on any side of the floor. `peak-drop` is therefore excluded from the @256
  lane (`LOWRES_TIER0_UNSCORABLE`) rather than listed in `KNOWN_DEFECTS_LOWRES` — a
  listed case only has to fail SOMETHING, so listing it would go blind to real @256
  regressions of everything else it draws.

`test/planar-peak.test.ts` is the mechanism gate, red-before-green in the same run via
`paletteSegment: { regionEvidence: false }`. It asserts a LADDER rather than a score,
because a count of 16 could also be a phase lottery:

    veto OFF: only the four above-floor controls painted         4/20
    veto ON : every peak from 30px² up painted, every 20px² not 16/20

The 20px² miss is the rule's resolution, not slack in it: a 5.6 × 7.1px triangle is too
thin a wedge to contain nine full-coverage pixels, so there is no evidence to read.
Recorded as `EVIDENCE_MIN_AREA` so a later fix that reaches further has to delete it
deliberately. Three further tests pin the shape: the above-floor control must be
recovered EITHER WAY (so "just lower the floor" cannot pass the case), the veto must be
one-sided feature by feature, and the seam must not shatter.

### 20.4 What it measures, on both sides

Witness, `logo-ibm` @512 flat — identical to what `--despeckle 0` bought, without
lowering the floor:

| | chamfer | p95 | missedMax | corners | nodes |
|---|---|---|---|---|---|
| before | 0.2409 | 0.674 | 17.840 | 120/127 | 374 |
| after | **0.2064** | **0.640** | **3.552** | **122/127** | 380 |

`peak-drop` @512: chamfer 0.3965 → **0.0581**, p95 **10.000 → 0.131**, corners 134/148 →
**148/148**, nodes 352 → 436.

Corpus-wide (`lowresDiag --effect`, two passes: fingerprint every mark, then score the
movers against authored geometry) — **12 of 152 gallery marks change AT ALL**, so the
rule is inert on 92% of the corpus, as the census predicted:

| mark | Δchamfer | ΔmissedMax | Δcorners | Δnodes |
|---|---|---|---|---|
| snapchat | **−0.7654** | −7.14 | 0 | +148 |
| hack-the-box-wordmark | −0.0512 | −6.02 | 0 | +6 |
| ibm | −0.0345 | **−14.29** | **+2** | +6 |
| fedex-wm | −0.0247 | −9.75 | 0 | +4 |
| parcel | −0.0132 | 0.00 | 0 | +8 |
| intel-wm | −0.0056 | −1.56 | 0 | +4 |
| ibm-wm | −0.0006 | 0.00 | 0 | +4 |
| chupa-chups | −0.0001 | −2.11 | 0 | +8 |
| soundcloud | **+0.0011** | 0.00 | 0 | +16 |

Eight better, one worse, and **no mark loses a corner** (+2 total). The one regression is
named rather than rounded away: `soundcloud` gains 0.0011px of chamfer (0.9333 → 0.9343,
0.1%) for four spared components — inside that mark's own noise, and it is the price of a
rule with no per-mark exceptions. Three of the twelve movers (`proton-mail`,
`proton-mail-wordmark`, `google-antigravity-wordmark`) are not svgGround-scorable and are
reported as moving without a number, rather than silently dropped.

Watchlist byte-stable: sharp-star **11/11**, gear-teeth **53/60**, bar-caps **43/43**,
cross-bars **10/10**, band-cross **25/25**, checker **3556/3588**, `acute-counter` @256
p95 exactly **2.130**. The 20-case golden corpus is byte-identical. Suite **378 → 383**
tests (381 pass / 2 skip): +4 in `test/planar-peak.test.ts`, +1 truth lane for
`peak-drop`.

A/B pair `before-ibm-peak` ⇄ `after-ibm-peak`: **3 of 114 outputs move** — `peak-drop`
(the target), `logo-ibm` (the witness), and `scale-blind`, which is a gain and worth
stating because it was not designed for: that fixture's 6px checker cells are 36px²
components, sub-floor by construction, and two of them were being dissolved. It now
traces exactly — chamfer 0.0024 → **0.0000**, missedMax 8.49 → **0.00**, corners
2690/2690 and parsimony 1.02 unchanged. Every gradient lane is byte-identical (the rule
is on the flat palette path only).

**Residue, named.**
- **Features under ~30px² are still dropped** — no 3×3 block, no evidence, veto silent.
  The 20px² rung of `peak-drop` is the standing witness.
- **88 of the 98 SOLID sub-floor components in the census are still dissolved**, because
  their palette entry is a k-means centroid no source pixel matches exactly
  (mercedes-benz's greys, ups-wm's `#f9b502`, wikipedia's `#efefef`). Reaching them needs
  a tolerant flat-interior test — ΔE against the entry rather than exact hex — which is a
  separate calibration with its own false-positive risk, and was deliberately NOT
  attempted here on the strength of this population.
- **The region gate's colour keying** (§20.3) is a hole in the corpus, not in this fix: a
  monochrome mark can lose any number of whole components with `regions recovered` green.
  No case gates it today.

---

## 21. The corner that was never detected (issue #23, Phase 0 only, 2026-08-21)

**No fix here.** This section exists because Phase 0 REFUTED the issue's stated mechanism
and the §0 row that carried it, and this file is where refuted claims are supposed to be
recorded rather than quietly re-derived a third time.

### 21.1 What §0 #15 said, and what is actually true

The row read: *a band seam landing 2–3px from an authored corner truncates the arm
`snapCornerToArms` reconstructs from*, with `planarThread.ts` as the fix domain. Measured
on the §20 tracer, on the row's own named witness (`affinity-designer.svg` @512 flat):

| the claim | the measurement |
|---|---|
| the corner is junction-owned | **Not a junction.** All 34 junctions of the mark enumerated (`threadDiag --all`); none is anywhere near the apex. `surveyJunctions` never sees it, at any rank. |
| a seam truncates its arm to 2–3px | **Not truncated.** The apex sits at index **102 of a 276-point chain** — ~100px of arm on one side, ~170px on the other. |
| the 133px top edge tilts, 0.71px swing | **Stale.** §14 + §17 already fixed that tilt; it measures **0.19 mean / 0.66 max** today. |

The apex error itself is real and unchanged — **1.54px** flat, byte-identical with
`reseat off` / `arcSnap off` / `beautify off`; the gradients-ON control is **1.23** (the
row's 0.97 was also stale).

### 21.2 The actual mechanism

The corner is authored at **exactly 60.0°**, which is exactly `cornerTurnDeg`. And
`detectCorners` runs on the RAW integer lattice — `detectCorners(latticePts, …)` in
`planarAssemble.ts`, *before* `presmooth`, which then receives the detected corners as
`pinned` — over a **±4-POINT** window. On a steep-diagonal staircase that window
systematically under-reads the turn:

    measured turn at the apex index, by window and pre-smoothing passes
    passes      win2     win3     win4     win5     win6     win8
    0           45.0     53.1     45.0     47.7     56.3     49.4    ← the shipped path
    1           31.0     36.9     37.4     42.3     45.7     49.4
    2           24.4     33.1     36.9     40.4     45.0     49.0

**45.0° measured at a 60.0° authored corner**, against a 60° threshold. So it is never
classified, never reaches `snapCornerToArms` (confirmed: no apex record is emitted for
it), and its node stays lattice-pinned 1.54px out. Note the non-monotonicity in window
size — that is staircase phase aliasing, §10.6/§10.7's regime, not smoothing. Forcing
`cornerTurnDeg` down closes the loop: at 60 and 50 the ROI error is unchanged
(1.155/0.311 invented, 1.234/0.324 missed); at **45** it collapses to **0.750/0.145** and
**0.911/0.153**.

### 21.3 It is not one witness

`needleDiag --turns` — every visible authored corner on every svgGround-scorable gallery
mark, stratified by its AUTHORED turn. **2,934 corners over 128 marks:**

| authored turn | n | recovered | rate |
|---|---|---|---|
| 60–65 | 78 | 43 | **55.1%** |
| 65–70 | 126 | 81 | 64.3% |
| 70–75 | 206 | 153 | 74.3% |
| 75–80 | 130 | 111 | 85.4% |
| 80–90 | 273 | 246 | 90.1% |
| 90–105 | 1615 | 1555 | **96.3%** |
| 105–120 | 227 | 204 | 89.9% |
| 120–150 | 210 | 182 | 86.7% |
| 150–180 | 68 | 39 | 57.4% |

A clean monotonic cliff toward the threshold. The 60–80° band holds **540 corners and
loses 152**; the Λ apex is one of them. (The 150–180° tail is a different regime —
near-reversals, §18/§19's territory.) This is also the most likely reading of
`gear-teeth`'s standing 53/60, whose roots are authored at 67.3°.

### 21.4 Why no fix shipped with this

The fix domain moves from `planarThread.ts` to the corner detector's TURN MEASUREMENT,
and the blast radius is much larger than the row assumed: §10.6 deliberately aligned
`cornerTurnDeg` to the scorer's own 60° sharp bar, and `sharp-star`, `gear-teeth`,
`bar-caps`, `checker` and `band-cross` all sit on that constant. So the fix is **not**
"lower the threshold" — that mints corners the scorer does not count and risks shattering
smooth art, which is precisely the trade §10.6 measured. The shape that looks right is a
scale/phase-aware turn read — the turn taken from FITTED arm directions over a longer,
evidence-bounded span instead of a fixed ±4-point chord — leaving the 60° bar alone. That
is its own Phase-0-complete pass with the whole corner watchlist as its control set, and
it needs a tier-0 fixture first (there is none: the witness is private-corpus and
ungated). §17's lesson, again: measure which mechanism a witness shows before trusting
the issue's framing.
---

## 22. The turn reading that passed every gate and was rejected on sight (issue #23, 2026-08-21)

**No fix here.** The reading §21.4 prescribed was built, measured, shipped to a PR — and
**pulled on the /labs/ab review**, because it put a visible KINK in smooth boundary all over
the corpus while every gate in this repo reported a clean win. That failure is worth more
than the mechanism was, so this section leads with it.

### 22.1 What it looked like on the numbers

The reading: at a candidate the ±4-point chord already reads within 25° of the bar, read the
turn again from two least-squares ARM directions, each fitted over as many samples as stay
straight to within the fit's own ε, and keep the SHARPER of the two — one-sided at the
detector, so nothing the chord finds today can be lost. Shared by all four turn readers
(`detectCorners`, `detectLoopCorners`, `detectOpenCorners`, `resolveLoopCaps`). Four guards
rode with it, each caught by the end-to-end sweep and each measured in:

- **NMS before the promotion is applied** — un-suppressed it costs `gear-teeth` 53 → 50 by
  welding each tooth's tip and root into one cluster (the two-scale trade §10.6 rejected),
  and reads the rack BELOW the chord baseline.
- **No promotion beside a corner the chord already found** — unguarded it took `logo-ibm`
  122 → 118 of 127 *while improving its boundary error*, §10.4's all-gates-green class.
- **A reach gate at 25°** — open past ~35° it costs `gear-teeth` 57 → 52. It is the
  statement that a corner is local sharpness CONFIRMED by arm evidence, never arm evidence
  alone.
- **A co-circular veto** — two straight arms always "explain" a small enough circle.

And an arm GAP (§10.6's `SNAP_GAP` idea applied to the reading) was built and rejected on
price: +203 unexplained sharp sites for 6 corners at gap 1, +929 for 7 at gap 2.

What that measured, over the same 2,934 visible authored corners on 128 gallery marks §21.3
used:

| authored turn | n | before | after |
|---|---|---|---|
| 60–65 | 78 | 43 (55.1%) | 51 (65.4%) |
| 65–70 | 126 | 81 (64.3%) | 103 (81.7%) |
| 70–75 | 206 | 153 (74.3%) | 166 (80.6%) |
| 75–80 | 130 | 111 (85.4%) | 117 (90.0%) |
| 80–90 | 273 | 246 (90.1%) | 251 (91.9%) |
| 90–180 | 2120 | 1980 | 1980 |

**+54 corners recovered, exactly one lost.** `gear-teeth` **53 → 57/60** — the standing
defect §21.3 predicted would fall to this. `logo-ibm` chamfer 0.2064 → **0.1978**, p95 0.640
→ **0.588**, corners held at 122/127. `american-express` **+10** corners. Corner watchlist
byte-identical except gear-teeth's gain; 6-case golden corpus byte-identical; suite green;
the rack's own ladder climbed at all three resolutions with nothing lost. `turnDiag --effect`
priced the corpus at Δcorners +54, summed Δchamfer −0.0369, corners gained on 24 marks and
lost on 1.

### 22.2 What it looked like at 5×

Kinks. On `chupa-chups`' brown ellipse, on `logo-instagram`'s lower ring, on the
`logo-mastercard` wordmark's `m`. Counted after the fact — traced sharp corners with **no
authored corner within 2.5px**:

| mark | traced sharp corners | unexplained NEW corners | furthest from any authored corner |
|---|---|---|---|
| chupa-chups | 216 → 240 | **9 sites** | 25.5px |
| logo-instagram | 196 → 206 | **7 sites** | 46.1px |
| logo-mastercard | 172 → 176 | **2 sites** | 13.8px |

Their read turns are 62–109°, i.e. they are not marginal: the reading is confidently
asserting a corner in the middle of a smooth arc.

### 22.3 Why nothing in the gate set could see it — the part to keep

Three independent blind spots, all of which had to line up:

1. **`cornersRecovered` has no precision term.** It counts AUTHORED corners recovered.
   Minting corners is therefore free by that metric, and occasionally scores as a *gain* —
   a minted kink within `CORNER_MATCH_R` of an authored corner counts as recovering it.
   "+54 corners" was one half of a two-sided quantity reported as if it were the whole.
2. **Chamfer and p95 are nearly blind to a C⁰ kink.** A kink displaces the boundary by a
   couple of tenths of a pixel over a short arc; the corpus percentiles drown it. It was not
   even silent — `chupa-chups` moved +0.0120 chamfer and +0.75 missedMax while gaining 4
   corners, and that was written up as a trade. It was the signal.
3. **The guard and its control shared an assumption.** The co-circular veto fits a CIRCLE,
   and the fixture control it was calibrated against is four DISCS. A control chosen to
   match the guard can only ever confirm the guard. Real smooth boundary is ellipses and
   curvature-varying blends — `chupa-chups`' ellipse, `instagram`'s rounded-square corner
   blends — and there the veto never fires at all. The @256 disc control DID catch the
   unvetoed reading (6 and 8 corners on two discs), which made the guard look validated.

The first two are corpus holes, not bugs in this change: **the corpus has no PRECISION lens
at all.** It can say a corner was lost. It cannot say a corner was invented. That is the
same shape as §20.3's finding that `scoreRegions` is colour-keyed, and it is why a
human A/B review is still the last gate — this is the fourth defect in this file
(§10.3's paint drift, §10.4's line-into-circle, §15.8's crown, now this) that shipped green
and was caught by eye.

### 22.4 What survives

- **`corner-turns`** (tier 0, in the truth corpus at @512 and @256): 56 circular sectors
  sweeping AUTHORED turn 61 / 65 / 69 / 73 / 77 / 81 / 100° over eight bisector rotations
  and four AA phases, whose arm ends turn exactly 90° in every cell as an in-case control,
  plus four smooth discs. It reproduces the defect §21 measured on a committed case for the
  first time (164/172 recovered, all eight misses at 61–69°), and it stands on its own as a
  corner-recall case. **Its smooth control is now known to be insufficient** — see 22.5.
- **`bench/turnDiag.ts`**: the reader census. It evaluates any candidate turn reading
  at every authored corner it can locate on the lattice, without touching the tracer, and
  it is what priced chord-vs-least-squares-vs-evidence-bounded, replacement-vs-promotion,
  and the arm gap. `--at X,Y` is the single-site autopsy.
- **The measurement that the mechanism is real**, and that a reading CAN recover it: the
  cliff flattens by 54 corners. Nothing about §21's diagnosis is retracted.
- The reading itself, behind `cornerTurnEvidence` (default **false**), with its knobs, so
  the rejection stays re-measurable — the `refineJunctions` precedent (§9.3).

### 22.5 What a second attempt needs FIRST

Not another guard. A **precision lens**, and it does not exist today:

> a gate that fails when smooth AUTHORED boundary gains a C⁰ kink.

Concretely, the ingredients are already here: `sharpCorners` on the traced doc gives every
C⁰ kink the trace asserts; `svgGround` gives the authored geometry; the join is "a traced
sharp corner more than `CORNER_MATCH_R` from any authored corner, on a stretch of authored
boundary that is smooth there". That number — **invented corners per mark** — is what
`cornersRecovered` should always have been paired with, and it would have failed this change
on the first run. It is worth building whether or not #23 is ever attempted again, because
it guards every future corner change, and because the three marks above are ordinary art,
not edge cases.

Only after that: the actual open question this attempt could not answer — how to separate
"this boundary CORNERS here" from "this boundary CURVES tightly here" when both are read
from the same short, staircase-quantized window. The circle veto was one answer and it was
too narrow. A curvature-continuity test over the union window is the obvious next candidate,
and it should be calibrated on ELLIPSES and blends, not on discs.
---

## 23. The corner the corpus could not see — a precision lens (2026-08-23)

§22's post-mortem named the hole: **`cornersRecovered` is a recall number with no precision
term**, so inventing a corner is free by it, and chamfer/p95 barely move for a C⁰ kink on a
short arc. A change that put a visible kink in smooth boundary across ordinary art scored
+54 recovered corners and passed every gate. This section is the missing half.

    cornersInvented — sharp corners the trace asserts that the authored art does not have.

`geomScore.inventedCorners`, reported by `scoreGeometry`, gated by `evaluateTruthGates`.

### 23.1 The measurement, and the two drafts that were wrong

Per traced sharp corner, a like-for-like turn comparison at the CORNER's own scale:

    excess = (the traced node's C⁰ kink)  −  (authored turn over ±KINK_WIN px of arc length)

A real corner gives excess ≈ 0 — both turn by the corner angle. A tight authored arc gives
excess ≈ 0 as well. A kink laid on boundary the art carries smoothly gives the whole kink.

Two earlier drafts failed, and both failures were informative:

- **"Is the authored boundary FLAT here?"** (authored window turn < K, ignoring the traced
  side). Too blunt on curved art, and blunt in exactly the wrong direction: on the marks
  that reported §22 it exempted every kink. Probing the sites one at a time is what killed
  it — the places a bad reading kinks are **not** flat boundary. `instagram`'s glyph radii
  and `chupa-chups`' swirl turn **12–45° per ±1px** there, a 1–5px radius of curvature.
- **A WINDOW on the traced side too** (traced window turn − authored window turn). That
  re-adds the same arc curvature to both sides and the difference cancels the signal. The
  traced side needs no window at all: `sharpCorners` reads the kink straight off the node's
  handles, and that IS the turn the trace asserts at a point.

And the window has to be **±1px**, not ±5. At ±5px a 3px-radius authored arc has already
turned 60–110°, so a wide window scores any kink on it as legitimate and the census sees
nothing. ±1px is the scale at which "corner or curve" is actually a question.

Four exemptions, each for boundary a trace is RIGHT to corner at — and the first three were
each found by a census run that was obviously wrong before they existed:

| exemption | why | what it was hiding |
|---|---|---|
| the canvas BORDER | framing, not art (`collectBoundary` drops it for the same reason) | all 71 of the first run's hits on tier 0 |
| a traced JUNCTION (degree ≥ 3) | three regions meeting genuinely corner — §14/§17's subject, and where every posterization band seam lands | 4,125 of 5,609 sites |
| an authored CROSSING | a union's silhouette corners where two smooth shapes cross, and `sharpCorners` cannot see it on the authored side because it reads one subpath at a time | the rest of `checker` |
| OCCLUDED boundary | the trace cannot reproduce what the raster does not show | the same exclusion §9.6 applies to the missed side |

A traced corner further than 2px from any authored boundary is invented BOUNDARY — that is
`spuriousMax`'s job and is not counted here.

### 23.2 It catches the thing it was built for

On the marks that reported §22, with the rejected reading toggled:

| case | invented, reading OFF | reading ON |
|---|---|---|
| `chupa-chups` | 11 | **18** |
| `logo-instagram` | 28 | **32** |
| `logo-coca-cola` | 15 | **19** |
| `logo-mastercard` | 1 | **3** |
| `logo-ibm` | 1 | 1 |
| `nike` | 1 | 1 |

`ibm` and `nike` hold still, which matters: §22 was a genuine gain on `ibm` and the lens
agrees. The gallery is private and cannot gate CI, so the gate needed a fixture — and the
existing corpus could not provide one. That is the *third* hole §22.3 named: the smooth
control that change was calibrated against is four plain DISCS, and a disc has neither of
the anatomies the defect lives on (constant curvature, no blend).

**`smooth-radii`** (tier 0, authored for this): art with **no corners at all**, so every
sharp corner the trace asserts on it is invented by construction and the metric reads as a
plain count. Ellipses at aspect 1:1 → 1:8 in both orientations (a 1:8 end has a ~2.5px
radius while its flank is nearly straight — the whole curvature range on one closed path);
rounded rectangles with 2 / 3 / 5 / 8 / 12 px corner radii, each a G¹ blend from a dead
straight edge into a tight arc, plus narrow twins whose two blends nearly meet; and
curvature-ramp eggs built from four quarter-ellipse arcs. (The first draft built those eggs
from two half-ellipses, which is a LENS with a cusp at each end — a corner, in the fixture
whose whole premise is that it has none.)

Measured: the shipped tracer invents **12** corners on it, the rejected §22 reading **18**.
The gate's allowance is 12, so §22 would have gone **red on a committed CI case**.

### 23.3 What the lens found on the way in — a new §0 row

Turning it on is itself a measurement, and it is not flattering. Over the 23 gated tier-0
cases, flat lane, the shipped tracer:

    p50 0   p90 2   max 12      18 invented corners over 3 of 23 cases

`peak-drop` 2 (its own ~1.8° AA-seam control, faceted into two hard nodes), `hairlines` 4
(sub-pixel bar caps, the corpus's hardest thin-feature case), `smooth-radii` **12** — on art
with no corners in it at all, which is §0's new row. These are per-case ALLOWANCES rather
than `KNOWN_DEFECTS` entries, and that choice has a cost worth stating: KNOWN_DEFECTS is
keyed by CASE, so listing these three would switch off every other gate on them — and
`peak-drop` was made green by §20 the week before. The header of `truth-gate.test.ts` is
right that a recorded number is worse than a recorded boolean; the alternative here was
worse still. The numbers are named, explained, and can only come down.

**Scope, stated honestly:**
- **FLAT art only**, the same predicate the region and ink gates use. On gradient art the
  traced regions are posterization bands whose corners are a property of the banding rather
  than of the authored outline, and the junction exemption does not fully model them —
  measured, five tier-1 cases report 1–3 invented corners. Gating that here would
  misattribute a banding question to a corner-precision one.
- **@512 only.** Every radius in the corpus halves at 256, so "corner or curve" is a
  different question there and the allowances would be a different calibration. §12's
  warning about gating tier-2 corners for the first time inside the low-res lane applies
  exactly.
- A corpus-wide gallery sweep is still missing: the first attempt OOM'd on the brute-force
  nearest-sample query (since replaced with a bucket grid, but the run was not repeated).

### 23.4 Where this leaves #23

The issue stays open and its §0 row is unchanged — the turn is still under-read on the
lattice, `gear-teeth` still stands at 53/60, and the cliff toward the 60° bar is still
there. What has changed is that a second attempt can now be judged before a human has to
look at it: the reading that recovers those corners must do it **without moving
`smooth-radii` off 12**. §22.5 asked for exactly this gate; it exists now.

The open question that attempt could not answer is unchanged and is the real one — how to
separate "this boundary CORNERS here" from "this boundary CURVES tightly here" when both
are read from the same short, staircase-quantized window. The circle veto was one answer
and it was too narrow. Whatever the next one is, it now has to be calibrated on ellipse
ends and straight→arc blends, because that is what `smooth-radii` is made of.

---

## 24. The ring that could not be one circle (issue #10, 2026-09-03)

**Status: SHIPPED.** `ring-cross` circle recovery **0.78 → 0.07** px, and the mark the issue
was filed on — `logo-olympic-rings` — stops kinking through its crossings. Two cases the
defect list did not know it owned came with it: `bloom` 0.84 → 0.12, `overlap` 0.38 → 0.03,
and `petals` left the scale gate's `KNOWN_DEFECTS` at drift 3.98× → 1.84×.

### 24.1 The framing that was wrong, and how the counterfactual showed it

§0.1 re-measured this issue on 2026-08-23 and concluded, with a census to back it: of 24
candidate region loops on `olympic-rings`, **24 are rejected by `corner-veto`** and not one
reaches the circle fit. The reading was that `CORNER_TURN` is structurally mismatched — it
reads `maxTurnRad` over the WHOLE loop, and on crossing-dense art the loop's turn is
dominated by its own junction corners — and the prescription that followed was a loop-local
turn, or excluding junction corners from the veto's reading.

The census was right and the prescription was wrong, because `ringDiag` reports the FIRST
gate that declines and that is not the same as the only one. Running the counterfactual the
option switch already allowed (`planarFit.cornerVeto: false`) settles it in one line:

| case | veto | nodes | edges | verdicts |
|---|---|---|---|---|
| olympic-rings | on | 212 | 69 | corner-veto 24 |
| olympic-rings | **off** | **212** | **69** | dev-exceeds-budget 24 |
| checker | on | 7104 | 3596 | corner-veto 1760 |
| checker | **off** | **7195** | 3596 | **snapped 992**, dev 768 |

Switching the veto off changes the rings **not at all** — byte-identical output; all 24
loops simply fall through to the next gate. It is not the gate holding them back, it is
merely first in the queue. Meanwhile the same switch rounds 992 checker cells into discs, so
the veto is doing exactly the job §9.8 built it for. Both halves of the prescription — loosen
the turn reading, or exempt junction corners — would therefore have bought **zero** on this
mark while re-opening the scalloping.

The lesson generalises past this issue: **an instrument that reports the first failing gate
cannot tell you the gate is load-bearing.** `ringDiag`'s own header says a `corner-veto`
verdict and a `dev-exceeds-budget` verdict "lead to completely different fixes" — true, but
only once you know which one you would actually hit. The counterfactual costs one flag.

### 24.2 What is actually wrong: a ring is not a loop, twice over

With the veto off, the real gate reports numbers that are not close:

| loop | edges | fitted r | radialDev | budget |
|---|---|---|---|---|
| 1 / 2 | 12 | 77.4 / 77.1 | 12.62 / 12.91 | 1.50 |
| 3 / 4 / 5 | 10 | 74.9–75.8 | 11.87–12.33 | 1.50 |
| 3 / 4 / 5 | 8 | 47.9–50.0 | 15.21–18.22 | 1.50 |

`olympic-rings` is authored `r="49.25" stroke-width="9.5"` on a 342-wide canvas, so at the
512px raster its inner radius is 66.6px and its outer 80.8px. Every fitted circle lands
*between* the two, missing by roughly half the band. That is not a calibration that drifted;
it is the wrong model:

1. **A ring's face carries two radii.** Where one band passes over another, the covered
   ring's annulus loses a chunk, and what is left is a "C" whose single boundary loop runs
   outer arc → cap → inner arc → cap. Those points come from two concentric circles a
   band-width apart. No single circle fits them at any threshold.
2. **A ring's arcs live in several faces.** `ring-cross`'s middle ring is cut into four
   C-faces, each holding exactly one outer arc and one inner arc — so even a grouping that
   handled (1) could never put two arcs of the same circle together, because they are never
   in the same loop. **A ring is a document-level object; a loop is a face-level one.**

This also explains why the corpus never caught it. `concentric` and `annulus` are rings too,
but their loops are single closed edges that go to 1a's disc snap and never enter §1d at
all — `ringDiag` reports 13 and 9 `single-edge-loop` verdicts respectively. The mechanism had
no fixture exercising it in the direction where it fails.

### 24.3 The fixture, and the lens the corpus was missing

The issue's own protocol note turned out to be a hard requirement rather than a preference:
`olympic-rings` is authored with `stroke`, so `svgGround` refuses it outright and no claim
about it can carry a number. `ring-cross` is the same mechanism as FILLED ANNULI — three
interlocking rings, the middle painted first so it goes under both neighbours, at the
witness's own scale (r 72px / band 16px @512, against olympic-rings' 73.7 / 14.2) — plus a
**fourth ring, identical and touching nothing**, as an in-case control.

Authoring it proved the second half of the problem: **it passed every gate.** chamfer 0.10,
p95 0.51, parsimony 1.9× against limits of 1.0 / 2.5 / 3.0, region recovery 5/5. The rings
visibly wobble and the corpus had no number for it, for three separate reasons:

- `chamfer`/`p95` average over the whole document, so a defect confined to the arcs around a
  crossing is diluted by every correct pixel elsewhere;
- `cornersInvented` (§23) exempts traced junctions of degree ≥3 and authored crossings **by
  construction** — precisely where this lives;
- `hausdorff` sees the excursion (1.74px vs `annulus`'s 0.13px) but is a whole-document max
  with no notion of the right answer, so it cannot be gated tightly without failing art that
  has no exact answer.

A circle **does** have an exact answer, and that is what makes the residual attributable.
`geomScore.circleRecovery` finds the authored circles in the ground truth and measures the
traced boundary's radial residual against each. One-sided on purpose (traced → authored):
occlusion then needs no special case, because where a ring is covered there is simply no
traced boundary to score, whereas the missed direction would charge the trace for arcs the
renderer never drew.

**The de-biasing is the design, not a detail.** The gate is the p95 residual with each
circle's own MEAN residual removed — "did the arc stay on one circle", which is exactly what
§1d promises. It paid for itself on the first corpus run: `acute-counter` reads a raw p95 of
0.81 that is **entirely bias** (its 40px circle comes back a uniform 0.79px undersized,
p50 ≈ p95 ≈ |bias|) and a spread of 0.03. That is a different defect — a real, previously
unmeasured one, now §0 row #17 — and rolling the two together would have let a fix for
either claim the other's ground.

Calibrated @512 over the 13 flat tier-0 cases with authored circles (`ringDiag --circles
--corpus`). The corpus split into two populations an order of magnitude apart:

| | cases |
|---|---|
| circles the snap CAN fit | corner-turns 0.01 · aa-seam 0.02 · smooth-radii 0.03 · gear-teeth 0.03 · acute-counter 0.03 · annulus 0.04 · concentric 0.07 · band-cross 0.08 |
| circles CUT INTO ARCS | overlap 0.38 · ring-cross 0.78 · letter-joins 0.81 · bloom 0.84 · shaded-ink 1.16 |

The limit is **0.25** — 3× above the clean maximum, 1.5× below the lowest defect. An absolute
"this is wrong" bound, not a drift band. RED on landing: `ring-cross`, 0.78.

### 24.4 The fix: families, not loops

`snapCoCircularLoops` keeps its loop pass unchanged, and gains a second pass that runs ONCE
over the whole topology on the open edges the first did not claim: **fit each open edge on
its own, cluster them all by the circle each found, snap every cluster to its own refit.** A
ring's outer arcs become one family and its inner arcs another, wherever in the document
they were traced.

**Why this does not re-open the checker scalloping.** §24.1's counterfactual says the veto is
load-bearing, so it is kept — but applied per EDGE, which is the level at which what it says
is true. A checker cell's 90° turns sit at its VERTICES, exactly where a crossing ring's do,
which is why a whole-loop reading cannot tell the two apart. Read per edge and they separate
cleanly: a cell's side is a straight chain that turns 0° and fits no circle worth having,
while a ring's arc turns smoothly and fits its own radius. Three more guards a straight chain
cannot pass: its own fit must hold within budget, a family needs at least two member arcs,
and their combined sweep must reach `FAMILY_MIN_SPAN`.

Three things were measured wrong on the way and are worth keeping written down, because each
looked like a working fix:

**(a) An open chain is not a closed one.** `maxTurnRad` wrapped the last direction back onto
the first — right for a region loop, catastrophic for a single arc: the wrap step is the
CLOSING CHORD, which runs the opposite way, so an arc's own sweep reads as a 150° corner.
Every one of `ring-cross`'s eight ring arcs was vetoed at 132–162°, on fits of dev
0.53–1.04px. The pass looked correct and did nothing at all.

**(b) A short arc's circle fit is not usable as a clustering key.** `ring-cross`'s four ring
arcs fit r 78.0–78.4 with centres scattered over 2.6px, on a ring authored at r 80.0. A
pairwise test on (cx, cy, r) either misses real members — it left one of the four inner arcs
behind — or merges wrong ones. The pass now SEEDS AND GROWS: round 0 groups on the loose
proxy, then refits, and from round 1 the test is the one that matters — does this candidate's
own polyline lie within budget of the family's circle. The refit over several arcs is
conditioned by their combined sweep and lands within 0.14px of the authored circle
(c = (255.94, 159.99) r 79.86 against an authored (256, 160) r 80.0).

**(c) A snapped circle is worth nothing if the junctions are on someone else's.** With the
family fitted correctly, the output still barely moved: the middle ring landed at radius
80.6 while its family circle was 79.86. `arcSlice` splits into ≤90° pieces, so a sub-90° arc
emits **only its two pinned endpoints** — the circle enters solely through the handle
lengths. Those endpoints are crossing junctions, and the loop pass had already claimed them
for the neighbouring ring and snapped them radially onto ITS circle. The arc was therefore
displaced bodily off its own. The fix is the one §0 #15 named as the residue, in its
narrowest possible form: **a vertex claimed by two snapped circles goes to their
intersection**, capped at `JUNCTION_XING_MAX_MOVE` 3px (§10.4's MIN_MOVE lesson from the
other side — a junction move needs positive evidence, and a far intersection is not it). A
crossing is a point of both rings; the radial snap can only ever satisfy one.

### 24.5 `FAMILY_MIN_SPAN`, and the regression that set it

The sweep floor is the guard that stops the pass ASSERTING a circle it has not seen. It was
first set at 0.6 rad (34°) on intuition, and the corpus caught it immediately:
`schild-flat`'s worst seam went **68.5 → 77.4 ΔE**, from one family of two arcs covering 65°
between them. Two short shallow chains that happen to agree are not evidence of a ring.

The census (`ringDiag --families`, both lanes @512) says where the bar goes. On the fixture
corpus every family the pass finds sweeps **285–358°** — near-complete rings, as the
mechanism predicts. The gallery is a continuum from 45° up, with no gap, and every family
below ~100° has exactly two arcs. At **π** (half a turn) every fixture family survives, all
eight of `olympic-rings`'s do, and the short pairs are refused — `schild-flat` returns to
byte-identical.

The rule is stated as a claim about the art rather than a threshold that happened to work: a
ring cut by crossings keeps most of its 2π by construction, so anything covering less than
half a circle is not a cut ring.

### 24.6 Results

| | before | after |
|---|---|---|
| `ring-cross` circle recovery | **0.78** | **0.07** |
| `ring-cross` middle ring, outer / inner | 0.69 / 0.78 | 0.07 / 0.03 |
| `ring-cross` control ring (untouched) | 0.04 | **0.04** |
| `bloom` | 0.84 | **0.12** |
| `overlap` | 0.38 | **0.03** |
| `bloom-flat` nodes / meanΔE / SSIM | 46 / 0.113 / 0.9922 | **34 / 0.060 / 0.9939** |
| `petals` scale drift @256 vs @1024 | 3.98× | **2.01×** (still listed — see §24.7) |
| `olympic-rings` worst spread (the witness) | 0.785 | **0.664** |
| every other case with authored circles | — | unmoved |

The control ring is the load-bearing row: same ring, same image, same raster, no crossings —
and it does not move. A fix that bought the crossed rings by loosening the ring test would
show up there.

A/B, both lanes: 17 of 84 outputs moved, all of it circle-bearing art (ring-cross, bloom,
overlap, petals, nebula, aa-seam.grad, gradient-flat; gallery chrome, instagram, mastercard,
olympic-rings). Suite 463/463.

### 24.7 The user's A/B review, and three things it found

The fix went to /labs/ab before it went anywhere else, and the review is why §24 has this
section. Four observations, and only one of them was a bug — but that one was real.

**(a0) THE FIRST ANSWER TO (a) WAS VERIFIED ON THE WRONG INPUT.** Worth the most attention
of anything in this section. The A/B FIXTURE lane rasterizes its SVG cases on a TRANSPARENT
background — `writeAbSnapshots` only composites on white for the gallery lane, "the
transparent input the app's own rasterization produces" — while `circleRecovery`, the truth
gate and every measurement in §24.1–24.6 render on white. Those are two different traces of
`bloom`: with alpha the discs stay translucent and the region graph differs. The junction fix
in (a) is real and it is measured, but it is measured on the composited trace, and the
picture in /labs/ab did not move at all. The user said so — "I don't see any difference" —
and was right; the stamp was current and the fix simply did not reach that input.

Two habits come out of it. Regenerating a stamp is not evidence that anything changed: diff
the SVGs (`cmp`), which takes a second. And when a lab view and a gate disagree, check what
each one is actually FEEDING the tracer before explaining the difference — a byte comparison
against a freshly traced doc is worthless if the two used different rasterization, which is
exactly the false "STAMP IS STALE" reading that cost a round here.

On the alpha input the asymmetry is stark in the numbers, and it is not the junction rule:
the LEFT disc reads spread **0.77** and its mirror image on the right reads **0.01**. The
cause is a KNIFE EDGE in the round-0 grouping. That round compares fitted RADII within
`FAMILY_CLUSTER_REL · r` = 6.23px, and the two short pink arcs fit their own circles at
r 110.7 on a disc authored at 104 — missing by 0.6 — while their mirror images on the blue
disc fit 105.6 and 108.6 and pass. Same geometry, opposite verdicts, decided by 0.6px of a
quantity §24.4(b) already established is not trustworthy for short arcs.

The fix adds a second way in, and the sweep condition is the whole of its safety: a candidate
may also join when its polyline simply LIES within budget of the family circle, provided it
sweeps at least `FAMILY_JOIN_MIN_SPAN` (0.6 rad). §24.7(c) is the measured reason that
condition is not optional — admitting any span on the distance test alone bends arcs of
different circles onto one another. Two circles that cross can stay inside a 1.5px budget of
each other for a few degrees either side of the crossing; they cannot do it for forty.
Calibrated on this case: the arcs that must join sweep 52–56°, the fragments that must not
sweep 2–6°. Result: pink 0.77 → **0.09**, all three families 3 arcs and ~354°, and the white
speck stays (it is authored, and on this input it IS a traced region — see (a) for the
composited case where it is not).

It also reached a lane nothing else had. `petals` **passes** the scale gate at drift 1.56×
where the previous round left it failing at 2.01×: @256 improved 0.529 → 0.410 alongside
@1024's 0.263, so the ratio came down for the right reason instead of going up.

**(a) `bloom` came back ASYMMETRIC, and it should not have.** Its three discs are mirror-
symmetric about x=256 by construction, and the traced lens below the triple point had one
side bitten in. The cause was the junction rule of §24.4(c) taking `circles[0] × circles[1]`
in CLAIM ORDER. Three boundaries meet inside two pixels there — the lower two discs cross at
(256, 277.9), the upper disc's own bottom is at (256, 276.0) — and claim order is not
mirror-symmetric, so the two sides picked different crossings. Ranking every PAIR by how far
its crossing sits from the raw junction is order-independent and mirrors correctly. Measured
after: the three junctions land at (254.90, 275.93), (257.20, 275.93) and (256.05, 277.86)
against authored (254.9, 276.0), (257.1, 276.0), (256.0, 277.9) — every one inside 0.1px.

A second thing fell out of that, and it is worth writing down because it looked like a
regression: the tiny WHITE SPECK at bloom's centre disappears. It was never a traced region.
The before trace has six fills and not one of them is near-white, and the source raster has
no white pixel there either — the authored 2px² triangle is entirely AA fringe at 512. The
speck was a HAIRLINE CRACK between regions whose shared junctions had been placed
inconsistently, and consistent placement closes it. Region recovery stays 7/7 and boundary
agreement improves (chamfer 0.06, p95 0.11 @512).

**(b) `olympic-rings` still pulled, and a ring cut ONCE was the reason.** The census found 21
of its arcs unclaimed, and among them `e24`: r 66.5, sweep **266°**, the red ring's whole
inner boundary as a single edge. The "a family needs two members" rule refused it — and
nothing else would take it either, because the closed-disc snap (1a) never sees an open edge
and the line snap (1b) is not for arcs. So the longest, best-conditioned arc in the mark was
left as a freehand chain. The member count was only ever a PROXY for evidence and
`FAMILY_MIN_SPAN` is the real measure, so the proxy is gone: a single arc sweeping 266°
constrains its circle better than two 90° ones do. olympic-rings goes to 10 families.

**(c) The radius pre-filter looks like a bug and is load-bearing.** The same census showed
every one of those 21 arcs sitting 0.34–1.07px from its ring, comfortably inside the 1.5px
budget, and rejected anyway — by the cheap `|r_own − r_family|` guard, on fitted radii of 18
and 99 for arcs of a ring authored at 66.6. That is exactly the ill-conditioning §24.4(b)
exists to escape, so removing the guard looked obviously right. It was measured and
**REVERTED**: with only the distance test, arcs of genuinely different circles that graze
within budget over a short span join and are bent onto the wrong one. `bloom-flat`'s render
mean ΔE went 0.06 → **1.44** and `ring-cross`'s gradient lane blew past its own baseline
(middle inner 0.28 → 1.59, against 0.75 before §24). The crude radius comparison is what
keeps different rings apart, and the arcs it costs are worth less than the ones it saves.

**(d) `instagram` is deformed, and it is not this.** Measured at the branch point and after:
inner ring spread 1.87 → 1.75, dot 1.57 → 1.57, outer 0.87 → 0.91. Pre-existing and
essentially untouched. Its ring is small (r 25.6) and gradient-banded, so the flat trace cuts
it into many short arcs of different colours whose own fits scatter far more than
`FAMILY_CLUSTER_REL · r` = 1.5px allows them to group. A scale-relative clustering tolerance
is tightest exactly where the per-arc fits are worst; that is its own calibration and its own
row, not this one.

**(e) `ring-cross` still pulled in GRADIENT mode, and "within budget" was hiding it.** The
one place §24 had made something worse: the gold ring's inner circle read 0.70 against a 0.31
baseline. The per-member numbers name the cause outright — an arc that fitted its OWN circle
at **0.17px** was being dragged to **1.18px** on the family circle, a 7× degradation, and the
family was accepted because its overall deviation (1.18) still cleared the 1.5px budget.
Within budget is not the same as an improvement. The healthy pattern looks nothing like it:
on the same case's flat lane every member comes out better or comparable (own 1.04 → 0.73 on
the family), and the honest ratios top out near 1.7.

So a family may no longer make a member substantially worse than it already was: members over
`FAMILY_WORSEN_K` (2×) of their own fit — with a floor, so an unusually clean arc does not set
an impossible bar — are DROPPED, the circle is refitted without them, and what remains must
still clear the sweep and budget tests. Gold inner 0.70 → **0.49**, navy inner back to its
0.66 baseline, and the flat lane, the corpus and the golden records all unmoved.

Tightening the bar to 1.5 was measured and **rejected**: it buys the gradient lane a further
0.11px and takes `bloom` from 0.12 to **0.55**, because dropping a member re-fits the circle
without it and the remaining members then sit worse. The truth gate caught that within one
run, which is the argument for having built it in §24.3.

WHAT REMAINS, and why it is not a family problem. Gold's inner boundary in gradient mode is
ONE arc sweeping 270° whose own best-fit circle already wanders **0.77px** — the gradient
path's edge placement is the limit, not the grouping. The same lane's UNTOUCHED control ring
reads 0.23 against 0.04 flat, so it carries an order of magnitude more noise before any of
this runs. Against that floor the crossed ring is 0.75 → 0.30 and 0.55 → 0.16, navy 0.67 →
0.66, and gold 0.31 → 0.49: three better, one worse. Gradient art is scoring infrastructure
rather than the product target (§0's ranking rule), and the flat lane — which is the target —
is 0.78 → 0.07.

**What the review cost elsewhere.** Nothing, in the end. `petals` spent one round back in the
scale gate's `KNOWN_DEFECTS` at 2.01× — @1024 had gone resolution-free while @256 stayed on
the lattice, and a RATIO gate reads a fine-end-only improvement as drift — and (a0)'s
sweep-gated join reached the coarse lane too, closing it at **1.56×**. The one residue is
`ring-cross`'s gradient lane, where the gold ring's inner circle reads 0.70 against a 0.31
baseline (the crossed middle ring is 0.75 → 0.28 and 0.55 → 0.16 the other way, and the
untouched control ring reads 0.23 in gradient mode against 0.04 flat, so that lane carries
~0.23 of noise before anything else).

### 24.8 How far the witness got, and the trade that stops it going further

`olympic-rings` worst spread, measured against its authored circles directly (it is stroked,
so `svgGround` refuses it): **0.785 → 0.547**, over four steps — 0.682 with families, 0.668
with the single-arc rule, 0.547 with the sweep-gated join and the worsening guard.

It is no longer uniform. Blue, black and red now read **0.17–0.23**; the whole residue is on
**yellow (0.41 / 0.43) and green (0.40 / 0.55)** — the two rings that pass UNDER at every
crossing and are therefore cut into the most pieces. And a good part of what remains is not
wobble at all: every OUTER circle carries a **+0.26 to +0.40px uniform outward bias** with
~0.00 on the inners, which is §0 row #17 and invisible as a shape defect.

**The remaining arcs can be admitted, and it was measured three ways.** 20 candidates stay
unclaimed, all of them 0.34–1.07px from their ring — inside the 1.5px budget. They are held
out by the worsening guard of §24.7(e), whose baseline is a member's distance from its OWN
fitted circle. Three attempts to let them through:

1. **Skip the guard for short members** (their own fit being meaningless). olympic 0.547 →
   **0.412**. But `ring-cross`'s gradient gold ring went back to 0.70 — the member that guard
   exists to drop turned out to sweep only 38°, not the ~143° assumed.
2. **Skip the guard for members admitted on the geometric route** rather than on radius
   agreement. Identical outcome: olympic 0.412, gold 0.70, because that member joins
   geometrically too.
3. **Give `arcSlice` a minimum of two segments** so a sub-90° slice carries a node actually
   ON its circle instead of only its two pinned endpoints. olympic 0.547 → 0.420 — but gold
   unmoved, so this is not the mechanism, and it costs nodes for nothing. Reverted.

The two contested members are **indistinguishable in every local property**:

| | span | own circle | own dev | dev on family | joined via |
|---|---|---|---|---|---|
| `ring-cross` grad e18 (must be dropped) | 38° | r 26.5 vs family 63.9 | 0.17 | 1.18 | geometric |
| `olympic-rings` e37 (should be kept) | 49° | r 18.2 vs family 66.6 | 0.28 | 1.13 | geometric |

Nothing the tracer can see separates them. The difference is only in the ANSWER — whether the
family circle or the freehand arc is closer to a truth neither of them knows. And the
population cannot break the tie either: over the **27 gallery marks with authored circles the
two settings are byte-identical**, 0 of 27 differ. It is a two-witness trade.

**Settled by the user, 2026-09-04: take the olympic gain.** The rule shipped is the one that
states the principle rather than the outcome — the worsening guard's baseline is a member's
distance from its OWN fitted circle, so it is only asked where that fit was CREDIBLE enough
to be the reason the member joined. A member admitted on the geometric route has, by
construction, an own circle nothing like the family's (e37: r 18.2 on a ring of 66.6), and
"it sits 0.28px from THAT" is not evidence of anything. When a member's own circle is
nonsense, believe the family.

  olympic-rings  0.547 → **0.412**   yellow 0.43 → 0.38, green 0.55 → 0.36, black 0.20 → 0.17
  ring-cross gradients, gold inner   0.49 → 0.70 (the accepted cost)
  flat lane, corpus, golden, suite   unmoved

Recorded so the next person does not re-derive it: this is a TWO-WITNESS trade with no
discriminator, not a tuned threshold. Reversing it means dropping every member that fails
the ratio, credible or not.

### 24.9 What is left

**CLOSED by §25 (2026-09-04).** The 18 unclaimed arcs on `olympic-rings` and the
wrong-angled crossing corners were ONE defect, and the direction was the right one: decide
membership from the TOPOLOGY at the junction (which incident edges continue one another).
All 55 arcs now reach a family and the worst crossing corner is 0.60° off authored instead of
11.13°. The admission for an equal-strength crossing turned out to be a RANK (which pairing
is straightest) and not a threshold — §14's own `THROUGH_TURN_DEG` starts vetoing real
continuations at @1024. `docs/handoff-through-chains.md` remains as the record of the four
dead ends §24.8 measured; **§25** is the outcome.

### 24.10 Also open


- **`instagram`'s small gradient-banded ring** (spread 1.75, pre-existing) — §24.7(d). The
  round-0 grouping tolerance is `FAMILY_CLUSTER_REL · r`, which is tightest exactly where the
  per-arc fits are worst. An absolute floor alongside the relative one is the obvious idea and
  is NOT free: §24.7(c) is the measured warning about loosening this pass's grouping.
- **`olympic-rings` reads 0.547** against `ring-cross`'s 0.07 — see §24.8 for exactly what is
  left, the three measured attempts on it, and the trade that stops it going further.
  **SUPERSEDED by §25:** every arc is now in a family and the ring is one circle to 0.01px of
  roundness; what the spread number still carries there is CENTRE PLACEMENT, which is §0 #17
  and measurably not a fit problem (§25.3).
- **`letter-joins` 0.81 is NOT this mechanism**, despite reading like it. Its three bowls are
  each ONE CLOSED edge, so they never reach §1d — `ringDiag` counts 18 single-edge loops and
  not one candidate — and the family pass groups OPEN arcs, so it cannot reach them either.
  What declines is 1a's own disc snap: a bowl with a join in it turns sharply, the corner
  veto refuses to round it (rightly — it would eat the join), and the arc is then fitted
  freehand. **A circle interrupted by a CORNER rather than by a crossing is its own fix**,
  and it is the obvious next one: the same family idea applied to the sub-chains of a single
  closed edge, split at its corners.
- **`shaded-ink` 1.16** is issue #15 seen through this lens, not a circle problem: the colour
  path carves the art, so the boundary is in the wrong place before any snap runs.
- **The gate is @512 and flat-art only**, for §23's reason — every radius halves at 256, so
  the same relative error is half the pixels there and the limit would be its own
  calibration.
- **The junction-intersection rule only fires where two circles both claim a vertex.** A
  junction between a snapped circle and a fitted LINE (a spoke meeting a ring) still gets the
  radial snap; §17's arm-intersection placement is the mechanism for that case and was not
  extended here.

## 25. Through-chains — membership from the topology, not from the fit (2026-09-04)

**Status: SHIPPED (PR open for review).** The residue §24.9 handed on
(`docs/handoff-through-chains.md`) is closed on the witness. All **55** of `olympic-rings`'
candidate arcs now reach a co-circular family (§24 got 37; the 18 that did not were the whole
defect), and the crossing corners the handoff's §2 names as the second symptom land within
**0.60°** of authored where the worst was **11.13°**.

| `olympic-rings` @512 | §24 | §25 |
|---|---|---|
| candidate arcs in a family | 37 of 55 | **55 of 55** |
| circle **roundness** — p95 about the trace's own circle | 0.33 | **0.01** |
| crossing corner angle, mean / p90 / **max** error | 1.26° / 3.76° / **11.13°** | 0.22° / 0.50° / **0.60°** |
| circle **centre** offset, worst | 0.43 | 0.50 |
| `circleSpread` (the gate's number, the three folded together) | 0.45 | 0.53 |

The last two rows are the honest cost and §25.3 is about them. Gated corpus: **unmoved on all
13 circle-bearing cases**, byte-identical. Truth gate 75/75, suite 463/463, golden untouched
(every golden case is byte-identical with §25 on or off, so the three stale advisories in
`trace-regression` are not this change's to bless). A/B: **4 of 84 outputs moved** —
olympic-rings flat + grad, and `nebula.flat` / `petals.flat` by mean ΔE 0.018 / 0.002.

### 25.1 The measurement that had to come first

The handoff asked for one thing before any code: *if §14's contrast rank admitted its
equal-strength junctions, which pairing would tangent continuity choose, and is it right?*

§14 joins two arms across a junction and fits them as one window, but only where the CONTRAST
RANK finds a WEAK arm aiming a STRONG one — because for weak/strong the strong pair IS the
through-pair, for free. Five saturated rings on white have no weak edge anywhere, so the rank
has zero candidates and 0 of 46 junctions move. The open question is which pairing is right
when three or four EQUALLY STRONG arms meet.

`bench/xingDiag.ts` answers it: at every junction, enumerate every pairing, score each
by §14's own chord turn, take the matching tangent continuity picks (straightest first, each
arm used once), and compare with GROUND TRUTH — which arms lie on the same authored circle.
`olympic-rings` is stroked so `svgGround` refuses it; its circles are read off the `<circle>`
elements as centre ± half the stroke width (`geomScore.strokedCircleGround`, which also makes
the mark issue #10 was filed on scorable in `ringDiag --circles` for the first time).

**Correct at every real crossing, at every resolution:**

| | @256 | @512 | @1024 | @2048 |
|---|---|---|---|---|
| chosen matching correct | 32/32 | 32/32 | 32/32 | 32/32 |
| margin over the straightest rejected pair | ≥45.0° | ≥45.0° | ≥36.9° | ≥43.2° |
| worst TRUE continuation turn | 19.4° | 16.5° | **20.2°** | **20.2°** |
| true continuations §14's `THROUGH_TURN_DEG`=20 would veto | 0 | 0 | **1** | **1** |

**That last row is the design.** §0 #14's scale-dependence lands squarely on the ABSOLUTE
reading — the threshold sits at 0.99× the worst true continuation once the raster is fine
enough, and starts vetoing real continuations. The RANK does not move: right at every scale,
never by less than 36.9°. So the admission for an equal-strength crossing is *which pairing
is straightest*, not *is this pairing straight enough*. The turn cap is kept as a coarse
sanity bound (`CHAIN_TURN_MAX` 30°, with TRUE CONTINUATION ≤ 20.2° and REAL CORNER ≥ 45.0°
across four resolutions and the whole gated flat corpus), but the margin is what decides.

Corpus-wide the chosen matching is correct on **46/46** junctions of circle-bearing art.

**THREE SCORING TRAPS, each of which first produced a false negative.** They are the reason
this section exists rather than a one-line "tangent continuity works":

1. **Ground truth is a MATCHING, not a pair.** At a degree-4 crossing of two circles BOTH
   pairings are true continuations at once — `bloom`'s triple point is exactly this. Scored
   one-pair-against-one-pair, `bloom` read 7/8 and `overlap` 2/4; scored as matchings, both
   are 100%.
2. **A canvas-clip junction is not a crossing.** `olympic-rings` is authored tangent to its
   own canvas on all four sides, so 14 of its 46 junctions are places where a ring runs off
   the raster and its boundary continues ALONG the straight image edge. "On the circle" and
   "on the border" then agree to a fraction of a pixel and read a turn of **0.0° exactly**.
   Every rule of this shape gets all 14 wrong, and not one of them is a ring defect.
3. **A short arm's chord direction is staircase noise** — §14's `MIN_ARM` already says so.
   Without it, `overlap`'s two 3px lens tips look like counter-evidence and are not.

### 25.2 What chaining actually buys: a radius worth trusting

§24.8's blocker, restated: a short arc's own circle fit is noise (r 18.2 and r 99 on a ring
authored at 66.6), the worsening guard's baseline IS that fit, and every attempt to decide
membership from it fails on one witness or the other — four of them measured and rejected in
§24.8 / handoff §3. The way out is not a better threshold on that quantity. It is to stop
asking it:

    |fitted r − authored r| — the CHAIN: max 1.38px over 16 chains
                    its member EDGES alone: max 75.65px over 43 edges     (@512)
                                            max 178.67px                 (@2048)

The pass therefore joins arcs FIRST and clusters SECOND. `throughChains` in
`planarBeautify.ts` runs over the §24 candidate list, surveys every incident open edge at each
junction (not only the candidates — the arm that decides a pairing is usually the covered
ring's boundary, which the family pass will never touch), links only pairs of candidates, and
walks the links into chains. A chain must still BE an arc: its own fit within budget, or it
falls back to its members unchained, never dropped. Everything downstream is unchanged —
what changes is that `cands[k].c` is now a ring's fit rather than a fragment's.

`ring-cross` shows the mechanism at its cleanest: the middle ring's inner and outer circles,
which §24.2 established can never share a face, come back as complete **360° chains of four
edges**, fitted r **80.00** and **64.03** against authored 80.0 and 64.0.

`chainArcs: false` restores the §24 tracer byte-identically — §24.1's lesson, that a census
naming the first failing gate cannot tell you the gate is load-bearing, kept as a flag.

### 25.3 The lens folded three defects into one, and the third now dominates

**`circleSpread` went UP on the witness, 0.45 → 0.53, and reading that as a regression is the
trap this section exists to prevent.**

§24.3 already pulled one term out of the raw residual: `bias`, a circle uniformly the wrong
SIZE, "a different defect — and rolling the two together would have let a fix for either claim
the other's ground". There is a third. A traced circle of the right size and shape in the
wrong PLACE produces a residual d·cos(θ−φ) about the authored one, so it reads as spread ≈ d
however perfectly round the trace is. That term was invisible while the rings were still
wobbling, and it dominates the moment a ring is genuinely recovered as ONE circle.

`circleRecovery` now reports both halves alongside `spread` (**neither is gated — the limit
stays `spread`**): `centre`, the traced circle's centre offset, and `roundness`, the p95
residual about the trace's OWN best-fit circle — "did the arc stay on one circle" with both
placement terms removed. On `olympic-rings` every one of the ten circles goes to **roundness
0.01px**: the trace IS ten circles, to a hundredth of a pixel, where §24 left up to 0.33.

**And the centre error is not the fit's fault.** Fitting each ring's evidence with the
ALGEBRAIC (Kåsa) estimator the tracer uses and with a GEOMETRIC one that minimises the true
orthogonal residual gives centre errors **identical to two decimals on all ten circles**
(`xingDiag`, "PER AUTHORED CIRCLE"). A partial-arc fit bias would have shown there. The
evidence itself is displaced, and the split is the same one §24.8 found: blue/black/red read
0.08–0.23 while yellow and green — the rings cut into the most pieces — read 0.34–0.43. That
is the §0 **#17** family (`Δr` on the same table is +0.33 to +0.42 on every OUTER circle and
−0.05 to −0.19 on the inners, exactly #17's signature, measured on the RAW network before any
snap runs). The handoff named it out of scope in advance and it stays out of scope.

The honest cost line: yellow's two circles move 0.38 → 0.50 and 0.43 → 0.46 of centre error,
because more of the ring is now on one circle and therefore shows more of that displacement.
Eight of ten are unchanged or better. It buys roundness 0.33 → 0.01 and the corner angle
11.13° → 0.60°.

### 25.4 Exposure, and what did NOT move

The pairing being right on rings says nothing about art with no rings in it, so the blast
radius was counted before the change was believed (`xingDiag --corpus`). At `margin ≥ 30°`
over the gated flat corpus, `checker` chains **1667 of 1681** junctions — correct (a
checkerboard vertex genuinely has two straight-through pairs) but by far the largest exposure
in the corpus, and the downstream guards are what absorb it: a straight chain fits no circle
worth having, so the per-edge corner veto, the own-fit-in-budget test and `FAMILY_MIN_SPAN`
refuse it exactly as they refuse the unchained version. `hairlines`, `letter-joins`,
`gear-teeth`, `bar-caps`, `smooth-radii`, `overlap`, `concentric`, `annulus`, `sharp-star`,
`corner-turns`, `acute-counter` and `nebula` chain **zero**.

Measured after: the gated corpus's circle recovery is byte-identical on all 13 cases, and the
A/B stamps differ on 4 of 84 outputs — the witness, and two cases by mean ΔE ≤ 0.018.

### 25.5 What is left

- **`olympic-rings` centre placement (0.50px worst)** is now the whole residue on that mark,
  and it is §0 **#17**, measured here on the raw network: the evidence is displaced before any
  snap, and no estimator recovers it. The new `centre` / `roundness` columns are the lens for
  it when someone takes #17 on.
- **The gate still reads `spread`,** which folds size, placement and wobble together. That is
  deliberate — it is an absolute "this is wrong" bound and it caught §24's regressions in one
  run — but anyone judging a ring change should read `roundness` next to it.
- **Chaining is gated to degree ≥3 junctions,** matching the census. A degree-2 vertex is an
  unambiguous continuation and joining those is free evidence that was NOT measured here.
- **The junction-intersection rule (§24.4c) is unchanged.** With both arms of a crossing now
  snapped it fires on strictly more junctions, which is why the corner angles closed; a
  junction between a snapped circle and a fitted LINE still gets the radial snap (§24.10).
- **Instruments:** `xingDiag` (the pairing census, `--corpus`, `--scales`, `--all`),
  `xingAngle` (crossing corner angles against the authored crossing, `--nochain`),
  `ringDiag --circles` (now scores stroked circles, so `olympic-rings` carries a number).

## 26. The ramp painted over two flat objects — a veto that could not see a narrow step (2026-09-05)

Traced with gradients ON, the tracer fused two DISJOINT flat objects into one region and
painted them with a linear/radial gradient that is a step: `logo-olympic-rings`' blue ring ∪
green ring, 182 authored units apart, as `#0078d0` to t 0.354 and `#00a651` from 0.646;
`letter-joins`' background ∪ a letter; `logo-mastercard` five times over. The handoff
(`docs/handoff-fused-gradient.md`) had measured the shape of it, ruled out three things, and
left one question and one warning: find where the fusion is DECIDED before touching anything
(§24.1's lesson — the shipped veto's counterfactual at 0 changes nothing on the two clearest
witnesses, so it is not the load-bearing gate), and do not calibrate any signal on eyeballed
labels (how `profileCliff` went wrong, §10.3). Both were followed and both paid.

### 26.1 The measurement that had to come first

`evalPair` (segment.ts, Step 3c) accepts a union when the union fit's Oklab residual is under
`mergeTol`, its profile gap is under `maxProfileGap`, and its unwitnessed jump is under
`maxUnwitnessedJump` unless both sides are themselves ramped (the §10.3 flat-flank escape).
A read-only observer (`SegmentOptions.onPair`, threaded through a `segment` override on
`VectorizeOptions` — the `planarFit` idiom) now reports all four terms for every evaluation
that ran, computed in full past the short-circuit, and one record per accepted merge in
merge order. `bench/stepRampDiag.ts` is the consumer. With the observer set the output
is byte-identical (66 of 66 stamp SVGs `cmp`-equal to `before-stepramp`).

On `olympic-rings` @512 on white (24 fine segments, so the candidate gate is off and every
pair is eligible; 526 evaluations, 20 merges, 4 final groups):

| merge | union | res | gap | jump | solid I / J | ΔE of means |
|---|---|---|---|---|---|---|
| 2 | `{3}` black ∪ `{5}` red | 0.0000 | 0.000 | **0.000** | 0.0000 / 0.0000 | 0.657 |
| 8 | `{1}` blue ∪ `{11,13}` green | 0.0000 | 0.000 | **0.000** | 0.0000 / 0.0000 | 0.262 |

**The pair reaches `evalPair`, and the veto's own measurement reads 0.** The same colours
had been evaluated twice before, as blue ∪ ONE green arc, and read jump 0.262 / gap 0.250 on
both — correctly vetoed. What changed at merge 8 is the union's shape, and with it the fit
the greedy picked: a radial centred at (343, 76) with r 341 px whose two flats meet at
t 0.479 → 0.521. The 24-bin occupancy of that fit's t has NO empty bin:

```
{1}#0078d0 ∪ {11}#00a651        radial c(79,0)  r 371   t-bins ####██████#······####███   jump 0.262  vetoed
{1}#0078d0 ∪ {13}#00a651        linear len 432          t-bins ██████#██······██######█   jump 0.262  vetoed
{1}#0078d0 ∪ {11,13}#00a651     radial c(343,76) r 341  t-bins ##########█##██######███   jump 0.000  ACCEPTED
```

`unwitnessedJump` binned t into 24 and measured contrast only across EMPTY interior bins. A
sample-free stretch narrower than two bins (< 2/24 = 0.083 of the axis) can sit between two
filled bins and never register. At sample resolution the blue∪green hole is 0.073 of t and
black∪red's is 0.054, with the full contrast across each (0.262 / 0.657). The greedy search
runs every pair through two fit types and four radial centres and keeps the residual minimum;
where a parametrization with a sub-bin step exists, it finds it. That is why the §4
counterfactual could not move: at `maxUnwitnessedJump` 0 the veto still compares 0.000 ≤ 0.
Nothing about the threshold, the flat-flank condition or the merge reaching the gate was
wrong; the instrument was blind at the resolution the defect lives at.

### 26.2 Ground truth, and the census labelled by it

The handoff's §6 labelled the 45 stamp gradients "suspected fake" / "unambiguously real" by
eye and said so. Checked against the SOURCE (`grep` of `<linearGradient|<radialGradient>`
per SVG, and the fills around them):

- **`flute-flat` authors NO gradient** — it is the Fluent FLAT twin. Every one of its traced
  gradients is a union of near-colour flats; the handoff's "one step-ramp alongside genuinely
  smooth ones" is two fakes and a family of fakes. The mixed-art witness with real ramps is
  `logo-mercedes-benz` (15 authored gradients).
- **`logo-instagram` authors a FLAT object** (`fill="#16375f"`) next to its three gradients;
  its navy ∪ pink fusions are a flat object swallowed by a ramp — fake in a gradient-authoring
  case, which a case-level label would have called real.
- **`aurora` authors one real gradient and white STROKES** (the corpus labels it flat because
  it is stroked, §7); its lavender ∪ white union is the stroke fused into the field.
- `olympic-rings`, `mastercard`, `chrome`, `letter-joins`, `corner-turns`, `peak-drop`,
  `acute-counter`, `seam-corner`, `overlap`, `bloom` author none: on those, EVERY accepted
  union of two flat blocks of different colour is a fusion of distinct objects by definition.

`stepRampDiag --census` traces every /labs/ab case with gradients ON (fixtures on transparent
AND on white, gallery on white) and lists each accepted Step-3c merge with its terms, the
sides' own flatness, and the source's authored-gradient count: 851 merges, of which 130 are
FLAT∪FLAT (min side solid ≤ `FLAT_FLANK_RES` 0.008) with different colours — the only
population a step-paste can hide in. Two lenses were scored against those labels:

1. **The widest sample-free hole, and the ΔE across it.** Catches the big ones (mastercard
   0.64–1.00, olympic 0.26–0.66, acute-counter 0.57) and reads ≤ 0.009 on every posterized-
   band reunite. But a second family of fakes reads exactly **0.000**: letter-joins,
   corner-turns, peak-drop, overlap, chrome, instagram. There the widest hole is elsewhere in
   the profile (the background is split by other letters; the ring's own pieces) and the two
   flats meet across a NARROW gap whose flanks the lens never compares. Wrong hole.
2. **The largest step at ANY boundary between consecutive samples along t**, comparing the
   W = 1/24 windows on either side. Two forms: their pooled means, and each side's own linear
   trend in t EXTRAPOLATED to the boundary. The extrapolated form is the one that survives:
   a genuine steep ramp piece on `logo-instagram` reads **0.096 pooled but 0.012 extrapolated**
   (its two trends meet), while a step between two flats reads its full contrast either way.

The extrapolated step, over the 130 labelled rows, at the shipped threshold 0.12:

| case (authored gradients) | fusions caught / rows | max step |
|---|---|---|
| `logo-mastercard` (0) | **6 / 6** | 1.000 |
| `corner-turns` (0) | **14 / 14** | 0.391 |
| `logo-olympic-rings` (0) | **3 / 3** | 0.657 |
| `letter-joins` (0) | **4 / 4** | 0.254 |
| `acute-counter` (0) | **4 / 4** | 0.572 |
| `peak-drop` (0) | **2 / 2** | 0.572 |
| `overlap` (0) | **2 / 2** | 0.380 |
| `logo-instagram` (3, + a flat object) | **2 / 3** — the third is the real ramp piece above | 0.245 |
| `aurora` (1, + strokes) | **1 / 1** | 0.129 |
| `flute-flat` (0) | 3 / 19 | 0.414 |
| `logo-chrome` (0) | 0 / 1 | 0.086 |
| `seam-corner` (0), `bloom` (0) | 0 / 2, 0 / 1 | 0.030, 0.019 |
| `logo-firefox` (12) | 0 / 30 | **0.078** |
| `bg-ramp-twin` (1) | 0 / 24 | 0.005 |
| `gradient-flat` (1), `bg-ramp` (1) | 0 / 4, 0 / 2 | 0.004, 0.003 |
| `logo-mercedes-benz` (15) | 0 / 4 | 0.050 |
| `nebula` (png), `petals` (png) | 0 / 3, 0 / 1 | 0.026, 0.015 |

**41 of the 60 fusions in no-gradient (or flat-object) art are caught; 0 of the 70 honest
reunites in gradient-authoring art are.** The other 721 merges — same-colour reunites and
unions with two ramped sides — include 564 with a flat flank, and none of those reads above
0.06. What does not separate is the **near-colour family**: `flute-flat`'s remaining 16
unions (≤ 0.080), `chrome` (0.086), `seam-corner`, `bloom` sit under `firefox`'s real
0.078. At scale W a 0.08 step between two flats and a real steep ramp piece are the same
number, and no threshold in the census orders them. That is §0 **#18**.

### 26.3 The fix

`unwitnessedJump` is now the sample-resolution, side-extrapolated step: sort the union's
samples by the fitted t, and at every boundary between consecutive samples compare the
least-squares Oklab-vs-t trend of the W-window on each side, evaluated at the boundary
(the plain mean when a window has < 3 samples or no spread in t); the veto's value is the
largest such ΔE. Prefix sums make it O(n log n) per evaluation, and it only runs where the
residual and profile-gap terms have already passed. The option keeps its name and its
threshold (`maxUnwitnessedJump` 0.12), the flat-flank condition is unchanged, `profileGap`
still reads its 24 bins, and the scope rule (§10.3: auto path only) is untouched. The
observer now reports the value the veto uses, plus where along t it sits and the 24-bin
occupancy (what the old veto saw).

### 26.4 The red gate

The handoff's §3 named it: `letter-joins` traced with gradients ON measured paint p95 18.72
against the §10.3 paint gate's 8.0, and no row pointed the gate at it (the case is
`gradients: false`; the paint gate runs on gradient tier-0 rows only). `paintProbe.ts`
confirmed it on the unchanged tracer (mean 2.74 / p95 **18.61**, RED; the flat lane 0.12 /
0.00), and `truthCorpus.ts` now carries **`letter-joins-grad`** — the same art with
`gradients: true`, tier 0 — so the paint gate gates it. Flat art in the gradient lane is the
shape of the product's mixed case, where gradients are correctly on and the flats must stay
flat. After: mean 0.36 / p95 **0.50**. Green @512 and in the @256 lane.

### 26.5 After (the numbers)

A/B stamps `before-stepramp` (fed752e) ⇄ `after-stepramp`, `cmp` per file: **9 of 84
outputs moved, all nine in the GRADIENT lane; the flat lane is byte-identical on all 42.**

| case (grad lane) | gradients | paths | what changed |
|---|---|---|---|
| `logo-olympic-rings` | 2 → **0** | 4 → 6 | five solid rings + white, as the flat lane |
| `logo-mastercard` | 5 → **0** | 5 → 5 | every step-ramp gone |
| `letter-joins` | 1 → **0** | 2 → 4 | background and letters separate |
| `corner-turns` | 1 → 0 | 3 → 3 | |
| `acute-counter` | 1 → 0 | 3 → 3 | |
| `peak-drop` | 1 → 0 | 4 → 3 | the fused gold∪ink region's pieces went home |
| `overlap` | 0 → 0 | 4 → 4 | the white piece back in the background (the fusion had been painted solid) |
| `logo-instagram` | 2 → 1 | 5 → 6 | the authored flat navy object is its own region |
| `flute-flat` | 3 → 3 | 3 → 4 | the one 0.414 fusion split; the near-colour family stays |

Paint (render-vs-source CIE76 ΔE, gradient lane on white, `paintProbe --ab`): `letter-joins`
2.74 / 18.61 → **0.36 / 0.50**; `aurora` 2.11 / 6.79 → 1.18 / 2.78; `logo-instagram` p95
7.33 → 6.18; `flute-flat` 0.30 / 0.56 → 0.24 / 0.53. The honest cost line: `logo-olympic-rings`
mean 1.04 → 1.42 and p95 0.88 → 2.01, `logo-mastercard` p95 0.00 → 2.19 — the step-ramp
reproduced the two solids pixel-exactly with its transition in the empty gap, so by raster
fidelity the fake was perfect; the solids re-flood the AA at the crossings slightly
differently. Both sit far inside the gate (3.0 / 8.0), and structure wins over raster
fidelity here, per the product target (§10.3 made the same call on `nebula`).

`node --test test/truth-gate.test.ts` green (every row, both lanes, incl. the new one).
`pnpm test` green. The golden regression prints advisory "output changed" lines for
`nebula`, `schild-flat`, `aurora-flat` — and the same three lines with the SAME hashes print on main's tracer (stash + re-run), so that is the pre-existing drift the golden carries (unblessed since 2026-07-28) and nothing here is re-blessed: this change moves no golden case.

Re-running the census on the fixed tracer: no accepted flat∪flat union of different colours
reads above 0.12 any more (92 rows remain, all in the near-colour family below).

### 26.6 What is left

- **The near-colour family — §0 #18.** `flute-flat` 16 / 19, `logo-chrome`, `seam-corner`,
  `bloom`: flat∪flat unions with a step ≤ 0.086 that a real ramp piece (`firefox` 0.078)
  matches at scale W. Not a threshold question. The handoff's untested idea — that the
  discriminator is spatial, "the ramp continues across nebula's gap and steps across
  olympic's" — is the lead with the most in it; the census is the harness to score it on,
  and `nebula`/`firefox`/`bg-ramp-twin` are the cases any such rule must survive.
- **`logo-mercedes-benz` is byte-identical**, and that is right. Its three step-like ramps
  (dark slate → light grey over 4–10% of the axis) are not Step-3c unions at all: none of the
  mark's 16 accepted merges touches a light-grey segment (`stepRampDiag --case mercedes-benz`).
  They are single fine segments spanning the authored soft-shadow overlays along the star
  arms (`#02131F → transparent`, gradients e–j in the source) — authored shading painted as a
  steep ramp. The handoff's §6 transition-span lens, which flagged them, reads the OUTPUT and
  cannot tell an authored steep ramp from a fused pair; it was not needed here and should not
  be trusted alone.
- **`aurora` on the fixture lane's transparent input is unchanged**; the stroke fusion the
  census caught appears on the white composite only.
- **`suggestGradients` is unchanged.** Flat art still never enters this lane in the app;
  this is the mixed-art case, where it is on by the probe's own reading.
- **Instruments:** `stepRampDiag` (`--case`, `--pair a,b`, `--transparent`, `--all`,
  `--jump J` counterfactual, `--census`), `paintProbe` (`--case`, `--ab`, `--lane`).

---

## 27. The ink that was carved along its own shading (issue #15, 2026-09-05)

Issue #15, filed from the icon-sheet work: a single-ink icon with soft shading, traced
through the colour path, comes back cut into pieces along the line where the nearest
palette tone flips — a disc loses an arc, a bar is sliced lengthwise. `quantize` keeps the
ink's tones as separate entries because each tone is a wide flat plateau and therefore
carries exactly the flat-interior evidence §9.7 and §12.3 use to protect a REAL authored
colour, and the tones sit ΔE 4.4–11.1 apart, where two authored colours can also sit
(`fluent-flute-flat`'s pair is ΔE 4.5, a gated region-drop regression if merged). The issue
said on its face that a threshold move is the wrong axis and asked for a gated fixture
first; §0.1 authored `shaded-ink` (2026-08-23) with the shading pair and a distinct-colour
control pair within 0.2 ΔE of each other, so that no colour-distance rule can pass it.

### 27.1 The measurement, and the two things that were wrong with the first reading

**The separating evidence is WHERE two entries meet, not how far apart they are.** Two
authored flats meet at an anti-aliased seam: nearest-colour assignment sends the one blend
pixel to whichever side it is nearer, so across the label boundary the SOURCE colour still
jumps by at least half the two colours' distance (a pixel-aligned seam: the whole distance).
That is not a calibration, it is what "nearest" means. Two shading tones meet through a
ramp: the boundary falls at the ramp's midpoint and the source pixels either side of it
differ by one 8-bit level. `bench/softPairDiag.ts` measures it per adjacent pair of
`quantize` clusters — the step |src(p) − src(q)| relative to the pair's modal-colour
distance, over every 4-adjacent pixel pair straddling the boundary, as a HARD share (step
≥ ½ · distance) and a median — on the raw labels, before any cleanup moves a pixel.

Two corrections before the numbers were trustworthy:

1. **The raw share was contaminated by a halo.** The fixture's knife-edge pair read **26%
   hard** (median 0.13) — "mixed", not soft. A darker tone's anti-alias rim against white
   passes through the lighter tone's colour cloud (`#0f1c13` at 95% coverage on white is
   nearer `#15251b` than itself), so every dark shape wears a 1px halo labelled as the
   light tone, and the halo's boundary with the dark interior is a real step. Restricting
   the census to INTERIOR pairs — both pixels' 4-neighbourhoods within {a, b} — drops the
   pair to **0%** (747 interior pairs @512, 364 @256) and leaves the seams untouched.
2. **Softness alone is not the rule — `aurora`.** Its eleven k-means bands are 0% hard too:
   a smooth gradient traced flat IS a soft chain. The flat path posterizes such art today,
   the gradient lane is where it belongs (`suggestGradients` sends it there), and turning a
   gradient into one flat blot is not the fix. What separates the two is the SPAN: the
   fixture's three tones span **ΔE 11.1**, `aurora`'s ramp spans **48.9**.

**The census** (`softPairDiag --census`, 26 tier-0 SVGs + 152 gallery marks, quantized as
the flat path does at detail 0 / despeckle 25, interior boundary ≥ 24 pairs; every pair
labelled by whether its SOURCE SVG authors a gradient, since a source with none cannot
contain a ramp):

| @512 interior hard share | pairs | from gradient-free sources |
|---|---|---|
| 0–5% | 411 | **0** |
| 5–10% | 15 | **0** |
| 10–60% | 54 | 5 (`olympic-rings` 14% / 54% at n=28, `dracula` 24% / 30%) |
| 60–90% | 43 | 15 |
| 90–100% | 379 | 206 |

Bimodal, with the whole soft mode from gradient-authoring art — the sign is unambiguous and
`SOFT_HARD_MAX = 0.1` sits under the nearest gradient-free pair by a factor of 1.4. @256 the
same shape: 307 pairs at 0–5%, none gradient-free, seams at 90–100%.

Chaining the soft pairs (union-find) and reading each component's DIAMETER (max pairwise
ΔE of its members' modal colours): 73 components @512. `shaded-ink` 11.1 (its four
clusters: three tones + one ramp slice). `aurora` twice — 11.1 for the 50%-white chevron's
three light tints and 48.9 for the ramp. Then a continuous run of subtle brand gradients:
`wikipedia` 12.3, `microsoft-defender` 12.9, `lg` 12.9, `fly` 14.2, `ubuntu` 14.7,
`auth-js` 15.2, `affinity-designer` 15.8, `google-classroom` 17.9, `ups-wm` 18.1 … and the
real gradient chains at 25–130 (`kotlin` 79.5, `bg-ramp` 113.9, `canva` 129.9). There is
**no gap** between 11 and 20, so the cap is a product choice rather than a calibration:
under a FLAT trace a soft tonal variation this small is one flat colour, a wider one keeps
posterizing exactly as before. **`SHADE_SPAN = 16`** — the fixture's real-sheet tones with a
44% margin, every multi-band gradient chain untouched.

### 27.2 The fix

`src/lib/trace/shadingFuse.ts` — `fuseShadingTones`, called by `segmentFlatPalette` on
`quantize`'s raw output before `flatInteriorCounts` / `classifyBlends` / `dropMinorColors`
see it (step 1b). Per adjacent pair: interior boundary census; SOFT when ≥ 24 interior
pairs and hard share ≤ 0.1 (identical modal colours count as soft). Soft pairs chain into
components; a component whose diameter ≤ `SHADE_SPAN` fuses into its largest member
(count-weighted centroid, the mode-snap picks the final hex as everywhere), the palette
re-sorted by count — the contract `classifyBlends` relies on. A no-op returns the same
object, so any image without a qualifying component traces byte-identically by
construction. `PaletteSegmentOptions.shadingFuse` (default true) turns it off for the
mechanism gate. The flat path is the only caller; the MS/gradient lane is untouched.

**The answer sheet had to learn what an ink is.** `scoreRegions` reads regions off the
RASTER, so the fixture's plateaus are three colour-regions, and a trace that correctly
paints the ink ONE colour is scored as dropping two of them (ΔE 4.44 / 6.80 / 11.09 > the
ΔE 4 match). `TruthCase.inkFamilies` lists the authored gradient's stops — knowledge that
is in the SVG, not a tolerance — and `scoreRegions({ inkFamilies })` folds a family into
one region: recovered when the paint is within ΔE 4 of ANY member, ink kept over the union,
membership by colour (within ΔE 4 of a member or of the Lab segment between two members, so
the ramp's own 8-bit levels, which clear the area floor @1024, belong too). Colours outside
every family score exactly as before — which is why the control pair is not listed and
must still come back as two regions. Threaded through the CI gate, `groundTruthRun` and
the workbench.

### 27.3 The red gate, and the numbers

`test/shading-fuse.test.ts`: the same two tones (`#15251b` / `#0f1c13`, ΔE 4.44) laid out
both ways on a synthetic canvas — joined by a 24px ramp they fuse to ONE label; meeting at a
crisp seam they stay two and the call is a byte-identical no-op; a 96px ramp between two
colours ΔE 116 apart bands and is left alone. Then the mechanism gate on the real fixture:
`shadingFuse: false` carves the ink into ≥ 2 fills, the default paints it as ONE, and the
ΔE 4.63 control pair is traced verbatim (`#4a6aa8`, `#5670a8`) either way.

`shaded-ink`, before → after:

| res | chamfer | p95 | Hausdorff | spurious | nodes | parsimony | regions |
|---|---|---|---|---|---|---|---|
| 256 | 1.36 → **0.15** | 16.51 → **0.46** | 29.6 → 0.66 | 2.57 → 0.15 | 162 → 108 | 1.4× → 1.1× | 6/6 → 4/4 |
| 512 | 3.41 → **0.13** | 35.51 → **0.57** | 57.1 → 0.73 | 6.66 → 0.13 | 188 → 114 | 1.4× → 1.2× | 6/6 → 4/4 |
| 1024 | 5.16 → **0.08** | 66.56 → **0.23** | 119.3 → 0.67 | 10.18 → 0.08 | 164 → 114 | 1.4× → 1.2× | 16/16 → 4/4 |

(The region counts are the answer sheet folding: 6 raster colours → white, ONE ink family,
two blues; @1024 the ramp's ten 8-bit levels join the family instead of reading as regions.)
Deleted from `KNOWN_DEFECTS` at 512 and 256; truth gate **77 / 77**.

- **Tier 2 @512: 106 / 106 cases, 437 / 437 regions** — flute's ΔE 4.5 pair and every
  other authored near-pair untouched (a seam is ≥ 50% hard by construction).
- **A/B** (`before-shaded-ink` ⇄ `after-shaded-ink`, 42 cases): **5 flat traces moved, 0
  gradient traces** — the fusion lives only in the flat path. `shaded-ink` (the fix);
  `petals` (its PNG's soft drop shadow, three light greys at ΔE 3.2 / 3.9 around the discs,
  no longer traces as grey blobs); `logo-affinity-designer` (the four blues at 15.8 fuse —
  the flat lane loses the posterized bands that were §14's witness for "seams landing on
  real edges"; the gradient lane still shows them); `logo-mercedes-benz` (three grey
  pairs at ΔE 6.0–6.5 in the metallic shading); `aurora` (the chevron's three tints;
  the ramp's bands are unchanged). The other 37 cases are byte-identical.

### 27.4 What is left

- **`SHADE_SPAN` is a product line, not a measured gap.** The census is continuous from 11
  to 20; a subtle brand gradient at 12–16 now traces flat as one colour and one at 17+
  still posterizes. If a user wants the old bands on `affinity-designer`, that is the knob.
- **A blurred seam is a ramp.** An upscaled raster whose crisp seams were resampled 3× would
  read ~0.33 per step and fuse two authored colours if they sit within the span; no corpus
  case does this (the gallery is authored SVG), and the sheet workflow's 3× upscale
  (memory: helps mono) is the place it would first show.
- **Instrument:** `softPairDiag` (`--case`, a file, `--res`, `--min`, `--transparent`,
  `--census`, `--soft`), printing per pair the raw and interior shares, and what
  `fuseShadingTones` actually fuses on the input.

## 28. Two absolute-px constants compared against spans of art (issue #14, 2026-09-05)

Issue #14 is the audit's ART workstream (§15.6, `docs/absolute-px-audit.md`), and it names
two entries that are not classifications but measured live bugs: `THROUGH_SPAN` 12px
(§14's contrast-rank window reads the same authored junction's chord turn as 21.4° @256 and
7.1° @2048) and `CHORD_MAX_LEN` 80px (§10.4's occluder-chord straightening, dead on its own
driver case above ~1024). §0.1 re-measured both on 2026-08-23 and found the numbers exact
and one consequence stale — the coarse-end junction is no longer DROPPED, §17 catches it on
the apex branch, so the defect became "the same art routed down a different branch per
raster". The issue's own rules: every constant gets its own witness and red gate; the
audit's DO-NOT-SCALE list is the do-not-touch map (`THROUGH_DEV` must scale WITH
`THROUGH_SPAN` if that is ever scaled); and the issue's second comment warned that scaling
the window is probably the wrong shape and proposed a two-window turn ratio — "a
hypothesis, not a measurement", to be cut against a paired per-junction census first.

This section is that census, what it did to both hypotheses, and the two fixes it chose.

### 28.1 `THROUGH_SPAN` — the paired census, and the two written hypotheses it killed

**The instrument.** `bench/threadScaleDiag.ts`. `threadDiag` prints one raster's
verdicts, and the junction POPULATION differs per raster (16/34/24/30 on the Affinity mark),
so its rates were never a paired comparison. The new census traces one authored case at
256/512/1024/2048 through the production flat path up to the survey, keys every junction
the rank fires on by its position in 512-px ARTWORK space, pairs them across rasters, and
scores every placement as its distance off the AUTHORED strong boundary — the shapes in the
mark's own ink; the band seams are the weak boundaries and deliberately not ground truth,
since the along-seam position is free (§14.2) — in artwork px, so the lanes compare. Ground
truth also says what the boundary IS at each junction (line / arc with radius / corner; the
reader gained a `fill` field for this). Two diagnostic hooks on `surveyJunctions`, both
undefined in production: `tune` overrides the window and residual gates so a counterfactual
runs without editing constants, and `alt` records where EACH estimator (through-line,
through-circle with its radius, arm∩arm apex) would have put the junction, gates ignored.

On a real mark the census cannot pair at all — `affinity-designer` pairs **0 of 28**
junctions across four rasters, because its seams are posterization of an authored gradient
and land somewhere else at every size. `band-cross` (authored bands, 10 junctions present
at every raster: 8 on lines, 2 on the r=40 disc) is therefore the witness, with
`seam-corner` (its 90–143° corners) as the control.

**Before the fix, per raster** (10 paired junctions, mean / max artwork-px off the strong
boundary; `lattice` = the integer corner's own error, i.e. the cost of not moving):

| res | lattice | HEAD (span 12 / dev 1.2) | SCALED (span 12·res/512, dev 1.2·res/512) |
|---|---|---|---|
| 256 | 0.421 / 1.42 | 0.249 / 0.73 | **0.413 / 1.42** — 4 continuations refused on residual |
| 512 | 0.254 / 0.64 | 0.099 / 0.37 | 0.099 / 0.37 (identical by construction) |
| 1024 | 0.163 / 0.45 | 0.027 / 0.09 | 0.052 / 0.19 |
| 2048 | 0.083 / 0.21 | 0.030 / 0.05 | 0.046 / 0.11 |

- **Hypothesis 1 — scale the window with the raster (the issue's literal prescription,
  tripwire honoured): FALSIFIED.** Worse than HEAD at every raster but 512. At 256 the
  window shrinks to 6px and four straight continuations fail `THROUGH_DEV` on staircase
  noise (the §10.6 short-arm regime the issue's comment predicted); at 1024/2048 the
  wider window and looser residual admit worse circles.
- **Hypothesis 2 — a two-window turn ratio (24px / 12px; arc → ~2, corner → ~1): NOT
  SEPARABLE at the coarse end.** Corners read 1.00–1.12 at every raster (`seam-corner`,
  ten of them) and straight lines 0.48 (the turn of a 1px step halves with the window),
  but the two arcs read **1.24** and 1.79 @256, 1.30 / 1.57 @512, 0.78 / 1.48 @1024 — the
  staircase's 1/span term contaminates the ratio, and 1.24 is not distinguishable from a
  corner's 1.12.
- **The defect, quantified.** Two of ten paired junctions change branch across rasters,
  both on the disc, and both are placed WORSE than their own lattice corner at 256: the
  r=81 (artwork) arc at (260,158) threads onto a circle fitted from the 12px window whose
  radius reads **56** (37 @512, 23 @1024 — too little sweep against ±0.5px of staircase),
  0.63px off; the r=79 arc at (418,180) reads 21.4° of turn, is refused as a corner, and
  the §17 apex — two secant lines intersected — lands **0.73px inside the curve** against
  0.51 for the lattice. Everything else is a straight junction the line handles at every
  raster (8 of 8, byte-stable).

**Each estimator alone, gates ignored** (mean / max over the same 10 junctions), which is
what actually chose the fix:

| res | HEAD rule | always line | always circle (12px) | always apex | best of 3 | circle @24px | best incl. 24px |
|---|---|---|---|---|---|---|---|
| 256 | 0.249 / 0.73 | 0.292 / 0.94 | 3.87 / 10.4 | 0.648 / 3.03 | 0.203 / 0.65 | 6.01 / 14.8 | **0.095 / 0.38** |
| 512 | 0.099 / 0.37 | 0.089 / 0.27 | 2.12 / 5.1 | 2.95 / 22.3 | 0.085 / 0.23 | 3.67 / 8.3 | 0.060 / 0.16 |
| 1024 | 0.027 / 0.09 | 0.027 / 0.09 | 1.14 / 2.3 | 0.249 / 1.6 | 0.016 / 0.04 | 1.99 / 4.9 | 0.014 / 0.04 |

Read across: a circle is catastrophic on a straight edge at any window (the "always
circle" columns are the eight lines), so no rule may prefer it there; an oracle choosing
among the three 12px estimators only reaches 0.203 @256 — the 12px window is the limit, not
the selector; and the 24px circle is what lands the two arcs — radius **73** and **80** for
authored 81 / 79, errors **0.38** and **0.15** against 0.63 / 0.73. The information that
separates "an arc of radius 40" from "a 40° corner" is not in one 12px window; it is in
whether the circle SURVIVES a wider one.

### 28.2 The fix: extend the circle window while the evidence stays one circle

`planarThread.ts` — `extendCircle` + `THROUGH_EXTEND = [2, 3, 4]`. The base window and
its two gates are unchanged for the LINE question (does the boundary run straight
through?): a chord direction needs a fixed px of evidence at every raster because
staircase phase noise is ±0.5px per endpoint at every raster — the audit's SENSOR
reasoning, kept. For the CIRCLE the window is grown to 2×, 3×, 4× the span, each step
requiring both arms to fill it and the joined samples to fit ONE circle within
`THROUGH_DEV` (unchanged at 1.2 — the tripwire was about scaling the BASE window, where a
rounded corner would bow more; here a larger window is the point, since a corner's residual
grows with it and an arc's does not), and the circle of the widest surviving window is
kept. Two uses:

- Every circle placement (turn ≤ 20°, circle beats line) now projects onto the extended
  circle when one exists, the base window's own circle only when nothing wider fits.
- A junction the turn gate REFUSES is first offered the extended circle; only if the 2×
  window does not fit one circle does it go to §17's corner branch. That is the evidence
  a corner cannot produce: a corner's circle residual over a window ±W is ~W·θ/2 (a 40°
  corner reads 1.11px at 12px and ~2.2 at 24px; a 20° corner ~1.1 at 24px), so the 24px
  window at `THROUGH_DEV` 1.2 refuses corners above ~22° — the turn gate's own boundary,
  reached from the residual instead of the chord turn, and the same at every raster.
  An authored arc's residual is staircase noise at any window its arms can fill.

`JunctionVerdict.extK` records the multiple reached (1 = base); `threadDiag` prints it.

**After** (same census, same 10 junctions):

| res | lattice | HEAD before | **HEAD after** | branches after |
|---|---|---|---|---|
| 256 | 0.421 / 1.42 | 0.249 / 0.73 | **0.138 / 0.33** | line 8 · circle×4 2 |
| 512 | 0.254 / 0.64 | 0.099 / 0.37 | **0.063 / 0.16** | line 9 · circle×4 1 |
| 1024 | 0.163 / 0.45 | 0.027 / 0.09 | 0.027 / 0.09 (byte-identical) | line 10 |
| 2048 | 0.083 / 0.21 | 0.030 / 0.05 | 0.030 / 0.05 (byte-identical) | line 10 |

The two arcs: (260,158) **0.63 → 0.07** @256 and 0.37 → 0.02 @512; (418,180) **0.73 →
0.18** @256 (threaded ×4 instead of intersected). They still change branch across rasters
(circle at the coarse end, line at the fine end) — the §0.1 wording — but both branches
now put the junction on the boundary within 0.1–0.2px, which is the thing that matters.
`seam-corner`: no junction takes the circle branch at any raster; its ten corners are
apex or refused exactly as before. The issue's own prescription (SCALED) is still worse
than this at every raster.

**The gate** (`test/planar-thread.test.ts`, red first): a disc of radius 30 with its
centre off the lattice, a band seam ending on its top — the band-cross regime made a
little tighter so the 12px chord turn is unambiguously past 20°. HEAD intersects the arms
and lands 0.35px off the circle against 0.40 for the lattice corner; the fix threads it
to within half the lattice error, moving radially only.

### 28.3 `CHORD_MAX_LEN` — the census that chose the bound's shape

`chordDiag` gained a deviation PROFILE per candidate (each sample's distance off the
re-seat line against its arc distance from the nearer junction) and the two certifying
line arms' fitted lengths, so the alternatives could be measured rather than argued.

**gradient-flat**, the driver, per raster (the one chord; the disc's two arcs between the
same junctions are refused on deviation at every size, as they should be):

| res | chord len | arms | maxDev | dev beyond 8px from either end | beyond 24px |
|---|---|---|---|---|---|
| 512 | 32.0 | 24 / 145 | 1.26 | 1.20 | — |
| 1024 | 65.2 | 51 / 312 | 0.55 | 0.46 | 0.34 |
| 2048 | 131.1 | 136 / 626 | 0.11 | 0.00 | 0.00 |

Two things this settles. The obvious redesign — hold `CHORD_TOL` 2.5 only in a junction-
local mangle zone and `LINE_TOL` 0.8 in the interior, deleting the length cap — is
**falsified at the lab's own raster**: at 512 the driver's deviation is 1.20 of 1.26 beyond
8px from the ends, i.e. spread along the whole chord (the fit followed two wrong endpoints),
and the split would refuse the §10.4 fix that ships today. And the "dead" pass costs
0.11px of bend at 2048 — the mechanism is dead there, the visible damage is the chord's
handles and nodes, not its position. Every span in the table doubles with the raster; the
arms are the artwork's own straight runs on either side (24px is the hypotenuse up to the
triangle's corner, 145 the rest of it).

**The gallery** (`chordDiag --logos`, 152 marks × 512/1024/2048): the absolute cap stopped
**29** candidates that passed collinearity and `CHORD_TOL` — and separated nothing. Every
one of the 29 has line arms at least as long as the chord (sap 91px on arms 139/94 …
apple-music 319 on 308/311 … affinity-designer 1232 on 1228/1230); 21 are dead-straight
already (maxDev 0.00–0.14), and the only three with a deviation to speak of are
`parcel` @2048 (103px, 1.19 along its whole length), `app-store` @2048 (245px, 1.16) and
`auth-js` @1024 (217px, 0.73) — each between two 200–450px straight runs collinear to 1px,
i.e. a bump the arms do not corroborate, at the export raster where 1px is a quarter of a
lab pixel. At 512 the lifted cap admits three chords of 0.13–0.27px deviation.

**The bound.** `CHORD_ARM_K = 1`: a chord may be no longer than its two certifying line
arms summed. A chord is the claim "this line continues across the gap"; the arms are the
observed straight runs either side, so a gap longer than both together is extrapolation
past the evidence — two short straight feet either side of a wide gentle arch, the one
case a length bound exists for and the one no corpus mark exhibits. Both sides are spans
of art, so it reads the same at every raster; 1 is the value with no free constant. On
the corpus it admits exactly what deleting the cap would.

**The gate** (`test/planar-reseat.test.ts`, red first): the real gradient-flat raster at
**2048**, through `traceImage`, with the chord observer — exactly one collinear,
in-tolerance candidate, ~131px, verdict `straightened`, and the traced doc carrying the
chord as one handle-less segment between its two junctions. It is the real pipeline
deliberately: the synthetic occluded-disc fixture cannot be red here. Scaled to 3× or 4×
its dead-straight chord outranks the disc arm in the re-seat's own pair ranking
(`ARM_MAX` caps the arc's evidence near 110px while the chord's line reads its full
length) and is straightened by `applyEnd` instead — the right outcome for a reason that has
nothing to do with the chord pass, and a live demonstration of the audit's `ARM_MAX` row.

### 28.4 After (the numbers)

- **Suite 472 / 0** (474, 2 skipped), typecheck clean. Truth gate, the @256 lane, the tier-2
  region lanes and the scale gate all unchanged — the four coarse-end `KNOWN_DEFECTS`
  (`overlap`, `aa-seam`, `petals`, `band-cross`) still fail the drift gate as listed (28.5
  says why they were never going to move).
- **Golden corpus:** one advisory drift, `aurora-flat` — the thread extension, re-blessed.
- **A/B** (`before-ws2-scale` ⇄ `after-ws2-scale`, 42 cases / 84 outputs): **4 moved**,
  each attributed by switching the mechanism off and re-stamping, not by reading the
  diff (the [[golden-baseline-stale]] rule):
  - `logo-instagram` flat — the extension. Two seam junctions on the RING, chord turns
    24.2° and 33.7° at the lab's own 512 (the r≈45px ring is the band-cross regime one
    size up), both refused by the turn gate before, both now threaded onto the ×2 circle:
    moves 0.13px and 0.54px, radially. The mark's own `logo-instagram` §0 history (§15.8,
    §18) is the counter and the tips; this is the ring.
  - `aurora` flat — the extension. One junction on the chevron at 26.6° of turn, threaded
    ×3, 0.11px.
  - `logo-coca-cola` gradient lane — the extension (2 fewer path commands; the flat-path
    census cannot see the MS label map, so this one is attributed by the switch alone).
  - `cross-bars` gradient lane — the chord bound. An 87.7px occluder chord across the
    other bar, certified by two 261px line arms, was 1.45px bent and refused by the
    absolute 80; it is now the straight cut §10.4 exists to draw. 552 → 498 bytes.
  - The other 80 outputs are byte-identical, `band-cross` and `seam-corner` among them
    (band-cross's 512 arc junction re-projects onto the same lattice point; seam-corner's
    corners never enter the circle branch).
- **Instruments:** `threadScaleDiag` (`--case`, `--logo`, `--res`, `--k`), `chordDiag
  --verbose` (per-candidate arms + interior deviation, gallery roll-up of what no length
  bound would admit), `threadDiag` now labels an extended circle placement `×k`.

### 28.5 What is left

- **The rest of the ART list.** `ARM_MAX` 110 is now MEASURED changing which primitive
  pair wins a re-seat with the raster (28.3's fixture at 3×); `CIRC_TOL` / `MIN_ARC_ARM` /
  `CAP_MAX` / `R_MIN` are still unmeasured and still absolute. Each wants its own witness
  and red gate, per the issue's rules — none was touched here. **→ 28.6 closes the list:
  measured with a paired re-seat census, one more row fixed, the rest handed on.**
- **The extension is circle-only.** The LINE window stays 12px by design (a chord
  direction needs a fixed px count of evidence at every raster); a straight junction's
  placement is unchanged and its error is already at the lattice noise floor (0.02–0.06).
- **The coarse-end scale `KNOWN_DEFECTS` (§15.7) do not move.** `band-cross`'s drift is
  boundary chamfer over the whole case, and ten junctions are a vanishing share of it; the
  strong edges still ride the lattice at 256 for the reason §15.7 names.
- **Real marks cannot be paired.** Posterization bands land elsewhere at every raster, so
  on the gallery the census can only report per-raster rates; the branch-flip defect is
  witnessed on authored bands alone.
- **gradient-flat @256 has no chord candidate at all** — the re-seat itself does not fire
  there (0 candidates at every constant). That is a different coarse-end story (the slide
  vs `MIN_MOVE`, or the arm certification), not this constant's, and it is not in this
  issue's numbers. **→ answered in 28.6: no qualifying PAIR at the lower crossing.**

### 28.6 Closing the workstream: the rest of the ART list, measured (2026-09-06)

Issue #14 named two live bugs and a list. With the two fixed, the remaining rows were each
either measured (and fixed where a witness existed) or handed to a narrower issue with the
instrument it needs — so that #14 could close as a workstream rather than idle as one.

**`ARM_MAX` 110 and `R_MIN` 6 — the re-seat's two rows, paired.** `reseatDiag.ts` +
`onReseatVerdict` (planarReseat.ts, undefined in production): one record per degree-3
junction the §10.4 pass weighs — each arm's primitive verdict and the gate that refused it,
the winning pair, the move. Paired across rasters by the pair's INTERSECTION (the slid
lattice corner moves with the raster — 10.3 native px at gradient-flat's near-tangent
crossing at every size — the crossing does not). The audit's two predictions were: the
ranking key `conf` saturates at `ARM_MAX`, so WHICH pair wins changes with the raster; and
a circle under `R_MIN` at a coarse raster is a circle at a finer one.

| | paired junctions (all rasters) | pair-KIND flips | …that move | `R_MIN` flips |
|---|---|---|---|---|
| fixtures (gradient-flat, overlap, cross-bars, ring-cross, band-cross, bloom @256–2048) | 40 | 9 | **0** | 0 |
| gallery, 152 marks @512/1024/2048 | 481 | 74 (15%) | **8**, on 6 marks | 0 |

Every kind flip on the fixtures sits **below `MIN_MOVE`** — the pass declines the junction
either way, so the output is byte-identical — and none of them is the saturation mechanism:
`cross-bars` @256 fits its four straight bar-edge arms as circles of radius ~3,000 artwork
px (`LINE_TOL` 0.8 refused, `CIRC_TOL` 0.9 accepted — the audit's "the gate passes exactly
when the primitive is least trustworthy", now seen live), and `ring-cross`'s 16 artwork-px
caps between crossings fall under `MIN_LINE_ARM` 8 at 256 (`short 8`). The one
saturation effect observed is on the driver itself, inside one kind: at 2048 the chord's
own line (136 native px) outranks the hypotenuse's short side (104) for the line slot of
the C+L pair, where at 1024 the chord failed `LINE_TOL` and the hypotenuse won — the two
lines are collinear by construction and the intersection is the same point.
On the gallery the same holds for 66 of the 74 flips. The other **8** (on `brave-browser`,
`firefox` ×2, `microsoft-office`, `tiktok`, `ups-wm` ×2, `wikipedia`) flip their pair
while the re-seat fires at some raster, and they are not saturation either: the same
gently curved boundary certifies as a CIRCLE over one arm length and as a LINE over
another — `brave-browser` @(260,282) re-seats 2.72 artwork px onto a circle(r157)×line
pair at 512 and 0.50 px onto a line×line pair at 2048, and across the eight the rasters'
target points disagree by **0.4–2.7 artwork px**. That is `LINE_TOL`/`CIRC_TOL` applied
over an arm whose length is a span of art — the audit's UNRESOLVED 11, now with a witness
and its own issue (#39), because the answer sheet it needs (the authored crossing point,
computable from the SVG) is a new instrument. `ARM_MAX` and `R_MIN` therefore stay as they
are: the predicted consequence is measurable now and does not occur on the corpus, and
the rules of engagement say no witness, no change.

The instrument answered one of 28.5's open bullets on the way: gradient-flat's lower
crossing @256 has no chord candidate because the re-seat finds **no qualifying pair** there
— the junction sits 9.5 native px along the arc (the slide is ~10 native px at every
raster on this 12° geometry: 10.3 / 10.7 / 10.3 at 512 / 1024 / 2048), and the pair gates
(`NEAR_TOL` 3.0 across the line, `MAX_SLIDE` 12 — SENSOR rows) are at their knife edge
there. Recorded on #39, not an ART constant.

**The marker snap radius** (`nearestSmoothPixel`, 64px) — the one remaining ART row with a
one-line fix: markers arrive in normalized coordinates, so the reach is now `max(w,h)/8`
(`markerSnapRadius`, byte-identical at 512, floored at 8px), pinned by
`test/markers.test.ts`. The same hand-placed marker reaches the same artwork at every
raster instead of snapping in the lab and no-op'ing on export.

**`ARM_SPAN` 10** (planarJunction) is behind `refineJunctions`, off by default and measured
non-mergeable in §9.3 — no production trace reaches it. Unchanged, marked inert.

**Handed on, each with its Phase-0 instrument named:**
- **#36** — the corner-snap window family (`SNAP_SPAN` 14, `CORNER_WINDOW` 4,
  `CORNER_MERGE` 3, `armGap`, `SNAP_GAP`): needs a paired per-CORNER census on
  `threadScaleDiag`'s pattern (authored corners pair on real marks where band seams
  cannot), then the audit's UNRESOLVED recipes 2–6. §15.7's "two witness corners @512"
  is its named population.
- **#37** — the `minRegionArea` area-floor family: ART by measurement, SENSOR by the
  Despeckle dial's contract; §12.5 rejected the sed and §20's per-component veto already
  spares isolated real features. Design work; single-auditor rows to re-verify first.
- **#38** — the three coarse-end scale `KNOWN_DEFECTS` (`overlap`, `aa-seam`,
  `band-cross` @256): §15.7's guard geometry, `counterDiag` at 256 as the histogram; plus
  `minFacing` (MS lane, off the product target). **→ §30: the histogram refuted the
  guard-geometry cause — the displacement survives at 256 at the same share and accuracy
  as at 1024; the coarse lanes lose it in the FIT, and `aa-seam` is #3.**
- **#39** — the re-seat's certification over ART-scaled arms (`LINE_TOL`, `CIRC_TOL`,
  `MIN_ARC_ARM`, `CAP_MAX`, coupled to `ARM_MAX`): `reseatDiag` is the census, the
  authored-crossing answer sheet is the missing half, `brave-browser` @(260,282) the
  witness; the `NEAR_TOL` knife edge above goes with it. **→ §29: the answer sheet was
  built, the witness scored (512 wrong by 2.2 px, 2048 right), and the defect turned out
  to be the PAIRING, not the certification.**

**After.** Suite 475 / 0 (473 pass, 2 skipped), typecheck clean; golden corpus
byte-identical (the observer is undefined in production and the marker path is untouched
without markers); A/B `after-ws2-scale` ⇄ `after-ws2-close` (listed as a pair): **0 of 84
outputs moved**.

## 29. The re-seat scored against the authored crossing (issue #39, 2026-09-06)

Issue #39 is the certification half of the §10.4 junction re-seat: `LINE_TOL` 0.8 /
`CIRC_TOL` 0.9 decide whether each incident arm is a line or a circle over up to `ARM_MAX`
110 px of fitted boundary, and 110 px is a different amount of ART at every raster, so §28.6
found the same authored boundary certified as a circle at one raster and a line at another
on 74 gallery junctions — 8 of them with a re-seat that fires, and on those the rasters'
target points disagreed by 0.4–2.7 artwork px with nothing to say which was right. The
issue's instruction, and this section's order of work: build the ANSWER SHEET first, score
every raster's target against it, run the audit's recipe 11 (hold the arm at an artwork
fraction and re-count the claims), red-gate the witness, and only then design — measuring
the estimators before the selector, §28's lesson.

### 29.1 The answer sheet, and what it said about the witness

`bench/authoredCrossings.ts`: a re-seat junction is where two authored outlines cross,
so the crossing point is computable from the SVG. Every authored subpath (`svgGround`, in
512-artwork px) is flattened to 0.02 px and intersected with every other one (spatial hash,
touching corners within 0.15 px count as a T, crossings within 0.5 px are one point); each
crossing records what the two boundaries ARE there — a straight segment, or a curve with its
local radius from the cubic's own curvature — and the angle they cross at. `reseatDiag` then
scores every raster's TARGET (tx,ty) against the nearest crossing (6 artwork px; a junction
with no qualifying pair is matched on its lattice corner within 10), next to the lattice
corner's own error, and pairs junctions across rasters BY THE CROSSING, never by the lattice
corner. 128 of the 152 gallery marks are scorable (the rest: clip paths, strokes, filters,
masks — `svgGround`'s refusals). One class of crossing is not: two authored arcs that
COINCIDE (firefox's flame shares its outline with the shapes under it) intersect everywhere
along their shared run at "0°", and a junction there has no crossing point to be scored
against — its along-boundary position is free, exactly §28.1's band-seam caveat. The offline
evaluator (`reseatSelect`) therefore scores crossings of ≥ 5° only; the census prints them
all and labels the angle.

Two more diagnostic hooks ride the verdict now, undefined in production: every arm's
UNGATED fits (line and circle, over the full arm and with its terminal segment dropped —
`alt`), so the diag can put the junction where EACH pair of estimators would and score that
too; and `reseatTune`, a counterfactual dial for the certification constants (`armMax`,
`lineTol`, `circTol`, `minArcArm`, `capMax`, and the veto below). `segLen0` — the value
`CAP_MAX` reads — is on the record for audit recipe 10.

**The witness, scored** (`brave-browser`, the seam between the two overlay halves meeting
the white mask's notch — a 24° V with an r≈26 tip, crossing (257,282) in artwork px):

| res | pair | move | target → crossing | lattice → crossing |
|---|---|---|---|---|
| 512 | circle r157 × line | 2.72 | **2.23** | 0.50 |
| 1024 | circle r43 × line | 0.06 (below `MIN_MOVE`) | 0.22 | 0.24 |
| 2048 | line × line | 0.50 | **0.03** | 0.48 |

So the answer to §28.6's open question is: 2048 is right and 512 is wrong — the pass
moved the junction 1.7 px AWAY from the crossing at the lab's own raster. And the estimator
table at that junction says where the fault is: line×line 0.55, circle×line 0.29,
circle×circle 0.62, best of all 0.29 — EVERY ungated pair lands within 0.6 px except the one
the pass chose. The chosen pair is the V's two SIDES (one boundary with a corner at the
junction, fitted at 512 as an r≈157 bow over 42 px and a 25 px line), meeting at 15°; the
seam — the boundary that actually crosses there — was refused as a line (1.40 px of wobble
over its 87 px arm, a low-contrast translucent edge). Two sides of one boundary are not a
crossing.

**The population.** Over the five gallery marks the issue named that have an answer sheet
(brave-browser, firefox, firefox-wm, microsoft-office, tiktok; ups-wm is clipped and
wikipedia stroked), 512/1024/2048, every matched junction: the pass moves 89 and lands 72
closer to the crossing than the lattice corner, 8 further — a net-positive pass with a
defect class, not a broken one. On the reliable cells (crossings ≥ 5°: 61 junctions, 21
moved): 15 better, 6 worse. Gallery-wide, 128 marks: 841 reliable cells, 70 moved, **47
better / 22 worse**. The fixtures (gradient-flat, overlap, cross-bars, ring-cross,
band-cross, bloom @256–2048) never move a junction away: 0 worse at every raster, the driver
at 2048 lands 0.08 px off its crossing.

### 29.2 Recipe 11, and four other things that did not work

Every alternative below was scored on the answer sheet before the fix was chosen; each is
what §28 calls a written hypothesis, and each died on the numbers.

- **Audit recipe 11 — `ARM_MAX` at 110 ARTWORK px** (`reseatDiag --arm-frac`, 128 marks ×
  512/1024/2048). The claim counts move as the audit predicted: at 2048 lines 3028→2820,
  circles 1441→1275, refused 4654→5028 — a fixed px tolerance over more art refuses more —
  and the moves shrink in proportion (233→206 @1024, 264→215 @2048; worse 16→13 / 16→10,
  better 65→61 / 69→57). It does not touch the witness: the bend-absorbing circle is inside
  the first 42 px of art either way. Not a fix; the audit's "neither can move alone" holds.
- **A residual-based uncertainty gate.** The intersection of two primitives moves by
  ~(devᵢ + devⱼ)/sin θ under fit noise, so "the slide must exceed its own error bar" reads
  well. Measured (`reseatSelect`, 626 cells): the 8 moves-away sit on BOTH sides of it (move >
  unc: 1/8, 2/12, 1/6 worse/better per raster; move ≤ unc: 2/15, 1/14, 1/17), and the gate
  at k=1 keeps 30 of 81 moves — 46 good ones thrown away for 4 bad ones avoided. Ranking
  pairs by uncertainty instead of arm length is worse still (11 worse, max 9.8 px).
- **Certifying every arm over its longest one-primitive PREFIX** ("extension that stops at
  the first feature", the literal §28.2 pattern). Doubles the moves (30→52 @512) with more
  of them wrong (worse 3→5, 3→7), and breaks the §10.4 driver: the occluder chord — the
  boundary through the needle-mangled zone, refused whole-arm by both tests precisely
  because its full-length deviation reveals the mangle — has a 39 px prefix under tolerance
  that outranks the correct pair at 512 and 256. Certifying a prefix of a REFUSED arm is
  the wrong half of the idea.
- **Demoting a whole-arm CIRCLE to its line prefix** when the prefix covers most of the
  arm (the witness: 40 of 42 px). Narrower, and it fixes the witness — and it is a wash:
  on the reliable witness-mark cells 2 fixed, 2 regressed (an r=57 arc at 1024 whose good
  1.56 px move became a decline at 2.70; gradient-flat @256 from 0.36 to 1.55 px, the
  demoted chord+arc arm outranking the 11 px hypotenuse), and gallery-wide 65 moved with
  18 worse / 45 better against 70 with 22 / 47, plus a new 7.65 px worst case. The prefix
  SHARE is continuous over 749 whole-arm circles (no gap: the witness 0.95, the regressed
  true arcs 0.84–0.85). Two guards were tried on top and each fell to the driver: a
  "dead-straight for 2·CAP_MAX at the vertex" clause demoted the disc arm at 2048 because
  the fit had emitted the arc's first 52 px as a straight FACET (its 1.1 px sagitta is the
  fit epsilon — facet length is ~√(8·r·ε), 49 px at r=304, so no fixed minimum separates a
  facet from an authored line); and a "residual concentrated at one end" test found the
  witness's own arm symmetric (0.64 at the vertex end, 1.04 at the far end): at 512 the
  tracer fitted the tip and the side as ONE smooth cubic, and the bow it made is
  indistinguishable in shape from a real short arc. The certification cannot tell them
  apart because the fitted curve does not contain the difference.

### 29.3 The fix: the through-pair veto

`planarReseat.ts` — `THROUGH_VETO_DEG = 45`, `ReseatTune.throughVeto`. At a degree-3
junction one of the three arms continues another: the boundary passing THROUGH the junction
(gradient-flat: the hypotenuse going on as the chord, turn 0°), with the third arm
terminating on it. A re-seat is the intersection of two DIFFERENT boundaries, so the pair
may not be the two halves of the through-boundary. The turn between two arms is 180° minus
the angle between their away-from-vertex directions (vertex → centroid of the arm's samples,
certified or not): 0° for a boundary continuing straight, ~168° for the two flanks of a
needle. The smallest-turn pair is the through-boundary — and it is vetoed only when the
third arm is transversal to BOTH its halves by at least 45°. That last condition is what
the driver taught: at a near-tangent crossing all three arms are within ~15° of one line
(the disc arc, the hypotenuse and the chord at 12°), the smallest turn says nothing, and
without it the veto refused half of the good moves at 512 (58 moved, 43 better / 14 worse
gallery-wide). The veto needs a T, not a needle; the witness's seam meets the notch's sides
at 78° and 102°.

**After** (`reseatSelect` on the answer sheet, crossings ≥ 5°; a selector-only change, so
the offline re-derivation reproduces the pass exactly — 841 of 841 cells):

| | moved | better | worse | placed mean |
|---|---|---|---|---|
| gallery, 128 marks, before | 70 | 47 | 22 | 1.179 |
| gallery, **veto 45°** | 62 | 46 | **16** | 1.170 |
| veto 30° | 58 | 44 | 14 | 1.168 |
| veto 60° | 62 | 46 | 16 | 1.173 |
| five witness marks, before | 21 | 15 | 6 | 1.277 |
| five witness marks, **veto 45°** | 17 | 15 | **2** | 1.161 |

Six of the 22 gallery moves-away are refused for one improving move lost; on the five
witness marks four of six for none. The witness itself: no qualifying pair remains at 512
(the seam is still refused), so the junction stays on its lattice corner, 0.24–0.50 px off
the crossing instead of 2.23; at 2048 it still lands line×line at 0.03. The fixtures are
byte-identical at 256/512/1024/2048 (0 of 182 cells changed — the driver's pair is the
needle, and its through-pair is the hypotenuse→chord continuation, which was never a
candidate).

**The gate** (`test/planar-reseat.test.ts`, red first): the real `brave-browser` raster at
512 through `traceImage` with the verdict observer, the junction found by its answer-sheet
crossing — placement never further from the crossing than the lattice corner, and within
0.75 px; a 2048 tripwire keeps the line×line landing within 0.25. Skipped when the
gitignored gallery corpus is absent. The mangled-cap fixture (§10.4b) gained a realistic
third arm: its kinked stub now continues the occluder line past the junction, as the chord
does on the driver — the old stub pointed off at an arbitrary transversal angle, which is
exactly the T the veto exists to refuse.

### 29.4 What is left

- **The residue is not one mechanism.** 16 of 62 gallery moves still land further from the
  crossing than the lattice corner. The instrument names them: a cap-skip on a REAL short
  terminal (brave-browser @1024, an 11.6 px authored r=6 curve dropped as a mangled cap and
  the line beyond it extrapolated 1.78 px off where the lattice sat 0.18 — audit recipe 10,
  now with `segLen0` on every verdict), huge-radius circle pairs whose intersection is
  ill-conditioned (brave-browser @512, r535 × r1104 at 42°, 3.12 px off against 0.29),
  and stub arms at shallow pair angles (a 2-artwork-px line meeting a 56 px one at 14°:
  0.47 off against 0.10). Each is a §0 row #19 candidate with a named case; none is the
  certification constant the issue was filed on.
- **`LINE_TOL` / `CIRC_TOL` / `MIN_ARC_ARM` / `ARM_MAX` are unchanged**, and measured: the
  raster-dependence the audit described is real (the same art certifies differently at
  512 and 2048), but on the answer sheet it is not what moves junctions away — the
  witness's bend-absorbing circle is a compromise the fitted curve itself contains, and
  every certification rule that could refuse it refused real short arcs at the same rate.
- **Coincident authored arcs cannot be scored** (firefox, firefox-wm, tiktok's rings): the
  census reports them at 0° and the evaluator drops them. A ground truth for "on the shared
  boundary, anywhere along it" would be the §28.1 seam scorer generalised; not built.
- **A/B** `before-reseat-cert` ⇄ `after-reseat-cert` is stamped for review.

## 30. The coarse-end scale defects: which sub-pixel guard reverts the displacement at 256 — none of them (issue #38, Phase 0, 2026-09-06)

Issue #38 holds the three scale-gate `KNOWN_DEFECTS` §15.7 left behind — `overlap`,
`aa-seam`, `band-cross` @256 — with the cause §15.7(c) wrote for them: the guards' sampling
geometry is fixed in native px (far anchors at ±1.75, the flatness probe at ±2.75, |δ| ≤
0.75) while the AA band covers four times the art at 256, "so the displacement fails its
own safety checks where it would help most". The issue's Phase 0 is to check that with the
instrument that already existed — `counterDiag`'s per-point outcome dump, tabulated
whole-image at 256 and at 1024 — and, by its rules of engagement, to scale nothing (the
guards are SENSOR rows in the audit) and, if the displacement turned out never to survive
at 256, to write that up as the case for §15.3's shared coverage-field boundary. The
histogram says something else.

### 30.1 The histogram: the displacement survives at 256 at the same share as at 1024

`bench/subpixelScaleDiag.ts` — counterDiag's hook (`SubpixelDiag`, the pass's own
observational sink, so there is no second estimator to drift from the shipped one), every
chain point, per lane. The estimator's outcomes are the pass's; the corner self-guard fires
AFTER the estimate and is counted on its own.

| case | lane | points | **moved, surviving** | corner-revert | anchor label | flatness | residual | \|δ\| cap | zero | contrast / monotone |
|---|---|---|---|---|---|---|---|---|---|---|
| overlap | @256 | 964 | **788 (81.7%)** | 66 (6.8%) | 7 | 64 (6.6%) | 2 | 27 (2.8%) | 24 | 0 / 0 |
| | @1024 | 3892 | **3551 (91.2%)** | 0 | 2 | 180 (4.6%) | 2 | 42 (1.1%) | 115 | 0 / 0 |
| aa-seam | @256 | 515 | **176 (34.2%)** | 0 | 2 | 56 (10.9%) | **262 (50.9%)** | 7 (1.4%) | 12 | 0 / 0 |
| | @1024 | 2073 | **643 (31.0%)** | 0 | 2 | 132 (6.4%) | **1252 (60.4%)** | 16 (0.8%) | 28 | 0 / 0 |
| band-cross | @256 | 2052 | **1305 (63.6%)** | 198 (9.6%) | 13 | 180 (8.8%) | 0 | 8 (0.4%) | 465 (22.7%) | 0 / 0 |
| | @1024 | 8280 | **5501 (66.4%)** | 262 (3.2%) | 10 | 662 (8.0%) | 0 | 52 (0.6%) | 1931 (23.3%) | 0 / 0 |

(`zero` is the axis-aligned run — the estimator lands on δ = 0 exactly: band-cross's
square, the rect's sides and the canvas-aligned band ends. The 512 lane sits between the
two on every row.)

Read across: the estimator's own guards decline **10% / 64% / 10%** of the points at 256
against **6% / 68% / 9%** at 1024, and two of the six named guards — contrast and monotone
— never fire on these cases at any raster. The |δ| cap refuses 0.4–2.8% of points, every
one of them at |δ| between 0.75 and 1.0. The one guard whose share GROWS at 256 is the
corner self-guard, and for the reason its constants say: it reverts ±`TURN_GUARD` 5 steps
around every sharp point, a count of native steps, so band-cross's authored corners cost
the same ~30 / 60 / 30 points per corner-bearing edge at 256, 512 and 1024 — four times the
art at the coarse end. That is 9.6% of band-cross's points and 6.8% of overlap's, and it is
the whole of what the histogram has to say for §15.7(c): **no guard reverts the coarse
lane's displacement; one guard reverts a fixed native window around corners, and it is a
minority.**

The corner-revert on `overlap` is not at corners at all. Its 66 reverted points lie in six
11-point windows in the INTERIOR of the lens arc (edge 1/3 — an r = 61 px arc with no
authored corner), and the per-point rows show the mechanism: on the 45° staircase the
estimator's δ alternates +0.6 / −0.1 as the lattice zig-zags about the circle; a point
whose true offset reads 0.86–0.93 px is refused by the cap and stays on the lattice; and
that one lattice point between displaced neighbours is a spike the corner guard reads as a
> 35° turn (two spikes two steps apart at i = 26 / 28 — the guard's own contract, "on the
displaced chain staircase noise is gone", does not hold on a MIXED chain). The cap seeds
it; the corner guard multiplies it by eleven. At 512 and 1024 the same edge reverts
nothing (the cap refuses 0.5–2% of its points there against 13% at 256). A real
raster-dependent interaction with a witness, and bounded: those 66 points at the
estimator's own δ would sit at 0.217 native px instead of 0.384 (a third of them are cap
refusals that stay put either way) — 0.011 px off the chain's per-point mean.

### 30.2 What the surviving displacement is worth, in the lane's own px

The two cases with analytic answer sheets (overlap: two circles; aa-seam: a circle and a
line), every chain point scored against the nearest authored primitive before and after
its move:

| | lane | n | before mean / p95 | after mean / p95 |
|---|---|---|---|---|
| overlap, moved | @256 | 788 | 0.303 / 0.612 | **0.080 / 0.170** |
| | @512 | 1761 | 0.322 / 0.620 | **0.079 / 0.167** |
| | @1024 | 3551 | 0.317 / 0.657 | **0.082 / 0.176** |
| aa-seam, moved (the circle) | @256 | 176 | 0.279 / 0.601 | **0.085 / 0.168** |
| | @1024 | 643 | 0.309 / 0.655 | **0.075 / 0.149** |
| overlap, declined (flatness / cap / reverted) | @256 | 157 | 0.38–0.77 by guard | unchanged |
| | @1024 | 222 | 0.43–0.74 by guard | unchanged |

The displacement that survives is exactly as accurate at 256 as at 1024 — 0.080 against
0.082 native px — and what it leaves behind is the same too. That is the finding: **the
pass's accuracy is a CONSTANT in native px**, precisely as §15.3 measured the lattice's to
be (0.223 / 0.224 / 0.226). It replaced one resolution-proportional floor with a lower
resolution-proportional floor. In artwork units both fall 1:1 with the raster; drift is a
ratio; a constant factor cancels out of it. The pass could not have moved these three
cases' drift however the guards were tuned — and it did not: raw drift today 4.49× /
4.93× / 3.78×, against §15.2's 6.96× / 4.98× / 3.69× before it.

### 30.3 Where each coarse lane actually loses it

The attribution — the same chain scored three ways plus the fitted output with the pass
off and on, with the gate's arithmetic (chamfer, native px; the reference-px column the
gate reads is 4× / 2× / 1× of it):

| native px, chamfer | overlap 256 / 512 / 1024 | aa-seam 256 / 512 / 1024 | band-cross 256 / 512 / 1024 |
|---|---|---|---|
| lattice chain (§15.3's row) | 0.231 / 0.220 / 0.228 | 0.234 / 0.231 / 0.225 | 0.185 / 0.185 / 0.186 |
| **displaced chain** (what the fitter is handed) | 0.107 / 0.071 / 0.084 | 0.195 / 0.187 / 0.184 | 0.082 / 0.078 / 0.077 |
| fitted, pass OFF | 0.085 / 0.074 / 0.111 | 0.255 / 0.120 / 0.228 | 0.118 / 0.089 / 0.123 |
| **fitted, pass ON** (the gate's row) | 0.093 / 0.027 / 0.083 | 0.255 / 0.146 / 0.205 | 0.111 / 0.091 / 0.116 |

The gate today — coarse ≤ 2.0 · max(fine, 0.15) ref-px, so with the fine end under the
floor it is an ABSOLUTE bar on the coarse lane, 0.30 ref-px = **0.075 native px @256**, the
bar concentric reached at 0.045 and sharp-star at 0.066 when §15.7 closed them:

| gated drift @256 vs @1024 | pass ON | pass OFF | displaced chain alone | lattice chain alone |
|---|---|---|---|---|
| overlap | **2.49×** (0.374 → 0.083) | 2.26× (0.339 → 0.111) | 2.89× | 3.89× |
| aa-seam | **4.93×** (1.010 → 0.205) | 4.44× (1.012 → 0.228) | 4.20× | 3.98× |
| band-cross | **2.92×** (0.437 → 0.116) | 3.10× (0.464 → 0.123) | 2.13× | 3.87× |

- **`overlap`: the fit keeps the chain's gain at 512 and 1024 and not at 256.** The chain
  gains the same at every lane (0.23 → 0.11 / 0.07 / 0.08); the fitted output keeps it at
  512 (0.074 → 0.027) and 1024 (0.111 → 0.083) and LOSES it at 256 (0.085 → 0.093 — p95
  does improve, 0.253 → 0.185). The lattice-chain fit at 256 averages a staircase it was
  calibrated on into arcs at 0.085; the displaced-chain fit gets 0.093 from an input at
  0.107, of which 16% of points are still on the lattice at 0.4–0.8 px (the six revert
  windows, 64 flatness refusals, 27 cap refusals). So the pass moved overlap's gated drift
  the WRONG way, 2.26× → 2.49× — §15.4's petals pattern (fine end improves, coarse end does
  not, the ratio worsens), sitting in the fit rather than in the samples.
- **`band-cross`: the fit is the floor at every raster.** The fitted output reads 0.11–0.12
  native px at 256 and at 1024 whether it is handed the lattice chain (0.185) or the
  displaced one (0.08): §15.3's "fit adds" is 0.64× on lattice input and **1.35× / 1.51×**
  on displaced input — the fit now throws away a third to a half of the accuracy it is
  given, at every raster. The displaced chain by itself reads 2.13× on the gate, six
  percent outside the bar; the fit takes it to 2.92×. The inverse of §15.3's finding, and
  it moved there the day §15.7 landed: the samples no longer carry the error, the fit's
  absolute-px tolerance does.
- **`aa-seam` is §0 #3, not #8.** The seam's two open edges never move at any raster —
  100% `residual` at 1024, 80% at 256 with the rest flatness, and the handful that move at
  256 do so by 0.02 px. The residual guard is right: the seam pixel is a THIRD colour,
  (79,168,162) at every raster, one pixel wide, 43.9 RGB off the orange→teal segment
  against `RESIDUAL_MAX` 16 — the conflation sliver of two independently anti-aliased
  polygons sharing an edge, which is exactly §0 #3. The fitted seam error at 256 (0.255
  native) is ABOVE the lattice chain's (0.234): the fit adds error on the seam (the sliver's
  side assignment), the pass is inert on the case (fit ON 1.010 vs OFF 1.012 ref-px), and
  its circle arcs move at 85–90% and land at 0.075–0.085 like overlap's. Its scale row
  belongs under #3; nothing in the sub-pixel pass or its guards is involved.

### 30.4 What this rules out, and what is left

- **The guards' geometry is not the lever, and stays as it is.** `FAR` ±1.75, the flatness
  probe at ±2.75 and `MAX_DISP` 0.75 decline the same share of points at 256 as at 1024,
  and the points they let through are placed to the same accuracy. Scaling them with the
  raster would change nothing the histogram can see; they are SENSOR rows, confirmed by
  measurement.
- **§15.3's shared coverage-field boundary: these numbers do not make its case.** The pass
  already IS the marching-squares iso-0.5 move applied on the shared chain, and its 0.08
  native-px floor is the AA's own (bilinear samples of a ~1 px ramp), not the guards'. A
  coverage field reads the same pixels; whatever it placed would be constant in native px
  too, and a ratio gate would not move. What has closed every coarse-end case so far —
  annulus, concentric, sharp-star, petals — is a fit that AVERAGES a native-px floor over a
  span of ART (the circle snap, the line fit, §24's families). The case for a coverage
  field would have to be made on something other than drift.
- **Next levers, named — none measured here, Phase 0 stops:** (1) the fit on displaced
  input: on band-cross it is the floor at every raster (fit adds 1.35–1.51×) and its ε is an
  absolute-px constant, so the audit's fit-tolerance rows are the ART constants this issue
  is actually about, not the guards'; `subpixelScaleDiag` is the instrument and band-cross
  the witness (displaced chain 0.319 ref-px against the fitted 0.437). (2) The cap ×
  corner-guard interaction on a mixed chain: overlap's lens edge at 256 (six interior revert
  windows, 66 points, none at 512 / 1024) is the witness; bounded at ~0.01 native px on the
  chain, so it wants a red gate before any change and may not be worth one. (3) `aa-seam` →
  §0 #3. (4) The `KNOWN_DEFECTS` reason strings in `test/scale-invariance.test.ts` quote
  §15.2's pre-pass numbers (6.96× / 4.98× / 3.69×); the gate reads 2.49× / 4.93× / 2.92×
  today, and overlap's "pure lattice staircase" is no longer its mechanism.
- **No tracer change; suite untouched.** The instrument reads the pass's own observational
  hook, undefined in production, and the three cases stay listed.

## 31. The corner-snap window family, paired per corner (issue #36, 2026-09-06)

Issue #36 holds the audit rows that decide WHERE a detected corner's apex lands and whether
two apexes are one: `SNAP_SPAN` 14, `CORNER_WINDOW` 4, `CORNER_MERGE` 3, the `armGap`
ramp and the `SNAP_GAP`-derived short-arm bypass — ART or UNCLEAR in
`docs/absolute-px-audit.md`, each with a recipe (2, 3, 5, 6) that asks the same question
in a different column: what does the SAME authored corner do across rasters? §28.1's
rule applies unchanged — measure the estimator before the selector, pair before you
rate, and do not scale a base window with the raster — and §30 supplied the prior: a
per-pixel estimator is constant in native px, so a ratio gate cannot see it. This section
is the paired census, what it did to each recipe, and the one selector it caught.

### 31.1 The instrument: a census keyed on authored corners

`bench/cornerScaleDiag.ts`. Band seams could not be paired on a real mark (§28.1);
authored corners can — `geomScore.sharpCorners` on the SVG gives the same corner at every
raster, so the key is the corner's position in 512-px artwork space and the gallery pairs
too. For one case at 256/512/1024/2048 the production flat path runs with three
observers, none of which changes the trace: the FINAL label map (`onPlanarLabels`) gives
the crack lattice the detector reads, so the ±`CORNER_WINDOW` chord turn at the vertex
nearest each authored corner is the detector's own reading (recipe 2); the apex sink
(`planarFit.apexDiag`) gives every snapped corner's outcome, arm spans, the `SNAP_SPAN`
branch and its `allow`, the per-side `armGap` (new `inGap`/`outGap` fields, recipe 5),
the move (recipe 6) — and, new, the RAW arm intersection `hx`/`hy` the estimator proposed
before any selector decided (computed for the record alone on a `short-arm` bypass, so the
census can score the bypass as a selector); a cap-resolved corner now emits `outcome:
'cap'` so §10.7's placements are visible too. The traced doc's nearest SHARP corner is the
final answer, and the scorer's own native-2.5 px verdict rides beside it so the watchlist
numbers are reproduced to the digit (gear-teeth 53/60, bar-caps 43/43, sharp-star 11/11,
cross-bars 10/10 @512). Records join corners EXCLUSIVELY (a fused pair shows one corner
with the record and its twin as `lost-apex`), every distance is in artwork px, and `--fit
k=v` overrides `PlanarFitOptions` so a counterfactual runs on the SAME census — five
diagnostic knobs (`cornerWindow`, `cornerMerge`, `armGapFixed`, `snapSpan`,
`shortArmSamples`) default to the constants they name; the instrument edits were checked
byte-identical against the frozen `before-corner-window` stamp (84 of 84 files) before
anything moved. `--crop x,y` prints the label map and traced nodes around one corner at
every raster; `--logos all` runs one process per mark with `--jsonl`/`--fold`, because
`geomScore` runs `microsoft-office` @512 out of a 4 GB heap (the scorer, not the tracer —
`apexDiag` traces it in a second; a scorer bug, noted and left).

**gear-teeth, the driver** (60 authored corners: 28 tips at 80°, 28 roots at 67°, 4
canvas; chords 7.5 px @512):

| res | scorer | lattice err | apex err | final err, recovered corners mean / p90 / max | outcomes |
|---|---|---|---|---|---|
| 256 | 4/4 (edges < `CORNER_MIN_EDGE`) | 0.970 | 2.50 | 2.57 / 4.78 / 4.99 | reconstructed 18 · lost-apex 16 · short-arm 13 · over-cap 6 · undetected 4 · past-evidence 3 |
| 512 | **53/60** | 0.501 | 0.65 | 0.615 / 1.198 / 2.462 | reconstructed 35 · cap 12 · short-arm 8 · undetected 5 |
| 1024 | 56/60 | 0.263 | 0.159 | 0.159 / 0.296 / 0.755 | reconstructed 56 · undetected 4 |
| 2048 | 56/60 | 0.124 | 0.077 | 0.077 / 0.126 / 0.269 | reconstructed 56 · undetected 4 |

(artwork px; `cap` = placed by the §10.7 resolver — six teeth qualify as 7.5-px "bars" at
512 and none at 1024, where the resolver goes silent and the plain path takes all 43
bar-caps corners at 47/47: the audit's recipe 7, its cheapest falsifier, passes on the way
past.) 34 of 60 corners flip recovery across rasters, and the census's first job was to
say which mechanism each flip belongs to.

### 31.2 The four recipes, run

**Recipe 2 — `CORNER_WINDOW`: the reading does not move with the raster.** The ±4 chord
turn at each authored corner, min–median–max and how many clear the 60° bar:

| authored | n | @256 | @512 | @1024 | @2048 |
|---|---|---|---|---|---|
| 67° (roots) | 28 | 45–72–90° (26) | 45–63–72° (23) | 45–63–90° (23) | 45–63–72° (25) |
| 80° (tips) | 28 | 53–90–90° (26) | 53–72–90° (26) | 53–72–90° (26) | 53–63–72° (25) |
| corner-turns 61° | 8 | 45–63–90° (5) | 45–63–90° (5) | 45–63–72° (6) | 45–63–72° (6) |
| corner-turns 69° | 8 | 53–72–90° (7) | 53–63–90° (6) | 45–63–90° (5) | 45–63–90° (5) |
| corner-turns 77° | 8 | 63–72–90° (8) | 63–90–90° (8) | 53–72–90° (7) | 53–72–90° (7) |

The audit's conditional ("if the same 80° tip reads 53–72° @512 and 76–82° @1024 the fix
belongs to the window") is false: the reading is quantized by the staircase into {45, 53,
63, 72, 90}° — the turns between two 4-step chords with integer offsets — at every raster,
and a 67° corner reads 45° or 53° at an unlucky phase at 256 and at 2048 alike (gear #7:
72° @256, 45° @512, 53° @1024, 72° @2048). `CORNER_WINDOW` is a SENSOR; the losses it
leaves are §0 #15's phase lottery, resolution-independent. The window's ART half is real
only where the feature is smaller than the window — gear @256, 3.75-px chords, 16
`lost-apex` — which the scorer does not grade and the cap resolver exists for. On the
gallery the same lottery is the whole §15.7 population: of the corners recovered at 1024
and missed at 512 across the census's first 33 marks, 24 of 31 are authored at 60–73°,
and `chupa-chups`' four 89° square corners (105-px edges) are lost at 512 alone because
the label map chamfers the corner pixel by 3 px at that phase (the AA at 0.7 coverage
falls to the background) and the ±4 chord reads 53° — at 256 it reads 90°, at 1024 72°.

**Recipe 3 — `CORNER_MERGE` @256: it eats real pairs, and no value serves both rasters.**
gear-teeth @256 recovers 32/60 at a 5-artwork-px tolerance with 16 corners `lost-apex`;
`cornerMerge` 1 recovers 41/60 there and costs 2 corners @512 (53 → 51), `cornerMerge` 2
buys 2 @256 and costs the same 2 @512. The ceiling is art (chord spacing, which halves
with the raster) and the floor is sensor (a rasterized tip's shoulder pair), and at 256 the
gear's 3.75-px chords fall between them. Unchanged; the constant is correctly placed for
the graded regime and cannot be placed for the ungraded one.

**Recipe 5 — `armGap`: the same tooth gets gap 1 @512 and 3 @1024, and that is the right
answer.** 25 of the 38 gear corners with a record at every raster go 1→x→3→3. The
counterfactuals: `armGapFixed` 3 at 512 (the pre-§10.6 censor) costs a corner (53 → 52);
`armGapFixed` 1 at 512 costs five (53 → 48, mean placement of the survivors IMPROVES
0.615 → 0.415 — the arm line reads the rounded tip, and the §15 pin rotates a correctly
placed corner smooth); at 1024 gap 1 vs 3 is a wash (56/60 either way, 0.152 vs 0.159).
The ramp is a sample-count rule — it censors ≤ 3 samples and never more than ~25% of the
arm — and the number of samples an arm carries IS the comparand at every raster. Unchanged.

**Recipe 6 — `SNAP_SPAN` and `allow`: the clamp holds, the budget is never reached, and
the branch is load-bearing anyway.** `shortSpan` ≤ 14 on 7 fixtures × 4 rasters and 65
gallery marks (the verifier's argument); no reconstruction comes within 90% of the 14-px
long-arm `allow`; but the move population is not 1–3 px. It is ~1.2 px / sin(half-tip):
right angles move ~1 px at any raster, sharp-star's 36° tips 4.1, and `acute-counter`'s
10° spike **5.98 / 5.98 / 4.89 / 5.26** native px at 256/512/1024/2048 (raw intersection
~7.6 before the §18 clamp) — over the short branch's 7 px and inside the full branch's
14. The condition for deleting the arm-length branch ("population 1–3 px") is false; it
is the erosion budget for acute tips. Unchanged.

**And the estimator, in native px, across rasters** — the §30 law, seen again:

| raw arm intersection off the authored corner, native px (mean · p90 · max) | @256 | @512 | @1024 | @2048 |
|---|---|---|---|---|
| gear-teeth | 2.13 · 5.63 · 5.91 | 0.56 · 0.86 · 2.06 | 0.32 · 0.59 · 1.51 | 0.31 · 0.50 · 1.08 |
| sharp-star | 0.14 · 0.43 · 0.43 | 0.24 · 0.66 · 1.16 | 0.09 · 0.13 · 0.61 | 0.05 · 0.13 · 0.13 |
| corner-turns | 0.78 · 1.47 · 4.95 | 0.46 · 1.02 · 1.44 | 0.52 · 1.05 · 1.94 | 0.52 · 1.04 · 1.43 |
| letter-joins | 0.50 · 2.17 · 4.66 | 0.23 · 0.89 · 1.22 | 0.35 · 1.25 · 1.91 | 0.22 · 0.66 · 1.02 |

Constant in native px wherever the arms fill the window; the coarse-end blow-up is the
sub-window regime (gear's 3.75-px chords, bar-caps' 3.5-px bars whose arms run parallel).
So the audit's literal prescription for `SNAP_SPAN` — scale it with the raster — was run
as the §28.1 counterfactual (span 7 @256, 28 @1024, 56 @2048): WORSE at 256 on every
fixture (sharp-star 11 → 10/11, gear 32 → 28, corner-turns 153 → 148, acute-counter
11 → 8) and mixed at the fine end (gear 56 → 54 @1024 and 56 → 53 @2048 while
corner-turns gains 159 → 164 / 161 → 164). Not shipped; the ART row is corrected to
SENSOR by measurement.

### 31.3 The selector the census caught: the short-arm bypass

The census's selector table asks, per outcome, whether the raw intersection the rule
REFUSED would have landed closer to the authored corner than what it kept. At 256 the
refusals are right — gear `short-arm` kept-better 11 : hit-better 6, `over-cap` 2 : 0,
bar-caps `over-cap` 12 : 0 with raw intersections in the thousands of px on 3.5-px bars.
At the lab raster the same table reads the other way:

| gear-teeth @512 | n | kept, mean / max | raw intersection, mean / max | hit better | kept better |
|---|---|---|---|---|---|
| reconstructed | 35 | 0.56 / 2.06 | 0.56 / 2.06 | — | — |
| **short-arm** | **8** | **1.04 / 2.46** | **0.54 / 0.78** | **6** | **0** |

§10.6 wrote the bypass as `SNAP_GAP + 4` steps of span — "3 censored + 4 samples" under
the fixed 3-px gap of the day, when the reconstruction from a short arm's 3–5 phase-noise
samples measured 2.6–7.9 px off — and swept it upward only (11/14 collapse recall to
57–62%). Two things changed under it since: `armGap` censors one step on a short arm, so a
5–6-step window carries 5–6 samples, not 2–3; and the §10.6 displacement cap and the §18
evidence veto now bound whatever a noisy intersection proposes. The bypass was refusing
estimates the rest of the chain would have accepted and placed better, and — the ibm
witness below — withholding the ARM DIRECTIONS the §15 tangent pin needs, so a correctly
kept vertex could still read smooth.

**The fix (`planarFit.ts`, `SHORT_ARM_SAMPLES` 5):** the bypass compares a per-arm sample
count, `span − gap + 1 ≥ 5`, instead of a span — the quantity §10.6 meant, stated so it
stays consistent with the gap it follows (an open chain's clamped 5-step window with the
full 3-px gap is 3 samples, not 6). Swept: 4 samples invents corners (corner-turns @256
`cornersInvented` 5 → 9, bar-caps @256 placement 1.74 → 1.83); 5 is the wall. The
`shortArmSamples` knob reproduces the old rule at 7 on every arm whose gap is 1 — every
short arm on the driver — which is the red gate's "before" arm.

**What the corpus said about the floor alone, and the two selectors it needed.** The
watchlist was byte-stable and the driver improved, and the A/B slice (42 cases) moved 17
outputs with nothing gated among them — and the per-mark corpus census (126 scorable
marks @512/1024, `shortArmSamples` 7 vs 5) still found two things the slice could not:

| floor alone, corpus | @512 | @1024 |
|---|---|---|
| authored corners recovered | 2588 → 2592 / 2891 | 3151 → 3152 / 3433 |
| marks with recall up / down | 4 / 0 | 1 / 0 |
| placement, corners recovered both ways (mean); marks better / worse | 0.484 → 0.481; 8 / 0 | 0.198 → 0.198; 2 / 0 |
| **§23 corners invented** | 445 → **455** | 440 → **531** |
| marks with chamfer up / down by > 0.003 | 7 / 5 | 5 / 4 |

The +91 at 1024 is two marks, `snapchat` (99 → 135) and `nasa` (31 → 85) — outlines the
detector already kinks by the dozen (tight authored curves under the ±4 chord, §0 #15) —
and the 512 tail is `stripe` (chamfer 0.194 → 0.209), `adidas-wm` (0.194 → 0.205),
`sony` (0.230 → 0.237, +1 invented), `intel-wm` (+1 invented), `mercado-pago` (+1). Each
was autopsied at the corner (`--crop`, the apex records before and after), and they are
two mechanisms, neither of them the apex:

1. **The tangent pin on a chord.** Every corner the floor admits was, under the old rule,
   unpinned (§15's pin consumes the arm directions the snap returns, and a bypass returns
   none). `stripe`'s two admitted apexes land CLOSER to their authored corners (0.99 → 0.53
   px, 0.35 → 0.31) and chamfer still rises, because the corner's LONG arm is a 14-sample
   line with 0.86 px of bow on a curved letterform — a chord — and rotating the handle
   onto it bows the adjacent arc (§15.8's crown, at 6 px); pinning the long side only
   measured the same 0.209. **`ARM_PIN_SAMPLES` 7, on both sides:** a corner with a short
   side takes its apex from the intersection and keeps the fit's own tangents — the pin's
   population is exactly the old rule's, byte-identical for every corner it admitted.
   `nasa` @1024 85 → 50 invented, `snapchat` 135 → 121, and gear-teeth @512 improves again
   (placement 0.562 → 0.542 mean, p90 1.20 → 0.99). The cost is the ibm stripe-end corner
   the floor had recovered (123 → 122/127): it was recovered BY the long-side pin, on the
   same evidence that bows `stripe`. Kept honest rather than kept.
2. **A false corner sliding along its chords.** `sony` (16,81), `intel-wm` (502,182) and
   `mercado-pago` (183,236) are kinks the detector reads on tight SMOOTH authored nodes
   (0.09–0.85 px from an authored vertex that is not a corner); the old bypass had left
   them at the lattice, and the intersection of two 5–6-sample chords on a convex arc
   crosses OUTSIDE the ink and slides them 1.0–2.4 px off the boundary (`allow` is 2.5–3
   there; the §18 veto asks the raster only past 2.5). **`SHORT_ARM_PROBE_MIN` 0.5:** a
   short-armed reconstruction that moved more than half a pixel is put to the same
   question §18 asks the acute counters — does the raster's own material follow the ray? —
   and clamped to the reach where it does not. An eroded true corner leaves a coverage
   trail; a chord crossing on a convex arc leaves none. `intel-wm` and `mercado-pago`
   return exactly to their pre-change numbers, `sony` lands better than before (0.227 vs
   0.230); on the fixtures the probe is byte-identical everywhere (every gear-teeth
   reconstruction it examines keeps its trail).

What is left after both: `stripe` and `adidas-wm` keep their chamfer (0.209 / 0.201).
Located by the GT-side distance map, neither is at the corner: the trace moved ~0.5 px
along the ARCS adjacent to the reconstructed apex (stripe's (326–330,88) and (350,106)
stretches, 0.07 → 0.56 px), two nodes fewer, hausdorff unchanged at 1.07 — the DP fit
re-segmenting at the same ε from a pinned endpoint that moved 0.74 px, a cost-model
choice inside tolerance (the §10 ε family, §30's "the fit loses it"), not a placement
one. And `nasa`/`snapchat` @1024 keep +13 invented each over a base of 31/99 — kinks the
detector already asserts, now placed by an intersection that is right by the raster and
slightly sharper by the §23 lens; chamfer +0.003 / +0.001, placement of their authored
corners better (nasa 0.314 → 0.303 mean, max 0.986 → 0.870). That residual is the one
precision question this fix leaves for the A/B review; `planarFit: { shortArmSamples: 7 }`
is the one-line counterfactual.

**Gate:** `test/planar-short-arm.test.ts` (4 tests), red-before-green structurally
(§18.4's contract): gear-teeth @512 under the old rule and the default in one run, the
precondition asserting the old rule bypassed ≥ 6 authored corners, Σ placement over those
corners 7.27 → ≤ 0.75× (measured 0.52×), recall/precision/chamfer not worse; the corners
the new floor still refuses keep a vertex at least as good as the intersection they
refused; an admitted corner raises no pin candidate on either side (the `ARM_PIN_SAMPLES`
contract, read off `pinDiag`); bar-caps and sharp-star byte-identical under both rules.
Shown red with the floor at 7 (Σ 7.27 → 7.27, and a still-bypassed corner kept 2.46 px
against a refused 0.53).

### 31.4 After

- **Suite 481 / 0** (479 pass, 2 skipped; +4), typecheck clean; truth gate, @256 lane, tier-2 lanes and
  the scale gate unchanged, `KNOWN_DEFECTS` untouched. Golden: `schild-flat` moved (this
  fix) and `aurora-flat` was already drifting on `main` (the same hashes before any edit
  here); both re-blessed.
- **Watchlist**, `shortArmSamples` 7 → default on the same census: gear-teeth **53/60**
  @512 (placement 0.615 / 1.198 / 2.462 → **0.542 / 0.988 / 2.058**, chamfer 0.135 →
  0.129), 56/60 @1024 and @2048 byte-identical; bar-caps 43/43 · sharp-star 11/11 ·
  cross-bars 10/10 · checker 3556/3588 · smooth-radii invented 6/12/3 · corner-turns
  164/172 · acute-counter 13/13 · letter-joins 29/31 — byte-identical @256/512/1024.
  peak-drop 148/148 with placement p90 0.540 → 0.268 / max 1.909 → 1.007.
- **A/B `before-corner-window` ⇄ `after-corner-window`:** **17 of 84 outputs moved** — the same seventeen as the floor alone (the two selectors change what moves inside them, not which), and no gated flat lane among them: checker moves in its GRADIENT lane only; smooth-radii, sharp-star, bar-caps, cross-bars and gear-teeth's own stamp are byte-identical (the A/B fixtures trace on a transparent background, so their short-arm populations differ from the white-composited census's). Fixtures: bg-ramp-twin flat, checker grad, nebula flat, peak-drop both, scale-blind grad. Gallery: coca-cola, firefox, ibm, mastercard, mercedes-benz (both lanes), instagram grad. Attributed by construction — the instrument edits were byte-identical (84/84) and the fix is the only other change — and characterised on the white-composited census @512: peak-drop placement p90 0.540 → 0.268; mastercard chamfer 0.237 → 0.235 with four sharp nodes gained 0.6–1.8 px from authored vertices on sub-7-px features; ibm 0.206 → 0.205 at 122/127 both ways; coca-cola's one pre-existing kink at (417,139) shifts 1.1 px (§23 count 15 → 16 at unchanged worst excess); mercedes-benz 20/32 both ways, placement 0.935 → 0.928; firefox identical at 512 on white; the rest are gradient lanes or gradient art traced flat.
- **Corpus-wide** (the per-mark census, 126 marks) (`shortArmSamples` 7 vs default, one process per mark; `firefox` @1024 and `microsoft-office` fall to the scorer's heap and are not paired):

  | final, corpus | @512 | @1024 |
  |---|---|---|
  | authored corners recovered | 2588 → **2590** / 2891 | 3151 → 3151 / 3433 |
  | marks with recall up / down | 2 / 0 (bmw, firefox-wm) | 0 / 0 |
  | placement, corners recovered both ways (mean); marks better / worse | 0.484 → **0.481**; **8 / 0** | 0.198 → 0.198; 2 / 0 |
  | §23 corners invented | 445 → 446 (+1 net: six marks +1, five marks −1) | 440 → 466 (snapchat +13, nasa +13, three marks +1, parcel −3) |
  | marks with chamfer up / down by > 0.003 | 4 / 4 (stripe +0.015, adidas-wm +0.007, kotlin +0.004, snapchat +0.003 · paypal-wm −0.011, firefox-wm −0.004, sony −0.003, swc −0.003) | 3 / 3 |
  | marks with any change | 48 of 126 | 28 of 126 |

  Against the floor alone: invented 455 → 446 @512 and 531 → 466 @1024, sony/intel-wm/mercado-pago back on or better than their pre-change numbers, recall +2 instead of +3 (the ibm stripe end, above), placement gains kept.
- **Instruments:** `cornerScaleDiag` (`--case`, `--logo`, `--logos [list|all]`, `--res`,
  `--fit`, `--crop`, `--jsonl`/`--fold`, `--verbose`); `ApexDiagRecord` gained
  `inGap`/`outGap`/`hx`/`hy` and the `cap` outcome; knobs `cornerWindow`, `cornerMerge`,
  `armGapFixed`, `snapSpan`, `shortArmSamples`, `armPinSamples`, `shortArmProbeMin`.

### 31.5 What is left, named

- **The detector's phase lottery is the corner loss that remains on real marks** — §0 #15,
  closed-not-planned, now with a corpus count (24 of 31 in the 512-missed/1024-recovered
  population are authored at 60–73°) and the chupa-chups chamfer as a visible witness at
  the lab raster. Any rule that reads a wider or evidence-based turn must clear the §23
  precision lens first; nothing here touched it — and the same lens is what caught the
  floor's two side effects above, which is the lens doing its job.
- **Sub-window features at 256** (gear's 3.75-px chords, bar-caps' 3.5-px bars, ibm's
  8-px stripe ends where a 140° spike still takes `over-cap` at 512): the regime below
  `CORNER_MIN_EDGE`, ungraded, the cap resolver's and §19's blunt-notch territory. ibm's
  70° stripe-end corner at (352,115) is placed 0.69 px right at 512 and reads smooth
  because its 6-step flank's fitted tangent is 23° off — a tangent the pin could restore
  only from a chord it must not trust (above); a V-turn analog of the cap resolver is the
  shape of a fix.
- **Re-segmentation at the same ε** behind a sub-pixel endpoint move (`stripe`,
  `adidas-wm`): the §10 ε family; `hausdorff` cannot see it and `chamfer` barely can.
- **`geomScore` on `microsoft-office` @512 exhausts the heap** — a scorer bug on a 5-shape
  SVG (the tracer is fine); the census routes around it, the truth corpus never meets it.
  `firefox` @1024 the same.
- **The rows:** every constant in this family is SENSOR by measurement, and the audit's
  recipes 2, 3, 5, 6 and 7 are marked resolved with their numbers.

## 32. An AI upscaler in front of the tracer, measured against bilinear (issue #42, Phase 0, 2026-09-06)

§30 closed the scale-gate question the only way it could be closed: the tracer places every edge
to a constant accuracy in NATIVE px, so in artwork units its error falls 1:1 with the raster,
and the lever for small rasters is more pixels in front of the tracer, not a resolution-free
tracer. The sheet path already does that — bilinear 3× to ~512 px, measured on 54 real tiles
(`plan.ts` `traceScale`), where 4× bought nothing over 3× because bilinear adds no information.
Issue #42 asks the question that measurement could not: does an upscaler that CAN add
information — a super-resolution model — beat plain resampling on flat icon art, and at what
hallucination cost? §15.5 rejected ML super-resolution in one sentence ("it hallucinates edges
the tracer then faithfully traces") and never on a number. This section is the number, per
the issue's own Phase 0: rasterize the answer sheet small, upscale it every way, trace, and
count what was invented.

### 32.1 The instrument

`bench/upscaleDiag.ts`, two lanes, one roster.

**The roster.** Plain: `none`, `bilinear{2,3,4}` (the sheet's own `upscaleImageData`),
`lanczos{2,3,4}` (Lanczos-3, because the issue asked). AI, every one running on
onnxruntime — the same runtime transformers.js already ships for RMBG-1.4 — so each is a
candidate for the browser as-is:

| name | model | size | licence | trained on | input rule |
|---|---|---|---|---|---|
| `swin2sr-lw-x2` | Xenova/swin2SR-lightweight-x2-64 (transformers.js `image-to-image`) | 8 MB | Apache-2.0 | DIV2K photos | processor pads to the window; crop to k·W |
| `swin2sr-cl-x2/x4`, `swin2sr-rw-x4` | Swin2SR classical / real-world (opt-in, not in the default run) | 53–55 MB | Apache-2.0 | photos | same |
| `waifu2x-cunet-x2` | nunif waifu2x cunet/art scale2x | 5 MB | MIT | line art, anime | even size; eats an 18 px border |
| `waifu2x-swin-x2/x4` | nunif waifu2x swin_unet/art scale2x / scale4x | 17 / 19 MB | MIT | line art, anime | multiple of 64; eats an 8 px border |
| `realesrgan-anime-x4` | RealESRGAN_x4plus_anime_6B (ONNX export) | 18 MB | BSD-3 | anime | any size |

The raw ONNX weights are not in the repo (they are other people's weights and the harness
says where to fetch them); the border and size rules were found by probing each model with
odd sizes — the cunet export throws on 171 px and returns (W − 36)·2 for even W, the swin_unet
exports throw on anything that is not a multiple of 64 and return (W − 16)·k. The wrapper
pads by reflection and crops, so every upscaler returns exactly k·W × k·H.

**Lane 1 — fixtures.** The flat tier-0 authored SVGs (gradients off, `checker` excluded — its
3588 authored corners make the corner matcher take ten minutes a row for a case whose
lattice representation is exact anyway) rasterized at 128 and 256 px, each upscaler's output
traced through the colour path with the truth gate's own options, the trace affine-scaled
into the 512 px reference space (§15's trick — nothing is resampled) and scored against the
authored geometry with the truth-gate lenses: chamfer / p95, parsimony, corner recall,
`cornersInvented` (§23), region recovery. An invented edge is an invented corner or an
invented region, so "does it hallucinate" is a count.

**Lane 2 — real sheet tiles.** The four example sheets (`public/examples/sheets/*.webp`,
2048 px, model output, real icon art). The 2048 crop is the truth; the same sheet
Lanczos-downscaled to 1024 and 768 (what an image model hands you at "normal" size, and the
sizes /sheet looks bad at) is the input — 94–214 px tiles, 65 icons; the production ink
probe routes 36 of them mono at 1024 and 32 at 768 (it re-decides per size), the rest colour. Each tile goes through the
PRODUCTION plan (`planTileBase`: mono/colour, ink/paper threshold, invert, size-scaled
smoothing) with the upscaler swapped in, the trace is rendered in the truth crop's space
over the paper in the ink's colour, and scored against the truth's ink mask: area drift,
IoU, and the outline distance both ways — truth→trace (**missed**) and trace→truth
(**spurious**), in the SMALL tile's native px, plus the share of traced outline farther than
1.5 native px from any truth edge (the hallucination counter for art with no answer sheet).
`--contact` writes one contact sheet per sheet × size with the pixels each upscaler handed
the tracer beside the trace; `--tiles` and `--cell` zoom a few.

**The browser cost** was measured separately, in the user's own Chrome on the same four ONNX
files through onnxruntime-web 1.22 from the CDN (`bench/index.html` in the session
scratchpad — a static page, nothing in the repo).

### 32.2 Real sheet tiles: the best model ties bilinear ×4

Medians over the tiles of each lane; W/L = tiles where the upscaler's missed+spurious sum is
more than 5% better / worse than the shipped bilinear 3×. `bad` = tiles with missed p95 > 2
px, or > 5% spurious share, or IoU < 0.85.

| mono path (36 / 32 tiles) | 125–214 px (sheet @1024) ||||| 94–160 px (sheet @768) |||||
|---|---|---|---|---|---|---|---|---|---|---|
| | missed | spurious | bad | nodes | vs bil3 | missed | spurious | bad | nodes | vs bil3 |
| none | 0.99 | 0.88 | 28 | 27 | 0W/35L | 0.72 | 0.66 | 14 | 25 | 1W/31L |
| bilinear 2 | 0.72 | 0.70 | 9 | 35 | 2W/28L | 0.47 | 0.44 | 9 | 33 | 3W/28L |
| **bilinear 3 (shipped)** | 0.67 | 0.64 | 4 | 40 | — | 0.41 | 0.39 | 6 | 36 | — |
| **bilinear 4** | **0.61** | **0.60** | 4 | 44 | **19W/1L** | **0.36** | **0.36** | 5 | 42 | **15W/3L** |
| lanczos 3 | 0.66 | 0.65 | 6 | 43 | 2W/4L | 0.42 | 0.39 | 8 | 37 | 2W/2L |
| swin2sr-lw ×2 | 0.71 | 0.73 | 10 | 35 | 1W/31L | 0.46 | 0.45 | 8 | 30 | 3W/28L |
| waifu2x cunet ×2 | 0.72 | 0.70 | 10 | 33 | 0W/31L | 0.46 | 0.45 | 8 | 30 | 4W/27L |
| waifu2x swin ×2 | 0.69 | 0.69 | 9 | 33 | 2W/31L | 0.46 | 0.45 | 8 | 30 | 2W/27L |
| **waifu2x swin ×4** | 0.59 | 0.63 | 8 | 42 | 14W/13L | 0.345 | 0.34 | 7 | 38 | 15W/5L |
| Real-ESRGAN anime ×4 | 0.62 | 0.75 | 9 | 42 | 5W/23L | 0.37 | 0.36 | 8 | 38 | 12W/13L |

Read down the mono block:

- **Plain upscaling is the whole win, and it is large.** Native traces 28 of 36 tiles badly
  at 125–214 px (7.7% of the outline more than 1.5 px from any real edge); bilinear 3× takes
  that to 4 tiles and 0.0%. This is the measurement behind `traceScale`, re-done with an
  outline metric instead of ink-area drift, and it agrees.
- **Bilinear 4× beats 3×, 19W/1L and 15W/3L**, by 9–12% on both outline distances, for +23%
  trace time (103 → 127 ms) and +10% nodes (40 → 44). The 2026-08-04 measurement read "4×
  buys nothing" off ink-area drift and SSIM (0.13 → 0.14 pp, 0.946 → 0.951); the outline
  metric sees what those could not. Whether 4× should become the default is a product call
  (nodes and time against a sub-pixel gain that the contact sheets do not show at 1×); it is
  the one plain-resampling knob left with measured headroom.
- **No model beats bilinear 4×.** The best AI row, waifu2x swin_unet ×4, ties it: 4W/18L at
  125–214 px, 7W/6L at 94–160 px, on the missed side, and is WORSE on the spurious side at
  the larger tiles (0.63 vs 0.60; Real-ESRGAN 0.75). Every ×2 model lands on bilinear 2×
  (0.69–0.72 vs 0.72), which is what "the model added no information the AA did not already
  carry" looks like as a number.
- **Lanczos is bilinear** on the mono path (2W/4L) and rings on the colour path (§32.3).

The colour path (29 / 33 two-ink tiles, kept native in production because the palette
segmentation chases every interpolated tone — [memory] measured 93 → 1465 nodes at 4×):
bilinear 3× here costs 56 → 165 median nodes at 125–214 px and 50 → 144 at 94–160 px for
0.61 → 0.45 missed; the AI ×2 rows get 0.48–0.50 missed at 120–131 nodes, and waifu2x swin
×2 at 94–160 px gets 0.34 missed at **63** nodes against bilinear 2×'s 0.37 at 78 (18W/8L
against it). That is the one place a model does something resampling cannot — it upscales a
soft two-tone edge without manufacturing intermediate tones — and it is a lead for the
colour path, not a result: 14 of 33 tiles are still `bad` on every row, and the colour path's
real problem on these tiles is §0's thin-line routing (black core + slate edge at ΔE 15.2,
[memory: sheet-example-sheets]), which no upscaler touches.

### 32.3 Fixtures: on the colour path the model wins, and plain resampling does not

The flat tier-0 answer sheet, rasterized at 128 and 256 px, traced through the COLOUR path
(the path a small raster upload takes today). Medians over cases; corners and invented are
sums; W/L = cases whose chamfer moved more than 5% against `none` / against bilinear at the
same factor.

| @256 → traced at | n | chamfer | p95 | parsimony | corners | invented | regions lost | nodes | vs none | vs same-k bilinear |
|---|---|---|---|---|---|---|---|---|---|---|
| none → 256 | 20 | 0.38 | 1.24 | 1.17 | 391/564 | 47 | 0 | 76 | — | — |
| bilinear 2 → 512 | 20 | 0.24 | 0.72 | 1.44 | 483/564 | 37 | 2 | 94 | 12W/7L | — |
| bilinear 3 → 768 | 19 | 0.21 | 0.56 | 1.62 | 425/555 | 36 | 2 | 116 | 11W/7L | — |
| bilinear 4 → 1024 | 19 | 0.17 | 0.46 | 1.81 | 364/539 | 47 | 1 | 154 | 12W/7L | — |
| lanczos 3 → 768 | 19 | 0.46 | 2.67 | 2.51 | 456/533 | 144 | 4 | 194 | 5W/10L | 2W/16L |
| swin2sr-lw ×2 → 512 | 19 | 0.30 | 0.73 | 1.61 | 434/504 | 157 | 2 | 94 | 11W/8L | 8W/10L |
| waifu2x cunet ×2 → 512 | 20 | 0.14 | 0.50 | 1.25 | 530/564 | 39 | 0 | 84 | 17W/1L | 18W/2L |
| waifu2x swin ×2 → 512 | 20 | 0.13 | 0.53 | 1.25 | 535/564 | 16 | 0 | 82 | 16W/2L | 16W/1L |
| waifu2x swin ×4 → 1024 | 20 | 0.09 | 0.30 | 1.56 | 529/564 | 23 | 1 | 91 | 18W/2L | 15W/3L |
| Real-ESRGAN anime ×4 → 1024 | 20 | 0.49 | 3.47 | 2.62 | 508/564 | 135 | 9 | 265 | 7W/12L | 2W/16L |

| @128 → traced at | n | chamfer | p95 | parsimony | corners | invented | regions lost | nodes | vs none | vs same-k bilinear |
|---|---|---|---|---|---|---|---|---|---|---|
| none → 128 | 20 | 0.93 | 3.12 | 1.08 | 180/564 | 100 | 2 | 50 | — | — |
| bilinear 2 → 256 | 20 | 0.66 | 2.19 | 1.12 | 268/564 | 121 | 7 | 77 | 11W/8L | — |
| bilinear 3 → 384 | 20 | 0.58 | 1.64 | 1.65 | 409/564 | 82 | 4 | 108 | 15W/5L | — |
| bilinear 4 → 512 | 19 | 0.47 | 1.10 | 1.78 | 382/561 | 110 | 4 | 144 | 14W/5L | — |
| lanczos 3 → 384 | 20 | 1.04 | 5.47 | 1.91 | 341/564 | 174 | 7 | 183 | 10W/10L | 5W/15L |
| swin2sr-lw ×2 → 256 | 20 | 0.71 | 1.96 | 1.46 | 278/564 | 115 | 7 | 94 | 15W/4L | 10W/10L |
| waifu2x cunet ×2 → 256 | 20 | 0.38 | 1.22 | 1.18 | 329/564 | 103 | 4 | 66 | 17W/3L | 15W/3L |
| waifu2x swin ×2 → 256 | 20 | 0.41 | 1.20 | 1.16 | 331/564 | 94 | 2 | 70 | 16W/3L | 18W/2L |
| waifu2x swin ×4 → 512 | 20 | 0.25 | 0.79 | 1.52 | 476/564 | 52 | 1 | 82 | 18W/2L | 12W/5L |
| Real-ESRGAN anime ×4 → 512 | 20 | 1.31 | 7.68 | 1.99 | 449/564 | 98 | 13 | 160 | 8W/11L | 4W/15L |

Three things the sheet lane could not show, because the sheet lane is the mono path:

- **Plain upscaling is not a clean win here.** Bilinear 4× at 256 halves the median chamfer
  (0.38 → 0.17) and LOSES corners (391 → 364 recovered of ~560), invents as many as native
  (47), doubles the nodes (76 → 154) and blows up on individual cases: `cross-bars` 32 →
  7010 nodes, `shaded-ink` 0.30 → 2.12 px with 24 invented corners and a lost region,
  `bloom` / `concentric` / `overlap` all worse than native. A 4 px AA ramp is not what the
  palette snap (§9.7) or the sub-pixel estimator's ±1.75 px anchors (§15.7, SENSOR) were
  calibrated on — each interpolated tone can become a palette entry, and a corner's coverage
  profile smears into a curve (`sharp-star` @128: 11/11 → 6/11 recovered, 4 invented).
  Lanczos is worse still: ringing puts a light halo outside every edge and the palette makes
  it a region (144–174 invented corners across the corpus).
- **waifu2x swin_unet ×4 beats everything on the answer sheet.** At 256: chamfer 0.09 against
  bilinear 4×'s 0.17 and native's 0.38, corners 529/564 against 364 and 391, invented 23
  against 47 and 47, one region lost, 91 nodes against 154 — 18W/2L against native, 15W/3L
  against bilinear 4×. At 128 the gap is wider (0.25 vs 0.47 vs 0.93; corners 476 vs 382 vs
  180; invented 52 vs 110 vs 100). Per case it is the best or within noise of the best on
  `bar-caps` (43/43 corners; native 21/43 at 256 and 4/43 at 128), `peak-drop` (145/148
  against bilinear's 107), `corner-turns`, `hairlines` (0.14 against native 2.35 — the
  sub-pixel bars survive), `annulus`, `ring-cross`, `overlap`. It is not magic: the model
  emits a nearly hard edge between the two EXACT source colours (§32.4), which is the input
  the palette stage and the corner detector were built for, at a raster where the lattice
  error is a quarter of the art.
- **Its two failure modes are named cases.** `shaded-ink` at 256: ×4 sharpens the soft
  shading into steps the §27 fuse no longer recognises — 3.11 px, 13 invented corners, 830
  nodes (the ×2 model, at 0.12, is the best row on that case). `smooth-radii` at 128: ×4
  invents 27 corners on corner-free art against native's 13 (the §23 precision lens).
  waifu2x swin ×2 is the conservative choice — 0.13 at 256 with the fewest invented corners
  of any row (16) and the fewest nodes (82) — but at 128 it recovers 331 corners to ×4's
  476, so the factor wants to follow the raster the way `traceScale` already does (target
  ~512 px).
- **Real-ESRGAN loses on the answer sheet on every count** (§32.4): 1.31 px at 128, 13
  regions lost across the corpus at 128 and 9 at 256, 135 invented corners at 256 against
  native's 47, node explosions of 1194 / 1319 / 1934 on acute-counter /
  concentric / corner-turns, and it is the slowest model by 2–3×.

Per case, the rows the argument rests on (chamfer · corners recovered/authored · invented ·
regions lost · nodes):

| @256 | none | bilinear 4 | waifu2x swin ×2 | waifu2x swin ×4 | Real-ESRGAN anime ×4 |
|---|---|---|---|---|---|
| aa-seam | 0.50 · 8/8 · 0 · 0 · 20 | 0.09 · 8/8 · 0 · 0 · 22 | 0.12 · 8/8 · 0 · 0 · 20 | 0.13 · 8/8 · 0 · 0 · 24 | 0.19 · 8/8 · 0 · 0 · 20 |
| acute-counter | 0.90 · 9/13 · 5 · 0 · 98 | 0.12 · 12/13 · 5 · 0 · 152 | 0.26 · 12/13 · 3 · 0 · 106 | 0.11 · 13/13 · 4 · 0 · 142 | 1.58 · 11/13 · 9 · 0 · 1194 |
| annulus | 0.14 · 0/0 · 0 · 0 · 36 | 0.16 · 0/0 · 0 · 0 · 36 | 0.04 · 0/0 · 0 · 0 · 36 | 0.03 · 0/0 · 0 · 0 · 36 | 0.51 · 0/0 · 2 · 0 · 132 |
| band-cross | 0.22 · 25/25 · 0 · 0 · 76 | — | 0.13 · 25/25 · 0 · 0 · 76 | 0.06 · 25/25 · 0 · 0 · 86 | 0.64 · 22/25 · 20 · 0 · 478 |
| bar-caps | 0.63 · 21/43 · 5 · 0 · 98 | 0.12 · 28/43 · 0 · 0 · 130 | 0.28 · 43/43 · 0 · 0 · 104 | 0.09 · 43/43 · 0 · 0 · 100 | 0.46 · 42/43 · 19 · 1 · 537 |
| bloom | 0.11 · 0/0 · 0 · 0 · 46 | 0.24 · 0/0 · 0 · 0 · 132 | 0.12 · 0/0 · 0 · 0 · 46 | 0.07 · 0/0 · 0 · 0 · 46 | 1.15 · 0/0 · 0 · 2 · 36 |
| concentric | 0.10 · 4/4 · 0 · 0 · 52 | 0.20 · 4/4 · 0 · 0 · 52 | 0.06 · 4/4 · 0 · 0 · 52 | 0.03 · 4/4 · 0 · 0 · 52 | 0.40 · 4/4 · 32 · 0 · 1319 |
| corner-turns | 0.48 · 136/172 · 12 · 0 · 394 | 0.22 · 105/172 · 0 · 0 · 598 | 0.20 · 164/172 · 0 · 0 · 394 | 0.08 · 160/172 · 0 · 0 · 490 | 0.63 · 146/172 · 21 · 0 · 1934 |
| cross-bars | 0.84 · 10/10 · 0 · 0 · 32 | 0.39 · 10/10 · 0 · 0 · 7010 | 0.33 · 10/10 · 0 · 0 · 32 | 0.20 · 10/10 · 0 · 0 · 50 | 0.72 · 10/10 · 0 · 0 · 165 |
| gear-teeth | 0.42 · 15/60 · 8 · 0 · 86 | 0.10 · 19/60 · 0 · 0 · 138 | 0.12 · 56/60 · 0 · 0 · 128 | 0.08 · 44/60 · 0 · 0 · 142 | 0.44 · 51/60 · 3 · 0 · 286 |
| hairlines | 2.35 · 4/4 · 1 · 0 · 76 | 2.06 · 4/4 · 0 · 0 · 196 | 6.56 · 4/4 · 2 · 0 · 88 | 0.14 · 4/4 · 1 · 1 · 90 | 0.22 · 4/4 · 4 · 1 · 102 |
| letter-joins | 0.39 · 26/31 · 1 · 0 · 104 | 0.09 · 26/31 · 1 · 0 · 162 | 0.10 · 29/31 · 0 · 0 · 116 | 0.10 · 29/31 · 3 · 0 · 165 | 0.20 · 29/31 · 0 · 1 · 126 |
| nebula | 0.37 · 3/3 · 0 · 0 · 36 | 0.21 · 3/3 · 8 · 0 · 245 | 0.23 · 3/3 · 0 · 0 · 36 | 0.11 · 3/3 · 0 · 0 · 50 | 0.19 · 3/3 · 0 · 0 · 70 |
| overlap | 0.19 · 4/4 · 0 · 0 · 24 | 0.30 · 4/4 · 0 · 0 · 114 | 0.08 · 4/4 · 0 · 0 · 26 | 0.09 · 4/4 · 0 · 0 · 26 | 0.30 · 4/4 · 0 · 0 · 24 |
| peak-drop | 0.87 · 88/148 · 0 · 0 · 328 | 0.13 · 107/148 · 6 · 0 · 566 | 0.40 · 134/148 · 0 · 0 · 352 | 0.04 · 145/148 · 2 · 0 · 502 | 0.41 · 140/148 · 7 · 1 · 660 |
| petals | 0.20 · 8/9 · 0 · 0 · 52 | 0.42 · 9/9 · 0 · 0 · 493 | 0.20 · 9/9 · 0 · 0 · 58 | 0.19 · 7/9 · 0 · 0 · 110 | 0.64 · 8/9 · 0 · 0 · 146 |
| ring-cross | 0.21 · 4/4 · 0 · 0 · 100 | 0.11 · 4/4 · 0 · 0 · 154 | 0.06 · 4/4 · 0 · 0 · 92 | 0.05 · 4/4 · 0 · 0 · 92 | 0.67 · 4/4 · 1 · 2 · 282 |
| shaded-ink | 0.30 · 11/11 · 0 · 0 · 108 | 2.12 · 7/11 · 24 · 1 · 1021 | 0.12 · 11/11 · 0 · 0 · 110 | 3.11 · 11/11 · 13 · 0 · 830 | 2.65 · 7/11 · 0 · 1 · 406 |
| sharp-star | 0.13 · 11/11 · 0 · 0 · 24 | 0.17 · 10/11 · 2 · 0 · 70 | 0.13 · 11/11 · 0 · 0 · 24 | 0.17 · 11/11 · 0 · 0 · 36 | 1.11 · 11/11 · 5 · 0 · 248 |
| smooth-radii | 0.43 · 4/4 · 15 · 0 · 224 | 0.14 · 4/4 · 1 · 0 · 362 | 0.23 · 4/4 · 11 · 0 · 234 | 0.11 · 4/4 · 0 · 0 · 314 | 0.47 · 4/4 · 12 · 0 · 584 |

| @128 | none | bilinear 4 | waifu2x swin ×2 | waifu2x swin ×4 | Real-ESRGAN anime ×4 |
|---|---|---|---|---|---|
| aa-seam | 0.53 · 8/8 · 0 · 0 · 20 | 0.35 · 8/8 · 0 · 0 · 26 | 0.51 · 8/8 · 0 · 0 · 22 | 0.35 · 8/8 · 0 · 0 · 20 | 3.03 · 8/8 · 0 · 0 · 84 |
| acute-counter | 2.84 · 8/13 · 0 · 0 · 74 | 0.47 · 9/13 · 13 · 0 · 142 | 1.01 · 9/13 · 8 · 0 · 98 | 0.27 · 11/13 · 6 · 0 · 126 | 1.31 · 11/13 · 6 · 0 · 222 |
| annulus | 0.98 · 0/0 · 0 · 0 · 36 | 0.21 · 0/0 · 0 · 0 · 36 | 0.16 · 0/0 · 0 · 0 · 36 | 0.04 · 0/0 · 0 · 0 · 36 | 1.47 · 0/0 · 0 · 0 · 94 |
| band-cross | 0.88 · 24/25 · 0 · 0 · 80 | 0.60 · 20/25 · 5 · 0 · 290 | 0.24 · 25/25 · 0 · 0 · 76 | 0.15 · 25/25 · 0 · 0 · 82 | 3.08 · 22/25 · 18 · 1 · 594 |
| bar-caps | 56.44 · 4/43 · 0 · 1 · 4 | 0.97 · 23/43 · 5 · 1 · 340 | 0.76 · 18/43 · 7 · 0 · 96 | 0.36 · 40/43 · 0 · 0 · 120 | 0.57 · 37/43 · 2 · 1 · 104 |
| bloom | 0.47 · 0/0 · 0 · 0 · 42 | 0.73 · 0/0 · 0 · 0 · 98 | 0.16 · 0/0 · 0 · 0 · 46 | 0.20 · 0/0 · 0 · 0 · 44 | 1.30 · 0/0 · 1 · 0 · 100 |
| concentric | 0.51 · 4/4 · 0 · 0 · 52 | 0.12 · 4/4 · 0 · 0 · 52 | 0.12 · 4/4 · 0 · 0 · 52 | 0.20 · 4/4 · 0 · 0 · 76 | 0.79 · 4/4 · 13 · 0 · 687 |
| corner-turns | 1.54 · 31/172 · 73 · 0 · 392 | 0.62 · 101/172 · 24 · 0 · 480 | 0.52 · 136/172 · 9 · 0 · 390 | 0.23 · 155/172 · 0 · 0 · 414 | 1.14 · 147/172 · 16 · 1 · 1107 |
| cross-bars | 0.69 · 10/10 · 0 · 0 · 32 | 0.25 · 6/10 · 0 · 0 · 58 | 0.77 · 10/10 · 0 · 0 · 32 | 0.38 · 10/10 · 0 · 0 · 32 | 0.67 · 9/10 · 0 · 0 · 84 |
| gear-teeth | 0.81 · 15/60 · 12 · 0 · 68 | 0.29 · 26/60 · 0 · 0 · 98 | 0.58 · 12/60 · 5 · 0 · 86 | 0.20 · 34/60 · 1 · 0 · 116 | 1.44 · 24/60 · 6 · 0 · 248 |
| hairlines | 14.47 · 4/4 · 0 · 0 · 79 | 10.11 · 4/4 · 14 · 1 · 516 | 18.76 · 4/4 · 9 · 1 · 40 | 9.99 · 4/4 · 0 · 1 · 70 | 2.96 · 4/4 · 2 · 1 · 74 |
| letter-joins | 1.22 · 20/31 · 2 · 0 · 94 | 0.24 · 22/31 · 2 · 0 · 148 | 0.24 · 25/31 · 1 · 0 · 104 | 0.22 · 28/31 · 4 · 0 · 170 | 1.53 · 24/31 · 3 · 1 · 570 |
| nebula | 1.37 · 3/3 · 0 · 0 · 30 | — | 0.46 · 3/3 · 0 · 0 · 34 | 0.21 · 3/3 · 0 · 0 · 40 | 0.75 · 3/3 · 1 · 0 · 126 |
| overlap | 0.33 · 4/4 · 0 · 0 · 28 | 0.47 · 4/4 · 0 · 0 · 28 | 0.14 · 4/4 · 0 · 0 · 26 | 0.05 · 4/4 · 0 · 0 · 26 | 0.38 · 4/4 · 1 · 0 · 30 |
| peak-drop | 39.46 · 8/148 · 0 · 1 · 8 | 0.60 · 128/148 · 0 · 1 · 328 | 1.87 · 35/148 · 37 · 1 · 262 | 0.68 · 113/148 · 11 · 0 · 628 | 0.96 · 122/148 · 1 · 1 · 340 |
| petals | 0.65 · 7/9 · 0 · 0 · 48 | 0.89 · 6/9 · 0 · 0 · 170 | 0.35 · 8/9 · 1 · 0 · 64 | 0.28 · 7/9 · 0 · 0 · 82 | 3.53 · 6/9 · 0 · 3 · 54 |
| ring-cross | 0.67 · 4/4 · 0 · 0 · 84 | 0.46 · 4/4 · 0 · 0 · 144 | 0.41 · 4/4 · 0 · 0 · 100 | 0.13 · 4/4 · 0 · 0 · 92 | 0.32 · 4/4 · 0 · 4 · 98 |
| shaded-ink | 1.05 · 11/11 · 0 · 0 · 114 | 2.67 · 7/11 · 25 · 1 · 668 | 0.20 · 11/11 · 0 · 0 · 110 | 1.57 · 11/11 · 3 · 0 · 318 | 3.35 · 7/11 · 0 · 0 · 338 |
| sharp-star | 0.15 · 11/11 · 0 · 0 · 24 | 0.29 · 6/11 · 4 · 0 · 36 | 0.16 · 11/11 · 0 · 0 · 24 | 0.36 · 11/11 · 0 · 0 · 36 | 1.49 · 9/11 · 2 · 0 · 194 |
| smooth-radii | 2.64 · 4/4 · 13 · 0 · 182 | 0.24 · 4/4 · 18 · 0 · 284 | 0.41 · 4/4 · 17 · 0 · 230 | 0.26 · 4/4 · 27 · 0 · 381 | 1.31 · 4/4 · 26 · 0 · 448 |

### 32.4 Why a good-looking Real-ESRGAN upscale traces badly

The user's reading of the contact sheets — "the ×4 ESRGAN upscale looks nice, the vectorizer
doesn't seem to handle it" — is exactly right, and the reason is two things the model does
that the eye ignores and the colour path cannot. One row of luma across the outer-ring edge
of `concentric` (128 → 512; source: one flat grey 48 on one flat paper 246):

```
bilinear ×4            246 246 246 246 246 246 221 172 122  73  48  48  48  48  48
waifu2x swin ×4        246 246 246 246 245 245 247  53  46  47  48  48  48  48  48
Real-ESRGAN anime ×4   254 254 254 254 255 255 255 120  30  32  33  37  39  40  43
```

- **It repaints the flat colours.** Paper 246 → 254, ink 48 → ~40. Over every flat interior
  (≥ 3 native px from any edge) the output sits ΔE 2.4–2.7 from the source on all three
  fixtures probed, p95 3.1–4.5; bilinear and waifu2x are 0.00 on every pixel. The traced
  fills come out the wrong hex — on `ring-cross` the region scorer matches 1 of 5 authored
  colours — which for a logo tool is a defect before any geometry is looked at.
- **It draws a dark rim 2–3 native px wide just inside every edge** (30 → 43 behind it) and
  a light halo outside — a sharpening overshoot, the classic GAN-upscaler signature. The
  palette-first stage reads the rim as its own tone and cuts slivers along every boundary:
  687 nodes and 13 invented corners on `concentric` @128, parsimony 10.5. That is §15.5's
  "hallucinates edges the tracer faithfully traces", now with a mechanism and a count — and
  it is a palette-stage fragility a JPEG-sharpened upload could trigger without any model
  (a §0 candidate on its own, not opened here).
- **The mono path is immune** — a threshold ignores both — which is why the same model
  lands on bilinear ×4 on one-ink sheet tiles and why the sheet contact sheets show nothing
  wrong. waifu2x's swin_unet does neither thing (its output is a nearly hard 1 px edge
  between the two exact source colours), which is why it is the one model that helps the
  colour path.

### 32.5 What it costs in the browser

onnxruntime-web 1.22, WASM, the user's Chrome. `crossOriginIsolated` is false on the deploy
(no COOP/COEP headers), so WASM runs single-threaded — the same condition RMBG-1.4 runs
under today. WebGPU was refused an adapter in this Chrome, so the WebGPU column is empty
here, not measured fast.

| per tile | 160 px | 214 px | download |
|---|---|---|---|
| bilinear ×4 (main thread) | ~5 ms | ~10 ms | — |
| waifu2x cunet ×2 | 1.2 s | 2.0 s | 5 MB |
| waifu2x swin ×2 | 1.9 s | 3.5 s | 17 MB |
| waifu2x swin ×4 | 2.9 s | 5.4 s | 19 MB |
| Real-ESRGAN anime ×4 | 7.7 s | 13.6 s | 18 MB |

A 20-icon sheet is ~2 minutes with the only model that ties bilinear ×4, ~4.5 minutes with
Real-ESRGAN, against under a second for the resampler. Native CPU in Node (onnxruntime-node,
multi-threaded) is 5–10× faster than this; a COOP/COEP-isolated deploy with 4 WASM threads
would sit between. Swin2SR lightweight through transformers.js was slower still in Node
(1–4 s per tile) and photo-trained, and it never beat bilinear 2× on anything.

### 32.6 What this decides

- **Sheet path (mono): no `ai` option now.** The best model ties bilinear ×4 at 300–1000×
  the compute (5.4 s per 214 px tile single-threaded in the browser, ~2 minutes for a
  20-icon sheet) and 19 MB; the model that looks best (Real-ESRGAN) repaints colours and
  manufactures rims. The measured headroom on this path is plain: **bilinear 4×**, 19W/1L over
  the shipped 3× — `MAX_TRACE_SCALE` is the one-line knob, and whether +23% time / +10% nodes
  is worth a sub-pixel outline gain is a product call. The 2026-08-04 note that "4× buys
  nothing" is now known to be a metric artefact (ink-area drift and SSIM cannot see a 9%
  outline gain), not a fact about the pixels.
- **Single-image path (colour), small rasters: the `ai` option earns its place, opt-in.**
  This is the path the issue's table says gets nothing today, and it is the path where a
  blind plain upscaler would HURT (bilinear 4× loses corners, doubles nodes, explodes
  `cross-bars`). waifu2x swin_unet — MIT, 17/19 MB, onnxruntime-web, lazy-loaded exactly like
  RMBG-1.4 — halves bilinear's outline error on the answer sheet, recovers 25–45% more
  authored corners than bilinear 4× (529 vs 364 at 256, 476 vs 382 at 128), invents half as
  many, and keeps the node count near native's (91 vs 76 against bilinear's 154). Cost: 2–5 s for a 160–256 px image single-threaded, scaling ~quadratically, so
  the option belongs to rasters below ~300 px (the only ones it helps anyway) and stays off
  by default. Factor follows the raster (×4 below ~160 px, ×2 up to ~300), the way
  `traceScale` already does. Not RMBG-1.4's HF Hub path for the weights: nunif's ONNX
  exports sit on the Hub too (`deepghs/waifu2x_onnx`), behind the same hotlink rule the
  `no-referrer` meta already handles.
- **Do not ship a blind plain upscaler on the single-image path** off this data; if the
  `plain` option is wanted for symmetry it needs the sheet path's mono/colour split (mono
  only), where the sheet numbers already back it.
- **Two tracer-side findings, filed as leads, not opened:** the palette-first stage is
  fragile to a 2–3 px tone rim inside an edge (§32.4) — a JPEG-sharpened upload can carry
  the same rim without any model; and a smeared AA ramp (any k× resample of a 1 px ramp)
  defeats the corner detector's coverage profile (`sharp-star` 11/11 → 6/11). Both are §0
  candidates with named cases in this lane.
- The instrument stays: `upscaleDiag.ts` is how the next candidate (a WebGPU-fast model, a
  line-art-specific one, a smaller waifu2x) gets the same two lanes and the same counts
  before anyone ships it. Its cost: one Node process cannot hold more than ~15 rows of
  256-px colour traces (JavaScript heap out of memory at 8 GB — something retains across
  traces; not chased here) — run it one process per case, or per (case, size, upscaler) for
  the heavy five (gear-teeth, band-cross, letter-joins, nebula, petals).

## 33. The area-floor family — census and counterfactual, measurement only (issue #37, Phase 0, 2026-09-06)

Issue #37 is the one family the Phase-0 audit (`docs/absolute-px-audit.md`) classified ART
by measurement and left untouched by CONTRACT: every floor keyed to `minRegionArea` (50px²
at the default Despeckle dial of 25) compares a pixel AREA against an absolute number, and
the user-facing dial promises exactly that ("absolute px², reads the same across engines",
§12.5). The issue's own rules apply — §12's lesson is that the written hypothesis about
these floors was falsified by the histogram, so: instrument first, witness second, contract
decision last, and the decision is the owner's. This section is the first two steps. **No
tracer change was made.** Every audit row was single-auditor and is re-verified in §33.1
before it is used.

### 33.1 The audit rows, re-verified

| row | audit claim | measured here | verdict |
|---|---|---|---|
| `real[]` flat-interior floor | 0 / 80 / 176 / 922 flat px @128/192/256/512 for one authored colour (flute `#974827`) | per exact RGB: **19** / 80 / 176 / 922. Per LABEL @128 the figure is 0 because no label anchors on `#974827` at all — the §12.2 k-means starvation, not the floor | three of four verbatim; the 128 figure measured a different thing |
| `modal[]` thin-feature floor | hairlines' fringe entries sit at exactly 50 vs floor 50 @256; 101/119 @512; 198/201 @1024 | `lowresDiag hairlines --res N`, PALETTE DECISIONS: @256 `#b83447` modal **50** → kept (protected), `#c45b6b` modal 50 → blend; @512 101 / 119; @1024 198 / 201 | verbatim |
| `keepDistinctMinArea` anchor floor | 2796 / 586 / 287 / 94 @512/256/192/128 (flute `#f5a165`) | 2796 / 586 / 287 / 94 | verbatim |
| `despeckleComponents` | bites ISOLATED small features; `checker` falsified as a witness | the census below. At 256 checker's cells are 16px² with flat3 = 4 each, so every one is spared by §20's evidence veto — and 992 of the 1,023 evidence-carrying sub-floor components in `lowresDiag --census --res 256` are checker's cells: the named instrument's 256 census is one fixture | confirmed, with that caveat |
| `restoreErasedComponents` | never rescues a component under `minRegionArea`; footprint ∝ res | `pixels.length >= minArea` (paletteSegment.ts) — whole-component, absolute | confirmed by reading |
| `mergeSmallRegions` (MS lane) | the segment.ts twin, "not on this path at all" (§20.1) | not on the flat PALETTE path — but the flat lane reaches the Mumford–Shah path through the engine gate, and which raster gets which engine is decided by `real[]` (§33.5, §0 #20) | confirmed; the consequence is larger than the row states |

`lowresDiag.ts` itself has drifted from production since it was last synced (§20): its
replayed `despeckleComponents` has no §20 evidence veto, its palette replay has no §27
`fuseShadingTones`, and its DOC-BUILD section calls `tracePlanar` without the palette and
raster (§14 contrast rank, §15 sub-pixel). Its `--census` stops at the INPUT of despeckle,
so the veto does not affect it; the fuse does on shaded marks. Named, not fixed — the §20.2
numbers were produced by the replay as it stands, and this section's own numbers come from
the production code path below.

### 33.2 The instrument: `floorDiag.ts`

`bench/floorDiag.ts` answers both questions per raster, on three lanes (`--lane
tier2` = the seven cases of the @256 and @512 region lanes; `tier0` = the 22 flat tier-0
fixtures; `gallery` = every mark in `examples/logos/`, rasterized on white at `--res`).

**The census.** Per authored colour (the SVG's fills crossed with the raster, plus the
paper; 33–34 gallery marks with CSS-class fills fall back to the raster's own solid inks,
flagged): its 3×3 flat-interior count (the comparand of `real[]` per label and of the
anchor floor per exact RGB — the same measurement) and its exact-RGB count (`modal[]`).
Per 4-connected component of its ≥50%-coverage footprint (nearest authored colour):
the pixel count `despeckleComponents` reads, and whether the component carries a 3×3
block of its own hex — §20's evidence. Counted against the production floor AND the
raster-relative one.

**The counterfactual.** The issue's first candidate shape: keep the dial's number at 512
and express the INTERNAL floors relative to the raster with the dial as the multiplier,
`F_rel(w) = round(50 · (w/512)²)` — 3 @128, 7 @192, 13 @256, 50 @512, 200 @1024 (no
clamp; production's `max(24, …)` is about loop litter, not these floors). Three recipes,
each traced through the PRODUCTION pipeline and scored the region lane's way
(`scoreRegions`: regions recovered, ink kept, plus Σ|kept − 1| over the scored regions as
a distance-from-source term, since a "worst ink" gain can be over-painting):

    A   anchor / real / modal at F_rel;  restore + despeckle at 50     <- the issue's shape
    B   all five at F_rel                                              <- "the dial is a strength"
    C   anchor / real / modal at 50;     restore + despeckle at F_rel  <- the complement, for attribution

**How the split reaches production code without a tracer change.** `paletteSegment.ts`
reads `opts.minRegionArea` in exactly five places, one per consumer. The diag writes a
SHADOW copy to the OS temp dir with each read rewritten to a per-consumer override riding
on the existing `paletteSegment` options spread (absent ⇒ the production value), and a
shadow `index.ts` importing it; every other byte is the production source with its
relative imports resolved to the real modules, so the shadow shares quantize / planar /
beautify with the real tracer. Each rewrite must match exactly once or the run aborts.
Fidelity, asserted rather than assumed: the shadow with no override is `hashDoc`-identical
to the real `traceImage` on **154 / 154** traces (tier 2 at 128–512, tier 0 at 128–1024,
a gallery sample at 256/512/1024), and at 512 — where every recipe equals production by
construction — the tier-2 and tier-0 lanes traced all three recipes anyway: **29 / 29
byte-identical**. A recipe whose final label map AND palette equal production's aborts
before the fit and is reported as identical, so non-movers cost segmentation only.

### 33.3 The census

Columns: authored colours; under the real/anchor floor (flat3 < F); under the modal floor
(exact px < F); footprint components; under the despeckle floor, of which without evidence
(and, of those, ≥ 9px — big enough to hold a 3×3 block yet carrying none); colours whose
EVERY component is under the floor.

**Tier-2 region lane (7 cases)**

| raster | F | colours | <real/anchor | <modal | comps | <despeckle (no-ev / no-ev ≥9px) | whole colour |
|---|---|---|---|---|---|---|---|
| 128 | 50 | 47 | 13 | 7 | 1,220 | 1,157 (1,148 / 13) | 8 |
| 128 | 3 | 47 | 6 | 0 | 1,220 | 1,093 (1,093 / 0) | 0 |
| 192 | 50 | 48 | 9 | 3 | 1,802 | 1,729 (1,717 / 13) | 3 |
| 192 | 7 | 48 | 3 | 0 | 1,802 | 1,700 (1,700 / 0) | 0 |
| 256 | 50 | 48 | 4 | 2 | 2,366 | 2,284 (2,278 / 5) | 2 |
| 256 | 13 | 48 | 3 | 0 | 2,366 | 2,275 (2,275 / 2) | 0 |
| 512 | 50 | 48 | 0 | 0 | 4,411 | 4,323 (4,321 / 17) | 0 |

**Tier-0 flat fixtures (22 cases)**

| raster | F | colours | <real/anchor | <modal | comps | <despeckle (no-ev / no-ev ≥9px) | whole colour |
|---|---|---|---|---|---|---|---|
| 128 | 50 | 73 | 10 | 0 | 3,068 | 2,924 (2,098 / 67) | 3 |
| 128 | 3 | 73 | 3 | 0 | 3,068 | 985 (985 / 0) | 0 |
| 192 | 50 | 94 | 5 | 0 | 4,043 | 3,775 (2,013 / 54) | 2 |
| 192 | 7 | 94 | 2 | 0 | 4,043 | 1,947 (1,947 / 0) | 0 |
| 256 | 50 | 94 | 1 | 0 | 4,597 | 3,539 (2,547 / 36) | 0 |
| 256 | 13 | 94 | 1 | 0 | 4,597 | 2,517 (2,517 / 6) | 0 |
| 512 | 50 | 155 | 6 | 0 | 7,237 | 5,090 (5,076 / 10) | 0 |
| 1024 | 50 | 241 | 0 | 0 | 13,051 | 10,744 (10,744 / 18) | 0 |
| 1024 | 200 | 241 | 12 | 0 | 13,051 | 10,763 (10,744 / 18) | 0 |

**Gallery (152 marks)**

| raster | F | colours | <real/anchor | <modal | comps | <despeckle (no-ev / no-ev ≥9px) | whole colour |
|---|---|---|---|---|---|---|---|
| 256 | 50 | 1,078 | 252 | 8 | 27,470 | 24,809 (24,614 / 643) | 5 |
| 256 | 13 | 1,078 | 20 | 3 | 27,470 | 24,209 (24,181 / 210) | 1 |
| 512 | 50 | 2,513 | 444 | 7 | 69,832 | 64,300 (63,906 / 1,754) | 13 |
| 1024 | 50 | 6,809 | 1,797 | 92 | 163,580 | 150,489 (149,236 / 7,319) | 79 |
| 1024 | 200 | 6,809 | 3,118 | 1,549 | 163,580 | 154,930 (150,629 / 8,712) | 1,308 |

What the census says, before any trace:
- **The sub-floor component population is the floor's intended prey.** 99%+ of the
  components under the despeckle floor carry no evidence and are 1–8 px: nearest-colour
  footprint shrapnel along AA edges. The evidence-carrying sub-floor components — the
  small REAL features §20 exists for — are a handful per lane (tier 2 @256: 6 of 2,284;
  the two whole colours are violin's `#ffec56`, 22px, and parachute's `#26eafc`, 47px).
  The "no-evidence ≥ 9px" column is the ambiguous band (thin or fringe); it is 0.2–2% of
  the population and shrinks, not grows, under the raster-relative floor.
- **The per-colour floors bite the smallest authored colours, and only below 256.**
  Tier 2 @256: 4 of 48 colours under the real floor, 2 under modal; @192: 9 / 3; @128:
  13 / 7; @512: none. Whether that is a defect is what the counterfactual measures.
- **The gallery's "colours" are not all authored flats.** 33–34 marks fall back to
  raster-derived colour sets, and many marks carry gradients or posterized shading, so the
  1024 rows' 3,118 colours under a 200px real floor and 1,308 whole colours under a 200px
  despeckle floor are dominated by ramp tones. Read those rows as an upper bound.
- **The region gate cannot see this family at 256.** `scoreRegions` counts a region at
  ≥ max(16, 0.05% of the raster) flat px — a RASTER-RELATIVE floor — so the colours that
  fall under the absolute floors at 256 are exactly the ones it stops scoring there
  (violin `#ffec56` has 5 flat px @256; parachute `#26eafc` 2). They are not scored @512
  either (violin: 6 true regions of 7 colours).

### 33.4 The counterfactual

**Tier-2 region lane.** Σ Δregions with cases up/down; "dist" is Σ|kept − 1| nearer /
farther and its total; Δnodes summed over movers.

| raster | F_rel | recipe | changed | Σ Δregions (↑/↓) | dist nearer/farther, ΣΔ | Σ Δnodes | movers |
|---|---|---|---|---|---|---|---|
| 128 | 3 | A | 4/7 | **+1** (1/0) | 3/0, −108.7pp | +14 | parachute, beverage-box, pencil, flute (+1: `#974827`, 19 flat px, painted `#893925` ΔE 8.0 in P) |
| 128 | 3 | B | 5/7 | +1 (1/0) | 3/0, −146.6pp | **+520** | the same plus violin |
| 128 | 3 | C | 4/7 | 0 | 4/0, −27.6pp | **+458** | violin, parachute, pencil, flute |
| 192 | 7 | A | 4/7 | **+1** (1/0) | 2/1, −82.6pp | +36 | violin, parachute, beverage-box, flute (+1: `#d27653`, 23 flat px, painted `#fea069` ΔE 17.4 in P) |
| 192 | 7 | B | 4/7 | +1 (1/0) | 3/1, −128.8pp | +90 | the same |
| 192 | 7 | C | 2/7 | 0 | 2/0, −33.3pp | +81 | violin, parachute |
| 256 | 13 | A | 2/7 | 0 | 2/0, −11.2pp | 0 | violin, parachute |
| 256 | 13 | B | 2/7 | 0 | 2/0, −12.4pp | +22 | the same |
| 256 | 13 | C | 2/7 | 0 | 1/0, −3.3pp | +20 | the same |
| 512 | 50 | A/B/C | 0/7 | 0 | — | 0 | control: traced, byte-identical |

The @256 lane — the gate that "will move" per the issue — does not move under any recipe.
What A does there: it admits blend clusters as real (violin `+#b7958a`; parachute `+#fad16c
#a15147`, dominant 9→10, entries 10→12); none becomes a doc item, and ink moves a few pp
both ways (violin `#e1ada0` 94.2 → 101.4%; parachute `#635994` 97.2 → 93.5%, `#00a6ed`
97.5 → 100.0%). Below 256 A recovers exactly the dropped authored colour per case the
census predicted, and B/C's Δnodes are the despeckle floor letting shrapnel through.

**Tier-0 flat fixtures.**

| raster | F_rel | A: changed / Σ Δregions / Σ Δnodes | B | C |
|---|---|---|---|---|
| 128 | 3 | 5/22 / 0 / 0 — blend entries admitted (aa-seam +3, gear-teeth +1, letter-joins +1, ring-cross +2, petals +1) | 13/22 / 0 / **+511** (peak-drop +188, bar-caps +116, acute-counter +64, hairlines +53) | 11/22 / 0 / +481 |
| 192 | 7 | 3/22 / 0 / 0 | 8/22 / 0 / +174 | 6/22 / 0 / +174 |
| 256 | 13 | 1/22 (aa-seam) / 0 / 0 | 3/22 / 0 / +20 | 2/22 / 0 / +20 |
| 512 | 50 | 0/22, traced identical | 0/22 | 0/22 |
| 1024 | 200 | 3/22 / 0 / 0 — blend entries **removed** (aa-seam `−#b79d68 #4fa8a2 #85aa93`, gear-teeth `−#a3a3a8`, ring-cross `−#f3ecde`) | 3/22 / 0 / 0 | 0/22 |

**Gallery.**

| raster | F_rel | recipe | changed | Σ Δregions (↑/↓) | engine flips | Σ Δnodes |
|---|---|---|---|---|---|---|
| 256 | 13 | A | 19/152 | −37 (5/3) | **2** | +30 |
| 256 | 13 | B | 48/152 | −37 (5/3) | 2 | **+1,339** |
| 256 | 13 | C | 36/152 | 0 (0/0) | 0 | **+1,466** |
| 512 | 50 | A/B/C | 0/152, by construction | | | |
| 1024 | 200 | A | 14/152 | −23 (0/1) | 0 | −49 |
| 1024 | 200 | B | 28/152 | −23 (0/1) | 0 | −876 |
| 1024 | 200 | C | 23/152 | 0 | 0 | −771 |

Every recipe-A mover @256, so the −37 can be read (P = production; "palette" = entries
added/removed):

| mark | P regions | P worst ink | Δregions | Δworst ink | dist Δ | Δnodes | palette | what |
|---|---|---|---|---|---|---|---|---|
| bing | 59/66 | 3.8% | **−28** | −3.6pp | +1,466pp | −96 | +12/−13 | ENGINE palette→ms, dominant 14→16 (§33.5) |
| ups-wm | 48/63 | 1.0% | **−19** | −1.0pp | +2,871pp | +181 | +28/−10 | ENGINE palette→ms, dominant 14→18 |
| mercedes-benz | 5/5 | 74.4% | −1 | −62.5pp | +104.6pp | −50 | +0/−1 | `#333f47` (70px, ΔE 5.0) lost — the entry disappears |
| microsoft-defender | 30/54 | 0.0% | +6 | 0.0pp | −282.7pp | +13 | +1/−0 | posterized ramp; 6 more bands painted within ΔE 4 |
| proton-mail | 13/17 | 6.8% | +2 | +44.1pp | −71.1pp | +1 | +3/−3 | `#aa8eff` 43px, `#ae91ff` 29px recovered |
| parcel | 13/14 | 0.4% | +1 | +60.6pp | −89.9pp | +18 | +1/−0 | `#964e23` 37px recovered |
| tripadvisor | 4/5 | 0.0% | +1 | +86.0pp | −88.1pp | 0 | +2/−0 | `#ef6a45` 18px recovered (was painted `#fcc40f`, ΔE 59.9) |
| wikipedia | 2/3 | 19.2% | +1 | +31.2pp | −57.9pp | −6 | +1/−0 | `#393939` 26px recovered |
| fly | 2/3 | 22.4% | 0 | −21.9pp | +22.0pp | −62 | +2/−4 | four purple entries → two greys, items 7→3: a repaint |
| canva | 5/5 | 100.9% | 0 | −7.7pp | −76.2pp | +21 | +1/−0 | `+#08bbce` |
| nbc | 8/8 | 95.9% | 0 | +2.0pp | −5.3pp | 0 | +2/−0 | `+#f2bfd2 #9f9f9f` (blends) |
| olympic-rings | 6/6 | 96.7% | 0 | +2.2pp | −2.3pp | 0 | +1/−0 | `+#7fd2a8` |
| google-drive | 7/7 | 96.9% | 0 | +1.1pp | −1.5pp | 0 | +1/−0 | `+#20b65e` |
| google-classroom | 59/59 | 99.8% | 0 | +0.5pp | −1.7pp | +4 | +1/−0 | `+#b9dccb` |
| mercado-pago | 3/3 | 98.7% | 0 | −1.2pp | +1.8pp | −4 | +1/−0 | `+#102498` |
| chrome | 5/5 | 99.2% | 0 | −0.1pp | +1.3pp | 0 | +2/−0 | `+#feefc4 #74bb88` (blends) |
| abacatepay, whatsapp, yelp | — | — | 0 | ≤ 0.6pp | ≤ 1.7pp | ≤ +6 | +1/−0 | one blend entry each |

The 29 marks that move under B but not A (bmw +206 nodes, lua +202, signal +170, lego
+104, fedex-wm +83, hack-the-box-wordmark +52, …) are the despeckle floor alone: not one
of them changes a region or worst ink by more than 5.5pp, and C's 36 movers sum to
Σ Δregions 0 at +1,466 nodes.

Every recipe-A mover @1024 (F_rel 200):

| mark | P items 256/512/1024 | A items @1024 | Δregions | dist Δ | Δnodes | entries removed |
|---|---|---|---|---|---|---|
| netflix | 8/4/7 | 4 | **−23** (34/35 → 11/35) | +1,901pp | −25 | `#9c040e #90030d #97040e #83020c` (+`#d88287`) |
| disney | 3/2/8 | 3 | 0 | +8.4pp | −106 | `#0000fe #5e9aff #cbf5ff #a6e0ff #80c0ff` |
| lg | 9/9/11 | 10 | 0 | +20.7pp | −4 | `#88023d` |
| google-classroom | 5/7/11 | 10 | 0 | +16.9pp | −12 | `#f0ab03` |
| wikipedia | 2/6/13 | 12 | 0 | +4.1pp | +94 | `#606060` |
| instagram | 7/7/11 | 10 | 0 | 0.0pp | +18 | `#b83284` |
| nbc | 8/8/10 | 9 | 0 | −0.4pp | −4 | `#fcc94c` |
| tiktok | 4/5/5 | 4 | 0 | −0.5pp | −4 | `#bfbfbf #7f4053` |
| fly | 7/3/10 | 9 | 0 | −0.6pp | −8 | `#c0c0c0` |
| olympic-rings | 6/6/6 | 6 | 0 | +2.4pp | +4 | `#bfe8d3 #fcd6d7 #9fddbd` |
| chrome, lego, mercado-pago, shell | unchanged | unchanged | 0 | ≤ 0.3pp | ≤ 2 | one or two pale tints each |

**None of the 26 entries A removes at 1024 is an authored fill** (each hex grepped against
its SVG: zero hits), and 8 of the 14 marks carry gradients. Production's item count on
these marks GROWS with the raster while the authored geometry does not — at 1024 a wide
AA band or a shading tone has ≥ 50 full 3×3 blocks, clears the absolute `real[]` floor, and
is emitted as a region (the §0 #3 sliver family, and the §26/§27 tone family, one raster
up). A at 200 prunes them back toward the 512 count. The one scored loss, netflix's −23
"regions", is a gradient-shaded wordmark whose 35 true regions are ramp bands (worst ink
0.1% in production already) — the flat-art metric on gradient art that `scoreRegions`'
own doc comment warns about; not a flat-region loss.

### 33.5 What the counterfactual found that the issue did not state

1. **The flat lane's ENGINE is chosen per raster today** (§0 #20). `dominantColors` counts
   entries with share ≥ `minShare` OR `real[i]`, `real[i]` grows with the raster, and
   `FLAT_PALETTE_MAX_COLORS` is 14: with NO override, six gallery marks trace on the
   palette path at one raster and on Mumford–Shah at another (auth-js, bing, kotlin,
   proton-vpn, ups-wm: palette @256 → MS @512, dominant 14→22 / 14→16 / 12→15 / 14→23 /
   14→19; swc the reverse, 16→12). So recipe A's two large "regressions" @256 — bing −28,
   ups-wm −19 — are the engine gate at 256 agreeing with what production already does at
   512 (bing 72/140 regions on MS there, ups-wm 85/118): a lower `real[]` floor moves the
   engine boundary, in the direction of consistency for those two, and any decision about
   the floors is also a decision about the gate.
2. **Below 256 the internal floors ARE the killer for the smallest authored colours, and the
   raster-relative floor recovers them.** flute `#d27653` @192 and `#974827` @128 (one
   region each, both dropped by share once `real[]` fails); gallery @256: parcel 37px,
   tripadvisor 18px, wikipedia 26px, proton-mail 43 + 29px. §12.2's finding stands —
   at 256 on the drivers the floors were not the killer — and it was a statement about
   256: one octave lower they are.
3. **The price below 512 is blend clusters admitted as "real"**: 13 of the 19 A-movers
   @256 gain one or two palette entries that are not authored colours; nearly none
   becomes an item, ink moves ≤ 2pp. One real loss (mercedes-benz `#333f47`, 70px) and
   one repaint (fly) are in the table above and are not attributed here. **Above 512 the
   absolute floor is TOO LOW for its own purpose**: it admits AA bands and shading tones
   as real (the item counts in the 1024 table), and the raster-relative floor removes
   them — the same ART law, read from the other side.
4. **Scaling `despeckleComponents` / `restoreErasedComponents` (B, C) buys nothing and
   costs shrapnel at every raster on every lane**: 0 region gains anywhere; +1,339 /
   +1,466 nodes on the gallery @256, +511 / +481 on tier 0 @128 (peak-drop's seam
   control +188, bar-caps +116 — §20.3's false-positive side, and §12.5's 8-connectivity
   lesson in another form); at 1024 a 200px² despeckle floor removes 771–876 nodes with
   no region or worst-ink change. Shrapnel is a per-pixel phenomenon, constant in native
   px — the §30/§31 law for a per-pixel estimator, here for a per-pixel broom.
5. **The gated lanes cannot arbitrate this family.** The @256 and @512 region lanes read
   0 Δregions under every recipe (§33.3's last bullet says why: the gate's own region
   floor is raster-relative and drops the same colours the absolute floors drop). The
   numbers that see the family are the per-colour census and the gallery.

### 33.6 What the numbers say per consumer — and what is the owner's

- **`despeckleComponents` + `restoreErasedComponents`: SENSOR by measurement.** The
  px² contract the dial promises is also the right unit for the broom (finding 4). The
  audit's "ART by measurement" for this row rested on dial strength in ARTWORK units
  falling as 1/res², which is true and turned out not to matter: the things the broom
  sweeps do not scale with the artwork either.
- **`real[]` / anchor / `modal[]`: ART by measurement, both ways** (findings 2 and 3),
  with `dominantColors` — the engine gate — riding on `real[]` (finding 1).
- So the issue's "px² vs strength" is not one decision about one dial: the family splits
  into a per-pixel half and a per-feature half at exactly the boundary the shadow's five
  overrides draw. What is the owner's to decide, and is NOT decided here: whether the
  internal floors get a raster-relative unit (and what the user-visible dial then means
  for them), what happens to the engine gate that already flips per raster without any
  change, and whether the two side effects named in finding 3 are acceptable or need
  their own evidence rule (a tolerant flat-interior test — §20.4's residue — is the
  obvious candidate on both sides). `floorDiag` reproduces every number above from the
  production source on each run; the run outputs of 2026-09-06 (`--json`) were kept only
  in the session scratchpad.


---

## 34. The border band: a lens with two artifacts, and a pass that was never inert there (issue #9, 2026-09-07)

**One line.** The zone is now gated — `scoreBorderBand` + the `border-cross` fixture close
#9's deliverable 1 — and along the way the issue's own witness ranking and its stated cause
both fell: two artifacts in the instrument were carrying most of the worst case's number, and
the §15 sub-pixel pass turns out to be ACTIVE at the border and to make it worse, not absent
from it as the issue assumed.

### 34.1 The instrument was wrong twice, in the same direction

`borderDiag` (built for the 2026-08-23 premise re-check) nominated `wedge-counter` at
**4.70×** its own interior as "the case a fix should be developed against". It is not.

| | `wedge-counter` band chamfer | ratio |
|---|---|---|
| as published, 2026-08-23 | 0.72 px | **4.70×** |
| after the spatial-index fix | 0.39 px | 2.53× |
| after the off-canvas hold-out as well | **0.19 px** | **1.23×** |

**Artifact 1 — the index dropped the far canvas edge.** The lens carried its own copy of the
uniform segment grid, and its copy clamped only the HIGH end of each segment's cell range:
at w=512 and cell 8, a segment lying on x=512 gets `x0 = floor(512/8) = 64` and
`x1 = min(cols-1, 64) = 63`, so `x0 > x1` and the insert loop never runs. The segment it
silently dropped is the traced background frame's own run along x=w and y=h — precisely the
boundary a border query is nearest to. Band samples near the far edges therefore measured the
distance to the NEXT boundary. Interior queries never notice, which is why it survived: the
lane it corrupts is the only lane it touches. `geomScore`'s own grid clamps both ends and was
never affected; the fix is to delete the copy, and `nearestTo` now exports the real one.

**Artifact 2 — authored art outside the canvas was scored as missed.** Art is not always
contained by its own viewBox: `wedge-counter`'s tip runs to x=257.09 of a 256 box, and
`toRasterSpace` does not clip. Those samples arrive with a NEGATIVE distance to the near edge,
which the first draft's `d <= BAND` admitted. The tracer cannot draw outside the raster, so
every one of them is "missed" by construction at a distance that grows with the bleed. This is
the exact mirror of the background-frame artifact the border exclusion exists for — reached
from the authored side instead of the traced one, and it is the THIRD time this lens has been
caught re-admitting framing (the corner half fell the same way in §0.1). Both hold-outs are
now in the shared scorer, and `borderDiag --keepoff` keeps the counterfactual reproducible.

The gallery ranking, by contrast, barely moved (`langchain` 2.38 → 2.37×, `boeing-wm` 2.12×,
`visa` 1.82×): both artifacts need art that touches the exact far edge or bleeds past the
viewBox, and the effect is diluted across a mark with hundreds of band samples. So the
**named witness stands mid-pack and the nominated fixture witness was mostly instrument** —
`logo-mastercard` 1.40×, and `wedge-counter` 1.23×, against a fixture median of 0.78×.

### 34.2 The issue's stated cause is refuted: the pass is not absent at the border

#9 reads the symptom as a contrast effect — "sub-pixel displacement explicitly skips border
chains, so border zones stay on the integer lattice while everything adjacent went sub-pixel."
The one-flag counterfactual says otherwise. Scored on the MISSED lane, whose queries are the
authored samples and therefore a population fixed by the art (the traced side's queries move
with the trace, so a shift there can be a change of sample SET rather than of accuracy):

| case | band missed, §15 ON | §15 OFF (lattice) | interior ON | interior OFF |
|---|---|---|---|---|
| `letter-joins` | 0.21 | **0.08** | 0.09 | 0.09 |
| `fly` (gallery) | 0.46 | **0.32** | 0.21 | 0.25 |
| `boeing-wm` (gallery) | 0.90 | **0.79** | 0.25 | 0.27 |
| `langchain` (gallery) | 0.37 | 0.36 | 0.17 | 0.20 |
| `aa-seam` | 0.26 | 0.26 | 0.14 | 0.12 |
| `wedge-counter` | 0.22 | 0.23 | 0.15 | 0.20 |
| `logo-mastercard` (gallery) | 0.32 | 0.33 | 0.23 | 0.27 |
| `seam-corner` | **0.13** | 0.17 | 0.22 | 0.27 |
| `visa` (gallery) | **0.08** | 0.13 | 0.18 | 0.21 |
| **mean over the nine** | **0.328** | **0.297** | **0.182** | **0.209** |

Read the last row. Across the same nine cases the pass improves the INTERIOR by 13%
(0.209 → 0.182) and degrades the BORDER by 10% (0.297 → 0.328) — and the split is not
symmetric case by case either: where it loses it loses big (`letter-joins` +163%, `fly` +44%,
`boeing-wm` +14%) and where it wins at the border it wins by 0.01–0.05px. The pass is not
skipping the border and leaving a visible contrast behind; it is displacing points there and
displacing them worse than the lattice it replaced. The chain-level rule the issue quotes is
real but narrow: it holds out EXT-sided chains, and the boundary that actually meets the frame
is an INTERIOR chain whose last points happen to lie in the band.

### 34.3 The mechanism: `bilin` clamps instead of reporting missing data

Every sample the §15 estimator takes lies on the chain normal — the two pure-colour anchors at
±FAR (1.75px), the flatness probes at ±(FAR+1), the blend samples at ±NEAR. `labelAt` returns
EXT outside the raster and the far-anchor guard refuses on it; `bilin` **clamps** and says
nothing. Near the canvas edge that silently changes what two of the three guards mean, in
opposite directions. Census over the tier-0 fixtures, every interior chain point binned by its
distance to the edge, with the guard OFF (the state the issue describes):

| outcome | ≤1px | 1–2px | 2–3px | 3–6px | interior |
|---|---|---|---|---|---|
| `moved` | 4% | 9% | 9% | 11% | **31%** |
| `label-left` + `label-right` | **21%** | 1% | 0% | 0% | 1% |
| `contrast` | 13% | **30%** | **31%** | **31%** | 8% |
| `flat-left` + `flat-right` | 2% | 3% | 3% | 2% | **8%** |
| — total points — | 271 | 292 | 291 | 869 | 168,328 |

Two readings, and the second is the load-bearing one. `contrast` refusals TRIPLE near the edge
because two anchors that have clamped toward the same border pixels read the same colour, so a
real edge is declined. And anchor flatness — the guard that exists to catch an anchor which
carries its region's LABEL but never its pure colour — fires at a THIRD of its interior rate,
because it compares a clamped anchor against a clamped probe and reads ~0. The one guard that
should be strictest where the window is worst is the one the clamp disarms.

### 34.4 The fix, and what it is worth

`subpixelWindowGuard` (planarFit, default true): a chain point whose ±(FAR+1) window is not
fully inside the raster has no profile to read, so it stays on the lattice — the same answer,
for the same reason, that an EXT-sided chain already gets. The samples are colinear, so one
convex test on each end covers the whole window.

| case | band HEAD → guard | missed HEAD → guard | ratio HEAD → guard |
|---|---|---|---|
| `visa` (gallery) | 0.32 → **0.22** | 0.08 → 0.10 | 1.77× → **1.33×** |
| `fly` (gallery) | 0.36 → **0.32** | 0.46 → **0.33** | 1.76× → **1.59×** |
| `border-cross` (fixture) | 0.27 → **0.25** | 0.29 → **0.27** | 1.99× → **1.84×** |
| `logo-mastercard` (gallery) | 0.34 → 0.34 | 0.32 → 0.32 | 1.45× → 1.40× |
| `langchain` (gallery) | 0.41 → 0.41 | 0.37 → 0.36 | 2.38× → 2.37× |
| `boeing-wm` (gallery) | 0.53 → 0.54 | 0.90 → 0.90 | 2.12× → 2.13× |
| `letter-joins` / `aa-seam` / `seam-corner` / `wedge-counter` | unchanged to 2dp | unchanged | unchanged |
| **mean over the ten** | **0.302 → 0.287** | **0.324 → 0.310** | |

`visa` is the one to read carefully, because its headline gain is on the SPURIOUS side (0.35 →
0.24) while its authored-side lane moves the wrong way by 0.02 and its band sample count falls
87 → 65 — the traced boundary in its band changed shape, so the two lanes are answering
slightly different questions there. `fly` and `border-cross` gain on both lanes, which is the
cleaner evidence.

It is a partial fix and the table says so: two gallery marks gain, two are a wash, and
`letter-joins` (2.37×, missed 0.21 against a lattice 0.08) is untouched — its band points are
not being displaced badly, so something downstream of the estimator is moving them. §30's
finding on the coarse lanes is the obvious next reading: what the border loses may be in the
FIT, where a curve fitted to a displaced interior extrapolates into a lattice-pinned terminal.

**That reading was followed up the same day and mostly does not survive — see §35.** It is
right about `letter-joins` (identical band chain, lattice fit 0.08 against displaced 0.21) and
wrong about the corpus: over 35 gallery marks the displaced fit is better at the border on 18
and worse on 7. §30's ε lever is refuted for this lane too. The gate below is the durable half
of this section.

### 34.5 The gate, and why 2.0

`geomScore.scoreBorderBand` scores only the TRANSVERSAL part of the band (boundary descending
INTO the edge, which has authored truth), holding out the frame's own parallel run, the four
canvas corners and off-canvas art. `evaluateTruthGates` reads it as
`band ≤ 2.0 · max(interior, 0.15)` — the §15 scale gate's exact shape, and for its reason: the
raw band figure is not comparable between cases, and a bare ratio explodes when the denominator
is near-perfect. Flat art only; @512 only, for §23's and §24's reason.

The border genuinely carries less evidence than the interior — the AA profile is truncated by
the crop — so some elevation is correct and a bar of 1.0 would be wrong. 2.0 is where the
measurement puts the line, and it is not slack: every flat gated fixture passes, three of them
at 83–90% of their limit (`letter-joins` 0.20/0.30, `aa-seam` 0.25/0.30, `border-cross`
0.25/0.30 — 0.27 before the fix), while the two worst marks of the 152-logo gallery FAIL it
(`langchain` 0.41 vs 0.34, `boeing-wm` 0.54 vs 0.50). A bar no real art can fail is not a bar.

`border-cross` (tier 0, gated) is the case authored for the lane, on the same "author one
first" the #15 premise re-check demanded. Its top fan and middle fan are the SAME four stems at
the same four angles — 90/70/55/40° off the edge — one flush on y=0 and one in open canvas, so
the ratio compares the tracer against itself on identical geometry instead of against different
art. Nothing in it bleeds past the viewBox, which is artifact 2 authored out of existence.
The right-edge bump is a half-ELLIPSE and was a half-circle first: `authoredCircles` fits a
circle to each closed authored subpath, and a semicircle closed by its own diameter passes that
fit (the straight run contributes only its two endpoints, which lie on the circle), so the case
arrived red on the §0 #17 centre term — a real open defect, but not this one's, and a fixture
that arrives red on a gate it was not authored for tells you nothing about either.

### 34.6 What this does not close

The gating hole is closed; the defect is not. Open, and now measurable:
- `letter-joins` and `boeing-wm` — the border residue the window guard does not reach (34.4).
- The corner half of #9's symptom stays refuted (§0.1): 0 in-band invented corners on the
  fixtures at excess ≥ 40°, `mastercard` 0, the gallery 9.
- The band lane is @512 and flat-art only. The @256 calibration and the gradient lane are each
  their own question, exactly as §23.3 says for the kink lens.


---

## 35. The border residue does not reproduce on the corpus — five hypotheses, all refuted (issue #9, Phase 0, 2026-09-07)

**One line.** §34.4 left a residue and named the next reading: `letter-joins` reads 0.21
band-missed against a 0.08 lattice while its own band points are no longer displaced, so the
loss must be downstream, in the FIT — §30's finding at the coarse end. That reading is right
about `letter-joins` and **wrong about the corpus**: over 35 gallery marks the displaced fit is
BETTER at the border on 18 and worse on 7, and the two means are a dead heat. Nothing changed
in production; what this bought is four dead ends someone else does not have to walk.

### 35.1 The decomposition, and what it says on the fixtures

`borderDiag --stages` scores the same band lane at two stages — the polyline the tracer walked
and the curves the fitters produced from it — on both inputs, so the fit's contribution is a
difference rather than an inference. Band chamfer / missed, @512:

| case | latt chain | latt fit | +fit | disp chain | disp fit | +fit |
|---|---|---|---|---|---|---|
| `letter-joins` | 0.24/0.22 | 0.13/**0.08** | **−0.14** | 0.23/0.22 | 0.20/**0.21** | **−0.02** |
| `band-cross` | 0.19/0.18 | 0.00/0.00 | −0.18 | 0.06/0.06 | 0.00/0.00 | −0.05 |
| `border-cross` | 0.16/0.16 | 0.21/0.23 | +0.07 | 0.14/0.15 | 0.25/0.27 | +0.13 |
| `seam-corner` | 0.13/0.16 | 0.19/0.17 | +0.01 | 0.12/0.15 | 0.15/0.13 | −0.02 |
| `hairlines` | 0.19/0.17 | 0.32/0.31 | +0.13 | 0.19/0.17 | 0.32/0.31 | +0.13 |

`letter-joins` is unambiguous: the band CHAIN is 0.22 on both inputs — the §34 window guard
refuses displacement there, so those points are the same points — and the lattice fit takes
them to 0.08 while the displaced fit stalls at 0.21. Identical evidence in the band, a 2.6×
difference in what comes out of the fit.

### 35.2 Four mechanisms, four refutations

Each was the obvious reading of the one before it, and each died on measurement.

**(a) The pinned terminal.** An open chain's endpoints are never displaced (`planarAssemble`
restores `pts[0]` and `pts[n-1]` to lattice), so a displaced chain arrives at a border junction
as true points followed by lattice ones — a step the fit would smooth through. **Refuted by the
approach profile**: the band's missed error binned by distance to the edge has the displaced
penalty GROWING away from the frame (+0.07 in the 2–2.5px bin, +0.17 in 2.5–3px), the wrong
direction for a terminal effect. It also showed `letter-joins` has **no authored samples inside
2px at all** — see 35.3.

**(b) The knot budget.** Displaced evidence is smooth, so the fitter meets its tolerance with
fewer knots and the segment that must absorb the pinned terminal bows. **Refuted flat**: band
node counts are IDENTICAL between the two fits on every fixture — 8→8, 38→38, 316→316. Not one
case gains or loses a node in the band.

**(c) The segment span.** Same knot count, different knot POSITION: the knot adjacent to the
band sits further out. True on the driver — `letter-joins` 13.4 → **19.3** (+44%) — and it took
three attempts to measure, because the traced background frame contributes four chords the
length of the canvas and drowns any mean or median. The fix is the lens's own transversal cut,
applied to node statistics and not just to distances: **the frame contaminates a node lane
exactly as it contaminates a distance lane**. **Refuted on the corpus**: the transversal band
span grows on 2 of 33 gallery marks and SHRINKS on 10.

**(d) Bias vs noise.** A curve fit averages a zero-mean error away and reproduces a systematic
one faithfully, which would explain a fit that cleans one chain and not the other. So
`signedNearestTo` scores the band chain points signed. **Refuted**: both chains are unbiased
there — `letter-joins` reads mean −0.06 against mean|·| 0.28 on the lattice and −0.01 against
0.26 displaced. Whatever separates them, it is not bias.

**(e) §30's prescription — the fit's ε.** "Next lever = fit ε on displaced input" (§30, for the
coarse lanes). Tightening ε on `letter-joins` from the default 1.0 down to 0.35 moves the
INTERIOR 0.09 → **0.04** and leaves the band at 0.21 → 0.21 → 0.21 → **0.19**. The band is
insensitive to ε across a 3× range while the interior responds strongly, and the ratio gets
worse (2.37× → 4.14×) because only the denominator improves. **The written next lever is dead
for this lane.**

### 35.3 What `letter-joins` actually is

Its border art is the large-arc lens at `translate(52,130)`: a circle of r=30 centred at
x=30, so its extremum is **tangent** to the left canvas edge at (0,130). Tangency is why the
case has no band samples inside 2px — the authored tangent is parallel to the frame at the
contact and only reaches the lane's 15° transversal cut at x = 60(1−cos15°) ≈ 2.04px @512.

Both fits render that tangency the same way: a **20px straight run on x=0**, from y=250 to
y=270, where the authored arc stands off the edge by up to 0.84px. That is a real
approximation and it is shared, pre-existing and nothing to do with §15 — the label boundary
genuinely runs straight there, because the arc crosses the pixel-centre column over only ~15px
of y. It is the visible "flat where it should be curved" that #9's title describes, and no
distance gate will ever call it: 0.84px at the extremum, inside every tolerance in the repo.

### 35.4 The corpus says the residue is one case, not a family

`--stages` over the gallery, 35 marks with a scorable missed band lane:

| | count |
|---|---|
| displaced fit BETTER at the border than the lattice fit | **18** |
| displaced fit worse | **7** |
| wash (±0.005) | 10 |

mean band-missed **0.333** lattice fit against **0.331** displaced. A dead heat. §34.4's
residue — "the §15 pass leaves something at the border that the window guard does not reach" —
is a property of `letter-joins` and not of the tracer. This is §31's lesson landing a second
time in the same week: *the corpus census caught what the fixture slice could not*, and here it
caught it pointing the other way.

**One measurement that looked like a corpus finding, and is not.** The chain→fit delta over the
gallery reads +0.058 (lattice) and +0.078 (displaced) in the band — "the fit adds error at the
border" — and it is tempting. The INTERIOR control, measured in the same run on the same art,
reads **+0.101 and +0.159**, and the fit makes it worse on **33 of 33** marks against 24 of 33
in the band. So the fit adds error everywhere on gallery art and slightly LESS at the frame;
the band half of it is not a border finding. (The comparison is confounded anyway on complex
art: the chain network carries boundaries the tracer later merges or despeckles away, and those
score as spurious. It is clean on the fixtures, which is where 35.1's numbers come from.)

### 35.5 Where this leaves #9

The gate stands (§34.5) and is the durable half. The defect list should read the residue down,
not up:
- `letter-joins` is a single case whose border art is tangent to the frame, and whose visible
  defect is a flattened tangency both engines share — not a §15 residue.
- `boeing-wm` (2.13×, band-missed 0.90 on 29 samples) is the one gallery mark still worth a
  look, and it is small-sample: nothing in this pass explains it and nothing here should be
  spent on it without a second witness.
- The instrument is now able to ask the question properly — `--stages` (chain vs fit, both
  inputs, with the interior as control), `--profile` (error by distance to the edge), and the
  bias/noise split — so a future reading starts from measurement rather than from this issue's
  prose.

## 36. A small mono raster is enlarged by what its ink needs, and the mono cut becomes a coverage cut (2026-09-21)

**One line.** A 499px PNG of a hymn (five staves, lyrics, one black ink on transparency)
traced to a blob at 1×: every staff line melted into the note heads. The studio had no
enlargement for a raster of that size (the sheet's rule targets 512px, so 499 gets 1×), and
the mask it cut was 68% fatter than the picture. Two mechanisms, two fixes, one census.

### 36.1 The case

Stroke census on the page (vertical ink-run lengths, share by count): 87% of runs are 1px at
499px; the same page rasterized from its SVG at 2048 reads 77% at 4px and traces perfectly.
Bilinear enlargement before the trace, old mask, rendered back at native:

| factor | staff | nodes | time (Node) |
|---|---|---|---|
| 1× | melted into the heads | 2273 | 5.1 s |
| 2× | still broken | 2874 | 7.2 s |
| 3× | clean | 4092 | 11.4 s |
| 4× | clean | 4373 | 12.8 s |

The first stroke probe then read the page's thin ink as **2px**, not 1, and picked 2× — the
factor that had already failed. The probe was right about the mask: the PNG is black RGB on
transparency with its anti-aliasing in ALPHA, and `thresholdToMask` counted any pixel with
alpha ≥ 16 as ink. Measured: 36,694 ink px in the mask against 21,885 at coverage ≥ 0.5;
thickness histogram 1822 / 24355 / 3999 (1 / 2 / 3px) against 13673 / 4368 / 565. The
lyrics came out bold for the same reason. `cutLuma` composites the pixel over the paper the
cut assumes (white, or black when inverted) — a half-covered black pixel reads 128, the
mask's edge is the iso-0.5 contour, opaque pixels are untouched — and every readout that
mirrors the mask goes through it. With the cut fixed the probe reads 1px and picks 3×:

| page @499 | mask | ΔE (over white) | SSIM | nodes | time |
|---|---|---|---|---|---|
| 1× | alpha ≥ 16 | 8.57 | 0.769 | 2273 | 4.4 s |
| 2× (probe read 2px) | alpha ≥ 16 | 12.21 | 0.724 | 2874 | 6.1 s |
| 1× | coverage | 6.36 | 0.696 | 2024 | 4.7 s |
| **3× (probe reads 1px)** | coverage | **2.62** | **0.931** | 3569 | 15.3 s |

The studio's own ΔE readout agrees (2.62 at ×3). Time is the cost: a full page is 15 s in Node
and about as long in the worker.

### 36.2 The policy

`monoTraceScale` (`src/lib/traceInput/traceCaps.ts`), read by the studio, `planTileBase` and so the MCP
server: the larger of the sheet's SIZE rule (toward 512px, ≤3×, §32's numbers) and a STROKE
rule (`inkThickness`, `src/lib/traceInput/strokeWidth.ts`: the min of the vertical and horizontal ink run
through each ink pixel, the 10% quantile by pixel, enlarged toward 3px, ≤4×), capped by the
flat raster cap, mono only, bilinear. `upscale: 'auto'` is the default; `'off'` and `'ai'`
keep their meaning. Gate: `test/stroke-width.test.ts`.

### 36.3 The census — `strokeScaleDiag`, both traces rendered back at native before scoring

Gallery, 152 marks @256 and @512 (305 rows; 180 colour, 125 mono):

| decision | rows | by |
|---|---|---|
| ×1 | 62 | — |
| ×2 | 62 | size, all @256 |
| ×3 | 1 | stroke — the page |

Enlarged rows 63: ΔE **better 60 / worse 0 / wash 3**; mean ΔE 8.89 → 7.93, median 1.89 →
**0.98**; SSIM mean 0.864 → 0.912, median 0.925 → 0.976; nodes ×1.38; time ×1.99. The
stroke rule fired on none of the 152 marks at either raster — logos are thick ink; the rule is
for line art (scores, diagrams, scans), which is where the size rule is blind. Aside, not this
pass: `american-express` @256 reads ΔE 67 at 1× and at 2× alike — a mono decision on a mark
that is not one ink, unchanged by anything here and worth its own look.

Icon sheets, the four examples split by the production detector @2048 and @1024 (99 mono
tiles): decisions identical to the sheet's own rule (@2048 30 ×1 / 18 ×2; @1024 12 ×2 /
39 ×3, all by size), the stroke rule never fires, and the coverage cut is inert on opaque
tiles — a control lane. Re-measuring the existing rule on the way: 52 better / 3 worse / 14
wash; the one real regression is `productivity#10` @1024, a 125px tile at ×3, ΔE 6.93 →
10.10 with SSIM up 0.024 — pre-existing, not introduced.

### 36.4 Where the coverage cut shows

Opaque art is byte-identical (the whole gallery lane, the truth gates, the sheet tiles). The
A/B **mono** lane traces the fixtures on alpha, so it moves there; the frozen pair
`before-mono-upscale` ⇄ `after-mono-upscale` in `/labs/ab` holds the diff, and the changed
cases are listed in §36.5.

### 36.5 The A/B pair, byte-compared

43 cases × 3 lanes: **flat 0 changed, gradient 0 changed, mono 7 changed** — `bloom`,
`outline`, `summit`, `aurora`, `aa-seam`, `flute-flat`, `annulus`, the fixtures whose
anti-aliasing the mono lane sees in alpha. Every gallery case is byte-identical (rasterized on
white). The enlargement rule cannot show in the lanes at all: they trace at the cap.

## 37. One tracer: mono goes through planar, and the crisp and potrace engines are gone (2026-09-22)

**One line.** `summit`'s 61° peak traced as a 4px chamfer in the mono lane and as a 0.5px apex
in the flat lane, on the same raster. The reason was not the mask and not the blur: mono was a
different fitter. `mode: 'mono'` returned before segmentation into the crisp mask tracer
(`subpixel.ts` → `curveFit`), whose anchors can only sit on contour samples, whatever the
Engine control said; the colour lanes pinned planar. Every corner, apex, junction, ring and
sub-pixel rule since §10 lives in `planarFit`, and once §36's ink probe made Mono the default
for one-ink art (125 of 305 gallery rows, 99 of 130 sheet tiles), most icons never reached it.

### 37.1 The three engines, measured against each other

| | Potrace (2003, WASM) | Crisp (per-region marching squares + curveFit) | Planar |
|---|---|---|---|
| reads the anti-aliasing | no — thresholds | no — blurs the BINARY mask 0.35–0.9px | yes — §15 iso-0.5 placement |
| shared boundaries | each region alone, stacked | same | one curve per neighbour pair |
| corners | alphamax threshold | evidence-based, anchors on the contour only | arm intersections, apex evidence, threading |
| runtime | browser + main thread only; fails to load under Node | worker / Node | worker / Node |

Eight fixtures, flat colour @2048, scored @1024 with `fidelity()`:

| case | planar nodes / ΔE | crisp nodes / ΔE |
|---|---|---|
| summit | 9 / 0.01 | 12 / 0.07 |
| bloom | 36 / 0.04 | 50 / **3.99** (stacked crossings, seams) |
| aurora | 134 / 2.15 | 206 / 2.10 |
| orbit | 50 / 0.05 | 28 / 0.07 |
| hairlines | 114 / 0.15 | 62 / 0.30 |
| all eight | **425 nodes, mean ΔE 0.31, 11.3 s** | 443 nodes, mean ΔE 0.85, 22.2 s |

"Crisp = fewest nodes", the control's own hint, was not true in aggregate. Potrace could not
be put in the table: `esm-potrace-wasm` uses `__dirname` in an ESM file and does not load under
Node, so the MCP server and `npx logolab` never ran it. Nothing measured either engine — the
truth gates, the A/B lanes and the golden corpus all run planar.

### 37.2 Mono as a segmentation (`src/lib/trace/mono.ts`)

The cut becomes a two-label map, ink and paper, handed to `tracePlanar` exactly as a colour
segmentation is. Three decisions live in the module: the cut is §36's `cutLuma`; despeckle is
the old mono contract, a loop-area floor (`turdsize`, 4px² at the default) applied to
4-connected components of both labels, deliberately gentler than the colour path's region
floor (a dot on an "i" at 499px is 4px²); and the source the planar passes read (§15
sub-pixel, §18 apex evidence) is COMPOSITED over the paper the cut assumes, because on
black-on-transparent art the raw RGB of a transparent pixel is black like the ink and the
two-colour model degenerates to the lattice. One label cannot be carved, which is the property
that made mono win over the colour path on shaded single-ink art (§33 / #46). The contract
holds — one path, `#000000`, repainted by the caller — and it now carries the shared-edge
`topology`.

### 37.3 What moved

| | before (crisp) | after (planar) |
|---|---|---|
| `summit` mono, nodes within 60px of the peak | (848.0, 704.6) d 0.6 and (844.6, 708.0) d 5.2 — a chamfer | (847.8, 703.5) d 0.5 |
| A/B mono lane, 43 cases | — | **43 changed**; flat 0, gradient 0 |
| mono lane path commands, sum over 43 | 11 684 | 11 349 (−3%) |
| mono lane time, sum over 43 | 142.7 s | **42.0 s** |
| `checker` mono @2048 | 28.3 s | 2.6 s |
| `logo-ibm` / `peak-drop` mono | 234 / 210 | 161 / 118 |
| the sheet-music page @499 ×3 | ΔE 2.62, SSIM 0.931, 3569 n, 15.3 s | ΔE **2.27**, SSIM **0.944**, 3762 n, **1.7 s** |

Census (`strokeScaleDiag`, both traces rendered back at native): the same 124 gallery mono
rows as §36.3, traced at native through crisp and then through planar — mean ΔE **8.41 →
7.53**, better on **118 / worse on 1** (`american-express` @256, the mark that is not one ink,
67.59 → 67.60), nodes 7 407 → 7 586 (+2.4%), time 11.1 s → 10.6 s. §36's enlargement rule
re-measured on the planar mono: 224 mono rows (gallery + sheet tiles + the page), 132 enlarged,
ΔE better **111 / worse 1 / wash 20**, SSIM 0.858 → 0.875 — the rule holds with the new fitter.

Pair `before-mono-planar` ⇄ `after-mono-planar` in `/labs/ab`. Gates: `test/mono-labels.test.ts`,
`test/harness.test.ts` (now planar), the truth gates unchanged.

### 37.4 Removed with the engines

`potrace.ts`, `subpixel.ts`, `layers.ts` (the V6 translucent decomposition ran only on the
stacked path — a stacked output is a paint-order question the planar graph can answer later as
a post-pass), the stacked assembly in `index.ts`, the Engine control and its docs entry, the
Engine scoreboard lab and the crisp/potrace panels of the pipeline lab, the crisp devtest
studies, the `esm-potrace-wasm` dependency, and the main-thread special case in
`canTraceOffThread`. `VectorizeOptions.engine` stays as the single literal `'planar'`.

## 38. The mono cut follows the thin ink (2026-09-22)

**One line.** At 949% the page traced through §37's planar mono still had beads on its staff
lines where the barlines cross them, and no barlines. The midpoint cut is the 50% coverage
contour — the geometrically right edge for any stroke a pixel wide or more — and a 0.6px
barline never reaches 50%, except where it crosses a staff line and the coverages add. The
user's diagnosis was the right one: it depends on the threshold. This section measures what
the threshold should be, and whether the raster can say so itself.

### 38.1 Phase 0 — the SSIM-optimal cut, judged against the vector

`bench/hairlineCutDiag.ts`: two synthetic pages (staff lines at 0.45 / 0.6 / 0.9 units,
a diagram of 0.5–1.2-unit strokes, both with filled shapes and text), the hymn page and the
`hairlines` fixture, rasterized on transparency at 400 / 499 / 600 / 800 px (a user's PNG),
enlarged by the production Auto factor, traced at every cut from 128 to 200, each trace
rendered at the enlarged size and scored with `fidelity()` against the SVG ITSELF rendered
there on white. The truth is the vector, not the blurry PNG — the earlier montage judged
against the PNG put the hymn's optimum at 160; against the page it is 144, and the gain is a
third of what the PNG suggested. Beside each row the RIDGE statistic at the native raster:
pixels darker than both neighbours across some direction by 10 luma (a thick stroke's interior
is flat and its edge a monotonic ramp, so only sub-pixel strokes are ridges), and of those the
ones at or above the cut — the ink the cut loses — as a share of the ink.

| case | raster | lost share | lost-luma p50 | best cut | SSIM at best / at 128 |
|---|---|---|---|---|---|
| synth-staff | 400 / 499 / 600 / 800 | 63 / 57 / 24 / 3.4% | 166 / 161 / 171 / 191 | 168 / 168 / 168 / 152 | .918/.876 · .938/.910 · .952/.940 · .965/.947 |
| synth-diagram | 400 / 499 / 600 / 800 | 28 / 19 / 8.9 / 3.5% | 166 / 158 / 159 / 151 | 168 / 168 / 160 / 152 | .969/.948 · .974/.965 · .987/.981 · .992/.990 |
| hymn | 400 / 499 / 600 / 800 | 31 / 7.0 / 5.6 / 2.5% | 145 / 191 / 191 / 191 | 160 / 144 / 152 / 128 | .877/.799 · .924/.918 · .938/.932 · .923/.923 |
| hairlines | 400 / 499 / 600 | 0.6 / 5.3 / 0.2% | — | 144 / 136 / 144 | .969/.952 · — · — |

Two readings fell before any code moved. A quantile of the lost ridges' darkness — the first
draft — is the wrong estimator: on the hymn the faint text hairlines outnumber the darker
barlines and drag every quantile to 191, which the montage had already shown as bold; the
optimum does not follow p50 (145 → 160 but 191 → 144). And the optimum is not a constant
either: it tracks the SHARE, ~168 when a quarter or more of the ink is sub-pixel, ~152 at
3–6%, the midpoint at 2.5%.

### 38.2 The rule, scored against the curves

Candidate rules evaluated on the 15 rows' SSIM curves (nearest sampled cut), mean loss
against the per-row optimum:

| rule | mean SSIM | mean loss vs oracle | worst row |
|---|---|---|---|
| midpoint (before) | 0.9347 | 0.0167 | hymn@400 −0.078 |
| fixed 160 when share ≥ 3% | 0.9461 | 0.0053 | synth-staff@400 −0.018 |
| step: 3% → 152, 15% → 168 | 0.9488 | 0.0026 | hairlines@400 −0.016 |
| linear +40·min(1, share/0.2) | 0.9469 | 0.0045 | hairlines@400 −0.016 |
| **sqrt: +40·√min(1, share/0.3)**, gate 2% | **0.9495** | **0.0032** | hairlines@400 −0.016 |
| oracle | 0.9514 | 0 | — |

`hairlineRaise` (strokeWidth.ts): nothing under a 2% share, then 40 luma × √(share/0.3),
capped, scaled by the ink-to-paper span; `hairlineCut` reads the share and `decideInkMode`
applies it after the midpoint / gap placement, in the mono decision the studio, the sheet and
the MCP server share. The gate comes from the control: across 152 gallery marks @256 and
@512 the highest share is 1.24% (`boeing-wm`) and 1.07% (`chanel`), and a sweep of those two
against their own vectors reads a raise as a wash or a hair worse (boeing 0.811 → 0.808 at
132), so nothing in the gallery moves. The `InkModePlan` carries the read (`hairlines`) and
the Mode line says "cut at 147 (raised from 128 to keep hairlines)".

What the rule picks on the calibration rows, and what that scores (the raise is applied on
top of the probe's placement, so a page with grey ink starts higher): synth-staff 168 / 168 /
164 (SSIM .900 / .929 / .951), synth-diagram 167 / 160 / 150 (.968 / .972 / .985), hymn
168 / 147 / 145 (.87 / .919 / .930). The real page at 499 is the weakest row: 0.919 against
0.918 at the midpoint, a wash by the number, with the barlines drawn where before they were
beads. At 400 it is worth 0.08 of SSIM.

**Where it shows, and where it does not.** A/B pair `before-hairline-cut` ⇄
`after-hairline-cut`: **0 of 43 cases changed in any lane** — at the 2048 cap nothing has a
2% sub-pixel share, which is the point. The census (raster-scored, §36.3's rows): 221 of 224
mono rows byte-identical; the three that moved are `ibm` @256 (raster ΔE 1.57 → 1.68, the
cut raised a little for its thin strokes), `productivity#02` @1024 (2.94 → 2.80) and the page
(4.02 → 4.10 against its own blurry PNG, a wash against its vector — above). Time unchanged.

### 38.3 What this is not

A centreline stroke for line art. Staff lines, stems and barlines as stroked paths with a
measured width, note heads as fills — the right output for sheet music and diagrams, and a
project of its own. This section only moves a threshold that was already the user's to move.


## 39. Centreline tracing: line art as strokes with a measured width (D3, 2026-09-28)

**One line.** A monoline icon traced as fills is the silhouette of a pen: twice the edges and
no width to change. `mode: 'mono'` + `centerline: true` (`src/lib/trace/centerline/`) traces
the MIDDLE of each line and measures the ink's width, so a Lucide icon comes back as the
open and closed stroked paths it was drawn as — one `stroke-width` for the whole icon,
corners as single points, rings as circles — and the ink no stroke explains (a note head, a
dot) still becomes a fill through the planar tracer. This section is the method, the answer
sheet, and the census; the gate is `test/centerline-gate.test.ts`.

### 39.1 The answer sheet is the stroke itself

`bench/genLineArt.ts` writes `public/examples/line-art/`: eight synthetic cases, one
mechanism each (⌇ polylines with 30–110° corners, curves, T/Y/X/#/asterisk junctions, closed
loops, a width ladder from 2 to 18 px beside a lollipop and a filled square, caps and
joins, a sheet of music, hairlines), and twelve real Lucide icons (◎, ISC) framed into the
same 256 box. Every case is authored with STROKES — the opposite of §6's rule for the outline
lanes, and for the same reason: there the `d` is the wrong boundary, here the `d` IS the
answer and `stroke-width` the second answer. `bench/lineArtGround.ts` reads exactly those
(with a stroked disc whose radius is under half its width converted to the fill it paints),
`svgGround.ts` still refuses them for the outline lanes, and `<rect rx>` is modelled in both
now — Lucide's mail rect scored as sharp-cornered read its own correct trace as 9 px off at
every corner.

`bench/centerlineScore.ts` measures, per case at 512: **centre** (traced centreline → nearest
authored, mean / p95 — precision), **missed** (authored → traced, excluding authored
centreline the source never painted or the trace's own ink covers — where one stroke merges
tangentially into another the centreline runs inside ink no tracer can tell apart, the
same exclusion §9.6 makes for occluded boundary), **width** error against the authored width,
**ends / paths** against the authored topology *after joining paths that meet end to end*
(the ink cannot say whether a corner was one element or two), **fill IoU**, and **ΔE** of the
trace rendered by `rasterizeDoc` — which paints strokes now (outline polygons unioned
under nonzero: quads, join discs or wedges, caps; `test/raster-stroke.test.ts`) — against the
source. Gates: centre ≤ 0.75 / p95 ≤ 3, missed ≤ 1, width ≤ 15%, |ends| ≤ 2, |paths| ≤ 2,
IoU ≥ 0.8, ΔE ≤ 3.

### 39.2 The engine, and what each stage was for

Exact EDT (`distance.ts`) → Zhang–Suen + a simple-point cleanup by Yokoi's connectivity
number (`thin.ts`; without it a diagonal keeps a two-pixel elbow on every step and the graph
read a 45° stroke as a chain of one-pixel junctions) → the skeleton as nodes and chains
(`graph.ts`: junction clusters split by a pixel contracted, spurs under 1.5 r pruned unless
their tip still reads a full radius, the two Y's of a shallow crossing welded when their outer
arms line up) → every chain re-centred on the coverage profile's iso-0.5 crossings and given a
width from the coverage integral between them (`profile.ts`; a lopsided profile is a concave
corner's or a crossing's and reads no width) → the ink no stroke's disc explains becomes a
fill (`blobs.ts`; a wide-but-uniform stretch is a thick stroke, a short wide stretch inside a
chain is a corner) → arms paired through junctions by rank of straightness, junctions at the
least-squares meet of the arm lines, free ends walked out to the ink's end with the cap read
from the flanks (`assemble.ts`, `ends.ts`) → each path fitted with the planar fitter's own
open-arc DP between corners, and each corner's apex REBUILT from its two arms outside the
skeleton's rounded zone, kept only where the distance transform at the apex reads a full
half-width (`fit.ts`).

Three of those rules were measured in rather than reasoned in:

* **The profile's reach is one half-width.** Widened to 2.5 r + 3 so a point thinning had
  drifted off-centre could find its far edge, every case got worse (bell 0.48 → 0.88 px,
  star 0.88 → 1.57): at a concave corner the walk runs along the other arm before it finds
  paper. Capped at r + 2.5 the profile is bounded by the stroke it is on.
* **The skeleton's rounding at a sharp corner is ~0.6 r a side, not r / sin(θ/2).** The
  exact medial axis turns AT the apex; thinning rounds it, and the zone that clears the
  rounding is 0.8 r + 1 — the r / sin(θ/2) zone the wedge geometry suggests (3.2 r at a 36°
  tip) starved every arm on the star.
* **Smoothing the pieces before the fit shrinks every curve.** σ = 0.2 W on each piece, tried
  for a rect-corner kink, took the corpus from 17 to 13 of 20 passing (house 0.35 → 0.65 px):
  an arc of radius R moves inward by σ²/2R. The staircase is smoothed at σ ≤ 2 px only.

### 39.3 Census at 512 and 2048 (the gate's numbers, `bench/centerlineDiag.ts`)

| case | paths | nodes | W traced / authored | centre mean / p95 | missed | width | ends / paths Δ | fill IoU | ΔE |
|---|---|---|---|---|---|---|---|---|---|
| la-polylines | 3 | 19 | 6.0 / 6.0 | 0.27 / 0.55 | 0.00 | 0% | 0 / 0 | — | 0.61 |
| la-curves | 4 | 30 | 6.0 / 6.0 | 0.30 / 0.60 | 0.00 | 0% | 0 / 0 | — | 0.81 |
| la-junctions | 19 | 42 | 6.0 / 6.0 | 0.30 / 0.54 | 0.00 | 0% | +2 / +1 | — | 1.18 |
| la-loops | 4 | 20 | 6.0 / 6.0 | 0.25 / 0.83 | 0.00 | 0% | 0 / 0 | — | 0.70 |
| la-widths | 10 | 38 | 6.0 / 6.0 | 0.30 / 0.50 | 0.51 | 0% | 0 / 0 | 1.00 | 1.05 |
| la-caps | 10 | 26 | 16.0 / 16.0 | 0.36 / 0.66 | **28.2** | 0% | 0 / 0 | — | 1.63 |
| la-score | 11 | 49 | 2.5 / 2.4 | 0.20 / 0.52 | 0.81 | 2% | +2 / +1 | 0.84 | 0.44 |
| la-hairline | 5 | 12 | 1.5 / 1.5 | 0.41 / 0.79 | 0.52 | 1% | 0 / 0 | — | 0.68 |
| lucide-house | 2 | 16 | 32.0 / 32.0 | 0.35 / 0.69 | 0.00 | 0% | 0 / 0 | — | 1.97 |
| lucide-bell | 2 | 12 | 32.0 / 32.0 | 0.48 / 1.65 | 0.00 | 0% | −2 / 0 | — | 1.61 |
| lucide-settings | 2 | 24 | 32.1 / 32.0 | 0.30 / 0.61 | 0.00 | 0% | −2 / 0 | — | 2.09 |
| lucide-search | 2 | 8 | 32.0 / 32.0 | 0.55 / 0.96 | 0.00 | 0% | 0 / 0 | — | 1.45 |
| lucide-mail | 2 | 14 | 32.0 / 32.0 | 0.33 / 0.67 | 0.00 | 0% | 0 / 0 | — | 2.08 |
| lucide-heart | 1 | 9 | 32.1 / 32.0 | 0.37 / 0.60 | 0.00 | 0% | −2 / 0 | — | 1.43 |
| lucide-git-branch | 4 | 15 | 32.1 / 32.0 | 0.55 / 2.76 | 0.00 | 0% | +2 / +1 | — | 1.52 |
| lucide-shopping-cart | 2 | 20 | 32.0 / 32.0 | 0.33 / 0.93 | 0.00 | 0% | 0 / 0 | 0.99 | 1.61 |
| lucide-umbrella | 3 | 12 | 32.0 / 32.0 | 0.42 / 1.49 | 0.00 | 0% | 0 / 0 | — | 1.59 |
| lucide-map-pin | 2 | 9 | 32.0 / 32.0 | 0.26 / 0.55 | 0.00 | 0% | −2 / 0 | — | 1.73 |
| lucide-camera | 2 | 14 | 32.0 / 32.0 | 0.32 / 0.85 | 0.00 | 0% | 0 / 0 | — | 2.02 |
| lucide-star | 1 | 18 | 32.0 / 32.0 | **0.90 / 4.09** | 0.00 | 0% | 0 / 0 | — | 2.08 |

Eighteen of twenty pass every gate. The width is right to the decimal on every case (the
coverage integral is exact for a uniform stroke however its edges fall on the grid), the
topology deltas are the ±2 the scorer allows (a Y drawn as three arms, a flag joined to its
stem), and the render sits at ΔE 0.5–2.1 — the same range the outline lanes hold on flat art.

The polylines and the figure-8 are exact (0 / 0) only since the wire overlay reached the
line lane: with the nodes visible, three things every gate had passed showed up on the
simplest fixture. Each was a bookkeeping error, not a geometry one, and each is now gated by
`test/centerline-engine.test.ts`:

* **A corner in the middle of a straight step.** The apex rebuild replaces the rounded
  zone around a corner with one point and works through the corners in descending index
  order so the edits never move an earlier index — but every corner already REBUILT sits
  past the edit and moves by the zone's length. Left uncorrected, each earlier corner's
  node landed 6–14 px down its arm. The staircase read 10 nodes where it has 10 vertices
  only once the shift was carried.
* **The zigzag split in two at its tip.** Thinning leaves a two-pixel branch toward a
  sharp corner's apex; too short to read, its direction was the chord of two pixels, and
  paired as a THROUGH arm it took one side of the corner as its continuation and left the
  other side to end there. An unreadable arm never pairs now, and a stub shorter than a
  stroke width at a corner of two readable arms is dropped whatever its two pixels say.
* **The figure-8 fell open.** Its crossing thins to two Y's a stroke width apart, which
  is exactly what the crossing weld is for — and it never fired, because a lobe is ONE
  chain with both ends on the same node and the weld read arms by chain id, one
  direction twice. Raising the cluster reach to two radii closed the loop instead and
  merged the score's 2 px staff-and-stem junctions into welded clusters (stems lost,
  `missed` 0.81 → 1.77): the reach is a thinning artefact's, not a crossing's. The weld
  enumerates arm ENDS.

The pair `before-line-nodes` ⇄ `after-line-nodes` holds the three fixes: 168 lane traces
byte-identical (every outline lane, sixteen of the twenty line lanes), four line lanes
moved — `la-polylines`, `la-loops`, `la-score`, and `lucide-star` by 0.02 px of mean
centre error (0.88 → 0.90; a counterfactual with only the index shift reverted reads 0.88
again, so it is the star's rebuilt corners being recorded at their own index rather than
down an arm).

At 2048 — the A/B line lane's resolution and the app's (§39.7), with the three pixel
limits scaled by 4 (`centerlineTol`):

| case | paths | nodes | W traced / authored | centre mean / p95 | missed | width | ends / paths Δ | fill IoU | ΔE |
|---|---|---|---|---|---|---|---|---|---|
| la-polylines | 3 | 22 | 24.0 / 24.0 | 0.22 / 0.69 | 0.00 | 0% | 0 / 0 | — | 0.50 |
| la-curves | 4 | 45 | 24.0 / 24.0 | 0.40 / 0.81 | 0.00 | 0% | 0 / 0 | — | 0.65 |
| la-junctions | 19 | 51 | 24.0 / 24.0 | 0.35 / 0.51 | 0.00 | 0% | +2 / +1 | — | 0.87 |
| la-loops | 4 | 30 | 24.0 / 24.0 | 0.22 / 0.53 | 0.00 | 0% | 0 / 0 | — | 0.53 |
| la-widths | 10 | 54 | 24.0 / 24.0 | 0.37 / 0.58 | 0.00 | 0% | 0 / 0 | 1.00 | 0.96 |
| la-caps | 10 | 32 | 64.0 / 64.0 | 0.60 / 0.58 | **72.9** | 0% | 0 / 0 | — | 1.35 |
| la-score | 11 | 84 | 9.5 / 9.6 | 0.26 / 0.51 | 0.00 | 2% | +2 / +1 | 0.94 | 0.36 |
| la-hairline | 5 | 13 | 6.0 / 6.0 | 0.21 / 0.65 | 0.00 | 0% | 0 / 0 | — | 0.21 |
| lucide-house | 2 | 28 | 128.0 / 128.0 | 0.99 / 4.83 | 0.00 | 0% | 0 / 0 | — | 2.02 |
| lucide-bell | 2 | 25 | 128.0 / 128.0 | 1.19 / 6.05 | 0.00 | 0% | −2 / 0 | — | 1.51 |
| lucide-settings | 2 | 56 | 125.1 / 128.0 | 1.99 / 4.45 | 0.00 | 2% | −2 / 0 | — | 2.50 |
| lucide-search | 2 | 17 | 128.0 / 128.0 | 0.99 / 1.68 | 0.00 | 0% | 0 / 0 | — | 1.33 |
| lucide-mail | 2 | 32 | 128.0 / 128.0 | 1.29 / 4.89 | 0.00 | 0% | 0 / 0 | — | 2.16 |
| lucide-heart | 1 | 20 | 128.1 / 128.0 | 1.05 / 3.35 | 0.00 | 0% | −2 / 0 | — | 1.44 |
| lucide-git-branch | 4 | 41 | 128.0 / 128.0 | 2.42 / 9.17 | 0.00 | 0% | +2 / +1 | — | 1.55 |
| lucide-shopping-cart | 2 | 27 | 128.0 / 128.0 | 1.04 / 5.30 | 0.00 | 0% | 0 / 0 | 1.00 | 1.59 |
| lucide-umbrella | 3 | 24 | 128.0 / 128.0 | 1.14 / 5.35 | 0.00 | 0% | 0 / 0 | — | 1.56 |
| lucide-map-pin | 2 | 24 | 128.0 / 128.0 | 0.89 / 3.19 | 0.00 | 0% | −2 / 0 | — | 1.77 |
| lucide-camera | 2 | 35 | 128.0 / 128.0 | 1.23 / 4.44 | 0.00 | 0% | 0 / 0 | — | 2.09 |
| lucide-star | 1 | 36 | 128.0 / 128.0 | 2.91 / **18.34** | 0.00 | 0% | 0 / 0 | — | 2.01 |

Eighteen of twenty again, the same two. The Lucide centre errors read 1–2.4 px, which is
0.8–1.9% of their 128 px strokes — a smaller share than the 0.3–0.5 px on 32 px strokes
at 512 — and the fills are whole (la-widths and the cart 1.00, the score 0.94 against 0.84).

### 39.4 The two that fail, and why they stay listed

* **`la-caps`, the 14° chevron** (passes since §51.3: `tipCorner`). Its miter exceeds SVG's default limit of 4, so the ink is
  bevelled — 0.7 px short of the authored apex, but that is enough: the apex rebuild's
  raster check wants a full half-width at the apex and reads 0.9 px, calls it a smooth
  bend, and the corner stays at the skeleton's own turn, ~12 px inside the tip (`missed`
  28 px over the authored tip). The check is what keeps the umbrella's hook and the gear's
  lobes from being drawn as spikes; a test that separates a bevel from a tight bend (the
  bevel's boundary is a straight cut, the bend's an arc) is open. Bevel joins are rare in
  icons, which use round.
* **`lucide-star`.** Lucide rounds every vertex with a 0.53 u arc — 8.5 px at 512, HALF the
  stroke's 16 px half-width. A centreline arc tighter than r has no inner boundary at all,
  so any medial axis rounds it wider, the apex rebuild rightly declines (the tangents' meet
  lies past the ink), and the fit follows the skeleton's rounding: 0.88 px mean, 4.1 p95, a
  tip a little blunt. The render is ΔE 2.07. Recovering an authored radius below r needs the
  OUTER boundary (an arc of radius ρ + r centred where the centreline's arc is), which is the
  outline tracer's evidence, not this one's.

### 39.6 Where a stroke meets a fill: the mask's bay, and pairing across a fill

The lollipop's join looked wrong on the wire overlay — five nodes stacked where the stem
leaves the disc, and a bite in the rim above and below the stem. The dump of the blob mask
said why: the stem's channel (the stroke mask, painted at each point's measured width
plus the margin) cuts through the rim, and the growth that hands a fill its interior
back stops where the inscribed radius falls under W + 0.5 — which it does within a
stroke width of the rim, because there the nearest paper is the pocket beside the stem.
A bay 6 px deep and 13 px tall stayed in the mask, and the planar fitter traced the fill
around it. Wider than the stem, because the coverage profile FLARES where the stroke
enters the fill (it reads the disc's chord as the stroke's width for the last few
points), and the channel was painted at that width.

Two rules, both in `blobs.ts`, and one in `assemble.ts`:

* **The bridge rule.** A blob also grows into a channel pixel whose ink, measured along
  the stroke's normal both ways to paper, runs further than the stroke is wide plus 2.5
  px. Inside the bay that run is the disc's chord; on the stem past the rim it is the
  stem's width; at a shallow crossing of two strokes it is W / sin θ, which is why the
  rule only ever ADMITS from a blob already there (it is a second admission for the
  growth, not a detector). Each channel pixel remembers the normal and the chain width
  of the point that painted it. The mask at the mouth now follows the rim to within the
  rim's own anti-aliasing pixel, and the disc traces as a four-node circle with the
  stem's end 3 px inside it.
* **Not a cap on the flare.** The first version capped the painted width at the blob bar
  as well; that also capped the 18 px S beside the 6 px ones (a uniform thick stroke,
  which `blobFlags` re-admits on purpose), and its outer band became a fill (la-widths
  fill IoU 0.98 → 0.75). The bridge hands the flare's over-reach back anyway.
* **Pairing across a fill.** With the last note head's mask reaching its rim, the flag
  stroke no longer glued to the staff line through the junction inside the head — and the
  staff line, which had always been two strokes there (inside the head the skeleton is the
  head's own thicket, so `strokeRuns`' interior bridging never saw across), now counted
  as one too many ends. The assembly pairs the cut ends of two runs that enter the SAME
  fill component, collinear (the junction through bar, 35°) and on one line (half a width
  plus a tenth of the way across, read over three widths — over two, the last points bend
  into the fill's axis and read 8° off), and `follow` bridges them with a straight chord
  under the fill. The stem into the head sits 5 px off the staff line's line over 20 px
  and stays out.

la-widths: 44 → 38 nodes, fill IoU 0.98 → 1.00, ΔE 1.14 → 1.05. la-score: 61 → 49
nodes, fill IoU 0.83 → 0.85, and the staff line through the last head is one stroke
(the flag's 8 px tail into the head's junction remains a separate stroke, hidden under
the head: +1 path, as before). Nothing else moved. `test/centerline-engine.test.ts` gates
both rules (a counterfactual with the bridge disabled fails the mask test); the pair
`before-fill-join` ⇄ `after-fill-join` holds it.

### 39.7 The lane runs at the app's resolution, and what 2048 showed

The line lane ran at 512 for its first day, the gate's resolution, beside a mono lane at
2048 — and a one-sided row drew the two into one box over one 2048 source. A note head
12 px wide, traced by the outline tracer as a four-corner polygon, sat next to the same
head at 48 px traced as an ellipse, and read as a bad tracer. The user's question was the
right one: the app never traces line art at 512 (an upload traces at its own size times
the mono upscale, up to the flat cap), so a lane that does shows something the user
cannot get. The lane is at the flat cap now, like mono. The gate runs at BOTH 512 and
2048, because 512 is still where the fixtures' widths span 2–18 px, the regime a small
icon reaches after the upscale, and the pixel limits (centre mean and p95, missed) scale
with the raster: the fixtures are authored in units, and 0.75 px on a 32 px stroke is the
same 2.3% as 3 px on that stroke's 128 px at 2048 (`centerlineTol`).

2048 found one defect the 512 census could not see. The last note head traced as THREE
fills, the head's with 19 nodes, and `missed` read 6.7 px on the stem's own centreline
inside the head. The mask had holes: the stem's chain runs on into the head along the
head's own axis, and its first points past the rim — too shallow for `blobFlags` (the
pocket between stem and rim bounds their inscribed radius) — painted discs at their FLARED
width, 16 px into the head, carrying the axis's diagonal as those pixels' normal. Near the
pocket the ink run along that diagonal is short on both sides, so the bridge rule declined
them, and a handful of pixels ringed by fill stayed unclaimed. Two rules, both `blobs.ts`:

* **A flared reading is painted no wider than the chain's own width and a quarter**, or
  the blob bar, whichever is more. The chain's own width cannot cap itself, so the uniform
  18 px S that the earlier cap broke (§39.6) is untouched.
* **An island of ink the fill surrounds is the fill's.** After the growth, a component of
  unclaimed ink none of whose pixels touches paper or the border joins the fill — the ink
  has no hole there, so the fill must not either. (Residue the growth reaches — leftover
  ink no disc painted, dropped as too small for a fill of its own — joins it the same way.)

la-score at 2048: `missed` 6.74 → 0.00, 96 → 84 nodes, the head one fill of 13 nodes plus a
one-pixel sliver of its rim above the pocket that the planar tracer pinches off as its own
loop. At 512 the score's fill IoU moved 0.85 → 0.84 and nothing else in the census moved.
The pair `before-line-2048` ⇄ `after-line-2048` holds it, at the new resolution.

### 39.8 The icon-set field report: junctions, micro-stubs, hybrid output (2026-10-07)

An agent turned ten Gemini icon sheets (2×4 grids of monoline icons, ~300 px tiles) and
one 58-icon contact sheet (~86 px tiles with captions) into a set with `split_icon_sheet`
+ `strokes`, and wrote down what came back wrong. The API half was fixed in a3b3f6d; this
is the tracer half. The witness is `bench/centerlineSheetDiag.ts`, which runs a sheet (or
a fixture) through the sheet's own pipeline, with a junction/skeleton zoom (`--look`), a
run dump (`--near`), a stub census (`--stubs`) and a per-component dump (`--components`).
The sheets are not in the repo.

**The gate learned to see a broken junction.** An X traced as two Vs has the ends and
paths of an X, and every point of it lies on some authored stroke, so neither the topology
counts nor the centre error notices. `turns` (`centerlineScore.ts`) counts the traced paths
that leave one authored stroke for another anywhere but an end-to-end join, read over runs
of 1.5 W so the instant at a crossing where the other stroke is nearer does not count. It
reads 0 on all twenty earlier cases at both resolutions. Five fixtures, one per mechanism:
`la-hub` (a windmill hub: four sails meet a ring of centreline radius 1.4 W in V pairs on
the ring), `la-cup` (a trophy crossed by a putter whose shaft is a double line with a 1 u
gap), `la-stubs` (faint texture on thick strokes beside a long thin line, dashes and dots;
the texture is `data-ground="none"`, drawn and never scored), `la-arrows` (arrowheads
whose arms run 2, 2.5 and 3 widths from the tip) and `la-hybrid` (a QR block and a bold
caption, Inter outlines laid out by the app's own HarfBuzz engine, beside clean strokes).

#### Junctions

* **A ring is read from its hole.** Read a zone's length back round a ring of 1.4 W, its
  two halves' tangents turn 60° through the junction and never pair, and each pairs with a
  sail ending there: the hub came back as chords crossed by sails. A joint circle fit
  through both arms does not rescue it — on the windmills the strokes' ink merges with
  the ring's and the skeleton between junctions is a CHORD (sagitta 0); two chords at a
  junction are exactly what a corner looks like to the skeleton. The round hole the ring
  encloses (`holes.ts`: an enclosed paper component whose edge fits a circle and whose area
  is that disc's) says it. Two arms lying along the hole's edge grown by W/2 (within
  0.2 W — the two windmills sit 0.11 W and 0.155 W off), from opposite sides, are one
  stroke: bridged along the circle, ranked above any tangent pair, the other arms ending
  ON the ring, and a run paired along the same ring at both ends projected onto it.
* **A bar is not bent toward its stem.** A through pair at a junction where other arms end
  is cut back to its zone and joined by a Hermite bridge along the two arms' tangents; kept,
  the medial axis bent toward the stem and drew a notch in every straight edge passing a
  T (the sails at the tower's walls). This moved every Lucide case that has a T, all toward
  the answer: git-branch@2048 2.42 → 1.85 px with 45 → 26 nodes, search 0.55 → 0.14 px.
* **Junctions that never leave each other's zones are one junction.** A putter's double
  shaft crossed by its club line thins into three junctions 9–21 px apart (84 px at 2048:
  a 36° crossing splits w / sin θ wide), and read one by one the links between them were
  taken for arms: the bowl came back as a V, the shaft ran into the stem. Read as one, only
  the OUTER arms pair, by direction AND by lying on one line, ranked by that line fit — the
  shaft's two lines a gap apart are equally straight with their own continuation and with
  the other's (lateral 1.7 px against 9 px). A cluster is accepted only where the pairs'
  bridges cover every link they replace, a rejected one is split link by link, a ring's
  arcs are never links (straight sails pass within half a width of a small ring's quarter
  arcs and would take the ring for their crossing — the first version deleted la-hub's
  ring), and the search is bounded (6 nodes, 256 readings: a lattice of junctions has as
  many node subsets as it likes).
* **An arrowhead.** The report's download icon lost an arm, two ways. Zhang–Suen's
  deletion test (2 ≤ B ≤ 6) erases 2-pixel-thick diagonal lines entirely — the flaw Lü and
  Wang pointed out in 1986 — and a thick diagonal stroke passes through that stage as it is
  peeled: the arm had no skeleton past its first 41 px. `thin.ts` takes their fix
  (3 ≤ B ≤ 6). And the tip-spur rule dropped any third arm shorter than 2 r + 2 "whatever
  its two pixels read"; an arm that reads a full stroke width along it is now held to the
  bisector test. Three arms with exactly one on the bisector of the other two now read as a
  V with a stem ending at its apex (la-junctions' Y matches its authored V + stem: ends /
  paths +2/+1 → 0/0); a corner join's chords are sampled every pixel (the smoothing counts
  σ in points, and a lone meet was averaged into a smile); a pair across a fill is bridged
  straight, never through a junction inside the fill.

What was left: **la-cup@2048** kept two turns, read as the 36° crossing's merged ink running
past every junction zone. That reading was wrong — the two turns were a bogus WELD (below,
"A split crossing welded five widths apart"), and the cup passes every gate at both
resolutions since.

**la-score@512 was listed against "only shrinks", knowingly** (it passes since §51.3). Its 3 px miss at the last
stem's top (the flag's corner apex stops short of the ink's tip — the §39.4 apex rule) was
always there. `missed` is a mean over the MISSED samples, and 39 sub-pixel misses along the
top staff line at the barline's T averaged it to 0.81; the tangent bridge covers them and
the 5 stem-top samples read 2.15 alone. A mean over missed samples can rise when coverage
improves; the measure is worth a second look, not a quiet re-calibration.

#### Micro-stubs

The report's "6-px path with stroke-width 2.66 beside 8.5-px strokes" is a branch off a
junction on a golf ball's outline into the faint dimple texture beside it: pruning keeps it
(it reaches past the junction's radius) and the profile reads its partial coverage as a
quarter-width stroke. The census over 134 tiles, every thin stroke touching a thicker one:

| | width / neighbour's | length / neighbour's width |
|---|---|---|
| the stubs (envelope, Pro Shop card, alert triangle balls) | 0.22–0.31 | 1.8–2.4 |
| thinner strokes an icon really draws (a bag inside a box, a pencil's ferrule) | 0.53–0.6 | many |
| long thin strokes | 0.3–0.55 | 6–160 |

The first guess — "shorter than the neighbour's width" — catches none of the stubs (the
absolute bbox rule flags 45 of 330 strokes on the Gemini sheets, all dashes, dots and
dimples). A run with a free far end at a junction is dropped, before any pairing, when it
is no wider than 0.4 of the strokes it hangs off and no longer than 3 of their widths
(`STUB_WIDTH_K`, `STUB_LEN_K`). A dash touches nothing and stays. Three sheet tiles change,
all golf balls: each a clean ring with its dimple dots.

#### Hybrid output

`confidence.ts` reads every ink COMPONENT after assembly and sends a whole one to the
fills when its strokes are not to be trusted. The brief's three features measured on
components: width spread and lopsided share separate a QR block, but NOT caption letters —
letters are strokes, 4–7 widths tall, whose centreline topology goes ambiguous; they read
spread 1.1–1.5, lopsided ≤ 0.11, like clean icons. Render IoU does not separate either at
these resolutions (icon parts 0.74–0.89, letters 0.62–0.81; the anti-aliased edge
dominates). What does is the share of a component's ink its strokes, drawn at their widths,
leave further than a fifth of a width away: clean icon parts 0.000–0.019, QR modules
0.15–0.42, and exactly the mangled letters ('g', 'd', 'P', 'h': 0.12–0.18; 'o', 'S', 'l'
read 0.000 and are not mangled). Alone it is too blunt — a long chevron missing its miter
tip reads 0.17, a trash can that lost its lid handle 0.08 — so three readings:

* **texture**: spread ≥ 2.2 AND junction density ≥ 0.2 (every QR; a width ladder, a thin
  line off a bar, target rings read ≤ 0.11 junctions per width);
* **broken**: miss ≥ 0.08 on a mark of ≤ 20 widths of skeleton (letters, a keyhole read as
  a bar, slider lines the strokes lost);
* **caption**: three or more glyph-sized marks in a row, ONE of them broken, go together.
  Without the broken member the rule routed a broadcast icon's arcs, a link's pieces and a
  trash can's bars.

la-hybrid's answer authors the QR finder rings as stroked squares — a clean square ring is
line art and stays a stroke — with the raster pixel-identical. On the sheets 20 tiles route
something: every QR, the captions, the list's and scorecard's digits, two keyholes; of the
80 clean Gemini icons only those keyholes and one 3 px "T" (which renders the same).

#### The A/B review

Two things the review of `before-icon-set` ⇄ `after-icon-set` found, both introduced by the
arrowhead commit and each with its own pair:

* **A welded crossing went through its meet.** Sampling a corner join's chords every pixel
  applied to every cut-back pair, WELDED through pairs included, and la-junctions' 33° X
  (@2048) came back as two bent arms with near-horizontal chords through the junction. The
  arms were cut back only to the node's zone, but at a split crossing the skeleton bends
  toward the other stroke for as long as its ink is within reach — at 33° about 1.4 widths
  out. Each through pair at a welded node is now cut back past every point within one width
  of another through stroke's line (`WELD_REACH_W`, at most `WELD_CUT_MAX_W` = 4 widths,
  never past the run's middle), its line re-read there, and joined along it by the Hermite
  bridge a T's bar gets. The X is two straight lines (54 → 42 nodes); cl-loops had the
  same cause — its interlocked rings come back as circles, four arcs each, and the centre
  ring loses its bumps where the petals cross it. Pair `before-weld-chords` ⇄
  `after-weld-chords`.
* **A flat end hooked.** Lü–Wang keeps a free end's corner pixels, so a butt-capped
  chain's own last points curl into one corner of the cap — not a branch, so pruning never
  sees it — and the end read along that curl stops short (la-hairline@2048's missed 3.93).
  `dropEndHook` (`ends.ts`) cuts the trailing points within two half-widths of the end
  that lie more than 0.15 r off the line the run follows before them, and keeps the cut
  only when the end then reads FLAT: a round cap has no corner to curl into, and a curve's
  end would otherwise lose points to its own curvature. la-hairline@2048: missed 3.93 → 0,
  centre p95 0.67 → 0.31 px, every line ends square on its authored point. Pair
  `before-end-hook` ⇄ `after-end-hook`.
* **A Y nothing crosses left wedges.** A stroke whose two ends both sit on junctions read
  no cap and went out butt. Where a pair runs through the node that end is buried in its
  ink, but where nothing pairs — a generated mail icon whose V ends ON the rect's rounded
  corner: top, side and V at one node, no two in line — the three butt ends left notches
  between them. Such a stroke now goes out round when neither of its nodes is crossed by a
  through pair; a crossed node keeps butt, because a round end bulges past the through
  stroke wherever the node sits off its centre (the first, unconditional version put knobs
  under a printer's bar). Fixture `la-y-corner`; what was left then (the rect not paired round
  that corner, two open strokes and a chord for the arc) is fixed in §51. Pair `before-junction-caps` ⇄
  `after-junction-caps`.
* **A split crossing welded five widths apart.** `weldCrossings` (`graph.ts`) merges two
  degree-3 nodes whose outer arms continue each other — a split X. Its comment said the line
  through one node's arm must pass near the other, but only DIRECTIONS were compared, up to
  12 r apart. At la-cup@2048 the club line's start at the shaft's foot and its loop's return
  over the shaft, ~210 px up the shaft, passed that and became one welded node MID-SHAFT.
  The weld-chords cut-back (above) then cut every arm toward it: the shaft lost its lower
  third (`missed` 29.94 px) — and the gate said nothing, because the case was listed for
  `turns`. Each continuation now also has to pass within 2 r + 1 of the other node,
  measured from the arm's OWN pixels: a split X's two nodes sit on the acute bisector,
  r / sin(θ/2) from the crossing, so each is r off each stroke's centreline. (The first
  version measured from the arrival chord, which runs through the node itself — there the
  other node is 2r off, one pixel inside the limit, and `audit-tracer-4`'s fixture, whose
  arms were bent and whose r did not match its split, failed CI. The fixture is a real X
  now, and a second case with B off both lines pins the guard.) la-cup@2048 passes
  every gate, its entry is gone, and nothing else moves. Pair `before-cup-weld` ⇄
  `after-cup-weld`.
* **A listed case may fail only what it is listed for.** A `KNOWN_DEFECTS` entry starts with
  the gates it fails (`missed: …`, `centre, p95: …`); failing any other gate is a new defect
  behind the old one, and the gate now says so. Checked against the old weld: la-cup@2048
  fails `[missed] beyond its entry`. (lucide-star's entries said `centre` for a `p95` failure.)
* **A dropped stub's ink goes to the fills** (`stubInk.ts`). The micro-stub rule is right
  that a quarter-width branch off a ring is not a STROKE, but dropping it dropped the ink:
  la-stubs' grey specks simply vanished, and nothing said so, because the fixture marked
  them `data-ground="none"`. Now the uncovered ink connected to a dropped stub (flooded
  from its points, past every kept stroke's disc and within the stub's length plus one
  width) joins the fill mask and comes back as the mark it is. The fixture's specks are
  part of the answer as fills: with the stub ink dropped again, la-stubs fails `fills`
  (IoU 0.48 @512, 0.50 @2048). Pair `before-stub-fills` ⇄ `after-stub-fills`.
* **Strokes only** (`strokesOnly`, `blobStrokes.ts`; the toggle under Strokes, the sheet
  rail, MCP `strokesOnly`). No filled path at all: every fill region — a note head, a dot,
  stub ink — is read on its own (its own distance transform and skeleton) and each chain
  becomes a round-capped stroke at the 80th percentile of its inscribed diameter; a region
  with no chain is a round-capped point. Nothing is routed to the fills (`confidence.ts`
  is skipped: a component the strokes read badly keeps those strokes). Approximated, not
  dropped — @1024 ΔE: la-score 0.36 → 0.50 (heads read as short wide strokes), la-stubs
  0.68 → 0.72, la-hybrid 1.78 → 3.48 (the QR block is a tangle; the caption reads).
  `test/strokes-only.test.ts` is the gate. Off by default, so no lane moves.

#### Census and pairs

Gate before (8d3ba58: fixtures, engine untouched) → after: 18 → 22 of 25 pass at 512 and
at 2048 (tables in the PR). Six pairs, each moving only the `line` / `cline`
lanes, every outline lane byte-identical:

| pair | moves |
|---|---|
| `before-line-junctions` ⇄ `after-line-junctions` | 11 line, 7 cline |
| `before-line-stubs` ⇄ `after-line-stubs` | la-stubs.line |
| `before-line-arrows` ⇄ `after-line-arrows` | 15 line, 7 cline |
| `before-line-hybrid` ⇄ `after-line-hybrid` | la-hybrid.line |
| `before-weld-chords` ⇄ `after-weld-chords` | 5 line (cup, curves, junctions, loops, score), 3 cline (cl-loops, cl-paper, doodle) |
| `before-end-hook` ⇄ `after-end-hook` | la-hairline.line |
| `before-junction-caps` ⇄ `after-junction-caps` | la-y-corner.line (the fixture is on both stamps) |
| `before-cup-weld` ⇄ `after-cup-weld` | la-cup.line |
| `before-stub-fills` ⇄ `after-stub-fills` | la-stubs.line |

The whole branch is one entry, `before-icon-set` ⇄ `after-icon-set` (refreshed after the
review fixes): 19 line and 9 cline traces move, every outline lane byte-identical.

### 39.5 What it is not, yet

Butt is never told from square (the ink is identical; the end is placed at the ink's end).
Joins are always round. Two strokes merging tangentially (git-branch's arc into its stem)
share one centreline over the merge and the second stroke ends where they meet. Width is one
number per path — a brush stroke with pressure comes back at its median width. Nothing here
reads colour: the engine takes mono's cut, so a two-ink diagram traces its darker ink. And the
Mode control's Auto never picks Strokes: the toggle is the user's, with the ink probe's
thickness readout beside it as the hint.

## 40. "Find best settings": five candidates on a 352px copy, scored against the user's pixels (B1, #51, 2026-09-30)

**One line.** The Vectorize rail has a **Find best settings** button. It traces five candidate
settings on a reduced copy of the image, scores each with the studio's own ΔE (§B2), applies the
winner, and leaves a scoreboard with the runners-up one click away. Nothing here changes the
tracer; this section is the measurement that fixed the button's four numbers. The census is
`bench/bestSettingsDiag.ts`, and the candidates, winner rule and labels are the shipped
`src/lib/traceInput/bestSettings.ts` (the bench imports it, so it measures what
ships). The gate is `test/best-settings.test.ts`.

### 40.1 Method

Every case is traced with every candidate twice. First at the reduced size, scored against the
source at that same size (what the studio does). Then at the production cap (`rasterCapFor`),
scored at 1024 like the status bar. Mono gets the production enlargement (`monoTraceScale`) in
both. Each candidate is scored in its own paint, recolour included, against the source WITH its
alpha. "Agrees" means the reduced pick is the full-resolution pick under the same rule; "regret"
is how much worse the reduced pick scores at full resolution than the full-resolution pick. Lanes:
the bundled examples (9, on their alpha), line art (20, on white), the four example sheets cut at
1024 (65 tiles), and the gallery (50 marks for the full-resolution comparison; all 152 for the
timings).

The candidates, simplest first (that order is also the tie-break):

| id | settings | built from |
|---|---|---|
| strokes | Mono + `centerline` | the ink probe's raster, forced mono: measured cut + invert |
| mono | Mono | same, painted in the probed ink |
| flat | Colour, gradients off | — |
| backplate | Colour, gradients off, `backgroundGradient` | — |
| gradients | Colour, gradients on | — |

### 40.2 Resolution: 352, not 256

| lane | agrees @256 | agrees @352 | regret mean @352 |
|---|---|---|---|
| examples | 9/9 | 8/9 | 0.06 |
| line art | 19/20 | 19/20 | 0.03 |
| sheet tiles | 65/65 | 65/65 | 0 |
| gallery (50) | 43/50 (86%) | 45/50 (90%) | 0.08 (256: 0.10) |

256 is barely cheaper: at 256 the mono size rule enlarges ×2, so mono costs more there than at
352. On the gallery, where the picks are close, 352 predicts the full-resolution pick more often.
The five gallery disagreements at 352 are audi (Mono vs Strokes, 0.43 vs 0.52 at full), auth-js,
canva, dracula (flat ⇄ gradients on gradient-heavy marks), and disney, the worst: Mono at 352,
Flat at full, 1.22 vs 0.44 ΔE. That is the case the scoreboard's runners-up exist for.

### 40.3 The winner rule: lowest ΔE, but a simpler candidate within 0.3 ΔE wins

Gallery agreement at 352 is 84% with the margin at 0, **90% at 0.3**, and 88% at 0.5. 0.3 is
well below the ΔE76 JND (~2.3), so a mono trace that looks the same as a colour one wins as the
smaller, single-ink file. Node count only breaks exact ties. The margin is where parsimony
enters, as simplicity of the MODE (one ink, no gradients) rather than a node penalty, which
was not tried.

### 40.4 What wins (352, margin 0.3, 246 cases)

strokes 29 · mono 81 · flat 116 · backplate 2 · gradients 18.

- **Strokes** wins 18/20 line-art cases (Mono the other two) and 9 sheet tiles. On everything
  else it scores far worse (ΔE 8–95) and costs a median 80 ms, so it stays in the list.
- **Mono is always a candidate**, not only when the probe says one ink. It wins 7 images the
  probe called colour, at a median 71 ms.
- **Backplate** wins exactly the art it was written for: aurora (at full resolution 0.86 vs
  gradients 1.07) and nebula.png. It never wins a gallery mark and costs a median 115 ms, so it stays.
  When it wins it sets `backgroundGradient`, which has no control of its own: the scoreboard is
  the only place it shows, and Reset clears it.
- **A mono candidate is painted in the probed ink even when that ink is near-black.**
  `freshSettings` leaves a #14161c ink as the tracer's #000, which costs Summit 1.47 ΔE (the
  status bar says so today). Scored that way, every dark-grey one-ink mark went to Flat.
  Painted, Summit's Mono scores 0.01 and wins as the simpler file.
- **The probe's Mono is sometimes the wrong answer, and the search catches it.** nebula.svg
  and orbit.svg (a white glyph on a purple backplate) probe as one light ink → Mono inverted,
  and a mono trace drops the backplate: ΔE 83 and 53. Flat scores 0.22–0.40.

### 40.5 Time

Node, one core per candidate, the 352 trace + render + score; clean run, nothing else loaded:

| | median | p90 | max | under 2 s |
|---|---|---|---|---|
| sequential (sum of 5) | 775 ms | 2122 ms | 8135 ms | — |
| **pool of 2, slowest first** (shipped) | **430 ms** | **1440 ms** | 6463 ms | **235/246** |
| pool of 3 | 362 ms | 1440 ms | 6463 ms | 235/246 |

Per candidate (median / max): strokes 80 / 359 ms, mono 71 / 355, flat 76 / 421, backplate
115 / 1179, gradients 359 / 6463.

The gradients candidate is the long pole on every one of the 11 misses (canva, dracula, huawei,
ibm-wm, mastercard, raspberry-pi, swc, warner-bros, travel#14, la-score, and firefox-wm at 6.5 s).
A third worker cannot shorten a single job, so the pool is 2 and starts gradients first
(`TRACE_ORDER`), which lets the cheap candidates run beside it instead of after it. In the
browser add a worker start per candidate and one decode. The trade-off for the tail would be
tracing gradients at 256; that is not done, because gradient art is where the reduced pick is
already least reliable (§40.2). The search can be cancelled, and any setting change cancels it.

## 41. Stacked output: the planar graph re-layered by containment and by T-junctions (2026-10-05)

`layering: 'stacked'` (the **Layering** control under Color, MCP `layering`) is a post-pass
over the finished planar trace, `src/lib/trace/planarStack.ts`. Nothing is refitted: a region
whose hole is fully covered by opaque regions painted later stops referencing that hole's
edges, and paints solid under them. Tiled stays the default.

### 41.1 The rule

* A **shape** is one face: an outer loop and the holes nested directly in it. A label can own
  several (the white page and the white counter of an O).
* Across an outer loop's edge is a sibling's outer loop (same level), the hole of the
  container (one level up), or transparency (EXT, or a removed background). Siblings joined
  outer↔outer are a group with one parent hole; depth = parent depth + 1; layers paint by
  depth, then label. A label therefore splits into one item per depth (`trace-<l>`,
  `trace-<l>-d<depth>`) — without that, the O's counter (page label) cannot go above the ring.
* A hole drops only when nothing see-through is inside it: no transparency on its own edges
  or between its children, every child opaque (no `fill-opacity`, no stop with opacity) and
  with all of ITS holes dropped. One transparent pocket deep inside keeps every enclosing hole
  open, or the regions below would show through it.
* Side-by-side neighbours are §41.3.

### 41.2 Census (`bench/stackDiag.ts`, the `before-stacked` inputs @1024)

| lane | cases | worse > 0.02 ΔE (over white) | holes closed | trace time tiled → stacked |
|---|---|---|---|---|
| flat | 44 | 0 | 392 | 39.0 s → 37.7 s |
| gradients | 44 | 0 | 367 | 175 s → 184 s (noise: run beside a stamp) |

Over a backdrop the art never uses (pure green) stacking is better wherever a hole closed:
a tiled shared edge is two half-covered pixels composited in turn, so the backdrop bleeds
through the seam. Examples (flat): acute-counter 0.22 → 0.10, concentric 0.34 → 0.05,
coca-cola 1.06 → 0.72, ibm 0.36 → 0.25 ΔE. The worst move over white is wedge-counter
+0.014. Orbit in the studio: 2 paths / 48 nodes / 2.36 KB tiled → 4 paths / 26 nodes /
1.36 KB stacked, ΔE 0.02 both.

`before-stacked` ⇄ `after-stacked`: every lane byte-identical (tiled is unchanged).
`test/planar-stack.test.ts` is the gate, including remove & heal on a stacked document — the
lower region no longer references the top region's rim, so deleting the top region reveals it.

### 41.3 Side by side: completing the shape whose outline breaks off

Which of two touching shapes is in front is read off their outlines at the junctions, the
way vision reads occlusion: the front shape's outline runs THROUGH a junction, and the one
behind STOPS there and turns (a T-junction). Arms are paired per junction by straightness
(ranked, within 20°, the same "rank, not threshold" lesson as §25); an outline that turns
more than 8° from where it arrived, while its arriving arm pairs with something else or with
nothing, breaks off there and gets a completion candidate:

* **Its outline carries on as a drawn edge** — follow the through chain until it rejoins
  the outline. Mastercard: red's arc continues as the overlap's edge with yellow, so red
  becomes a full circle under the overlap. No new geometry.
* **Nothing carries it on** — bridge to where the outline resumes with the curve the two
  cut-off stems agree on: a line when they are collinear, else the cubic through their
  tangent rays' meeting point (rays that do not meet ahead, or a bend past 90°, are not
  relatable). Accepted only if every interior sample lies under the shapes across the span
  it replaces. A square behind a circle comes back as a square.

A candidate passes only under SOLID shapes (as in 41.1); the regions it passes under, and
for a chain the shapes on the far side of every followed edge, go into the paint-order DAG
above it. Candidates are accepted smallest hidden area first, each only if the DAG stays
acyclic; a shape's layer is its longest path from a source and an item is one (layer, label).

Five things the first version got wrong, each visible in an exploded view
(`bench/stackExplode.ts` paints every layer alone over a checkerboard, its tiled outline in
red):

* **The fringe.** A disc split into a red and a blue half: red completed along blue's rim
  became a full disc, and ΔE over white DOUBLED (0.081 → 0.162). Both shapes then
  anti-alias that rim over the page, and red shows round blue's edge. A chain completion is
  only fringe-free if the shape on the FAR side of each followed edge is opaque and painted
  above the completed one. The split disc stays tiled; Mastercard completes ONE circle
  (both would need each other on top).
* **Split crossings.** An X crossing is often two vertices joined by a micro-edge (welded
  to a point at 1024, still 1 px long at 2048), so no vertex saw all four arms and no
  circle ever paired. Edges under 1.5 px are part of their junction: arms pair per
  cluster, chains carry the micro refs so the loop stays connected, and the flood never
  crosses one (its two sides only touch).
* **A tangent read round the corner.** A stem 4 px long (the square's side above the
  circle) read its tangent 4 px along the edge, round the square's corner: a diagonal, not
  relatable. The tangent stops at the edge's first corner node.
* **Shallow occluders.** seam-corner's posterized bands kept V-shaped bites wherever a thin
  triangle's tip crossed a seam: its sides meet the seam at < 35°, the first break
  threshold, and a "no through partner at the far stem" condition vetoed the rest. Both
  went: the break needs only 8°, and relatability plus the under-test decide.

* **A completion that lost part of its own shape.** Raising the micro-edge limit let
  mercedes-benz through a bridge that rejoined the ref it left, across the shape's own
  span: ΔE 0.78 → 1.16, half a star arm gone. Its added area was positive, the bridge lay
  under the shapes across the span (one of which held the arm in a HOLE, so its outer
  outline contained the arm itself), and the signed-area identity of span-vs-bridge is
  true of any closed figure. What catches it is containment: every point of the replaced
  span must lie inside the completed outline, a bridge's samples must lie in an occluder's
  REGION (outer minus holes) and outside the shape itself, and a chain's hidden area must
  equal the area of the shapes it passes under. `keepsEveryRegion` in the gate renders
  each label tiled and stacked and fails on any pixel lost.

Two halves completed along one line under the same occluder share ONE hidden edge (aa-seam:
both halves of the diagonal under the disc), so moving the junction moves both.

| lane (`before-stacked` inputs @1024) | cases | worse > 0.02 ΔE | holes closed | hidden edges | nodes tiled → stacked |
|---|---|---|---|---|---|
| flat | 44 | 0 | 392 | 17 | 25 955 → 23 426 |
| gradients | 44 | 0 | 367 | 5 | 31 434 → 28 339 |

At 2048 (the A/B `stack` lane) the side-by-side rule moves 12 of 44 cases: aa-seam, aurora,
border-cross, checker, hairlines, firefox, mastercard, mercedes-benz, olympic-rings,
overlap, petals and seam-corner (8 hidden edges there: every band a clean strip, the
triangles one layer on top). Mastercard completes red at 1024 and yellow at 2048 — the two
circles are a near-tie on hidden area and either is a correct stack. Checker at 2048 has
one light face that wraps three sides of a dark cell (diagonal cells joined at a corner)
and completes under it: odd, legitimate, same picture. Most real art is containment; true
occlusion with the hidden outline undrawn is rarer in flat icons than in illustrations.

**What stays is conflation.** Where two shapes painted over a completed one meet, their
seam leaks a little of the completed shape's colour, where tiled leaked the page's;
renderers composite each fill alone, so neither is exact and which is closer depends on
the colours. On posterized chrome (mercedes-benz, seams everywhere) it is within 0.02 ΔE.

`before-sidebyside` ⇄ `after-sidebyside` (the A/B lab's new `stack` lane: flat +
stacked) moves only that lane; flat, grad, mono, line and cline are byte-identical.

### 41.4 Stacked is the product default; mono stays as it is

Stacked colour is what a user gets: `PRODUCT_VECTORIZE_OPTIONS` (studio, icon sheet, MCP)
carries `layering: 'stacked'`. The census is the reason: on both colour lanes no case scored
worse over white, nodes fell ~10% (25 955 → 23 426 flat, 31 434 → 28 339 gradients), and over
a backdrop the art never uses the tiled seams (two half-covered pixels composited in turn)
disappear wherever a shape now sits on another. The tracer's own default stays tiled, so the
truth gate, the golden baseline and the A/B flat/grad lanes still score the regions the
tracer found — a stacked region is bigger than what was drawn, and a region gate would read
it as a defect. The A/B `stack` lane is what users get.

Mono was tried and reverted. It already lies the ink over one paper rectangle, so it has no
shared seam to fix: Orbit's white ring IS a ring, and stacking only re-drew it as a white disc
with a teal disc on top — one more shape, a less faithful drawing. `layering` is ignored in
mono.

### 41.5 The page showing through

Stacked as built so far filled every ring in: a hole whose contents were all opaque was
dropped, so Orbit came back as a teal plate, a white DISC, a teal disc on top and the white
dot (an O: a black disc with a white disc on it). The teal on top is the plate's own colour
drawn twice — what mono, and any designer, draws as a ring with a hole.

The rule: a shape whose colour is the colour of the shape lying beneath it (the owner of the
hole its container sits in, when that hole is dropped) is left out, and the hole it sat in
stays open. What sat on it now sits on the shape beneath, so Orbit's dot shares the ring's
layer and item: plate + one white path with three loops, the mono output exactly.

It runs outside in. Each omission re-opens a hole, and a re-opened hole no longer extends
the shape around it underneath: run in any order, the white dot read as "the white ring
showing through" and was left out too (ΔE 0.57 → 2.26 on the gate's Orbit). A shape that a
side-by-side completion involves is never left out — something other than the plate may
lie under it. Nested rings of two colours: every ring stays a ring, one item per colour.

---

## 42. Rounded polygons: straight runs joined by tangent arcs (§0 #16, 2026-10-06)

§0 #16 was filed on a count — twelve invented corners on `smooth-radii`, art with none — and
that count understated it by a factor of three. `cornersInvented` only sees a kink of 60° or
more. Traced at the flat cap, the same case carries **36** nodes with a tangent break of 5° or
more on boundary that has no tangent break anywhere, and all but one of them is under the bar:
they are the line→arc joins of the rounded rectangles, at 3–24°. `shaded-ink`'s three rounded
bars read 15 the same way, with zero "invented corners". That is the measured form of "every
nice radius has a kink in it", and it is the most common shape an icon has.

### 42.1 Why the fitter could not say "rounded rectangle"

Three paths, all wrong on this shape, by construction rather than by tuning:

* **Above r ≈ 7.6px** the loop has no detected corner and goes to `fitClosedLoop`, whose DP
  offers a LINE between adjacent key vertices as C⁰ at both ends and nothing else. A line can
  therefore never join an arc G¹: every side→corner join is a `corner` node, and the two
  curves either side of it were fitted free. The arc itself runs between two RDP key
  vertices that sit a few px INSIDE the real arc (a 12px corner is fitted over 9×10 instead
  of 12×12 and bulges to make up for it).
* **Under it** the ±4-point turn reading fires and the corner goes to the apex snap: one
  sharp node on the arm intersection, 1.2px outside a 3px arc.
* **And the evidence was being discarded on the way in.** The sub-pixel pass reverts any zone
  that turns more than 35° over ±4 chain steps to the lattice, so that a sharp apex is not
  melted. On a diagonal a chain step is 0.7px, so that guard takes the middle of every arc up
  to r ≈ 9px — the one stretch a radius has to be read from. Where the estimator's points
  survive they sit 0.00–0.19px off the authored arc.

### 42.2 The fit (`src/lib/trace/planarFit/fillet.ts`)

A closed loop is read as primitives BEFORE the general fit, and taken only if that reading
explains all of it:

1. **Runs.** RDP at 0.3px over the MEASURED points seeds the straight runs; each is certified
   by a least-squares line that holds every point within 0.2px, walking outward from its
   middle (a key vertex is exactly where the chain leaves the line, so trimming inward from
   the ends keeps the wrong point).
2. **Gaps.** Between two consecutive runs the only circle that joins them G¹ is tangent to
   both lines. That is a ONE-parameter family, so the fit is a 1-D least squares on the gap's
   own points, not a free circle fit over a short arc: with the first tangent point `u` px
   past run A's end, r(u) = s·n₂·(T₁ − c_B) / (1 − cos θ) is linear in `u`. The same formula
   holds at θ = 180° (r is the half-separation and `u` slides the cap — a stadium) and the
   long way round (a map pin's head), where a parametrisation by the line intersection has
   nothing to hold on to.
3. **Verdict.** Every gap must be an arc, or a corner (an arc under the floors below: the node
   goes on the line intersection), and at least one must be an arc. Anything else returns
   null and the loop takes the general fit untouched. Arcs are emitted as kappa pieces of at
   most 100° between `smooth` tangent nodes that carry ONE handle, the arc's.

The loop reads `RawSubpixelChain` — the estimator's points before the corner guard, with a
`measured` flag per point. A point the estimator declined is a stray: 0.75px of tolerance
instead of 0.35, a fifth of the weight, and never the end of a run.

Radius recovery on `smooth-radii`, authored → read in that raster's px: @512 5 / 8 / 12 →
5.2 / 8.1 / 12.1; @1024 10 / 16 / 24 → 10.1 / 16.1 / 24.0; @2048 20 / 32 / 48 → 20.0 / 32.0 /
48.1. The +0.1–0.2 at small radii is the raster's own rounding (r̂² ≈ r² + 1.6) and is left in.

### 42.3 The rules that were false positives first

A miss here is the status quo; a false positive is a regression. Each of these was measured
on the fixtures or the gallery before the rule existed.

| reading | what it really was | the rule |
|---|---|---|
| a rounded SQUARE, four 90° arcs r = 38.9 | a **disc** r = 40: its four flat extremes certify as runs (12.5px of chord or more each) | a run is WEAK when it would not visibly leave the circle of the arc beside it (sagitta L²/8r < 0.75px — above the 2·0.2 a certified run can hide; 1.5 on a chain that was never measured, where a row of cracks stands for a whole pixel), or when the two tangent points leave under 4px of it |
| a rounded TRIANGLE, 90° + 93° + 180° | the same disc, three chords left | weak runs go back to being gap, all at once, to a fixpoint; a weak run is **never kept**. Three rules for keeping one were built (a free circle over the stretch, the joined arc's excess, the straight length left) and each turned on a few hundredths of a pixel: the same test kept the 4px flat between a narrow rect's two corners and three chords of a circle |
| two runs and two "87° arcs" | a disc, the long way round | which way round is read off the CHAIN's own turning, a point's place (run A / arc / run B) by its order in the chain, and the turns must sum to 360° |
| corner, short line, 90° arc, short line, corner | a **sector**: its arc meets the lines at corners | falls out of "never kept": the chord after the corner is weak and no tangent arc replaces it |
| a 4.0px "fillet" at a 45° turn (`twitch`) | a sharp vertex: at 45° an r = 4 arc stands 0.33px off its corner | two floors — r ≥ 3.5px AND a stand-off r·(sec(θ/2) − 1) ≥ 1px. The radius read at 404 real corners on the fixtures: p50 0.43, p99 2.22, max 2.82 |
| five sharp corners and one round (`hack-the-box` @1024) | six corners reading r = 5.8–6.5 across the floor | one loop, one answer: a corner the floors left sharp that reads ≥ 0.7× the radius of one they rounded, at the same turn, makes both sharp |
| two chords with a 10° "corner" between them | a gentle curve | a sharp corner needs L·θ/8 ≥ the same sagitta on both runs — a 9° vertex needs 37px of line each side (a SoundCloud bar's waist has 70), a 90° one 4 |
| a correctly read bar → a spindle | beautify's "within 1.5px of an ellipse" snap, which a loop with no 60° corner no longer vetoes | emitted loops are exempt from 1a (`PlanarTrace.rounded`) |
| `gap-unexplained`, excess 0.01px | a triangle reading 48.01 / 48.03 / 48.04 for an authored 48, with ONE point 0.36 off | up to 5% of the points a test reads may exceed tolerance, none by more than 0.4px. A wrong model is not a few points: a squircle read as four arcs misses by 1.2px along a whole corner |
| no run at all on a 20° side | the estimator declines at the inside corner of every stair step — a stray every third point, half a pixel off | seeds are polygonalised from the measured points only |

### 42.4 What it measures

`geomScore.tangentBreaks` is the lens the row needed: the traced kink ITSELF, from 5° up,
wherever the art is smooth at the node's scale. An authored kink (≥ 3°) within
`CORNER_MATCH_R` explains it — including a shallow vertex the 60° lens does not call a corner
— and an authored turn of 40° or more over ±1px takes the site out (a corner, or an arc under
~3px). It does not subtract the authored window turn the way `cornersInvented` does: on an
r = 12 arc the art turns 9.5° per ±1px, and a 15° kink laid on it is a 15° defect.

Tier-0 flat corpus @512, fit off → on (`filletDiag --breaks`): **101 → 33**. Exactly three
cases move and nothing else changes in any column:

| case | breaks 512 | 1024 | 2048 | chamfer 512 | 1024 | 2048 |
|---|---|---|---|---|---|---|
| `smooth-radii` | 41 → 12 | 45 → 4 | 36 → 6 | 0.200 → 0.153 | 0.183 → 0.120 | 0.194 → 0.147 |
| `round-polys` (new) | 36 → 9 | 24 → 0 | 40 → 0 | 0.262 → 0.117 | 0.217 → 0.044 | 0.185 → 0.045 |
| `shaded-ink` | 12 → 0 | 9 → 0 | 15 → 0 | 0.131 → 0.054 | 0.077 → 0.041 | 0.091 → 0.054 |

Corner recall is unchanged on every case (round-polys 14/14 both ways); `cornersInvented`
is unchanged (`smooth-radii` stays 12 @512: six are r = 3px corners, under the radius floor
at that raster, and six are ellipse ends).

**`round-polys`** (tier 0, gated) is the fixture: rounded rects and stadiums upright and at
five rotations, a tab, a rounded triangle, a map pin, a concave fillet, a rounded hexagon —
and, in the same picture, the disc, ellipse, sector, sharp octagon, squircle and chamfered
rect that must not be read as them. `smooth-radii` could not carry it: its rounded rects are
all upright, all 90°, and half of them under 4px at 512. What the general fit does to a
rotated rounded rect 80px across is not subtle — lumpy asymmetric corners, a pin with
S-curved flanks, a hexagon with curved sides — and is the before half of the pair.

The gallery (`filletDiag --logos`, 152 marks, white ground):

| lane | loops weighed | emitted (marks) | arcs | checked against the authored art | on an authored sharp corner |
|---|---|---|---|---|---|
| colour @1024 | 1,207 | 37 (20) | 98 | 69 | **0** |
| mono @1024 | 1,182 | 27 (16) | 61 | 41 | **0** |
| colour @2048 | 1,246 | 46 (20) | 131 | 109 | **0** |

What it reads is what a designer would name: LINE's and Snapchat's plates (r = 100 and 40 at
1024), Oracle's O as a stadium, Android's body and limbs, daisyUI's pill, CNN's whole
logotype as ONE loop of sixteen arcs and corners, the SoundCloud bars with the 9° vertex at
their waist. The radius read at the 2,758 corners it leaves sharp at 1024: p50 1.03, p90 1.84,
p99 3.68 — the tail is authored micro-rounding (LINE's letters read r = 3.3 at 1024 and are
sharp there; at 2048 they read 6.5 and are arcs).

Every arc is checked against the AUTHORED art: one whose apex sits on a vertex the artist
drew sharp would have rounded a real corner. Zero of 219 across the three runs. (Not
checked: U-turns, which round no corner, and marks whose SVG the ground-truth reader cannot
score.) The check has to look AT the apex: the first version searched the arc's whole
stand-off radius and reported thirteen hits, every one an unrelated corner inside the 40–7,000px
"stand-off" of a 170° cap.

### 42.5 Scope, and what is left

* **Closed loops only.** A rounded rect that another shape cuts is open edges between
  junctions and still takes the general fit.
* **A slanted side needs measured points.** On art over TRANSPARENCY the silhouette is an
  EXT-sided chain, which the sub-pixel pass leaves on the lattice (it has no second colour to
  read; the alpha it does have is not used). Upright shapes still read — `round-polys` on
  alpha @2048: the ten upright ones of sixteen — but a rotated side is a staircase and
  certifies nothing. Giving EXT chains a crossing from their alpha is the next lever, and it
  is its own change: every corner threshold downstream is calibrated on that staircase.
* **Under r = 3.5px** a corner is sharp: the radius read at a real one reaches 2.8.
* **Enlarged art mostly does not read.** The sub-pixel estimator's window assumes a
  one-pixel ramp, so on a bilinear-enlarged raster (the mono upscale) it declines, the chain
  is unmeasured, and a slanted or curved stretch certifies nothing: the fixtures at 256
  enlarged ×2 / ×3 / ×4 emit 7 / 3 / 0 loops in mono (none on an authored corner, and the
  largest radius read at a sharp one is 2.2 enlarged px).
* **A weak side is a miss.** A rect whose corners leave a flat shorter than √(6r) between
  them (4px between two r = 22 corners) is neither a polygon nor one arc, and takes the old
  path. `round-polys` row 5 holds one, and it is 4 of the case's 9 allowed breaks at 512.
* **Free-form curves** are untouched: `nebula`'s three breaks, the ellipse ends, the eggs.
  The general fit's lines are still C⁰ at both ends; a G¹ line→curve join in the DP is the
  other half of #16.

`test/planar-fillet.test.ts` is the gate (14 tests on synthetic outlines, one per rule);
`before-fillets` ⇄ `after-fillets` is the pair: **33 of 244 files move**, and in every one
the render is as close to its own input as before or closer (`before-fillets` ⇄ `after-fillets`;
with the fit switched off the working tree is byte-identical to `before-fillets` on all 240
files it shares, so the plumbing — the raw chain, the measured mask, the exemption — is inert).
The three fixtures and `logo-android` move in every lane, `logo-affinity-designer` in mono and
grad, `aurora` in grad. The part that was not designed for is the other half: **fourteen
line-art outlines** (the mono lane of five ⌇ cases, five ◎ Lucide icons and `outline`; the flat
lane of four colour line-art cases). A stroke with round caps and joins IS a rounded polygon,
so with Strokes off a Lucide icon's outline comes back as the lines and arcs it was stroked
with: `cl-lucide-camera` flat, mean |ΔRGB| against its input 0.087 → 0.009; the five Lucide mono
icons' share of pixels off by more than 48, 0.03–0.08% → 0.011% or less. On the user's own
`schild.png` (2048, the golden corpus's `schild-flat`) four pill bars and one filleted counter
read; that golden entry moves with this change and is not re-blessed here (`bloom-flat` and
`aurora-flat` were already advisory before it — same hashes with the fit off).

Cost: none that a stamp can see — `smooth-radii` @2048 traces in 2.7 s both ways; the pass is
one RDP and a handful of 1-D fits per closed loop, and a loop with no straight run leaves at
the first step.

### 42.6 Junction pulls: the exemption that hid them (2026-10-19)

Found by eye, not by a number: on the benchmark's smiling face, where the mouth and the
eyebrows meet the cheek blush, LogoLab's outline pulls into a point (a 61–66° corner at the
mouth's ends, 32–56° at the eyebrows'), and `tangentBreaks` read the case as **0**. Two of the
four exemptions in §42.4 were the reason. A traced node where three paths meet, or within
1.6px of two authored shapes, was skipped outright, because there the art usually HAS the
corner: the blush's outline turns where the mouth covers it. But the mouth's outline does not
turn there. It runs on through the junction, smooth, and a pull in it is a tangent break like
any other. The exemption could not tell the two apart, so it hid exactly the defect a tiled
tracer is most prone to.

The rule now (`throughChain` in `geomScore.ts`). At a junction or crossing a node still counts
only if its OWN outline runs along ONE authored edge through it:

* **on that edge both ways**: the traced outline 3px and 6px back and forward from the node
  (walked along the outline, not the node's tangents; a pull's arms bend back onto the rim
  within a pixel or two) lies within 1px of the same authored chain. The 6px probe is what
  rejects an outline that has turned onto ANOTHER edge crossing at a shallow angle: 22° off,
  3px along it is still within a pixel of the first edge (`hairlines`' red bar over the
  black);
* **one stretch of it**: the probes' nearest chain samples lie within 3× their step along the
  chain. A thin tip's two sides are one chain, and turning from one onto the other is its end;
* **visible both ways**: the chain is the visible boundary at every probe. A lower shape's
  outline that turns where a shape on top covers it runs, past the turn, along its own
  HIDDEN edge a pixel from the upper shape's rim. That corner is in the picture the art draws;
* **through, not back**: the forward and back probes are at least one step apart, so a spike
  (a sliver's tip, a hairline's cap) is not read as an edge running through.

Each guard was a measured false positive first (tier-0 sites at `hairlines`, `gradient-flat`,
and the occlusion corners in `border-cross` and `smooth-radii`, checked with `nodeLook`). The
corners are also tested per traced PATH now and only the sites de-duplicated: the old code
merged every corner within 0.35px before testing, so of the mouth's corner and the blush's
corner on the same junction only one was ever asked.

What moved. Tier-0 flat @512: `border-cross` 1 → 4 (the blue bar kinks 21–42° where it meets
its neighbours, on an edge drawn straight) and `smooth-radii` 12 → 14 (two 66° pulls where
the black tip meets the red). Both go on `KNOWN_DEFECTS`; nothing else in the gate moves.
On the benchmark's 100 held-out emoji (`bench/compare/kinkAudit.ts`, the saved outputs of
`v1-clean`, nothing retraced): LogoLab 785 → **1569**, VTracer 3798 → 4790, StarVector-1B
257 → 259, Potrace 76 → 82. The junction pull is LogoLab's defect far more than anyone
else's: it is the tiled tracer's, every region meeting at a vertex where the paint-order
tracers draw one shape over another. LogoLab still draws the fewest kinks of the colour
tracers that draw the picture, by about 3× rather than the 4.8× the exemption reported.
The fix belongs in the fitter (a junction whose through-pair is one authored edge should
leave it G¹): §42.7.

### 42.7 Through pairs: the outline runs through the junction (2026-10-20)

§42.6 left the junction pull open, and it was the biggest kink source LogoLab had left on
the benchmark's emoji. Two things made it, and both had to go.

**Where the vertex sits.** A junction is an integer lattice corner. §14 already moved one
onto a fit through the boundary that continues past it, but only where the third boundary
is a weak band seam (`STRONG_DE` / `WEAK_DE`): the rank is what said which boundary
continues. On a mouth meeting a cheek all three boundaries are real edges, the rank
refuses, and the vertex stays a pixel off the mouth's line. With `throughPairs`, a
junction the rank refuses is still threaded when exactly ONE pair of its arms passes the
same through test (turn under 20°, one line or circle within 1.2 px, a move under 2 px),
read on the SUB-PIXEL chains the fit reads rather than the lattice. More gates, each a
measured false positive first — two rounds of A/B review found them:

* **both arms are real edges** (ΔE ≥ `STRONG_DE`). A pair with a seam in it is two
  boundaries that happen to line up: `seam-corner`'s navy wedge side and the ΔE 19 seam
  between two blues leaving its corner, threaded, curled the tip;
* **the shape in front is whole here** (`cutAt`). The pair claims its shared region is in
  front, its outline running through. The shape in front of a crossing stays one piece and
  the one behind is cut, so a shared region in two pieces within 24 px of the junction is
  behind something. LOCAL on purpose: a ring over its neighbour at one crossing and under it
  at the other is cut somewhere, not where it is in front;
* **no other outline runs through.** A stem that carries straight on into one of the pair's
  arms (within 20°, each read over TWICE the window) is the other shape's edge crossing
  here. `hairlines`' red bar lies over the END of a black one at 22°: for six rows the black
  side runs within a pixel of the red edge, so over 12 px the black|red arm reads vertical
  and the pair looked like `cl-ties`' string running past a kite — every angle, residual and
  bow scored the two alike. Over its whole 16 px that arm is the red edge's 22°, in line
  with the stem. (The black is not cut there — the red covers its end — which is why the
  cut test alone could not decide it.);
* **the stem leaves at 25° or more** (`STEM_MIN_DEG`), a floor under the two rules above.
  The first round set it at 30° and then 45° to stop four hooks at 30–42°; each turned out
  to have its own cause (this list and the follow-ups below), and 45° was refusing real
  T's — `cl-ties`' string meets the kite's edge at 33°;
* **the pair does not share the ground** (`groundLabel`: the label with the most boundary
  on the canvas edge, or transparency). Two arms that share the background are the
  silhouette of two shapes meeting, and the artist's outline turns there: the aerial
  tramway's disc meeting its cable housing, forced smooth, bent both neighbours (95° and
  46° breaks). A T's through boundary belongs to the shape in FRONT, which is on both arms;
* **only the through branch.** The corner and extended-circle branches stay behind the rank.

**Which way the edges leave it.** Moving the vertex was not enough. `fitOpenArc` starts an
edge's first segment along the chord to the NEXT sample, which at a junction is a
staircase step, and the cubic shrinks its handle to fit it: the outline dips into a cusp
(the 61–66° pulls of §42.6 had 3 px handles). A threaded junction now hands both through
arms ONE tangent (`EndTangents`), and the fit leaves along it, falling back to the free
fit if no candidate stays within ε. The tangent is the average of the two arms' OWN
directions, not the joined window's line: two arms of one outline that border different
colours sit up to a pixel apart (anti-aliasing against white is not anti-aliasing against
blue), and a line across that jog tilts by atan(jog / window) — 5° on the Olympic rings,
which flattened a ring's arc between two crossings. Averaged, the jog cancels, and so do
the two one-sided windows' opposite errors on an arc. Three follow-ups:

* **one arm follows the other** (`followThroughPairs`). A straight arm beside a curving one
  tilts the joined line; the straight arm cannot leave along the tilt within ε and falls
  back, the curve takes it, and the pair is still 7° apart. The arm that took the tangent
  is re-fitted to the one its partner actually leaves on, kept only if it meets it;
* **the re-seat slides a geometric through junction ALONG its through line, never across
  it** (`PlanarTrace.through`, `THROUGH_ACROSS` 0.5 px). It moves a degree-3 junction to the
  intersection of its two strongest fitted primitives. Across the line that is the kink
  again (the family emoji's hair); along it the outline stays straight and a thin wedge's
  tip reaches the true intersection — exempting these junctions outright left
  `border-cross`'s yellow tip cut short on the lattice, with a three-node hook wrapped round
  the stub. A RANK thread it may still move either way: exempting those cost `petals` two
  breaks of 50–58°. (Fixing the STEM's tangent to its own one-sided direction was tried for
  the same hook and does nothing for it; on `ring-cross` it bent the rings — a 12 px chord
  of a small arc is several degrees off its tangent — and failed circle recovery 0.62.);
* **beautify's line snap keeps the tangent** (`breaksThrough` in planarBeautify). 1b turns
  any open edge within fidelity of its chord into that chord, and a chord can be 6° off the
  tangent the fit left the junction on: the green ring's arc became a line with a step at
  the crossing. An edge with an end at a geometric through junction keeps its curve unless
  the chord is within 2° of that end's tangent.

What moved. Tier-0 @512 (`filletDiag --breaks --toggle throughPairs`): flat 38 → 35 —
`border-cross` loses its 42°, 23° and 21° pulls (4 → 1, OFF `KNOWN_DEFECTS`: it now passes
every gate) and nothing else moves, in either lane. On the benchmark's 100 held-out emoji
(LogoLab alone, re-traced): kinks 1569 → **1327**, median per case 13.5 → 10, fewer in 57
cases and more in 2; the smiling face 8 → 0. Nodes 15790 → 15664, ΔE and edge error a
little better (medians 0.236 → 0.229, 0.271 → 0.265); invented corners 147 → 152 (four
cases, each a kink that was already counted and now turns past 60°). `smooth-radii`'s two
66° pulls stay: they sit on a thin tip's split junction, 3 px apart, with no through pair.
`before-junction-g1` ⇄ `after-junction-g1`: 56 files in the flat / grad / stack lanes and
the `cline` flat traces; mono and line byte-identical. Many of the moves are RANK threads,
which now leave on one tangent too. `bench/junctionDiag.ts` lists every junction the rule
touched, traced with a lane's own options (`--res`, `--labels` for the label map around a
point); threadDiag reproduces the flat palette only, and most review findings were in the
gradient lane. The two review rounds cost 1264 → 1327 on the emoji: that is the price of
the wedge, crossing and front-shape rules, and every one of them was a visible defect.

### 42.8 A corner in the wrong place is not a kink (2026-10-21)

Reviewing the published leg (`1f9b5-1f3ff`), StarVector-1B carried one counted kink, and it
sat at the knee: the artist's own 145° corner, which StarVector's outline turns by exactly
as much, 6.9 px further along. `tangentBreaks` let an authored kink explain a traced one
only within `CORNER_MATCH_R` (2.5 px), so a corner traced a few px off read as a kink on
the smooth stretch beside it. That is a PLACEMENT error, which the edge error already
charges; counted twice, it was also described wrongly ("a kink on a curve drawn smooth").
VTracer's own knee corner sat 2.6 px off and was counted for the same reason.

A traced kink is now also exempt when an authored corner lies within `DISPLACED_R` (8 px)
and it is that corner: a real one (≥ 60°, the corner lens's bar — a shallow bend is not a
place, and the first version, without that floor, excused 10–28° kinks 4–8 px from an
authored 10° bend), turning by as much within 25°, and pointing the same way (the bisector
of its arms, out − in, within 25°; a reversed path leaves it unchanged, and tools wind
their paths either way). Not at a junction the outline runs THROUGH: a pull there is a
corner the art does not have, whatever lies near it, and that branch keeps the 2.5 px rule.
Every site it removes on the emoji is a 90–148° corner 2.6–6.9 px from the authored one.

On the 100 emoji (`kinkAudit`, saved outputs): StarVector 259 → 228, LogoLab 1327 → 1314
(v2: 1569 → 1556), VTracer 4790 → 4772, Potrace-bin 82 → 78. The truth gate does not move.
Run `v4` is v3 re-scored with it; nothing in the tracer changed.

### 42.9 A line hands its direction to the curve beside it (2026-10-21)

The other half of #16 (§42.5: "a G¹ line→curve join in the DP"). The general open fit
(`fitOpenArc`) chooses, per key vertex, how two candidates meet: a corner, or G¹ on the
local tangent estimate. A LINE candidate only ever met its ends at a corner, and a cubic
beside it could leave along the chord to the next dense sample or the estimate — which,
at the end of a straight run, reads the curve beside it too. Twemoji's camera body:
`C… 434.065 224.647 418.954 226.927 L224 227.453`, the cubic arriving 8.6° off the line it
hands over to.

`lineTangents` (on) gives each key vertex two more tangents: the direction of the line
arriving at it and of the line leaving it, wherever that line fits within ε. A line may meet
its end along its own direction, and a cubic may start (end) along the line before (after)
it; the two are G¹ there and priced by the same corner evidence as any other G¹ join, so a
real corner still comes out as one. They pair ONLY with each other. The first version let a
cubic take a neighbour's line direction and then meet something else at a corner: the end
pointed nowhere in particular, and the office building's roof (`1f3e2`) gained four kinks.
Offering a run's direction to two cubics as well (the run not emitted) was measured and
dropped: 4 fewer kinks, a worse edge error and ΔE, two cases worse, 20% slower.

What a kink joins, first (`bench/compare/kinkJoins.ts`, LogoLab's 1338 on the 100 emoji with
§43's probe, before this change): curve|curve 798, line|curve 451, line|line 89. Off a
junction, line|curve was 280 kinks at a median of 10–12°; 124 remain, at a median of 18–26°
(real corners or curves the cubic cannot follow along the line within ε). Emoji, LogoLab
re-traced (`run.ts --fit lineTangents=false` against the default): kinks **1338 → 1157**,
fewer in 69 cases and more in none; nodes 15953 → 15984, invented corners 153 → 152, median
edge error 0.263 → 0.260 px, median ΔE unchanged. Trace time per emoji 0.29 → 0.36 s (the
cubic fits along the extra tangents). Tier-0 @512: flat 31 → 30 (`border-cross` 1 → 0); the
fixtures are corner art by design. The curve|curve kinks (747) are the larger part left, and
most are on lattice vertices — junction and occlusion points — not where the fit chose.

Two tests isolated older mechanisms on the old C⁰ lines and now set `lineTangents: false`:
`planar-arc-snap` (its precondition is a raw kink over 20° at the band junctions; the raw
fit now reads 12°, and the production fit is checked to snap just as round) and
`planar-pin` (the lens's nearly-straight arms leave each tip as a line, which has no handle
to pin). `before-line-tangents` ⇄ `after-line-tangents` is the pair (the before is
`after-ink-interior` renamed: the same tree). The centreline engine fits its pieces with
`fitOpenArc` too, so the `line` lane moves with it.

## 43. A grey that fills an area is an ink (2026-10-21)

Twemoji's camera (`1f4f9`) is two inks, `#31373d` and `#66757f`, and the benchmark page
showed it as a LogoLab loss: the grey lens and frame gone, ΔE 5.77. `probeInk` had called it
ONE ink and the trace went Mono. Its ramp rule (`onRamp`) drops any colour within `RAMP_DE`
(12) of the paper→ink line in Lab, because every anti-aliased edge and drop shadow is a
mixture of the two and lands there. Two near-neutral blue-greys are the case it cannot
tell apart: the grey is 5.0 off the white→`#31373d` line, 67% of the way along — by colour
alone a perfect 2:1 mixture.

What separates them is SHAPE, which the rule never asked. An edge is a band a pixel or two
wide; a drawn grey fills an area. Each sample now also records whether it is FLAT: the
pixels `FLAT_REACH` (4) px away on all four sides opaque and within `FLAT_TOL` (6) of it per
channel. A ramp colour with at least half its samples flat (`RAMP_FLAT_MIN`) is an ink. A
reach, not a sampling step, so it means the same at 512 and 2048; an anti-aliased band and a
bilinear-enlarged one are never flat 4 px out, and a drop shadow fades by more than 6 over
4 px unless it is about 20 px soft.

`bench/inkModeDiag.ts` is the census — the AUTOMATIC decision over the A/B corpus, the whole
logo corpus and the benchmark's rendered cases (391 images). The A/B stamps cannot show
it: every lane forces its mode, and the forced cut reads the dominant ink, which does not
change (`before-ink-interior` ⇄ `after-ink-interior` is byte-identical, 83 cases × 6 lanes).
Mode flips, all Mono → Colour: the camera, the bat (`1f987`, the page's other published
loss, "two greys merged"), the zebra, the dress, Fluent's cut of meat, truth0's
`band-cross` rendered on white, and `logo-mercedes-benz` — a chrome mark built from some 70
grey gradient stops, not one ink. 45 more images count an extra ink and stay Colour. On the
benchmark's 100 emoji (LogoLab alone, re-traced): camera ΔE 5.77 → 0.13 and edge error
11.2 → 0.20 px, bat 4.17 → 0.13 and 9.3 → 0.23 px; mean ΔE over the 100 0.441 → 0.304.
More shapes drawn means more outline to kink: 1314 → 1338. `test/ink-mode.test.ts` has the
camera's two greys as its case.

### 43.1 Run v5, and the ink calls that are still wrong (2026-10-23)

Run `v5` is the full benchmark at `b5ddd59` (§42.9 + §43); every other tool is the same
cached output as v4. LogoLab on the 100 emoji: kinks 1314 → 1157, mean ΔE 0.441 → 0.305,
mean edge error 0.821 → 0.533 px, nodes 15664 → 15984. Four cases moved, all better: the
dress (edge error 8.75 → 0.20), camera, bat and zebra. Nothing got worse.

Paired against VTracer the mean edge error is still a tie (+0.00 [−0.43, +0.27]), and the
cases that hold it there were behind the camera all along: the Japanese flag (`1f1ef-1f1f5`,
an `#EEE` rounded rect on white, read as ONE paper: edge error 18.45 px), the shrimp
(`1f990`, four reds as one ink, 2/4 regions) and the worm (`1fab1`, five pinks, 2/7). All
three are MONO calls; the tiled colour ablation traces them at 0.07 / 0.35 / 0.36 px. They
are the page's published losses now. The shrimp and the worm are the near-colour family
(§0 #18); the flag is a paper that is two colours.

## 44. What each rule is worth: one-rule-off ablations on the held-out emoji (2026-10-25)

`/labs/how` explains the tracer one rule at a time, and every rule it names is measured the
same way: the benchmark re-run with that one rule off (`run.ts --tools logolab-auto --corpus
svgemoji-v0,truth0,fluent2 --no-svgbench --fit <rule>=false --run abl-<rule>`), paired case
by case against the rule on (run `v6`, `3a5b7b8`; re-run on `v7`, `a8422b2`, in §45 with
every number below unchanged), 4000-resample bootstrap.
`bench/compare/howItWorks.ts` freezes the census and one figure per rule; `--list` prints the
cases each rule moves most, which is how the figures were picked.

Off minus on, mean per icon over the 100 held-out emoji [95% CI] · cases moved:

| rule off | ΔE | edge px | nodes | kinks |
|---|---|---|---|---|
| subpixelEdges | +0.014 [0.008, 0.020] · 100 | +0.016 [0.010, 0.023] · 100 | +1.9 [0.5, 3.4] · 88 | +1.8 [1.2, 2.4] · 85 |
| cornerVeto | ≈0 · 13 | ≈0 · 13 | +0.2 · 6 | −0.1 · 4 |
| fillets | +0.009 [0.006, 0.013] · 47 | +0.006 [0.005, 0.008] · 47 | −2.4 [−3.0, −1.8] · 46 | +1.0 [0.6, 1.5] · 27 |
| throughPairs | +0.005 [0.002, 0.009] · 72 | +0.004 [0.001, 0.007] · 72 | +1.3 [0.1, 2.3] · 56 | +2.3 [1.8, 2.8] · 59 |
| junctionReseat | −0.003 [−0.005, −0.002] · 53 | −0.002 [−0.003, −0.001] · 53 | +0.2 [−0.3, 0.6] · 32 | −0.2 [−0.4, 0.1] · 27 |
| lineTangents | −0.001 [−0.003, 0.001] · 89 | −0.005 [−0.008, −0.002] · 89 | −0.3 [−0.8, 0.1] · 52 | +1.8 [1.4, 2.2] · 69 |

* **The re-seat (§10.4) does not pay on the held-out set.** Switching it off is slightly
  BETTER on ΔE and edge error (both intervals exclude zero, both tiny) and neutral on nodes
  and kinks. It helps in-sample (`petals`: 41 → 36 nodes, 2 → 0 kinks). A candidate for a
  narrower trigger, not removed.
* **The corner veto changes 13 of the 100 emoji and costs a little there** (with it on,
  slightly more kinks and ΔE; corner recovery moves on 1 case). On
  `checker` it decides the result: off, the fine quarter melts into dots (ΔE 4.60 vs 0.00,
  3522 vs 3556 corners kept).
* **Rounded polygons and line tangents are trades:** fillets +2.4 nodes per icon for −1.0
  kinks; line tangents −1.8 kinks for +0.005 px edge error.
* **`--fit fillets=false` measured nothing until `3469a57`.** `planarFitOptionsFor` set
  `fillets` from the dials AFTER spreading `DEFAULT_PLANAR_FIT`, so the override was
  overwritten. It now ANDs the default (true), so production is unchanged: `how-base`
  (logolab-auto at `3469a57`) is byte-identical to `v6`'s 156 LogoLab SVGs (`cmp`), and the
  fillets pair is `how-base` ⇄ `abl-fillets`. `smoothPasses` is still computed there and
  ignored `--fit`, and `lineCost` was overridden on gradient traces only, so `run.ts` now
  refuses both keys rather than record an override it did not measure.
* **Not every row is out-of-sample.** throughPairs (§42.7) and lineTangents (§42.9) were
  reviewed and accepted on these same 100 emoji, so their rows describe the set they were
  tuned on. The other four were built on the in-sample fixtures.

Also fixed while running these: `SegGrid` (geomScore) sized its hash at 8 px cells over the
whole bounding box, and an OmniSVG output with one coordinate at 40004 in a 200-unit viewBox
asked for ~160M bins ("Invalid array length", the v6 render-failed row). The cell now doubles
until the grid holds ≤ 2²⁰ bins, long thin boxes included; at the rasters scored here it
stays 8, so no other score moves.

**PolyFit (Dominici et al. 2020) was tried and is not in the table.** The only binary is the
`prerelease-paper` Windows build (github.com/dedoardo/polyfit, MIT). It runs its own
16–79 px samples in 0.35 s, and on 59 of our 156 cases (all of fluent2 and the first
svgemoji ones, before the census was stopped for memory) it finished:

| input | finished |
|---|---|
| the 512 px raster as is | 1 / 59 |
| quantized to 8 colours (libimagequant, no dither), 128 px | 7 / 59 |
| quantized to 16 colours, 512 px | 1 / 58 |

The failures are its own asserts: `image_segment.cpp: 954` ×60 (upstream issue #6: the
segmentation has no half edges and cannot resolve some region layouts, acknowledged and open
since 2023), `region_index <= 254` ×39, `multi_polygon.cpp` stitching ×≈30 (issue #1), and
22 runs hung past 120 s. A row from the cases it finishes would be a hand-picked subset, so
the bench page lists it as tried, with the reason. Making it scoreable means building it from
source and fixing the segmenter.

## 45. v7: every failure scored, ImageTracer in the table, the harness tightened (2026-10-26)

Run `v7` (`a8422b2`, 156 cases, every tool) re-runs v6 after an audit of the harness found
places where the report said one thing and the code did another. The tracer is unchanged:
LogoLab's 156 SVGs are byte-identical to v6, and so is every per-case metric of every tool v6
had (geometry, ΔE and the SVG-Bench scores, compared row by row).

What changed in the harness:

- **A failure is scored as a white render.** The report said so, but a tool that returned no
  file got no pixel metrics and dropped out of every median, and a file that crashed the
  geometry scorer lost its pixel scores with it. Now a trace failure is scored as a blank
  white image (as SVG-Bench does), a scorer crash on the output's own render, and both are in
  `pairs.jsonl`, so the SVG-Bench means include them. Only OmniSVG moves: its three
  svgemoji "no valid candidate" rows now count, n 97 → 100, median DINO 0.789 → 0.783.
- **ImageTracer** (default, fills, swept) is in the run and on the page.
- **`--fit` refuses `lineCost` and `smoothPasses`**, which are recomputed per image and
  were silently overridden.
- **Sweeps rank ties together** (competition rank; a tie goes to fewer nodes) and record the
  commit they ran on. Re-run on v7, all three picks are the published ones:
  VTracer `-p 6 -g 8 -f 2 --hierarchical cutout`, AutoTrace `-despeckle-level 8
  -error-threshold 1`, ImageTracer `{strokewidth 0, numberofcolors 64, ltres 0.5, qtres 0.5,
  pathomit 0}`.
- **StarVector and OmniSVG batch inputs are named by a hash of the PNG**, so a re-used run
  name cannot hand back another image's output.
- **`howItWorks.ts` checks each pair** (one commit or commits differing outside the tracer and
  scorer, no uncommitted tracer or scorer change, same resolution, same cases, no `--fit` on
  the base), **refuses a regeneration that flips a direction the article states in words**,
  and swaps the output in only when every rule passed. All six §44 ablations were re-run on
  v7; every census number is unchanged, and fillets no longer needs its own base run.

v7 medians on the 100 held-out emoji (failures as white):

| tool | fail | ΔE | edge px | nodes | kinks | DINO |
|---|---|---|---|---|---|---|
| LogoLab | 0 | 0.22 | 0.26 | 156.5 | 9 | 0.999 |
| VTracer default | 0 | 0.79 | 0.48 | 370 | 46.5 | 0.999 |
| VTracer swept | 0 | 0.80 | 0.42 | 460 | 74.5 | 0.999 |
| AutoTrace swept | 0 | 0.25 | 0.29 | 445 | 83.5 | 0.998 |
| ImageTracer swept | 0 | 0.42 | 0.26 | 3888 | 1339.5 | 0.997 |
| StarVector-1B | 0 | 13.12 | 11.22 | 124 | 1 | 0.930 |
| OmniSVG-4B | 3 | 27.83 | 24.48 | 82 | 4 | 0.783 |
| Potrace (binarised) | 0 | 27.43 | 15.18 | 64 | 0 | 0.846 |

## 46. The boundary solve: every edge moved at once against the raster's coverage (2026-11-06 to 11-12)

Where v9's ΔE gap sat: on flat art the fills were already exact, and nearly all of the mean ΔE
lay within 1 px of an edge (plus gradient art, fixed separately by least-squares stop colours
in `gradient.ts`). Every stage upstream places a point on its own, along its own normal, and the
curve fit then spends its whole ε on top of those local readings. `src/lib/trace/planarSolve.ts`
runs after beautify and the junction weld and moves every node and handle of the planar graph at
once, so the area coverage the curves paint matches the source.

### 46.1 Method

- **Energy:** damped Gauss-Newton on E = Σ_band ‖T_p − Σ_label cov_label(p)·c_label(p)‖² with
  the fills held fixed. In a planar map a pixel's colour is linear in the coverages, so one
  accumulation buffer per channel renders it (an exact box filter); a gradient region keeps a
  coverage buffer of its own, multiplied by its paint per pixel (a LUT of its stops).
- **Jacobian:** moving a boundary piece by δ changes its pixel's coverage by exactly the area
  swept, so it is analytic and sparse; the normal equations go through matrix-free
  Jacobi-preconditioned CG.
- **Bounds (`DEFAULT_SOLVE_TUNE`):** an anchor ends at most 1.5 px and a handle 4 px from where
  the fit put them, so it moves what the fit chose and cannot rebuild a shape. Smooth nodes keep
  their handles on one line, a corner with a break under 5° is held to it, a handle turns at
  most 30°, a straight side of 8 px or more may bend and goes back to a line if its sagitta stays
  under 0.1 px, and a through junction slides along its line only. A region whose paint is not
  one opaque colour or a modelled gradient keeps its edges.
- **Rounds:** four solves; between two, a node goes in by de Casteljau where a curve still misses
  the raster, at most a tenth of the fit's node count over the whole solve.

Measured on the A/B stamp against the source (`/labs/ab`'s per-lane score): flat lane ΔE
0.614 → 0.588 (36 cases closer, 2 further), gradient 0.832 → 0.390, stacked 0.761 → 0.713. A
trace-vs-trace heat lights every edge after this, because every edge moves; judge it against
the source. Pair `before-boundary-solve` ⇄ `after-boundary-solve`.

### 46.2 The crossing guard

Nothing in E keeps two edges apart, and a sliver a pixel wide is cheaper to the sum with its two
sides crossed: on aurora's posterized ramp the solve pressed a 1 px band between two purples
until its sides crossed and the page showed through a white hairline. `edgeCrossings.ts`
flattens every edge within 0.02 px (Wang's bound), tests chord pairs per 8 px grid cell with a
half-open orientation test (so two pixel-grid lines crossing at whole coordinates still count),
and ignores a crossing within 0.5 px of an edge's end vertex (arms leave a junction from one
point). Only crossings the fit did not already have count. After each round a fresh crossing is
held and the round runs again, up to three times; edges still crossing then go back to where
the round started (`putBack`; undoing the whole round lost headphones' gain). Pair
`before-crossing-guard` ⇄ `after-crossing-guard`: 17 cases moved, every one a real crossing.

### 46.3 The fishtail rule, and more reach

Counted as crossings, the solve's corner ears held whole letter outlines on the pixel grid:
Waypoint's "n" stayed at ΔE 0.51 for loops of 0.05 px² (0.28 with them let through). An edge
crossing itself around less than `MIN_LOOP_AREA` (0.5 px²) is no crossing; nearly all of the
solve's self-crossings measured under 0.35 px², one on mercedes 1.6.

With outlines no longer held whole, more reach paid: anchors 1 → 1.5 px, handles 3 → 4 px,
rounds 3 → 4 took the median ΔE on logos-cc0 from 0.145 to 0.129 and on svgemoji-v0 from 0.083
to 0.071 with the same nodes. Five rounds and twice the node budget reached 0.105 / 0.060 but
with 12% / 19% more nodes; rejected. Pair `before-solve-reach` ⇄ `after-solve-reach`.

### 46.4 The loop guard

Reviewing that pair found loops (114 → 350 across the stamp), from two causes:

- **A handle grown far past its short side:** a 5.4 px handle on a 1.3 px side drew a flap on
  dot-ladder, a spike off a 0.2 px side on IBM's gradient lane. `chordHandles`: a cubic stays a
  graph over its chord, its handles reaching at most the chord's length along it and two thirds
  of it across (or what the fit had, if more), scaled about their anchors.
- **Area alone let a twisted sliver through:** the signed areas of a loop twisted shut cancel,
  so Instagram's white gap, pressed until its sides crossed, passed as an ear. A fishtail is
  exempt only when one of its loops lies within `FISHTAIL_REACH` (1 px) of the crossing.

0.135 / 0.069, same nodes. Pair `before-loop-guard` ⇄ `after-loop-guard`.

### 46.5 Holding the curve, not the edge

The guard held both edges whole, and a held edge kept every point on the fit's error for the
rest of the solve, however far from the crossing: on the emoji, 2.6% of the boundary was held
and carried 9.3% of the distance the solve left. `crossingSites` now names the curve each
crossing lies on, and `holdSites` pins both anchors of each such curve with all their handles.
The hold lasts one round: held for good, a curve stayed on the fit's error while its neighbours
moved on around it (one emoji 0.062 → 0.088; 0.060 held per round). The last retry still holds
the edges whole, and a held curve takes no new node. Median ΔE 0.135 → 0.129 / 0.069 → 0.066,
median edge distance 0.080 → 0.075 / 0.116 → 0.112 px, better / worse on 65 / 12 logos and
34 / 7 emoji, same nodes and kinks. Pair `before-local-guard` ⇄ `after-local-guard`.

### 46.6 Cutting the ears off

The ears the fishtail rule lets through are invisible in a render (both regions paint them)
but draw a bow tie at a tip in an outline view or an editor: acute-counter's counter crossed
itself 0.66 px short of its apex. `edgeEars` reports them and `trimEars` runs once the rounds are
done: the node goes onto the crossing and the two curves are cut there by de Casteljau, so
nothing else on the outline moves and no new crossing can appear. The cut parameters are
refined by Newton on the curve: interpolated along a chord they were 0.01 px off on a straight
line, whose cubic parameter runs slowest at its ends. On 400 cases no ΔE moved by more than
0.003, nodes ±5, kinks +3 per corpus (an ear inside one curve gets a corner node). Loops in the
stamp 219 → 148; the renders differ in 0 to 68 pixels per case. Pair `before-ear-trim` ⇄
`after-ear-trim`.

### 46.7 What is left

- **The emoji edge gap to Trazor** is the solve keeping G1 at every smooth node the fit chose:
  98% of the excess edge distance is on open edges, not at junctions. Tangent breaks or a bigger
  node budget would close part of it; the user chose smooth outlines over that.
- **Stacked completions are built after the solve** and are not trimmed: mercedes' stacked lane
  keeps a 0.08 px² hook on a hidden edge under a messy junction.
- **A held edge could be blended back** by the largest crossing-free fraction instead of going
  back to the round's start. Not tried.

Gates: `test/planar-solve.test.ts` (the dot-ladder flap at 2048 fails with `chordHandles` off)
and `test/edge-crossings.test.ts` (aurora's hairline, the fishtail and the twisted sliver,
crossing sites, ears in and across a curve).

## 47. Layered paint: a field in several directions is a base under translucent gradients (#65, 2026-11-30)

The v9 run left six logos-cc0 marks at 1.5 to 3.8 ΔE where the closest other tool stayed between
0.1 and 1.1. The worst, `lovable-icon`, is a freeform blend: orange, red, pink and violet
running in several directions. Traced with gradients on it scored 11.1 ΔE, worse than its
contour bands with gradients off (4.0), so the MCP's search kept the bands.

### 47.1 Why the gradient fit failed outright

The paint ladder (`gradient.ts`) chooses between solid, one linear and one radial gradient.
Lovable's authored paint is neither: four radial gradients of ONE colour each, opaque at the
centre and fading to nothing, stacked inside one outline. That is how a mesh-like blend is
written in plain SVG, which has no mesh gradient. No single ramp of any stop count holds such a
field (linear 0.043, radial 0.080 Oklab RMS on the region; the ladder took the eight-stop
linear).

The old glow stack was meant for this and could not reach it: it peeled one Gaussian blob at a
time, centred on the single worst sample, refused any blob wider than 0.6 of the region, and
never refitted the base or an earlier overlay. Lovable's layers are wider than the shape and
their centres sit near its edge.

### 47.2 The fit (`src/lib/trace/paintLayers.ts`)

The model is the authored one: an opaque base gradient and, over it, translucent gradients of
one colour each, linear or radial, whose opacity runs along the line or the radius. Composited,
out = under + a(t)·(C − under). With C constant the layer is LINEAR in its opacity profile, so
for a given line or centre the profile is a 13-knot box-constrained least-squares solve
(projected Gauss–Seidel on a tridiagonal system) and the colour given the profile is a closed
form. The fit is then a search over geometry alone:

- **Candidates:** 12 directions and a 7×7 lattice of centres over the region's box grown by a
  quarter each side (a glow's centre is often outside the shape it lights), each from six
  starting colours (the colour where the composite is most wrong, and the region's five most
  extreme colours). One round each, the best three solved out and slid by pattern search.
- **Backfit:** with a new layer in, every layer is solved again under the others, geometry and
  the base's stop colours included, three rounds; the finished stack up to eight more.
- **Acceptance:** a layer must cut the squared error by a tenth, and pass the ladder's own tests
  (§47.3).

The ladder tries two bases, the winning single gradient and a plain two-stop ramp on the same
axis: a many-stop base already bent to explain a 2-D field is often the worse start (Gmail's M
0.89 against 1.01 region ΔE; Lovable the other way round, 2.58 against 2.27).

Tried and dropped: a pass that let each layer be replaced by the best candidate for its place
in the finished stack never replaced one (every layer was already the best for its neighbours;
the optimum it is stuck in is a joint one). Knots, on Lovable's region with four overlays: 7 /
9 / 13 / 17 read 2.35 / 2.29 / 2.40 / 2.11 ΔE from the ladder's gradient and 2.70 / 1.96 / 1.76 /
1.81 from the plain base, so 13 and both starts. A fifth overlay bought about 0.3 there for
one more outline; four is the cap.

### 47.3 What a layer costs, and the four prices

An overlay is the region's outline again in the file. Left at the old glow stack's thresholds
(0.3 ΔE per overlay, 0.5 for the stack, over the region), a Fluent emoji's two shaded face
pieces took five overlays, 146 nodes more, for 0.23 ΔE over the picture, and the truth gate's
node economy went from 3.3 to 5.3 nodes per authored node (limit 5). `DEFAULT_PAINT_LADDER`:

| rule | value | what it stopped |
|---|---|---|
| each overlay cuts the region's mean ΔE by | 0.5 | Safari: 7 overlays for 1.35 ΔE against 5 for 1.62 |
| the stack beats the best single gradient by | 1.0 | |
| the region is at least this share of the image | 1% | Safari's three needle shadows, 7 overlays |
| picture gain (region gain × share) per overlay | 0.15 | the emoji above (0.05 a layer); petals (0.06) |

The picture price is asked of the stack that is emitted, and of every shorter stack on the way
(review of #75). Asked once of the finished stack it was all or nothing: the fit adds overlays
while each cuts the region by 0.5 ΔE, and the last ones can raise the price past the gain. A
field at 1.2% of the image read 27 ΔE as one ramp, 10.5 with one overlay, 4.5 with two, and
came out as the ramp because the fourth did not pay. Now the longest stack that paid is fitted
to its own end and kept. That let one weak overlay through on the emoji (0.106 ΔE over the
picture for 37 nodes, node economy 5.07), which is why the price is 0.15 and not the 0.1 it
was first set to; none of the issue's six marks moves between the two. A stack also has to
pass `maxModelResidual` like any gradient, so a texture no gradient fits stays solid.

### 47.4 Step 3d: the field the single-gradient merge cut in two (`segment.ts`)

The fixture `freeform-blend` (one outline, a solid base under three radial layers lit from
three sides) came back as two regions with a ragged seam between them. Step 3c joins two groups
only when ONE gradient explains their union, and stops wherever that fails; on a 2-D field
that is somewhere arbitrary, along a colour-difference band. Step 3d runs after it: two groups
that meet with no edge between them merge when one layered paint leaves each side under
`layerMergeTol` (0.03 Oklab RMS) AND at most half of what the side's own best gradient leaves
it. The second half is what tells a field from two shaded shapes: the fixture's halves read
0.041 / 0.054 alone and 0.008 / 0.009 joined; the emoji's face pieces 0.0115 / 0.0194 alone
and 0.0102 / 0.0161 joined (merged, they went from two ramps to five layers). Groups under 400
px or 0.5% of the image are left to the despeckle, and the step spends at most 8 layered fits.

The paint it tests is the one `fitPaintLadder` gives the union at its share of the image, with
every price of §47.3 (review of #75). The step first ran a layered fit of its own with no
price, and a merge cannot be undone: a blend at 1.2% of the image merged, was refused its
layers by the ladder, and came out as one ramp at 26.9 ΔE over the art, against 10.5 as the
two regions it had been.

Waiving the edge veto for this step was measured and refused: Google Meet's blurred glow has
no visible edge, the Mumford–Shah map draws one down its steepest flank, and with the veto
waived the glow joined its body (2.57 ΔE against 1.36) and Gmail's two legs joined across a
real edge (2.21 against 1.00).

### 47.5 The boundary solve reads a stack too

A region with a glow stack used to have "no place in the model" of §46: its edges stayed where
the fit put them. A layered paint has no single parameter to tabulate, so its slot keeps the
composite per pixel of its box, filled in as pixels are first read (only the band along its
edges ever is). With it Lovable's silhouette solves like any other.

Stacks have their own memory account (`MAX_STACK_RASTERS`, three rasters' worth, a stack
charged its coverage plus 13 bytes a pixel for the table). Charged to the gradients' three at
three times its cells, as it first was, a stack spanning the frame cost just over the whole
budget and never got a slot (review of #75).

### 47.6 Numbers

Shipped scorer (`fidelity()` on `rasterizeDoc`), gradients on, 512 px, mean ΔE:

| case | before | after | flat bands | paths / nodes after |
|---|---|---|---|---|
| lovable-icon | 11.14 | 1.49 | 4.02 | 6 / 122 |
| google-gmail | 1.71 | 1.00 | 1.71 | 6 / 154 |
| safari | 3.24 | 1.51 | 4.18 | 85 / 1992 |
| google-meet | 2.48 | 1.36 | 2.72 | 5 / 100 |
| nodejs-icon-alt | 1.54 | 1.04 | 1.77 | 9 / 76 |
| chalk | 3.73 | 3.73 | 2.47 | (a hatched texture: not a paint problem) |
| freeform-blend (fixture) | 6.19 | 2.29 | 3.19 | 6 / 160 |

Through the MCP (`traceIcon`, search on) Lovable now takes gradients: 3.82 → 1.47.

The first commit read 1.68 on Lovable and 1.62 on Safari (2056 nodes); the review's fixes
(§47.3 to §47.5) moved those two and none of the other five rows. Lovable's gain is its
silhouette joining the boundary solve, which the memory account had kept out.

The comparison's own scoring (`bench/compare/run.ts`, `logolab-auto` on all 300 logos-cc0 marks,
resvg render, c0e62c0 against v9's rows; a local measurement, not a published run): 12
marks move by more than 0.005 ΔE, all 12 closer. Mean ΔE 0.239 → 0.213, median 0.121
unchanged, mean nodes 128.3 → 129.3, paths 5.73 → 5.65.

| mark | v9 | now | best of Trazor, Inkvec, VTracer |
|---|---|---|---|
| lovable-icon | 3.82 | 1.69 | 1.09 |
| safari | 3.04 | 1.42 | 1.12 |
| google-meet | 2.38 | 1.30 | 0.43 |
| google-gmail | 1.67 | 1.04 | 0.11 |
| nodejs-icon-alt | 1.49 | 1.08 | 0.21 |
| chalk | 2.35 | 2.35 | 0.76 |
| kraken | 1.34 | 0.81 | 0.30 |
| memgraph | 1.47 | 1.04 | 0.30 |
| singlestore-icon | 1.16 | 0.68 | 0.14 |
| clion | 1.07 | 0.74 | 0.11 |
| oxc-dark | 0.55 | 0.36 | 0.35 |
| million | 0.50 | 0.38 | 0.14 |
| aix | 0.56 | 0.50 | 0.10 |

At the first commit `aix` was further (0.74): its gradients candidate had improved into the
search margin of flat, so the probes' pick stayed where it used to lose clearly. With the
review's fixes it reads 0.50. Gmail and oxc-dark read 0.04 and 0.05 higher than at the first
commit and are still closer than v9.

Pair `before-freeform` ⇄ `after-freeform` (84 cases; the fixture was folded into the baseline
with `--only` before the tracer was touched; the after stamp is afadb7e, the merged tree with
the review's fixes): 5 of 260 lane files move, all in the `grad` lane and all closer to their
input, the other 255 byte-identical. `bench/abVsSource.ts`, mean ΔE against the input at the
lane's 1024 px:

| case | before | after | at the first commit |
|---|---|---|---|
| freeform-blend | 10.58 | 2.45 | 2.45 |
| nebula | 3.22 | 1.30 | 1.41 |
| logo-firefox | 2.52 | 1.65 | 1.69 |
| radial-glow | 1.12 | 0.90 | 0.90 |
| logo-instagram | 0.52 | 0.32 | 0.52 (unchanged) |

Nebula is the old glow stack's own case: one Gaussian blob centred on the worst sample against
one overlay with a free profile and a searched centre. Instagram moved only with the review's
fixes: it now carries one overlay (four paths, 13.3 → 15.6 KB) where the first commit kept a
single gradient; which of the fixes let it through was not isolated. The golden baseline's
nebula and petals stay inside their tolerances and were not re-blessed.

### 47.7 What is left

- **The fit stops at a joint local optimum.** On a field built exactly from the model (three
  radial layers on a solid base) it reaches 2.6 to 3.6 ΔE, not 0: coordinate moves, one layer at
  a time, do not find the authored centres. A joint Gauss–Newton over all geometry is the next
  lever. `freeform-blend` is not in the truth corpus for this reason: its mean passes the paint
  gate (2.29 against 3.0) and its p95 does not (11.1 against 8).
- **resvg paints a stack a little off.** On Lovable, at the first commit, the shipped rasterizer
  read 1.68 and resvg 1.99 for the same file (0.016 apart on the single-gradient trace). The difference is a bias,
  not noise: resvg's green is one to four levels higher across the shape, which points at its
  8-bit blend rounding once per translucent layer (not checked in its source). The comparison
  scores resvg, so its numbers carry that; a browser's compositor was not measured.
- **An overlay duplicates its region's outline** as a path item, as the glow stack did. One
  outline with several paints (`<use>`, or overlays on the item) would make a layer cost a
  gradient definition instead of the nodes again; it touches the model, both renderers, the
  serializer and the importer.
- **Google Meet's glow keeps its hard rim** (§47.4): the segmenter draws an edge the art does
  not have, and the two paints meeting there differ by a visible step.
- **nodejs-icon-alt's facets** are fused by Step 3c into two regions; the layers blur the
  facet edges instead of drawing them. That is #66's family (overlapping gradient shapes).

Gate: `test/paint-layers.test.ts` (the fit on synthetic fields, what it emits, the caller's
veto, and the fixture end to end: one shape, layered, under 3 ΔE and closer than bands).
Census: `bench/freeformDiag.ts` (`--ladder key=value` measures a threshold off and on);
`bench/abVsSource.ts` scores two stamps against their inputs in a terminal.

## 48. The same bits on Windows and Linux: a cube, not the colour curve (#73, 2026-12-27)

The same image and options traced to a different SVG on Windows Node than on Linux Node. The
issue measured it on a control preview (nebula, gradients off, up to 3 px), found that
`Math.pow` and `**` return other last bits, and named the sRGB conversions as the source. The
first half holds. The source is elsewhere.

### 48.1 Where the bits differ

One script over 400,000 inputs per function, Windows Node 24.22.1 against `node:24.22.3-bookworm`
in Docker, hashing the raw doubles, in the JIT, without it (`--no-opt`) and in the interpreter
(`--jitless`): `x ** 2.4` and `x ** 3` differ. `x ** 2` equals `x * x` on every input on both, and
sin, cos, tan, atan, atan2, asin, acos, exp, log, log2, log10, log1p, expm1, sinh, cosh, tanh, cbrt,
hypot and sqrt match. The differences are rare: 48 of 100,000 evenly spaced cubes, 1 of the 256
byte levels of the sRGB curve.

163 traces at full precision (every double of the document hashed; the A/B fixtures and marks at
1024 px in flat, gradients and mono, plus stacked, solve-off and both stroke lanes):

| | same document | same SVG at 2 decimals |
|---|---|---|
| before | 116 of 163 | 149 of 163 |
| after | 163 of 163 | 163 of 163 |

Which change does it, on 21 of those traces, 15 of which differed before:

| changed | still different | moved against the old Windows output |
|---|---|---|
| the sRGB curve alone | 15 of 21 | 0 of 21 |
| the cubes in `curveFit.ts` alone | 0 of 21 | 21 of 21 |

The source is `(1 - u) ** 3` and `u ** 3` in `generateBezier`, the least-squares step of every
cubic fit, evaluated for every point of every edge. That is why mono traces differed
too (dot-ladder, corner-turns), and why three of the four traces with the solve off differed, by up
to 1.7e-13 px. The solve then amplifies it, as the issue says.

### 48.2 What replaced the powers

- `curveFit.ts` writes the products out.
- `src/lib/srgb.ts` is the one copy of the sRGB curve; `lab.ts`, `oklab.ts`, `colorUtils.ts`,
  `mcp/logoProbe.ts` and `bench/color.ts` each had their own. It moved no trace here. It is on the
  trace path with the same platform-dependent power, and one level in 256 already read differently.
- **x^2.4 is (x · x^0.2)², the fifth root by Newton's method**, so it uses only + − × ÷, which
  ECMAScript defines to the bit. The issue's `exp(2.4 · log(x))` matches between the two x64
  builds but not on arm64 (§48.4). Against `Math.pow` it is at most 4.4e-16 off on a grid of a
  million (3.3e-16 on the byte levels), exact at 0 and 1.
- Whole levels are a lookup, so the scorer got faster: `deltaEField` at 512 px 65 to 78 ms before,
  38 to 42 ms after, on a loaded machine.

Nothing else on the path was found to depend on the platform: the sort comparators are consistent
orders on a stable sort, there is no WASM, and the clock is read for timings only. Decoding WebP or
JPEG in the MCP server goes through `sharp`, a native library per platform, and was not checked.

### 48.3 What moved

A product rounds differently from the library's cube in about a quarter of all inputs, so nearly
every fit starts from other last bits, and where the solve's energy is flat it ends elsewhere. That
sensitivity is still there: any later change in the last bits will move the same cases.

`before-det-pow` ⇄ `after-det-pow` (84 cases, 260 lane files): 23 changed, 237 byte-identical. By
lane: flat 8 of 58, gradients 4 of 46, mono 1 of 72, stacked 10 of 46, both stroke lanes 0 of 38.
Against the input (`bench/abVsSource.ts`): 1 closer (IBM gradients, 0.011 → 0.004 ΔE), 0 further,
22 ties, the largest rise +0.001. Path segments over all lanes 96,044 → 96,099. Looked at one by
one, the movers are mostly boundaries inside a posterized ramp (`freeform-blend`, Firefox, Mercedes,
nebula, `radial-glow`), where a curve sits up to a few pixels elsewhere and neither place is in the art.
Five are worth naming:

- `logo-mastercard`, `overlap` and `logo-firefox`, stacked: another shape is completed under its
  neighbour. The two circles of Mastercard and of `overlap` hide equal areas, so the last bits pick
  which one is whole (Mastercard: the yellow before, the red now). The light anti-aliasing line
  moves with it: from one edge of Mastercard's lens to the other, onto a Firefox band edge that had
  none, and off `overlap`'s lens.
- `freeform-blend`, stacked: a white sliver between the ochre and the yellow band, where the page shows
  through, is wider than in either old trace. At 2048 px, near-white pixels where the source has none:
  23 (old, Windows), 24 (old, Linux), 57 (now). Mean ΔE 3.053 to 3.054.
- `nebula`, stacked with gradients off: a gap of a few pixels that shows the page is wider (one
  pixel is now fully white). It was there before on both platforms, and the Linux trace already
  had it at this size. The gap itself is an open defect of the stacked output.
- `dot-ladder` flat: a dot 16 px across that was cut flat on top is round.
- `logo-ibm` gradients: a stripe edge that sat a fraction of a pixel off is on it.

The control previews: Windows and Linux wrote different files before (the committed one was the
Linux one) and write the same file now, byte for byte. Previews can be regenerated on either.
The golden baseline was not re-blessed. Its default cases keep the hash they had before this
change on both platforms (their mismatch against the file is older). `headphones-grad` moves (1216
nodes on Windows and 1212 on Linux before, 1206 on both now); it runs only with `INCLUDE_SLOW=1`,
where it failed on its node count before this change and still does.

### 48.4 What is left

- **arm64 is not covered.** Node's arm64 Linux build (run under QEMU) returns other last bits for
  sin, cos, tan, atan, atan2, asin, acos, exp, log and their relatives. The curve in `srgb.ts` matches
  there. Of six traces (nebula and petals in flat, gradients and mono) five hash the same as on x64
  and nebula flat does not. macOS on Apple silicon was not run. Closing it means replacing the
  trigonometry on the trace path too.
- **Other engines.** Firefox and Safari have their own math libraries; not measured. Node 22, 24
  and 26 on x64 Linux agree on the same six traces.

Gate: `test/deterministic-math.test.ts`. The bits of the sRGB curve, one solved trace (nebula,
gradients off) against a full-precision hash, and a walk of the import graph that fails on `pow` and
on any `**` but a plain square (two exact integer powers are listed by name). The hash is a constant
that every tracer change has to renew; CI then checks on Linux what a Windows checkout wrote.

## 49. A snapped shape is put back after the solve (#79, 2026-12-28)

`planarBeautify` snaps near-circles, near-lines and shared centres to exact shapes, within
Fidelity (1.5 px by default). The boundary solve (§46) then moved every node of the result by
itself, back onto the pixels the snap had moved it away from. At the default the two cancelled:
switching Fidelity from Off to 1.5 px changed nothing anyone could see.

A disc drawn by an unsteady hand (radius 0.36 of the picture, straying by the wobble). Spread is
the largest minus the smallest radius of the traced outline, ΔE the mean against the input:

| picture | wobble | Fidelity 0 | 1.5, before | 1.5, now | 6, before | 6, now |
|---|---|---|---|---|---|---|
| 64 px | 0.6 px | 0.96 px | 1.10 px, ΔE 0.14 | 0.01 px, ΔE 0.73 | | |
| 128 px | 1 px | 1.67 px | 1.78 px, ΔE 0.13 | 0.01 px, ΔE 0.62 | | |
| 256 px | 1.3 px | 2.29 px | 2.19 px, ΔE 0.10 | 0.03 px, ΔE 0.40 | | |
| 256 px | 4 px | 7.41 px | 7.41 px, ΔE 0.09 | 7.41 px, ΔE 0.09 | 3.19 px, ΔE 0.69 | 0.03 px, ΔE 1.21 |

(0.01 to 0.03 px is the four-node Bézier circle's own error.) The ΔE goes up on such a disc and
has to: the source is not round and the output is. 4 px is more than the default allows.

### 49.1 After the solve, not in it

Three ways to keep a snap were built.

- **Hold the snapped edges still.** The snap is a fit to the fitted outline and nothing corrects
  it afterwards: mean ΔE over 300 logos-cc0 marks 0.510 → 0.525.
- **Solve a snapped shape by its own unknowns** (centre, radii, a junction's place along the
  ring). The mean came out even (0.5102 → 0.5098), but the solve has one accept/reject and one
  damping for the whole picture. With other unknowns in it every edge takes another path, and
  letters nowhere near a circle ended elsewhere: model-context-protocol 0.39 → 0.76, Instagram's
  camera got a ripple, 52 of the 300 marks closer and 63 further.
- **Put the shapes back afterwards** (`keepShapes`, `planarShapes.ts`), which is what ships. The
  solve is the one of §46 and knows nothing of shapes. Then each snapped shape is fitted, by least
  distance, to the outline the solve found, and drawn there. An edge that shares no junction with a
  kept shape is byte for byte what the solve made of it.

A ring its crossings cut into arcs is one circle through all of them. An edge that ends on it is cut
back along its own curve (de Casteljau), or lengthened the way it ends, to where it meets the
circle. Where two rings cross, the junction is their crossing. A shape that moves a junction by more
than 1.5 × Fidelity, breaks an outline that ran smoothly through one by 3° more than before, or
crosses an edge the solve had not crossed is left out, and the others are tried again from the
solved graph.

### 49.2 A snap the art contradicts

Within 1.5 px of a circle is not the same as a circle. The solved outline is the evidence: on a
crisp shape it lies about 0.1 px from the art. `bearsOut` keeps a shape when the outline lies on it
to 0.1 px (rms), or strays from it the way an unsteady hand does, and each other rule was a wrong
circle first:

- **The same way on opposite sides**: a letter's o, a rounded square. (Correlation of the
  deviations across the centre above 0.7.)
- **Too far for its size**: more than 3 % of the radius for a circle, 1 % of the smaller radius for an
  ellipse (never less than 0.25 px), however high Fidelity is. In pixels a wrong circle and an unsteady
  one look alike: the counter of khan_academy's "d" is 1.27 px off its circle, the 128 px disc above
  0.90 px. By size they do not: 16 % against 2 %. See the end of §49.4.
- **Further than 2.5 × the rms in one place**: a disc with a flat cut, the one in Slack's mark.
- **No far side to compare**, fewer than half the directions: only lying on the circle counts.
  supertokens' rounded rectangle, half behind a cape, came out as two stacked circles.
- **A side that bows to one side, or strays to each side once** is a curve or an S, not a line.
- **An ellipse** also has to come within a third of Fidelity: most it comes within the whole of are
  the counters of letters.
- **A shared centre or radius** only within 0.1 px or the circles' own unsteadiness. A hole half a
  pixel off centre in a 24 px icon was drawn there.

Of the shapes beautify snapped, flat at 512 px:

| | 300 logos-cc0 marks | 200 unseen marks |
|---|---|---|
| circles | 199 of 294 kept | 101 of 204 |
| rings cut into arcs | 67 of 130 | 30 of 45 |
| ellipses | 8 of 56 | 7 of 43 |
| lines that are not lines any more | 225 of 3250 | 136 of 1901 |

Most of the lines need nothing: the solve left them straight.

**Rounded polygons (§42) are not put back.** There is no Fidelity in that fit, and the solve moves
them closer to the art (measured on 67 loops: 44 closer, 4 further).

### 49.3 The frame

Beautify moves a ring's junctions onto its circle radially. For one on the raster's frame that is up
to 1.5 px inside, and the page shows through beside it: a disc that fills its icon had a bite on
each side. A kept ring's junction goes back onto the frame, to where the circle meets it or comes
nearest. Only the frame's own stretch gives way for that: where the line between two colours of a
disc ends at the frame, the junction stays at that line's end (Chrome's green and yellow parted 1.9 px
beside the drawn place at 256 px, ΔE 0.234 → 0.321; 0.222 with the rule). A ring that is not kept is
left as it was, strip and all; putting only its junctions back measured worse.

Open: where the fitted circle ends a fraction of a pixel short of the frame, the piece of ring
between the two frame junctions dips into the picture, a notch about 4 px wide and up to 0.3 px deep
(asana and blossom at 200 px, fastapi at 512). About 1 file in 50 at 200 px and 1 in 100 at 512.

A piece of ring a few pixels long at such a place once went the wrong way round and wiped out its
disc (deepinfra-icon, with gradients). The way round comes from the sweep the piece had, and an arc
whose sweep would change by a quarter turn is left out.

### 49.4 Numbers

512 px unless noted, closer / further by more than 0.005 mean ΔE against the input. The rules were
set on the first two rows. The third group was drawn for the review of an earlier version and looked
at while this one was built (the first two frame bugs above were found on it). The 200 "unseen" marks
were traced only once the keep rules were set.

| sample | lanes | changed | closer | further | mean ΔE, before → now |
|---|---|---|---|---|---|
| logos-cc0, 300 | flat | 154 | 21 | 20 | 0.5102 → 0.5097 |
| svgemoji-v0, 100 | flat | 58 | 5 | 0 | 0.1460 → 0.1454 |
| other logos, 150 | flat | 61 | 7 | 8 | 0.2905 → 0.2905 |
| the same | gradients, stacked | 45 | 6 | 9 | 0.2044 → 0.2047 |
| other logos, 120, at 160 px | stacked | 51 | 8 | 22 | 1.4132 → 1.4117 |
| other logos, 60, at 1024 px | stacked | 28 | 4 | 1 | 0.5512 → 0.5509 |
| other emoji, 100 | stacked | 51 | 2 | 0 | 0.1895 → 0.1892 |
| gallery, 152, at 1024 px | gradients, stacked | 51 | 0 | 8 | 0.2171 → 0.2177 |
| gallery, 152, at 256 px | stacked | 69 | 10 | 14 | 0.7509 → 0.7521 |
| **unseen logos, 200** | flat | 100 | 13 | 12 | 0.4098 → 0.4096 |
| **the same** | gradients, stacked | 70 | 4 | 12 | 0.2476 → 0.2485 |

Solved as shapes (the second way above), the unseen marks read 0.4143 flat (27 closer, 45 further) and
0.2533 with gradients. Corners invented stay as they were (logos-cc0 421, unseen 300; as shapes 445
and 307), tangent breaks go from 1622 to 1603 and from 1238 to 1227, and there are fewer curves.
Fidelity 0 is byte-identical to before: 60 pictures, in flat, gradients, mono and stacked.

**The limit by size** came after these tables, from the review of the pair. Without it the counter of
khan_academy's "d", drawn with a flat side, was a circle (0.273 → 0.326), codebase's "a" had an ellipse in
it (0.343 → 0.368), one of netbeans' blobs was a disc, and at High (6 px) nightwatch's kite-shaped beak was a
circle too (0.203 → 0.332). With it (0.274, 0.343, 0.245 and 0.202) they are as drawn, and little else moves:

| sample, 512 px, flat | against the rules above | against main, closer / further |
|---|---|---|
| logos-cc0, 300 | 6 changed: 4 closer, 0 further | |
| svgemoji-v0, 100 | 2 changed, both ties | |
| 220 logos not used above | | 7 / 12 (7 / 14 without it) |
| the same, gradients, stacked | | 1 / 9 (1 / 11) |
| 110 of them at High | | 4 / 12 (4 / 17) |

The unsteady discs of §49 stray by 1.2 to 2.4 % of their radius and are still made round. At a limit of 4 or 6 %
pixijs' squarish dot was a circle again. A lower default was tried instead, 0.5 px: 29 of the 220
closer and 52 further, julia's crisp dots no longer round (0.046 → 0.111), and an unsteady disc would
have stayed unsteady.

What is left further is large rings a fraction of a pixel off round, which the control is for: socket.io 0.161 → 0.222,
webhint-icon 0.153 → 0.213, booqable 0.302 → 0.356, dojo-toolkit 0.090 → 0.125, at High groovehq 0.162 → 0.413.
In a crop at four times the size they look the same.

A shape drawn with three or five soft corners within Fidelity of round (a trefoil, a soft
Reuleaux triangle, drawn for this) looks like an unsteady circle to every rule above and becomes one
(0.05 → 0.58 at 96 px). Only an even number of corners repeats across the centre.

At 20 px an icon is too small for it: eight discs with a hole, traced at that size, all end further
(1.10 → 1.16 on average). From 24 px on that is over (24 px: 0.42 → 0.39).

On a big crisp disc the four-node circle itself is the limit: it strays by up to 0.03 % of its
radius, 0.27 px at 1000 px, and the solve's own nodes strayed less. That is most of `concentric` and
`annulus` below, and nothing one can see.

### 49.5 The A/B pair

`before-fidelity-hold` ⇄ `after-fidelity-hold`, 84 cases, mean ΔE against the input:

| lane | changed | identical | closer | further | mean ΔE over the changed |
|---|---|---|---|---|---|
| flat | 34 | 24 | 1 | 1 | 0.591 → 0.590 |
| grad | 26 | 20 | 3 | 0 | 0.327 → 0.327 |
| mono | 29 | 43 | 0 | 2 | 14.752 → 14.753 |
| stack | 27 | 19 | 1 | 2 | 0.717 → 0.717 |
| line, cline | 0 | 38 | | | |

Closer: `ring-cross`, `concentric` and `shaded-ink` with gradients, the Olympic rings flat and stacked.
Further: `concentric` stacked (0.020 → 0.040), `annulus` flat, stacked and mono (+0.005 to 0.007) and
Chrome mono (+0.010 on 67), none of which can be seen in a crop. Instagram with gradients, which the
second way gave a ripple (0.338), is at 0.320 against 0.319.

The golden baseline was blessed again, on Linux. petals loses four nodes here, and nebula, headphones-grad
and aurora-flat move by a hash; the larger differences in the file (nebula 3.08 → 1.18, headphones-grad
880 → 1212 nodes, bloom-flat, schild-flat) are main's own, which the old baseline had not followed.

Gate: `test/snapped-shapes.test.ts`. The Fidelity dialog shows Off, Default and High again, on a
smaller scene in which the default makes two of three rings round.

## 50. Thin lines in colour art: read from the raster before the regions (#67, 2026-12-27)

`matplotlib-icon` in the v9 run at 512 px: the wedges and the outer ring came back, the dotted
grid circles and the radial grid lines (about 1 px wide) did not, and the small blue wedge at the
centre came out grey. Edge error 5.48 px. Nothing in the output said that ink was missing.
The mono path enlarges thin ink before it traces (§36); the colour path has no such rule, and
enlarging every colour raster was ruled out from the start (§36: the palette follows every
interpolated tone).

### 50.1 Where the lines went

Both segmenters lose them, each by a rule that is right about what it was written for:

- **Palette (flat).** A 1 px grey line on white, in art that also has black, has exactly the
  colour of a black edge's anti-aliasing. `classifyBlends` routes that colour to its parents.
- **Smoothness (gradients).** Every pixel of a 1 px line is an edge pixel. The line gets no region
  and is flooded from both sides, or it is cut into dozens of specks: 87 paths and 992 nodes on
  `matplotlib-icon`.

What tells a line from an edge is local. An anti-aliased pixel lies between the colours on its two
sides; a line's pixel has the SAME colour on both.

The blue wedge was a second defect with the same source. The greys of the dashes took palette
entries, and the wedge was filed under one of them.

### 50.2 What runs now (`src/lib/trace/thinInk.ts`)

After the first segmentation and before anything is fitted:

1. `ridgeMap` (`thinInk/track.ts`): pixels that stand out from an even ground on both sides, in four
   directions.
2. `track`: each line is followed by itself, a pixel at a time, and re-centred at every step on the
   centroid of the ink across it. It keeps its direction through a crossing and over the gap of a
   dashed line, so two lines that cross stay two lines.
3. `strokeOf` judges one line at a time. Its **ink** is the colour distance from the ground
   integrated ACROSS it, which does not depend on where the line falls on the pixel grid. It is no
   line if that ink varies (a shape's thin tip), if less than 60% of its length has even ground on
   both sides (the diagonal of a checkerboard), or if it is under 20 px long.
4. `shapeOf` (`thinInk/stroke.ts`) fits what the points are: a straight line, else an arc, else
   cubics on one tangent. A line within 0.3 px of upright is upright.
5. A net of ridges is drawn only if lines account for three quarters of it, an ink only if one of
   its lines reaches 64 px across. Small text passes neither. A net whose walks take over 10 steps per
   ridge pixel is given up: drawn nets take up to 5.4, a checkerboard took 80 and 13 s.
6. `joinRuns`: two walks can find one line in pieces that overlap (they start at different pixels, and a walk
   ends where the ground turns uneven). Pieces that lie on each other, of one ink, are one line. Drawn apart
   they left a kink and a notch in `swc`.
7. `settleInks`: lines of one ink take the colour of the one that sits squarest on the pixels.
8. `setLost`: how much of each line the regions lack, asked of the settled ink and of the labels as they get
   traced. The step that heals stray pixels takes a 0.9 px white net away that the segmentation had
   labelled in full. An ink is drawn when one of its lines lost a quarter of its length and 24 px of it in one
   piece; then its other lines are drawn too, if they lost a quarter or have a hole of 8 px. A dense
   weave the regions hold with a pixel missing here and there (`composer`, 22 px at most; `pypi` and `gin` lost 25) stays theirs.
9. Ends are walked to where the ink stops and joined to the line or the shape they meet, at its edge
   (an umbrella's handle followed on into the umbrella cut a channel through it). The lines
   are painted out of the picture, and drawn over the regions as filled ribbons (`line-<i>`, one path
   per ink). They are fills because a colour trace is fills everywhere else.
   - **No shape of the line's own ink is painted out** (`solidInk`: wherever a block wider than the line
     fits, and a pixel round it). A grid line along a filled cell is that cell's edge. Without the rule
     every filled cell came back smaller with a white gap round it, `tsmc`'s squares and `typeform`'s "e"
     were cut, and ΔE still improved, so only looking showed it. Grid with filled cells @256, flat:
     1.661 before the feature, 0.384 without the rule, 0.072 with it.
   - **A ribbon's sides are fitted to the true offset**, each handle for itself. Scaled with the chord, a
     wavy line 1.2 px wide came out between 0.24 and 1.38 px; it is 1.32 to 1.45 now, for a few more nodes.

No line found means null, and the trace is the one from before, byte for byte. `thinLines: false`
turns the step off for diagnosis. A locked palette paints the lines in its nearest colour, and a
remove marker on a line takes that line and leaves the region under it.

**The first version went another way and was thrown out in review.** It ran the centreline engine
(§39) over an upscaled mask of each net, and accepted a net when the raster under it looked right by
several thresholds. A one-pixel #888 grid beside black came back BLACK and in wavy pieces, because
the colour was the one of the palette label; a #ccc grid, or one that fell between two pixel rows,
was dropped or kept by its offset, because it judged a pixel's contrast; a cross with both diagonals
was lost; "Corporation" at 256 px became a squiggle. More thresholds moved these cases around.

**Dashes** (`thinInk/dashes.ts`). At four pixels a dash the raster shows no dash and no gap, only ink that
swells and fades. Its period and phase can be read all the same, because the whole line is there to read
them from. For a line whose ink dips three times or more:

- `inkAlong` samples the ink across the line every quarter pixel along the path. Stretches where another line
  crosses are left out.
- `strongest` looks for the period whose wave fits the ink best, by least squares.
- The share of dash follows from how far the ink swings relative to its mean, corrected for what the pixels
  blur away.
- The pattern has to explain 60% of the ink's variation, or the line is drawn solid.
- `readRuns`: a dashed circle starts its pattern anew where it was begun. An arc that contains that place is cut
  there, and each half keeps its own phase. A line too short to show its period takes that of its neighbours.

Dashed lines are strokes with a `stroke-dasharray`, one path per ink and pattern. As outlines, the grid of
`matplotlib-icon` would be several hundred rectangles. The model has no dash offset, so the phase is set by
where a sub-path starts: the rest of a dash that began before the line did is a short sub-path of its own.
The app's renderer painted dashes as solid lines until now, and ΔE with them (`path/dash.ts`,
`test/raster-stroke.test.ts` holds it against resvg).

### 50.3 The regions are carried over, not found again (`keptRegions.ts`)

Segmenting the picture again without its lines changes shapes nowhere near one. The palette is
clustered from a seed hashed off the pixels (`debian` went from 160 to 309 nodes because of one
line), and the smoothness segmenter regroups. So the first segmentation stands, on both paths:

- `carryLabels` gives each painted-out pixel to the nearest region beside it of its colour. What is
  left of a region that WAS the line, such as its pale rim, goes with it.
- `joinDivided` (smoothness path) joins regions of one colour that only a line kept apart. A grid had
  made every cell of its page a region.
- `keepRegions` (palette path): a flat shape that its region paints more than 48 RGB off gets its own
  colour. This is what brings the blue wedge back.

One older fault came out on the way. In stacked layering a hole was given to the outline around it only
if its box lay inside that outline's to 1e-6 px. The solve moves the two by up to 1.5 px each where
they touch at a point, and the blue wedge's outline was painted over by the page. The box has 3 px of
slack now; `loopInside` still decides.

### 50.4 Numbers

The tables here were measured before §49 (#79) was merged into the branch. With both, the traces
that change were measured again, tiled and stacked: none ends further from the source, and
`matplotlib-icon` @512 without gradients goes 0.810 → 0.262.

ΔE against the source, product defaults (stacked), before the feature and now:

| trace | gradients off | nodes | gradients on | nodes |
|---|---|---|---|---|
| `matplotlib-icon` @512 | 0.848 → 0.299 | 84 → 188 | 2.809 → 2.291 | 992 → 666 |
| `parcel` @1024 | 1.076 → 0.791 | 499 → 518 | 0.967 → 0.787 | 559 → 462 |
| `swc` @256 | 4.301 → 2.668 | 287 → 241 | 3.207 → 0.999 | 208 → 201 |
| `github-octocat` @512 | 0.303 → 0.119 | | | |
| `tsmc` | 6.415 → 2.364 (@256) | | 4.149 → 1.775 (@512) | |
| `pypi` @256 | 0.299 → 0.113 | | | |
| `typeform` @512 | | | 0.911 → 0.165 | |
| `wordpress` @512 | | | 1.639 → 0.364 | |
| `oauth` @512 | | | 3.041 → 0.402 | 768 → 310 |

`parcel` with gradients was measured before the last round of changes.

**Everything traced with the final code**: 5162 images in both colour lanes (the gilbarbara logos at 512 and
256 px, the gallery at 512, 256 and 1024, 616 images of logos-cc0, Twemoji and the review's own list). Tiled;
stacking only orders the paint (§41). 54 traces change: 51 get closer to their source, 3 stay within 0.005 ΔE,
none gets further away. Everything else is the trace from before, because no line was found.

What the review of the first version turned up, and what became of it (first version → now):

- `matplotlib-icon`'s dashed grid was drawn solid. Dashed now, 0.439 → 0.299.
- `swc` had a kink and a notch in its white line, where two pieces of it lay on each other. `joinRuns`.
- `oauth` @256, gradients off, had its white lattice drawn grey and with gaps (0.516 → 1.105). The regions hold
  it, and it is left to them.
- `composer` @512, gradients off: one direction of a dense weave was drawn and the other one fell apart (0.365 →
  0.414). Left to the regions as well.
- `tsmc` @512, gradients off, gains nothing any more (0.568 with the first version, 0.799 without the step,
  tiled): the regions hold 97% of its lines.

Scored with the comparison's scorer, the outline half: `matplotlib-icon` with gradients off goes from
5.48 to 0.66 px mean edge error and gets one invented corner (both measured with the first version, as is the rest
of this paragraph). `swc` @256 with gradients off is the case that
pays: its edge error falls from 0.78 to 0.22 px, but its invented corners rise from 7 to 18 (9 without
the ribbons) and 12 of 22 inks are found where it was 15.

The box slack in stacking reaches art without any line, so it was counted by itself, with thin lines off: 1828
traces, both colour lanes, from logos-cc0, gallery (@256, @512, @1024), svgemoji-v0, Fluent emoji and the edge
cases. It applied in 18 and moved 5:

- `google-antigravity-wordmark` @512, gradients off, gets the eye of its "e" back (0.408 → 0.290, same nodes).
  The eye's tip still reaches past the letter's outline as a hairline, as it was fitted.
- `chalk` @512 and `border-cross` @512 (gradients on) change under a pixel at such a tip, same ΔE.
- `disney` with gradients on, @512 and @256, paints one white shape in another order; no pixel changes.

### 50.5 What is left

- **A dash pattern of two lengths** (dash, dot) is read as its one strongest period or drawn solid.
- **The faint grid inside a coloured wedge** of `matplotlib-icon` is missing where its lines are too short or too
  faint, and a line's round end comes back square.
- **Small text is left as it was**, which is usually lost. So is every ink that never reaches 64 px
  across, short pieces of a line between two shapes (`thin-table`, between its bars), and a line on
  transparency (alpha under 250). Regular grids are read down to 6 px cells at least.
- **A line's colour is the strongest one the raster shows.** When every line of an ink falls between two
  pixel rows (offset 0), a one-pixel #888 line is a two-pixel #c3c3c3 one, in the raster and in the trace.
- **Lines the smoothness segmenter keeps stay as it drew them.** A 1 px grid at 512 px with gradients on
  keeps its hundreds of nodes where the segmenter had held the lines as regions.
- **Black outlines about 2.4 px wide between two colours** are still eaten by the smoothness segmenter, so
  `matplotlib-icon` and `thin-grid` with gradients stay over ΔE 1.8. Older, larger, and not a thin line by the
  test in 50.1: its two sides differ.
- **Lines the first version drew and this one leaves out**: `maven`, `kinto`, `debian`, `mint-lang` and the
  `matplotlib` wordmark are byte-identical to the trace without the step again. `maven`, `kinto` and `mint-lang`
  had paid for theirs with new kinks and slivers. The price is ΔE: `maven` scored 0.687 with its lines and is
  at 0.968, the `matplotlib` wordmark (the ring in it) 0.995 and 1.213.
- **Recolouring (`keepRegions`) acts on the whole picture** once a line is found, so a shape away from the line
  can change. `jekyll` @512: one line drawn, the shadow under the word comes back, 421 → 745 nodes, ΔE
  1.233 → 0.889.
- `explainStages` shows the segmentation without this step.

Gate: `test/thin-ink.test.ts`. Fixtures: `thin-grid` and `thin-table` (edge cases and the A/B corpus). They
are not in the truth corpus: the answer sheet is strokes, which `svgGround` refuses.

## 51. Strokes: tight corners and the junctions on them (#69, 2026-12-27)

The witness is Lucide's mail-open at 2048 px: bumps where the flap meets the envelope's sides, an
uneven bulge at the rounded bottom corners, a dent at the flap's apex. Three symptoms, two
mechanisms.

### 51.1 The bulge and the dent: thinning leaves the centre of a tight arc

Thinning drifts off the centreline on a tight bend by about a twentieth of the stroke's width: 2 px at
512, 9 px at 2048 (up to 14.7 px on the corner next to the junction). `readProfile` looks across the
stroke for one half-width plus 2.5 px. At 512 that covers most of the drift. At 2048 the walk stops before the
far edge, the point is treated as a hairline, and the hairline's centroid moves it by one pixel
(8.9 → 7.75 px off) and reads the stroke 155 px wide instead of 171. The fit then follows the skeleton.

Widening the reach is the version §39.2 measured worse, so the reach stays and the POINT moves
(`profile.ts`):

- A point whose profile does not cross the stroke, or crosses it lopsided, goes to the ridge of the
  distance transform along its normal (`climbRidge`) and is read again there.
- Where the inner edge of the bend is a point (a corner arc of half a width), a chord half a degree
  off runs along the next side. There the centre and the width come from the two flanks of the
  distance transform instead (`readFlanks`), and only further than the node's zone plus a half-width
  from a junction.
- The skeleton's tangent is wrong at those points too, so they are read three more times along the
  line they make. `settle` smooths the DISPLACEMENT along the chain, never the position: smoothing a
  position shrinks every arc.
- Only above 12 px of half-width: on thinner strokes the extra step put `la-score` @2048 over its
  `missed` limit. An icon's stroke at 512 px (half-width 21) is above that, and gains too: on 260
  open icons @512 the median was 0.358 ΔE with the step and 0.435 without it.

### 51.2 The bumps: three arms at a node and no two of them in line

The flap ends where the side runs into its rounded corner. The arm on the corner was read with one
circle over two widths, corner arc and side together: 129° where the arc leaves the node at about 104°. That is
39° from the side, over the 35° bar, so nothing paired and three strokes ended at their
least-squares meeting point. `la-y-corner` (§39.8) was the same defect. In `assemble.ts`:

- An arm is read from where its own ink begins (`cleanStart`). Outside the junction's zone the V still
  runs along one side of it, and the profile there reads another width.
- When three arms meet and nothing pairs, and only then, a curved arm is read again as the one tight
  arc it starts on (`tightArcArm`), and an arc whose circle the side touches pairs with that side
  (`runsInto`). As the FIRST reading the arc rule broke `la-junctions` and `la-cup`.
- The bridge leaves each arm on its tangent at the trim point.
- Where still nothing pairs, two arms can be one stroke that bends (`bentPair`): a page's outline
  turns 45° where its fold starts, sharp in Feather and Tabler, on a small arc in Lucide. It is the pair
  that turns by at most 100° and by 20° less than either does with the third. Along a stroke's own
  centre the ink is one half-width deep, so a corner, a fillet and (where an arm curves) one curve are
  held against the distance transform and the best one is taken; if none fits, nothing pairs. A corner
  found this way is handed to the fit (`FitContext.sharp`), whose own detector starts at 60°.
  90° is the envelope whose V lands in the middle of a small rounded corner: both arms of the
  outline are arcs of it, and with the limit at 60° the corner came back square. A gentle arc
  leaves its line so slowly that the arm still reads on it inside the corner, so for the fillet
  the arms are cut back to where a corner of its radius begins (`backTo`).
  The first version of this fix cut that outline in 60 of Lucide's 82 `file` icons, with a bump at
  both ends of the fold, while the mean ΔE of the family fell.
- Where a pair IS in line, the ink has the last word on it (`throughBridge`). A clipboard's board ends on
  the short side of its clip, which is two corner arcs and hardly any side. The board reads 18° from an
  arc, so it was joined to one of them and the clip was torn open, in all 28 clipboard icons. The way from the
  board into the arc cuts across paper: the distance transform is 30 px off a half-width there at 2048, with
  10.6 allowed. Between the two arcs it is at most 6. Only when the ink refuses the best pair are the
  three arms read again (`secondLook`), and the straightest other pair it accepts is taken, along the side
  that touches both arcs' circles (`sideBridge`). If it accepts none, the first pair stays.
- That second reading also goes right up to the nodes (`refineChain`'s `close`). A corner arc that starts
  beside a node had some points moved to the ridge and their neighbours not: a staircase. Near a node the
  flanks may belong to another stroke, so they count only where they add up to this stroke's own width.
  Reading EVERY chain that way was measured and is worse: at 512 px on 576 icons, 142 lost 0.01 ΔE and 55
  gained, because beside a page's fold the neighbouring stroke is just as wide.

### 51.3 What came up on the way

- **A corner under about 60° lost its apex**: its arms were read inside the bend. `cornerArm` reads
  them past it, no further than half way to the next corner, and only if the skipped points lie
  beside the side it found (a star's tip was cut across without that).
- **A short stroke past a corner was dropped as a tip spur**: both ends of a bin's lid
  (feather trash-2). `endsInInk` keeps a stub whose far end still has a full stroke of ink around it.
  On the bisector of an acute corner that is not enough, because a spur into a round corner has
  it too: such a stub must also show the stroke's own width along its length.
- **`dropEndHook` cut whole feet.** A hook ends in the cap's corner, half a width off the line. A
  chain that leaves the line by more is a foot.
- **`applyEnd` cut the side before the last corner**, because seen along a short foot that turns back
  the whole side lies past the end. It now drops no more than the read says was overshot.
- **A stroke cut back at a fill was bridged by a chord across paper** when the stretch it lost went
  round a bend (`BRIDGE_ARC`).
- **`la-hybrid`'s caption came back as strokes** once its "h" was drawn right, because the routing
  needs one broken letter. A row is now also a caption when a member misses 4% of its ink
  (`CAPTION_MISS`): the letters of that line miss 5.5%, and the worst mark in a row on 201 open icons 2.2%.
- **Ink that no stroke paints was lost.** Thinning grows a short branch toward every corner, so short
  branches are dropped, and the two ends of a dollar sign's bar are as short as that. `lostInk.ts` asks
  the ink instead: opened by a disc of 0.9 half-widths, what is left has had a full-width stroke in it,
  and the part of it that stands half a half-width out of the paint was lost. A round nub comes back as a short stroke, anything else
  as a fill. A small mark that lost a piece (0.35 half-widths is enough) goes to the fills whole, read
  before the nubs join: tabler's M in "BMP" had come back as an H.
- **A small arrowhead came back blunt.** Its arms are two widths long and for the first of them lie in
  the stem's ink. They are read from where they have settled on their line (`settledArm`), and the
  point goes where the lines meet if the ink is a stroke deep all the way there (`tipCorner`). That
  also draws `la-caps`' 14° miter tip, open since §39.4.
- **A bell lost its foot and its clapper.** The clapper leaves the bar and comes back to it, and the
  weld took the long way round for the link of a split crossing. Only the short way between two
  junctions can be that link.
- **A corner refused by the raster gets a second reading**: the arms at the zone, then a gentle arc by
  its own circle (a pie's slice, whose arc passes for straight over 0.75 widths). It has to land on
  0.95 of the full depth; at the first reading's 0.85 it made 13 of 840 icons worse and 10 better.
- **A loop is cut open inside a straight side** when the closed-loop fit breaks where a line meets an arc
  (`seamOnLine`), so those joins are tangent.

### 51.4 The solve: every node at once against the ink's edge

Everything above still reads each stroke off the skeleton, piece by piece. What it left were a blob on
a bell's foot, nodes in a folder's outline that no one drew, and 58 of 822 icons worse than before at
512 px. `solve.ts` runs after the assembly and asks the picture instead:

- **The edge** (`edge.ts`): every partly covered pixel is one point on the ink's boundary with its
  normal, to a few hundredths of a pixel. A stroke is right when each of its edge points lies half a
  width from its centre line.
- **The solve** moves all anchors, handles and the common width of one ink component together, by
  Gauss-Newton with robust weights that narrow from half a width to 6% of it. A step that leaves the
  edge less well met is taken back and tried shorter. Smooth joints keep one tangent, an end that stops on another
  stroke stays on it. Components are solved apart: together, a stroke was pulled to a mark it does not touch.
- **The nodes** (`solveNodes.ts`): one that the edge does not need is dropped, a side that bows gets a
  curve, a corner whose tip the ink misses gets one more. A knot of nodes is replaced by one corner, or by nothing
  (`unclumped`), if the picture is as good without it. The corner is tried with the curves beside it kept first: with
  straight sides only, a book's rounded spine came back as two chamfers.
- **The judge** (`paintError.ts`): the strokes are painted and compared with the raster. Up to five
  starts are tried while none is good; the assembly's strokes stay if none beats them. The two starts with
  round ends are for hooks that face each other across a gap: the ends had been read flat, half a
  width too long, and every other start joined them.
- **The worst spot** half a width across decides whether a small mark is told in strokes at all
  (`BROKEN_OFF`, 0.18 of it wrong). Tips of sharp corners and the corners of flat ends do not count.
- **Paper** (`offInk.ts`): a stretch of stroke over paper was drawn by a rule. It is cut out, and an end
  that stops at a fill goes under it. A pie slice inside a ring had the ring closed by a chord (ΔE 4.1 → 0.2).
- **Thinning** erased a stroke at exactly 45° whole: the cleanup of removable points walks in scan
  order, and on such a line every end becomes the next removable point. Its first pass keeps ends now.
- **In colour** a node goes where the ink changes (`cutAtInkChange`), a pixel under two strokes has no
  say in either's colour, and an outline tied to another ink at its corner is closed there (`closeLoop`).

### 51.5 Good on average, wrong in one place

The first version of the solve was better than main on 1197 of 1213 icons at 512 px and had notches in the small T of
`lucide-file-type`, waves in the loop of `la-cup` and a dent in a corner of `la-score`. Mean ΔE showed none
of it: the T is 1% of the picture. All three had the same cause. The assembly had joined the wrong arms or given two lines one
width, and the solve met the edge anyway, by running out along a line and back or by waving.

- **Other joins are tried** (`reknit.ts`): a hook is dropped or its end cut off, two strokes swap their
  halves, a loop is taken out, a knob becomes a dot, a stroke is cut at a sharp point. Two round ends that
  meet with no third there become one stroke with a corner again (`whole`).
- **A drawing has a price**: turning, folds and strokes count next to the painted error. Without it
  the line that runs out and back has the smaller error.
- **Every tile is held against itself** (`noWorse`): half a width across, none may get worse. Judged by
  the worst tile alone, a corner that was right paid for one that was wrong.
- **A width step ends a stroke** (`widthSteps`, `isStep`): a thick line that runs on as a thin one is two
  strokes, at a junction and at a plain corner. Both stretches must have a steady width, or the point of a
  wedge is split off.
- **Handles are held to their chord**, lightly. Strokes that still fold or leave a bad spot are solved again
  held five times as hard, and the cheaper of the two is kept. The hard value for every stroke broke
  shapes that were right (a shield's corner, a pencil).

Zoomed in, the corners of `la-score` were still wrong after that: an 8 px staff line meets a 12 px bar line, and each
came back with a hook of 1 to 2 px onto the other. It was listed as a known defect. 60 drawings of frames, angles,
bows and charts with two widths each (`la-rules` is one in the corpus) showed how common it is, and four things came of them:

- **Strokes of different widths that end at one corner are set onto it** (`corners`, `squared` in `reknit.ts`): the short
  tails go, each arm runs straight to where the lines cross, with one cap for both. A whole frame is tried at once
  first. A line has one cap for its two ends, so a corner put right alone makes the line's other corner worse.
- **A width step has a stretch in between that counts for neither side** (`widthSteps`). Round a corner the reading climbs
  over half a width, both sides came out unsteady, and a thin line was drawn as wide as the thick one it turns into.
- **An end that turns back on itself** is cut where it turns, and a flat one goes on by half a width (`unfolded`,
  `further`). The round join at the turn had stood in for the last of the ink.
- **Under a fill a stroke goes straight on** (`straightUnderFills`): a stem bent off to the middle of its note head.

| 60 drawings with two widths | ΔE mean | nodes | fills | over a gate limit |
|---|---|---|---|---|
| @512, before this → with it | 0.135 → 0.070 | 916 → 660 | 66 → 10 | 32 → 17 |

The app's own renderer was wrong about these too (`raster.ts`): it drew a whole disc at every vertex of a flattened curve, and the
one next to a flat end stuck out past it. The ΔE in the studio and `spot` here reported an error that is not in the
file. A round join is the arc on the outer side now (`test/raster-stroke.test.ts` holds it against resvg).

The scorer has two new gates for this. `spot` is the share of wrong paint in the worst square, 1/48 of the
picture wide (limit 0.3). `wiggle` is how far the traced strokes turn beyond the authored ones, with the places left
out where authored strokes meet end to end (limit 180°). Two cases fail them and are in KNOWN_DEFECTS:
`la-caps` (spot) and `la-cup` (wiggle), both @2048.

### 51.6 Numbers

The final code against main. "In view" are 1241 icons: Feather, Lucide, Tabler, Phosphor and the fixtures, most of them
looked at while this was written. "Unused" are 270 Tabler, Lucide and Feather icons drawn at random from
those whose name was in no list. "Other styles" are 135 more unused ones with the width set to 1 to 3 units (they are
drawn with 2), butt, round or square ends, miter, round or bevel corners, half of them turned by 5 to 85°. Nothing
was tuned on the last two. "Bad spot" counts icons with a square, 1/48 of the picture wide, that is more than 20% wrong.

| | icons | ΔE median | ΔE better / worse by 0.01 | bad spot | nodes | kinks | fills | over a gate limit |
|---|---|---|---|---|---|---|---|---|
| in view @2048 | 1241 | 0.486 → 0.013 | 1227 / 0 | 904 → 18 | 46155 → 22802 | 3274 → 257 | 591 → 345 | 943 → 289 |
| in view @512 | 1241 | 0.523 → 0.049 | 1222 / 1 | 931 → 29 | 26131 → 20545 | 2007 → 221 | 606 → 332 | 965 → 287 |
| unused @2048 | 270 | 0.499 → 0.015 | 268 / 0 | 196 → 7 | 9435 → 4401 | 609 → 17 | 94 → 66 | 193 → 48 |
| unused @512 | 270 | 0.490 → 0.057 | 262 / 2 | 200 → 8 | 5164 → 4154 | 429 → 11 | 96 → 67 | 201 → 47 |
| other styles @2048 | 135 | 0.232 → 0.029 | 129 / 0 | 103 → 34 | 4612 → 2849 | 344 → 13 | 69 → 70 | 105 → 76 |
| other styles @512 | 135 | 0.372 → 0.064 | 133 / 1 | 101 → 41 | 2664 → 2366 | 273 → 12 | 45 → 47 | 98 → 70 |

So the constants carry over to new icons of the usual style and only partly to other ones. What decides is the end and the width: at 512 px
a bad spot is left on 4 of 32 icons with round ends, 20 of 71 with butt and 17 of 32 with square ones, on 4 of 32 at width 1 and 12 of 20 at
width 3. Turning the icon makes no difference (22 of 68 against 19 of 67).

Against the first version of the solve, at 512 px: 217 icons better and 54 worse, bad spots 46 → 29, nodes
21337 → 20545. At 2048 (1213 icons): 65 better and 40 worse, nodes 22800 → 21882. The largest losses one can see
are the crossbar of `lucide-faucet` @2048 (0.08 → 0.26), which bows, and the W of `tabler-square-letter-w` @512.

Time, 12 unused icons one after the other, median: 0.17 s on main, 0.49 in the first version, 0.9 now at 512;
3.2, 5.9 and 7.0 s at 2048.

The tables below were measured on the first version of the solve, before §51.5.

1213 icons (all lists below, the clipboards and the ones drawn for the two reviews; 18 are synthetic
envelopes), scored against the authored paths. "Before" is this branch without the solve:

| | ΔE median | ΔE mean | better / worse by 0.01 | nodes | kinks | fills | over a gate limit |
|---|---|---|---|---|---|---|---|
| @2048, from main | 0.498 → 0.016 | 0.722 → 0.021 | 1199 / 0 | 44943 → 22800 | 3212 → 320 | 538 → 297 | 732 → 298 |
| @2048, from before | 0.094 → 0.016 | 0.144 → 0.021 | 1139 / 9 | 33063 → 22800 | 1243 → 320 | 613 → 297 | 492 → 298 |
| @512, from main | 0.533 → 0.054 | 0.759 → 0.061 | 1197 / 0 | 25267 → 20508 | 1982 → 276 | 553 → 293 | 745 → 313 |
| @512, from before | 0.290 → 0.054 | 0.321 → 0.061 | 1189 / 2 | 23964 → 20508 | 990 → 276 | 536 → 293 | 506 → 313 |

8 of the 9 and both of the 2 had a fill where they have strokes now; the largest loss is 0.043. Nine icons at
2048 and twelve at 512 fail a limit they met on main. On 12 icons, one at a time, the median trace goes from 3.0 to
5.5 s at 2048 and from 0.14 to 0.44 s at 512. The judge looks at every fourth pixel under a 171 px stroke (`stepOf`),
which changed no icon by 0.01; solving on every fourth edge point as well saved little more and made 128 worse.

The colour cases, ΔE this branch before → after the solve @2048: `cl-loops` 0.134 → 0.074; every other one is
at 0.033 or below. The studio's doodle goes 0.319 → 0.125 and sketch 1.52 → 1.36.

The rest of this section was measured before the solve (§51.1 to §51.3 alone).

Open stroke icons (Feather, Lucide, Tabler; Phosphor's stroke sources), traced as strokes at both of
the gate's resolutions, scored against the authored paths. "Sample" is the strokes-oss list (67 icons of
each of the first three sets), "unseen" 260 icons drawn for the review of the first version, the families
are every icon of that name. The second half of §51.3 was written with these lists in view.

| @2048 | icons | ΔE median | ΔE mean | better / worse by 0.01 | nodes | kinks | over a gate limit |
|---|---|---|---|---|---|---|---|
| sample | 201 | 0.433 → 0.090 | 0.683 → 0.139 | 183 / 2 | 7436 → 5605 | 434 → 126 | 100 → 64 |
| unseen | 260 | 0.464 → 0.093 | 0.711 → 0.141 | 239 / 2 | 9084 → 6790 | 644 → 230 | 120 → 84 |
| `file*` | 183 | 0.635 → 0.096 | 0.765 → 0.146 | 183 / 0 | 8479 → 5332 | 830 → 126 | 134 → 62 |
| `*dollar*` | 59 | 0.532 → 0.150 | 0.738 → 0.179 | 58 / 1 | 2820 → 2019 | 95 → 41 | 50 → 16 |
| `bell*` | 35 | 0.845 → 0.156 | 1.562 → 0.162 | 35 / 0 | 1450 → 1340 | 84 → 38 | 27 → 27 |

| @512 | icons | ΔE median | ΔE mean | better / worse by 0.01 | nodes | kinks | over a gate limit |
|---|---|---|---|---|---|---|---|
| sample | 201 | 0.446 → 0.269 | 0.702 → 0.314 | 149 / 13 | 3796 → 3625 | 305 → 140 | 104 → 70 |
| unseen | 260 | 0.510 → 0.308 | 0.735 → 0.322 | 210 / 20 | 5050 → 5036 | 387 → 167 | 135 → 96 |
| `file*` | 183 | 0.695 → 0.228 | 0.805 → 0.290 | 180 / 2 | 5243 → 4374 | 254 → 159 | 130 → 67 |
| `*dollar*` | 59 | 0.578 → 0.375 | 0.801 → 0.382 | 45 / 11 | 1655 → 1456 | 67 → 26 | 52 → 16 |
| `bell*` | 35 | 0.759 → 0.330 | 1.470 → 0.390 | 34 / 0 | 848 → 810 | 64 → 15 | 20 → 11 |

The families overlap and hold 18 synthetic envelopes. Over the 822 distinct real icons 775 are better and 6 worse at
2048 (the largest loss is 0.043), 678 and 58 at 512
(lucide traffic-cone 0.536 → 0.770, file-type 0.397 → 0.603, sigma-square 0.127 → 0.306). At each size
11 icons fail a limit that they met before and about 200 the other way round. A trace takes about 1.16
times as long (12 icons, both versions in one process, best of three).

The tables were measured before a pair in line was held against the ink (§51.2, last two points).
That rule changes 46 of 1213 icons at 512 px and 45 at 2048. "Others" are the lists above and the ones
drawn for the second review, without the clipboards; kinks and ΔE are main → without the rule → with it:

| | icons | kinks | nodes | ΔE mean | better / worse by 0.01 |
|---|---|---|---|---|---|
| `*clipboard*` @2048 | 28 | 93 → 275 → 56 | 1279 → 1238 → 873 | 1.025 → 0.299 → 0.135 | 28 / 0 |
| `*clipboard*` @512 | 28 | 129 → 60 → 23 | 689 → 727 → 676 | 1.112 → 0.483 → 0.375 | 28 / 0 |
| others @2048 | 1185 | 3119 → 968 → 895 | 43664 → 31825 → 31646 | 0.715 → 0.140 → 0.138 | 17 / 0 |
| others @512 | 1185 | 1853 → 930 → 882 | 24578 → 23237 → 23166 | 0.750 → 0.317 → 0.315 | 15 / 2 |

The two are Phosphor's hard-hat (0.385 → 0.539, but its 6 kinks are gone and the brim is one stroke again)
and Lucide's image-plus (0.335 → 0.388: the bump at its lower left went, its right side bows by a pixel).

The final code against main, on the 822 and on 290 icons that were in no list while the engine was written (they were
drawn for the second review; the ink check on a pair in line is the one change made after they were measured):

| | icons | ΔE median | ΔE mean | better / worse by 0.01 | nodes | kinks | over a gate limit |
|---|---|---|---|---|---|---|---|
| in view @2048 | 822 | 0.529 → 0.097 | 0.738 → 0.139 | 775 / 6 | 31999 → 23210 | 2393 → 660 | 514 → 327 |
| in view @512 | 822 | 0.576 → 0.294 | 0.767 → 0.317 | 679 / 58 | 18086 → 16840 | 1305 → 638 | 523 → 339 |
| unused @2048 | 290 | 0.452 → 0.085 | 0.732 → 0.153 | 265 / 4 | 9916 → 7451 | 650 → 230 | 171 → 121 |
| unused @512 | 290 | 0.527 → 0.296 | 0.800 → 0.341 | 228 / 29 | 5580 → 5501 | 488 → 209 | 179 → 128 |

The line-art gate: `la-y-corner` and `la-caps` leave KNOWN_DEFECTS at both sizes, `la-score` at 512, `lucide-star`
with the solve. New cases: `lucide-mail-open`, `lucide-file-text`, `la-fold`, `la-nubs`,
`la-mid-corner`, `lucide-clipboard`.

### 51.7 What is left

- **Thick lines with square or butt ends** (§51.6): an arrowhead's arm stops short, two letters that touch are guessed.
  Why has not been looked into.
- Two widths at one corner when the one is more than about 2.5 times the other, or when the ends are square: 17 of
  the 60 drawings still miss a limit. Under 3 px of width no corner is set (the app enlarges such art first).
- A miter corner over its limit, or any sharp corner beside a tight curve, comes back round (`la-caps`, `timeline`).
- Small stars and other tight points beside each other (tabler `camera-star`, `device-tablet-star`, lucide
  `astroid`): 3 to 6 kinks where a fill had none.
- The tip of lucide `radical` at 2048 is a little lumpy: a 10 px corner arc under a 171 px stroke.
- `brand-livewire`, `flower-off`, `html`: petals and letters that share their ink are still partly guessed.
- The three pink rings over a fourth (`cl-loops`) keep some 20 nodes around two crossings.
- A stroke trace at 2048 takes about 4 s longer than on main.

Gate: `test/centerline-gate.test.ts` (KNOWN_DEFECTS: the two of §51.5) and the tests of `test/centerline-engine.test.ts` and
`test/colour-strokes.test.ts`. Pair: `before-stroke-junctions` ⇄ `after-stroke-junctions`; only
the `line` and `cline` lanes can move.

## 52. "Trace worker failed": what a worker's failure looks like, and which ones the app can fix (#77, 2026-12-27)

Not a tracer change: no lane moves. The report was one line, `Error: Trace worker failed`, from
Chrome 154 on Android with a 1024×1024 PNG, gradients on, stacked. That string was the client's
fallback for an `error` event without a message, so the question was which failures send one.

### 52.1 What the page is told

One module worker per row, production-like server on localhost, Chrome 159 on Windows. The
rows marked * were repeated in Chromium 153 and 156, Firefox 162 and WebKit 27.2, with the same
event type.

| what goes wrong | what the page gets |
|---|---|
| server answers the missing file with the app's HTML, 200 * | plain `Event`, no message |
| connection dropped * | plain `Event`, no message |
| 404, browser offline, failing static import, syntax error | plain `Event`, no message |
| blocked by `worker-src` | plain `Event`, no message |
| uncaught throw *, stack overflow, bad array length | `ErrorEvent` with the thrown message |
| `ArrayBuffer` allocation fails | `ErrorEvent`, "Array buffer allocation failed" (Firefox gave nothing in 15 s, WebKit not run) |
| JS heap exhausted | nothing: the page's process dies with the worker |

So the reported string means the worker's script did not load, or was not allowed to. It was not memory: a failed
buffer is a `RangeError` the worker catches and names, and an exhausted heap takes the tab down
before anything can be reported (measured without a debugger attached: with one, Chrome pauses
there instead). For scale, that trace peaks at 480 to 626 MB of private memory in the renderer
(petals 576, nebula 626, freeform-blend 480; 1024², gradients, stacked, desktop Chrome). A phone
was not measured.

### 52.2 Which of them it was

Not pinned. A page left open across a deploy, the first suspect, does not fit: the reported
build (3644484) was deployed on 8 December and was still the live one when the report was filed
the next day. What is left is a connection that dropped, or this, which was a real bug:

**The service worker stored HTML as the tracer.** The host answers a file it does not have with
200 and the app's HTML. `serveAsset` refused to cache that; `install` checked `response.ok`
only. If one file is missing for the moment the precache is filled (a deploy going out), the
HTML is kept under the script's URL and served cache-first: every trace fails with exactly the
reported line, and so does every trace after a reload, until the next build. Reproduced against
the production build; whether the reporter was in that state is unknown.

### 52.3 What changed

* `src/lib/worker/workerJob.ts` runs the trace, analyze and score jobs. On a load failure it
  fetches the script once to see what its URL answers, then retries (after 0.4 s and 1.5 s, or at once when
  the script is back), three tries in all. HTML or a 404 is not retried: only a reload finds a
  build that exists. `messageerror` ends the job on both sides; before, it hung.
* The failure has a kind (`unreachable`, `outdated`, `blocked`, `memory`, `unreadable`,
  `threw`), and the report's error line says which, what the URL answered, how many tries, and
  whether a service worker was active. A throw keeps the worker's own name and stack.
* The studio says what to do instead of "try other settings": Reload, or Try again.
* The service worker neither stores nor serves HTML under a file's URL.
* Reload fetches the newer build first (`newerBuild`, `src/pwa/handover.ts`): the old service
  worker answers a plain reload from the old shell, with the same file missing.

The production build before and after, a phone-sized page, the same faults (`petals`, 1024²):

| fault | before | after |
|---|---|---|
| connection gone for 1.2 s | failed | traced |
| connection gone | failed, "try other settings" | "check your connection", Try again traces once it is back |
| worker file gone from the server | failed, "try other settings" | "Reload to continue" |
| …and a new build is live, service worker on | failed | Reload lands on the new build and traces |
| HTML during the precache | failed, and again after a reload | traced |
| `worker-src 'none'` | failed, "try other settings" | says the browser did not start the worker |

Not done: tracing on the main thread when the worker cannot load. The code is in the page's
bundle, but the same traces took 6 to 16 s on a desktop, with the page frozen and Stop dead.

Gates: `test/worker-client.test.ts` (fake `Worker` and `fetch`, every row above, abort in each
phase), `test/pwa-shell-redirect.test.ts`, `test/pwa-handover.test.ts`, `test/failure-notice.test.ts`.
