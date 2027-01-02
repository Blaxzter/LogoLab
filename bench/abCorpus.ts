// The Feature-A/B corpus + snapshot contract, in a form BOTH the Node snapshot
// writer and the browser view import — the same trick truthCorpus.ts plays, and
// for the same reason: a view that re-declares the case list can silently drift
// from what `pnpm gen:absnapshot` actually snapshots.
//
// ---------------------------------------------------------------------------
// What a snapshot is, and the rule that makes it comparable
//
// A snapshot freezes the tracer's OUTPUT at a chosen git revision so a later
// working tree can be judged against it visually (/labs/ab → "Vs snapshot").
// The confound to kill is the INPUT: the browser rasterizes SVG with canvas,
// the Node writer with resvg, and the two produce different pixels — a delta
// between the panels would then be "resvg vs canvas", not "old code vs new".
// So the writer stores THE EXACT PIXELS IT TRACED (a PNG per case) next to the
// traced SVGs, and the view traces the live code FROM THAT STORED PNG. One
// input file, two code revisions — the only remaining wobble is the browser's
// canvas PNG decode (±1 on a handful of partial-alpha pixels; the aurora
// caveat in docs/labs.md), which is orders of magnitude below re-rasterizing.
// ---------------------------------------------------------------------------

import type { VectorizeOptions } from '../src/types'
import { RASTER_MAX_DIM, RASTER_MAX_DIM_FLAT } from '../src/lib/traceInput/traceCaps.ts'
import { decideInkMode, type ImageDataLike } from '../src/lib/traceInput/ink.ts'

/** One A/B case. `path` is repo-relative — under public/ for the fixture lane, so the
 *  Node writer can read the file and the browser can fetch it (abUrl); the GALLERY lane
 *  points outside public/ and is resolved differently per consumer (see AB_LOGOS). */
export interface AbCorpusCase {
  /** Stable file-safe id — snapshot filenames derive from it. */
  id: string
  /** Display name (⟐ marks the handcrafted edge cases, ◆ the gallery marks). */
  name: string
  path: string
  kind: 'svg' | 'png'
  /** Composite the rasterized input on this colour instead of leaving it transparent.
   *  The gallery lane sets 'white' because /labs/gallery does — a brand mark on
   *  transparency is a different tracing problem from the one you looked at. */
  background?: string
  /** Which trace lanes this case runs in; absent ⇒ the colour lanes + mono
   *  (`DEFAULT_CASE_LANES`). The ⌇ line-art cases run mono + line only: a stroked
   *  fixture through the gradient lane is a stamp's slowest minute for nothing. */
  lanes?: AbLaneKey[]
  /** Trace at this many px instead of each lane's own size (a listed icon, see AbListedCase). */
  res?: number
}

/**
 * One entry of a LIST: cases that are in no corpus, stamped with `--list <file.json>`. What a
 * change does to the icon somebody reported, or to twenty nobody tuned on, belongs in the lab
 * with its zoom and heat, but not in the corpus every stamp traces. The stamp carries all the lab
 * needs, so the files can lie anywhere on this machine.
 */
export interface AbListedCase {
  id: string
  /** Absolute, or relative to the repo. */
  file: string
  name?: string
  /** Rows of one group stand under one heading, in list order. */
  group?: string
  note?: string
  /** Trace size in px (default: each lane's own). */
  res?: number
  /** Default: the centreline lane alone. */
  lanes?: AbLaneKey[]
  /** Where "Zoom to change" looks, as [x, y, size] in shares of the width; default: where the two
   *  traces differ most. */
  focus?: [number, number, number]
}

export const AB_CORPUS: AbCorpusCase[] = [
  { id: 'orbit', name: 'orbit (ring)', kind: 'svg', path: 'public/examples/orbit.svg' },
  { id: 'bloom', name: 'bloom (crossings)', kind: 'svg', path: 'public/examples/bloom.svg' },
  { id: 'outline', name: 'outline', kind: 'svg', path: 'public/examples/outline.svg' },
  { id: 'summit', name: 'summit', kind: 'svg', path: 'public/examples/summit.svg' },
  { id: 'aurora', name: 'aurora', kind: 'svg', path: 'public/examples/aurora.svg' },
  { id: 'nebula', name: 'nebula', kind: 'png', path: 'public/examples/nebula.png' },
  { id: 'petals', name: 'petals', kind: 'png', path: 'public/examples/petals.png' },
  {
    id: 'bg-ramp',
    name: '⟐ bg-ramp — posterization bands',
    kind: 'svg',
    path: 'public/examples/edge-cases/bg-ramp.svg',
  },
  {
    id: 'bg-ramp-twin',
    name: '⟐ bg-ramp-twin — colour-class DELETE risk',
    kind: 'svg',
    path: 'public/examples/edge-cases/bg-ramp-twin.svg',
  },
  {
    id: 'cross-bars',
    name: '⟐ cross-bars — junction cluster (weld)',
    kind: 'svg',
    path: 'public/examples/edge-cases/cross-bars.svg',
  },
  {
    id: 'concentric',
    name: '⟐ concentric — circle/concentric snap',
    kind: 'svg',
    path: 'public/examples/edge-cases/concentric.svg',
  },
  {
    id: 'hairlines',
    name: '⟐ hairlines — sub-pixel strokes',
    kind: 'svg',
    path: 'public/examples/edge-cases/hairlines.svg',
  },
  {
    id: 'aa-seam',
    name: '⟐ aa-seam — nearest-colour crispness',
    kind: 'svg',
    path: 'public/examples/edge-cases/aa-seam.svg',
  },
  {
    id: 'checker',
    name: '⟐ checker — high-frequency aliasing',
    kind: 'svg',
    path: 'public/examples/edge-cases/checker.svg',
  },
  {
    id: 'scale-blind',
    name: '⟐ scale-blind — scale-relative snap ε (§10.1)',
    kind: 'svg',
    path: 'public/examples/edge-cases/scale-blind.svg',
  },
  {
    id: 'radial-glow',
    name: '⟐ radial-glow — 2-D gradient field',
    kind: 'svg',
    path: 'public/examples/edge-cases/radial-glow.svg',
  },
  {
    id: 'freeform-blend',
    name: '⟐ freeform-blend — a blend in several directions (#65)',
    kind: 'svg',
    path: 'public/examples/edge-cases/freeform-blend.svg',
  },
  {
    id: 'thin-grid',
    name: '⟐ thin-grid (512 PNG): 1.4px grid lines in colour art (#67)',
    kind: 'png',
    path: 'public/examples/edge-cases/thin-grid.png',
  },
  {
    id: 'thin-table',
    name: '⟐ thin-table (512 PNG): one-pixel lines on the pixel grid (#67)',
    kind: 'png',
    path: 'public/examples/edge-cases/thin-table.png',
  },
  {
    id: 'gradient-flat',
    name: '⟐ gradient-flat — render gate',
    kind: 'svg',
    path: 'public/examples/edge-cases/gradient-flat.svg',
  },
  {
    id: 'sharp-star',
    name: '⟐ sharp-star — corner detection',
    kind: 'svg',
    path: 'public/examples/edge-cases/sharp-star.svg',
  },
  {
    id: 'flute-flat',
    name: 'flute (flat twin) — near-colour pair ΔE 4.5',
    kind: 'svg',
    path: 'public/corpus/fluent/flat/flute.svg',
  },
  {
    id: 'wedge-counter',
    name: '⟐ wedge-counter — converging counter wedge (§15.8)',
    kind: 'svg',
    path: 'public/examples/edge-cases/wedge-counter.svg',
  },
  {
    id: 'border-cross',
    name: '⟐ border-cross — art meeting the canvas edge, with an interior twin (#9)',
    kind: 'svg',
    path: 'public/examples/edge-cases/border-cross.svg',
  },
  {
    id: 'seam-corner',
    name: '⟐ seam-corner — a seam ending ON a corner (§17)',
    kind: 'svg',
    path: 'public/examples/edge-cases/seam-corner.svg',
  },
  {
    id: 'acute-counter',
    name: '⟐ acute-counter — apex reconstructed past the ink (§18)',
    kind: 'svg',
    path: 'public/examples/edge-cases/acute-counter.svg',
  },
  {
    id: 'letter-joins',
    name: '⟐ letter-joins — curved-arm corner apex (§19)',
    kind: 'svg',
    path: 'public/examples/edge-cases/letter-joins.svg',
  },
  {
    id: 'peak-drop',
    name: '⟐ peak-drop — small isolated features under the despeckle floor (§20)',
    kind: 'svg',
    path: 'public/examples/edge-cases/peak-drop.svg',
  },
  {
    id: 'smooth-radii',
    name: '⟐ smooth-radii — no authored corners; the kink gate (§23)',
    kind: 'svg',
    path: 'public/examples/edge-cases/smooth-radii.svg',
  },
  {
    id: 'corner-turns',
    name: '⟐ corner-turns — authored-turn sweep, the detector’s turn reading (§22)',
    kind: 'svg',
    path: 'public/examples/edge-cases/corner-turns.svg',
  },
  {
    id: 'round-polys',
    name: '⟐ round-polys — rounded rects, stadiums, a pin; and the discs / sectors that are not (§42)',
    kind: 'svg',
    path: 'public/examples/edge-cases/round-polys.svg',
  },
  {
    id: 'dot-ladder',
    name: '⟐ dot-ladder — 5–32px discs vs squares/diamonds/triangles, the small-disc veto',
    kind: 'svg',
    path: 'public/examples/edge-cases/dot-ladder.svg',
  },
  {
    id: 'shaded-ink',
    name: '⟐ shaded-ink — one ink, soft shading; the colour path carves it (#15)',
    kind: 'svg',
    path: 'public/examples/edge-cases/shaded-ink.svg',
  },
  {
    id: 'annulus',
    name: '⟐ annulus — hole winding + alpha',
    kind: 'svg',
    path: 'public/examples/edge-cases/annulus.svg',
  },
  {
    id: 'ring-cross',
    name: '⟐ ring-cross — interlocking annuli; co-circular snap across crossings (#10)',
    kind: 'svg',
    path: 'public/examples/edge-cases/ring-cross.svg',
  },
  {
    id: 'overlap',
    name: '⟐ overlap — layer decomposition',
    kind: 'svg',
    path: 'public/examples/edge-cases/overlap.svg',
  },
]

// ---------------------------------------------------------------------------
// The GALLERY lane — real brand marks, the art the defects are actually reported on
//
// The fixtures above are handcrafted to isolate one mechanism each, which is what makes
// them good gates and bad evidence: they are already "good enough" long before the real
// art is. /labs/gallery is where a change gets judged on marks a person recognizes, so
// the A/B stamp covers a slice of that corpus too.
//
// Those SVGs live in examples/logos/ and are GIT-IGNORED (trademarks — see
// examples/logos/README.md, `npm run fetch:logos` rehydrates them), so this file names
// them and each consumer resolves them its own way: the writer reads the filesystem and
// SKIPS what isn't there, the browser joins against bench/logoCorpus's import.meta.glob
// bundle. Neither errors when the corpus was never fetched — the lane just goes empty.
// Nothing derived from them may be committed (see test/ab-snapshots/README.md).
//
// Twelve, not 152: every case is traced twice per stamp and once more per lab run, and a
// stamp that takes five minutes stops being run before a change. They are picked to span
// the tracer's failure families, one line each. Editing this list is the intended way to
// look at a different mark — `pnpm gen:absnapshot <name> --logos <a,b|all>` overrides it
// for one run without touching the file.
// ---------------------------------------------------------------------------

export interface AbLogoCase {
  /** Filename inside examples/logos/. */
  file: string
  /** What this mark is here to catch. */
  why: string
}

export const AB_LOGOS: AbLogoCase[] = [
  { file: 'affinity-designer.svg', why: 'ramp posterized into bands whose seams land on real edges (§14)' },
  { file: 'instagram.svg', why: 'a 2-D gradient field under a ring + dot — banding vs circle snap' },
  { file: 'firefox.svg', why: 'dense multi-stop gradients, soft flame edges — the ramp family at its worst' },
  { file: 'chrome.svg', why: 'three colour wedges meeting concentric discs — junction crossings' },
  { file: 'olympic-rings.svg', why: 'five overlapping thin rings — arc snap + crossing junctions' },
  { file: 'mastercard.svg', why: 'two overlapping discs with a blended intersection' },
  { file: 'ibm.svg', why: 'the 8-bar mark — sub-pixel horizontal hairlines' },
  { file: 'fedex.svg', why: 'letterform corners in a wordmark — corner recovery' },
  { file: 'coca-cola.svg', why: 'a long flowing script — node parsimony on smooth strokes' },
  { file: 'nike.svg', why: 'one big swoosh with a cusp at the tip' },
  { file: 'mercedes-benz.svg', why: 'a thin ring with three spokes into one centre junction' },
  { file: 'android.svg', why: 'flat art with rounded bar caps and small dots' },
]

/** `affinity-designer.svg` → `Affinity Designer`. */
const logoTitle = (file: string): string =>
  file
    .replace(/\.svg$/, '')
    .split('-')
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ')

/** The gallery lane as corpus cases. `id` is prefixed so it can never collide with a
 *  fixture id, and the path is repo-relative but OUTSIDE public/ — `abUrl` does not
 *  apply to these; the browser feeds their markup in directly. */
export const AB_LOGO_CASES: AbCorpusCase[] = AB_LOGOS.map((l) => ({
  id: `logo-${l.file.replace(/\.svg$/, '')}`,
  name: `◆ ${logoTitle(l.file)} — ${l.why}`,
  kind: 'svg',
  path: `examples/logos/${l.file}`,
  background: 'white',
}))

// ---------------------------------------------------------------------------
// The LINE-ART lane — stroked art for the CENTRELINE tracer (src/lib/trace/centerline/)
//
// Generated by bench/genLineArt.ts into public/examples/line-art/, and authored with
// STROKES on purpose: for a centreline tracer the `d` is the answer and `stroke-width`
// the second answer, which is exactly what makes these files unscorable for the outline
// lanes (svgGround refuses strokes) and exact ground truth for bench/lineArtGround.ts.
// ⌇ marks the synthetic one-mechanism cases, ◎ the real Lucide icons (ISC).
//
// They run in TWO trace lanes only: `mono` (the outline the app draws today, for the
// side-by-side) and `line` (the centreline engine). A `--logos`-style override is not
// needed: the lane is small and every case is cheap.
// ---------------------------------------------------------------------------

const lineArt = (id: string, name: string): AbCorpusCase => ({
  id,
  name,
  kind: 'svg',
  path: `public/examples/line-art/${id}.svg`,
  background: 'white',
  lanes: ['mono', 'line'],
})

export const AB_LINE_ART_CASES: AbCorpusCase[] = [
  lineArt('la-polylines', '⌇ la-polylines — zigzag corners 30–110°, an L (miter, butt), a staircase (square caps)'),
  lineArt('la-curves', '⌇ la-curves — double S, sine wave, self-crossing loop, spiral; no authored corners'),
  lineArt('la-junctions', '⌇ la-junctions — T, Y, X at 90° and 33°, # grid, asterisk, K'),
  lineArt('la-loops', '⌇ la-loops — closed strokes: circle, rounded square, triangle, figure-8'),
  lineArt('la-widths', '⌇ la-widths — one S at 2–18 px, a lollipop and a stroke leaving a filled square'),
  lineArt('la-caps', '⌇ la-caps — butt / round / square caps; miter / round / bevel joins; an over-limit miter'),
  lineArt('la-score', '⌇ la-score — sheet music: 2 px staff, stems into FILLED note heads, a slur'),
  lineArt('la-rules', '⌇ la-rules — strokes of two widths that end at one corner: a ruled table, a stem into a bow'),
  lineArt('la-hairline', '⌇ la-hairline — 1–2.5 px strokes at and below the sub-pixel floor'),
  lineArt('la-hub', '⌇ la-hub — a windmill hub: four sails meet a small ring in V pairs ON the ring'),
  lineArt('la-cup', '⌇ la-cup — a trophy crossed by a putter: crossings beside a junction and a curve'),
  lineArt('la-stubs', '⌇ la-stubs — faint texture on thick strokes (no stubs) beside dashes and dots (kept)'),
  lineArt('la-arrows', '⌇ la-arrows — thick arrowheads: arms 2–3 widths long meet a stem at one tip'),
  lineArt(
    'la-y-corner',
    '⌇ la-y-corner — an envelope whose V ends ON the rounded corners: Y junctions nothing runs through',
  ),
  lineArt('la-mid-corner', '⌇ la-mid-corner — an envelope whose V lands in the middle of its rounded corners (#69)'),
  lineArt('la-fold', '⌇ la-fold — a page with a sharp fold: three arms, none in line, the outline one stroke (#69)'),
  lineArt('la-nubs', '⌇ la-nubs — a dollar bar half a width out of its S, a loop under a bar (#69)'),
  lineArt('la-hybrid', '⌇ la-hybrid — a QR-like block (fills) beside clean strokes (strokes)'),
  lineArt('lucide-house', '◎ Lucide house — a door inside a roof: a closed outline with a T on each side'),
  lineArt('lucide-bell', '◎ Lucide bell — one long symmetric sweep, a tiny clapper arc'),
  lineArt('lucide-settings', '◎ Lucide settings — a 12-lobed gear outline around a small circle'),
  lineArt('lucide-search', '◎ Lucide search — a stroke leaving a ring tangentially'),
  lineArt('lucide-mail', '◎ Lucide mail — a rounded rect crossed by a V: three junctions on one edge'),
  lineArt(
    'lucide-mail-open',
    '◎ Lucide mail-open — an envelope whose flap meets its sides where the rounded corners begin (#69)',
  ),
  lineArt('lucide-file-text', '◎ Lucide file-text — a page whose outline bends through a small arc at its fold (#69)'),
  lineArt(
    'lucide-clipboard',
    '◎ Lucide clipboard — a board whose outline ends on the short sides of its clip, all corner arc (#69)',
  ),
  lineArt('lucide-heart', '◎ Lucide heart — one closed curve with one sharp cusp'),
  lineArt('lucide-git-branch', '◎ Lucide git-branch — three small rings joined by short runs'),
  lineArt('lucide-shopping-cart', '◎ Lucide shopping-cart — two solid dots under an open polyline'),
  lineArt('lucide-umbrella', '◎ Lucide umbrella — a scalloped arc, a stem through it, a hooked handle'),
  lineArt('lucide-map-pin', '◎ Lucide map-pin — a teardrop with a small ring inside'),
  lineArt('lucide-camera', '◎ Lucide camera — a ring inside a closed rounded outline'),
  lineArt('lucide-star', '◎ Lucide star — ten sharp corners on one closed polyline'),
]

// ---------------------------------------------------------------------------
// The COLOUR line-art lane — several inks, for Strokes in Colour (centerline/colour.ts)
//
// bench/genLineArt.ts writes these into public/examples/colour-line-art/ (their own dir:
// the mono gate and lineArtGround read every line-art case as ONE ink), plus the Doodle
// example PNG. They run in `flat` (the colour outline the app draws with Strokes off, for
// the side-by-side) and `cline` (the centreline engine in colour).
// ---------------------------------------------------------------------------

/** `background: null` keeps the raster transparent (an explicit `undefined` would take the default). */
const colourLineArt = (id: string, name: string, background: string | null = 'white'): AbCorpusCase => ({
  id,
  name,
  kind: 'svg',
  path: `public/examples/colour-line-art/${id}.svg`,
  ...(background ? { background } : {}),
  lanes: ['flat', 'cline'],
})

export const AB_COLOUR_LINE_CASES: AbCorpusCase[] = [
  colourLineArt('cl-crossings', '⌇ cl-crossings — two inks crossing at 90° and 33°, a # of red rows over blue columns'),
  colourLineArt(
    'cl-ties',
    '⌇ cl-ties — one ink tied to a shape of another: kite + string, balloon + tail, a two-ink T',
  ),
  colourLineArt(
    'cl-handover',
    '⌇ cl-handover — a colour change with NO node (known limit: majority ink), and one at a corner',
  ),
  colourLineArt('cl-paper', '⌇ cl-paper — white and yellow inks on a navy paper, crossing'),
  colourLineArt(
    'cl-transparent',
    '⌇ cl-transparent — white, red and blue inks on TRANSPARENCY (coverage from alpha)',
    null,
  ),
  colourLineArt('cl-loops', '⌇ cl-loops — interlocked rings, petals over a centre ring (weak in mono too)'),
  colourLineArt('cl-lucide-mail', '◎ Lucide mail in colour — a blue envelope crossed by a red V'),
  colourLineArt('cl-lucide-git-branch', '◎ Lucide git-branch in colour — rings and runs in four inks'),
  colourLineArt('cl-lucide-search', '◎ Lucide search in colour — a blue ring, a dark handle leaving it'),
  colourLineArt('cl-lucide-umbrella', '◎ Lucide umbrella in colour — a red canopy, a dark stem through it'),
  colourLineArt('cl-lucide-camera', '◎ Lucide camera in colour — a dark body, a blue lens ring inside'),
  {
    id: 'doodle',
    name: '◎ doodle (example PNG) — kite, sun, mountains, waves in five inks',
    kind: 'png',
    path: 'public/examples/doodle.png',
    lanes: ['flat', 'cline'],
  },
]

/**
 * THE LANES A STAMP FREEZES — each traced at the resolution PRODUCTION uses for that kind
 * of art (src/lib/traceInput/traceCaps.ts), rather than one convenient number for all of them.
 *
 * Judging the tracer at a resolution the app never runs measures code that does not ship:
 * displacement, corner windows and the fit are NOT scale-invariant (§12, §30, and the @512
 * witness corners in KNOWN_DEFECTS), so a change that only bites at the flat cap was
 * invisible to a stamp frozen at 512. The reverse waste is just as real — the gradient lane
 * is most of a stamp's cost, and production caps gradient/photo at RASTER_MAX_DIM to bound
 * the Step-3c merge, so tracing it larger buys minutes and nothing else.
 *
 * MONO IS ITS OWN LANE, not a subset of the flat one. `mode: 'mono'` returns from traceImage
 * before segmentation: threshold → a two-label map (mono.ts) → the planar tracer
 * (beautify.ts). The colour lanes pin `engine: 'planar'`, whose geometry path routes around
 * BOTH of those modules — so the two files mono is made of were the two a stamp never
 * executed, and a mono-side change showed up as an all-green corpus.
 */
export interface AbLane {
  key: 'flat' | 'grad' | 'mono' | 'line' | 'cline' | 'stack'
  /** What the A/B view calls this lane in a badge or a panel title. */
  label: string
  /** Long side (px) of the raster this lane traces. */
  res: number
  /** Merged over DEFAULT_VECTORIZE_OPTIONS + `engine: 'planar'` by the writer and the view,
   *  which must agree exactly or the comparison is not code-vs-code. */
  opts: Partial<VectorizeOptions>
  /** Options this lane can only decide FROM THE RASTER, resolved on the same pixels it
   *  traces and merged last. Mono's cut is the case: production does not trace at a fixed
   *  threshold, it asks the ink probe (src/lib/traceInput/ink.ts) where the ink ends and the paper
   *  begins — so a lane pinned to 128 would freeze a trace no user ever gets, and would
   *  leave ink.ts as uncovered as the mono path itself was. */
  resolve?: (pixels: ImageDataLike) => Partial<VectorizeOptions>
}

export type AbLaneKey = AbLane['key']

export const AB_LANES: AbLane[] = [
  { key: 'flat', label: 'gradients off', res: RASTER_MAX_DIM_FLAT, opts: { gradients: false } },
  { key: 'grad', label: 'gradients on', res: RASTER_MAX_DIM, opts: { gradients: true } },
  {
    key: 'mono',
    label: 'mono',
    res: RASTER_MAX_DIM_FLAT,
    opts: { mode: 'mono' },
    // `colorMode: 'mono'` forces the mono branch and asks the probe only WHERE to cut and
    // which side is ink — the same call /vectorize makes once the user picks Mono. `recolor`
    // is deliberately dropped: it repaints the result and would make the lane's diff read
    // colour changes as geometry ones.
    resolve: (px) => {
      const plan = decideInkMode(px, 128, { colorMode: 'mono' })
      return { threshold: plan.threshold, invert: plan.invert }
    },
  },
  {
    // The CENTRELINE engine: mono's cut, traced as strokes (src/lib/trace/centerline/).
    // The flat cap, like mono: the lane shows what the app does, and the app traces a
    // line-art upload at its own size times the mono upscale, never smaller. It ran at
    // 512 for its first day (where the fixtures' widths span 2–18 px), and a 512 trace
    // stretched into a 2048 row read as a bad tracer — a note head 12 px wide traced as a
    // four-corner polygon beside mono's smooth ellipse from 48 px.
    key: 'line',
    label: 'centreline',
    res: RASTER_MAX_DIM_FLAT,
    opts: { mode: 'mono', centerline: true },
    resolve: (px) => {
      const plan = decideInkMode(px, 128, { colorMode: 'mono' })
      return { threshold: plan.threshold, invert: plan.invert }
    },
  },
  {
    // The centreline engine in COLOUR (centerline/colour.ts): the inks folded into one
    // coverage cut, each stroke painted in the ink it runs through. The flat cap, because
    // rasterCapFor treats Strokes as flat paint whatever the gradients toggle says.
    key: 'cline',
    label: 'colour strokes',
    res: RASTER_MAX_DIM_FLAT,
    opts: { mode: 'color', gradients: false, centerline: true },
  },
  {
    // The flat lane with `layering: 'stacked'` (src/lib/trace/planarStack.ts): the same
    // edges re-layered so a shape paints under the shapes in front of it. Rendered it
    // should match the flat lane (minus the tiled seams); what moves is the item list.
    key: 'stack',
    label: 'stacked',
    res: RASTER_MAX_DIM_FLAT,
    opts: { gradients: false, layering: 'stacked' },
  },
]

/** The lanes a case runs in when it does not say (`AbCorpusCase.lanes`). */
export const DEFAULT_CASE_LANES: AbLaneKey[] = ['flat', 'grad', 'mono', 'stack']

/** The trace lanes of a case. */
export const caseLanes = (c: Pick<AbCorpusCase, 'lanes'>): AbLane[] =>
  AB_LANES.filter((l) => (c.lanes ?? DEFAULT_CASE_LANES).includes(l.key))

/** The PRIMARY raster — the largest lane resolution, stored as `<id>.png`. A lane that
 *  traces something smaller stores its own `<id>.r<res>.png` beside it. (Before per-lane
 *  resolution this was a single 512 shared by every lane; old stamps still say so in their
 *  own manifest, which is what makes them keep working — see `laneFiles`.) */
export const AB_SNAPSHOT_RES = Math.max(...AB_LANES.map((l) => l.res))

/** The stored input file for a lane tracing at `res`. */
export const lanePngName = (id: string, res: number): string =>
  res === AB_SNAPSHOT_RES ? `${id}.png` : `${id}.r${res}.png`

/** ROOT of the snapshot store, repo-relative. Each snapshot is a NAMED SUBDIR beneath it —
 *  `test/ab-snapshots/<name>/` — holding that snapshot's manifest.json + per-case files, so
 *  several baselines can coexist and the A/B view offers them in a dropdown. `pnpm
 *  gen:absnapshot [name]` writes one (name defaults to the current git short rev). */
export const AB_SNAPSHOT_DIR = 'test/ab-snapshots'

/** Filesystem-safe snapshot folder name (also the dropdown key). Shared by the writer and any
 *  reader so a name round-trips identically. */
export const snapshotDirName = (name: string): string => name.trim().replace(/[^a-zA-Z0-9._-]+/g, '-') || 'snapshot'

/**
 * The CONVENTIONAL counterpart of a snapshot name: `before-x` ↔ `after-x`, the naming
 * CLAUDE.md's workflow already prescribes. Returns null for a name outside the convention.
 *
 * This exists because the two stamps of a change are a SET, not two unrelated baselines:
 * freezing `before-x`, changing the tracer, then freezing `after-x` leaves a pair whose
 * whole point is to be diffed against each other — and before this the view could only
 * compare a stamp against the working tree, so the `after-` half was inert. `AbSnapshotManifest.pair`
 * records the same relationship EXPLICITLY for names that do not follow the convention;
 * the view accepts either.
 */
export function conventionalPartner(name: string): string | null {
  if (name.startsWith('before-')) return `after-${name.slice('before-'.length)}`
  if (name.startsWith('after-')) return `before-${name.slice('after-'.length)}`
  return null
}

/** The shared slug of a before-/after- pair (`before-checker` → `checker`), for labelling. */
export function pairSlug(name: string): string {
  return name.replace(/^(before|after)-/, '')
}

export interface AbSnapshotCase {
  id: string
  name: string
  /** From the list this case was stamped from (AbListedCase); absent for a corpus case. */
  listed?: Pick<AbListedCase, 'group' | 'note' | 'focus'>
  /** The revision THIS case was traced at, when it is not the stamp's: a case folded into an
   *  existing stamp later (`pnpm gen:absnapshot <name> --only <id>`). Absent otherwise. */
  rev?: string
  /** Filenames inside AB_SNAPSHOT_DIR. `png` is THE input for every lane that traces at
   *  AB_SNAPSHOT_RES — the exact pixels the snapshot traced, which the view must trace too
   *  (see the header comment). A lane rasterized smaller carries its own file below. */
  png: string
  /** Traced with gradients OFF (the product default for flat art). ABSENT for a case
   *  that does not run the colour lanes (the line-art cases). */
  flat?: string
  /** Traced with gradients ON. Absent as `flat` is. */
  grad?: string
  width: number
  height: number
  /** The mono lane's trace. ABSENT in stamps frozen before mono had a lane — the view then
   *  has no mono row for that stamp, rather than inventing one. */
  mono?: string
  /** The gradient lane's own input + size, when production caps it below `png`'s
   *  resolution. Absent ⇒ every lane shared `png`, which is every stamp frozen before
   *  per-lane resolution. */
  gradPng?: string
  gradWidth?: number
  gradHeight?: number
  /** The CENTRELINE lane's trace, and its own input + size (it traces at 512). Absent
   *  for every case outside the line-art lane, and in every stamp frozen before it. */
  line?: string
  linePng?: string
  lineWidth?: number
  lineHeight?: number
  /** The COLOUR centreline lane's trace (`cline`). It traces at the flat cap, i.e. the
   *  primary raster, so it needs no input of its own. Absent outside the colour line-art
   *  cases and in every stamp older than the lane. */
  cline?: string
  /** The STACKED lane's trace (flat + `layering: 'stacked'`), on the primary raster.
   *  Absent in every stamp older than the lane. */
  stack?: string
}

/** One lane's files inside a stamp. */
export interface AbLaneFiles {
  svg: string
  png: string
  width: number
  height: number
}

/**
 * Where a lane's files live in a stamp — the ONE place that knows how to read a case entry,
 * because the vs-working-tree view and the pair view must read a stamp identically.
 *
 * It is also the compatibility layer, and the reason raising the resolution did not
 * invalidate the 46 stamps already on disk: every lane's resolution is recorded PER STAMP
 * (the view traces the working tree at the stored size, never at today's constant), and the
 * fields a stamp predates simply fall back — `gradPng` to `png`, and a missing `mono` to no
 * lane at all.
 */
export function laneFiles(e: AbSnapshotCase, key: AbLaneKey): AbLaneFiles | null {
  if (key === 'mono') return e.mono ? { svg: e.mono, png: e.png, width: e.width, height: e.height } : null
  if (key === 'line')
    return e.line && e.linePng && e.lineWidth && e.lineHeight
      ? { svg: e.line, png: e.linePng, width: e.lineWidth, height: e.lineHeight }
      : null
  if (key === 'cline') return e.cline ? { svg: e.cline, png: e.png, width: e.width, height: e.height } : null
  if (key === 'stack') return e.stack ? { svg: e.stack, png: e.png, width: e.width, height: e.height } : null
  if (key === 'grad')
    return e.grad
      ? { svg: e.grad, png: e.gradPng ?? e.png, width: e.gradWidth ?? e.width, height: e.gradHeight ?? e.height }
      : null
  return e.flat ? { svg: e.flat, png: e.png, width: e.width, height: e.height } : null
}

export interface AbSnapshotManifest {
  /** Folder name under AB_SNAPSHOT_DIR (the dropdown key). Defaults to `rev`, or a label
   *  the author passed to `pnpm gen:absnapshot <name>` (e.g. "before-checker"). */
  name: string
  /** `git rev-parse --short HEAD` at generation, "+dirty" when the tracked tree
   *  had modifications — a snapshot of uncommitted code is honest but says so. */
  rev: string
  /** ISO date of generation, day resolution — what the dropdown shows beside a stamp
   *  (informational only — never used by the tracer). */
  date: string
  /** Full ISO timestamp of generation — the dropdown's SORT key, so two stamps frozen on
   *  the same day list newest first instead of alphabetically (a `before-`/`after-` pair
   *  from an afternoon's work used to sort under an unrelated morning stamp). Absent on
   *  stamps older than 2026-09-06; `date` is the fallback. */
  createdAt?: string
  /** When a case was last folded into this stamp (`pnpm gen:absnapshot <name> --only <id>`).
   *  The stamp keeps its own `createdAt` (its place in the dropdown); this is what changes the
   *  manifest's text on a fold, so /labs/ab's cache key moves with the files (abCacheKey.ts). */
  foldedAt?: string
  /** The PRIMARY lane resolution (AB_SNAPSHOT_RES at generation). Informational: what each
   *  lane actually traced is recorded per case, so a stamp stays readable after the
   *  constants move. */
  res: number
  /** The snapshot this one is the OTHER HALF of — set by `pnpm gen:absnapshot <name>
   *  --pair <base>`, i.e. "this stamp is the after of <base>". /labs/ab offers the two as
   *  one PAIR entry that selects both sides at once. Absent for a standalone baseline; the
   *  `before-x`/`after-x` naming convention (see `conventionalPartner`) is detected without
   *  it, so this field is only needed for names outside that convention. */
  pair?: string
  /** Stamped from a list (`--list`): the stamp is that list and nothing of the corpus, so the lab
   *  does not offer the corpus beside it. */
  list?: string
  cases: AbSnapshotCase[]
}

/** The cases of these stamps that no corpus has, in stamp order: what `--list` wrote, and the
 *  gallery marks of a stamp taken with `--logos all`. */
export function casesOutside(manifests: AbSnapshotManifest[], known: ReadonlySet<string>): AbSnapshotCase[] {
  const seen = new Set<string>()
  return manifests
    .flatMap((m) => m.cases)
    .filter((c) => {
      if (known.has(c.id) || seen.has(c.id)) return false
      seen.add(c.id)
      return true
    })
}

/** A list file's entries as cases, or what is wrong with it. */
export function readCaseList(text: string): (AbCorpusCase & Required<Pick<AbSnapshotCase, 'listed'>>)[] {
  const list = JSON.parse(text) as AbListedCase[]
  if (!Array.isArray(list) || list.length === 0) throw new Error('a list is a JSON array of { id, file, … }')
  const ids = new Set<string>()
  return list.map((e, i) => {
    if (!e?.id || !e.file) throw new Error(`entry ${i} has no id or no file`)
    const id = e.id.replace(/[^a-zA-Z0-9._-]+/g, '-')
    if (ids.has(id)) throw new Error(`two entries are called ${id}`)
    ids.add(id)
    return {
      id,
      name: e.name ?? e.id,
      path: e.file,
      kind: /\.svg$/i.test(e.file) ? 'svg' : 'png',
      background: 'white',
      lanes: e.lanes ?? ['line'],
      res: e.res,
      listed: { group: e.group, note: e.note, focus: e.focus },
    }
  })
}

/** Repo-relative public/ path → the URL the dev server AND a build serve. */
export const abUrl = (path: string): string => `/${path.replace(/^public\//, '')}`
