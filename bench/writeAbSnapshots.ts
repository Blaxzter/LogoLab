// Freeze the tracer's current output for the /labs/ab "Vs snapshot" comparison.
//
//   pnpm gen:absnapshot [name] [--logos all|a,b,c|none] [--pair <base>] [--only a,b]
//                       [--list <file.json>] [--engine <git rev | folder>]
//
// `name` is optional and defaults to the git short rev; pass one to keep a labelled
// baseline (e.g. `before-checker`). Each snapshot is its OWN subdir so several coexist
// and the A/B view lists them in a dropdown.
//
// TWO STAMPS OF ONE CHANGE ARE A PAIR. Freeze `before-x`, change the tracer, freeze
// `after-x`, and /labs/ab offers the two as a single PAIR entry that diffs them against
// each other — no working-tree trace involved, so the comparison stays valid however the
// tree moves on afterwards. The `before-`/`after-` prefix convention is detected on its
// own; `--pair <base>` records the same relationship explicitly for names that do not
// follow it ("this stamp is the after of <base>").
//
// `--only a,b` stamps just those cases and FOLDS them into the stamp already on disk: their
// entries are replaced (or added, in corpus order) and every other case is left as frozen.
// For a fixture written after its baseline was stamped: freeze the baseline, write the
// fixture for the defect, add it with `--only` BEFORE touching the tracer, and the pair shows
// the case on both sides instead of one-sided. A case folded in at another revision than the
// stamp's records its own (`AbSnapshotCase.rev`).
//
// `--list file.json` stamps the cases of that list INSTEAD of the corpus (AbListedCase: id, file,
// and if wanted name, group, note, res, lanes, focus): icons from any folder, shown in the lab
// under their group with their note.
//
// `--engine <git rev>` traces with the tracer of another revision (`--engine main`), read out of
// git into a temp folder, or with the one under a folder. So a `before-` stamp can be made after
// the change, and on a case list that did not exist before it. Only the tracer is the other
// revision's: cases, lanes and rasterizer are this tree's, as both halves of a pair need.
//
// FIVE TRACE LANES (AB_LANES in abCorpus.ts), each at the resolution PRODUCTION uses for
// that kind of art rather than one convenient number: flat art at the flat cap,
// gradient/photo at the gradient cap, MONO — which is not a subset of the colour path but
// the complement of it (see the AB_LANES comment) — LINE, the centreline engine, and
// CLINE, the centreline engine in colour. A case runs the lanes `caseLanes` says (the colour lanes + mono unless it says
// otherwise); their resolutions are recorded per case, so stamps frozen under the old
// single-resolution rule keep comparing correctly.
//
// THREE CASE LANES (all from abCorpus.ts): the handcrafted ⟐ fixtures, a slice of the ◆
// GALLERY corpus — the real brand marks the defects get reported on — the ⌇/◎
// LINE-ART cases (mono + line lanes only) and the COLOUR line-art cases (flat + cline). The gallery lane needs `npm run fetch:logos`;
// without it those files simply are not there and the lane is skipped with a note.
// `--logos` overrides the curated slice for one run: `all` takes every logo on disk (slow
// — 150+ marks, traced twice each), `none` skips the lane, and a comma list picks
// specific marks (`--logos instagram,stripe` — .svg optional).
//
// Writes, per case, into test/ab-snapshots/<name>/ (which is GIT-IGNORED — these are
// local working artifacts, and the gallery lane's inputs are trademarked art):
//   <id>.png        — THE INPUT for every lane tracing at AB_SNAPSHOT_RES: the exact
//                     pixels this snapshot traced (SVG cases rasterized by resvg at that
//                     width; PNG cases copied verbatim — production never upscales, so
//                     neither does a stamp). The lab traces the LIVE code from this same
//                     file, so the two panels differ only by code revision — never by
//                     rasterizer (see abCorpus.ts header).
//   <id>.r<res>.png — the same, for a lane production caps lower (the gradient lane).
//   <id>.flat.svg   — serialized trace, gradients OFF (the flat-art default).
//   <id>.grad.svg   — serialized trace, gradients ON.
//   <id>.mono.svg   — serialized trace, mono (the ink cut through the planar tracer).
//   <id>.line.svg   — serialized trace, centreline (line-art cases only; input <id>.r512.png).
//   <id>.cline.svg  — serialized trace, centreline in colour (colour line-art cases only).
//   manifest.json   — name, git rev (+dirty), date, resolution, case index.
//
// Intended workflow (also see CLAUDE.md): BEFORE a vectorizer change, freeze a baseline
// —  `pnpm gen:absnapshot before-<what>`  — then judge the working tree against it in
// /labs/ab (Changed only + Diff heat show exactly what moved, and where). Regenerate to
// re-bless after a change is accepted.

import { execFileSync, execSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname } from 'node:path'
import { Resvg } from '@resvg/resvg-js'
import { decodePng } from '../src/lib/png/decode.ts'
import { ensureImageData } from './nodeHarness.ts'
import {
  AB_CORPUS,
  AB_LANES,
  AB_LINE_ART_CASES,
  AB_COLOUR_LINE_CASES,
  AB_LOGO_CASES,
  AB_SNAPSHOT_DIR,
  AB_SNAPSHOT_RES,
  caseLanes,
  conventionalPartner,
  lanePngName,
  readCaseList,
  snapshotDirName,
  type AbCorpusCase,
  type AbLaneKey,
  type AbSnapshotCase,
  type AbSnapshotManifest,
} from './abCorpus.ts'

ensureImageData()
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const argv = process.argv.slice(2)
const argOf = (flag: string): string | null => (argv.includes(flag) ? (argv[argv.indexOf(flag) + 1] ?? '') : null)

/** The tracer to stamp with: this tree's, a folder's, or another revision's out of git. */
const engineArg = argOf('--engine')
const fromFolder = engineArg !== null && existsSync(join(resolve(root, engineArg), 'src', 'lib', 'trace'))
let engineRoot = fromFolder ? resolve(root, engineArg) : root
const git = (...args: string[]): string => execFileSync('git', args, { cwd: engineRoot }).toString().trim()
let rev: string
let dirty = false
if (engineArg !== null && !fromFolder) {
  rev = git('rev-parse', '--short', `${engineArg}^{commit}`)
  const tmp = mkdtempSync(join(tmpdir(), 'ab-engine-'))
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true }))
  execFileSync('git', ['archive', '--format=tar', '-o', join(tmp, 'src.tar'), rev, 'src', 'package.json'], {
    cwd: root,
  })
  execFileSync('tar', ['-xf', 'src.tar'], { cwd: tmp })
  // Its bare imports (none in the tracer today) would not resolve from a temp folder.
  engineRoot = tmp
} else {
  try {
    rev = git('rev-parse', '--short', 'HEAD')
  } catch {
    rev = 'unknown'
  }
  try {
    execSync('git diff HEAD --quiet', { cwd: engineRoot, stdio: 'ignore' })
  } catch {
    dirty = true
  }
}
const fromEngine = (path: string) => import(pathToFileURL(join(engineRoot, path)).href)
const { traceImage, DEFAULT_VECTORIZE_OPTIONS } = (await fromEngine(
  'src/lib/trace/index.ts',
)) as typeof import('../src/lib/trace/index.ts')
const { serializeDoc } = (await fromEngine('src/lib/path/model.ts')) as typeof import('../src/lib/path/model.ts')

const flagAt = argv.findIndex((a) => a.startsWith('--'))
// Snapshot NAME: an optional CLI arg (`pnpm gen:absnapshot before-checker`), else the git rev.
// It is the subdir name AND the A/B dropdown label, so several baselines can coexist.
const name = snapshotDirName((flagAt === 0 ? undefined : argv[0]) ?? rev)
const logosArg = argv.includes('--logos') ? (argv[argv.indexOf('--logos') + 1] ?? '') : null
// `--pair <base>`: this stamp is the AFTER half of <base>. Recorded so /labs/ab can offer
// the two as one entry even when the names are outside the before-/after- convention.
const pairArg = argv.includes('--pair') ? snapshotDirName(argv[argv.indexOf('--pair') + 1] ?? '') : null
if (pairArg && !existsSync(join(root, AB_SNAPSHOT_DIR, pairArg))) {
  console.log(
    `  note: --pair ${pairArg} does not exist under ${AB_SNAPSHOT_DIR}/ — recording it anyway (stamp it and the pair appears)`,
  )
}
const onlyArg = argv.includes('--only')
  ? new Set(
      (argv[argv.indexOf('--only') + 1] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
  : null
const outDir = join(root, AB_SNAPSHOT_DIR, name)

// The GALLERY lane, resolved against the filesystem: `--logos all` sweeps the fetched
// corpus, a comma list picks marks by name, and the default is abCorpus's curated slice.
// Anything missing is REPORTED, not fatal — a clean clone has no logos at all and must
// still be able to stamp the fixture lane.
function galleryCases(): AbCorpusCase[] {
  const dir = join(root, 'examples', 'logos')
  const onDisk = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.svg')) : []
  const caseFor = (file: string): AbCorpusCase => ({
    id: `logo-${file.replace(/\.svg$/, '')}`,
    name: `◆ ${file.replace(/\.svg$/, '')}`,
    kind: 'svg',
    path: `examples/logos/${file}`,
    background: 'white',
  })
  if (logosArg === 'none') return []
  if (logosArg === 'all') return onDisk.map(caseFor)
  const wanted = logosArg
    ? logosArg
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean)
        .map((f) => caseFor(f.endsWith('.svg') ? f : `${f}.svg`))
    : AB_LOGO_CASES
  const have = new Set(onDisk)
  const missing = wanted.filter((c) => !have.has(c.path.split('/').pop()!))
  if (missing.length) {
    console.log(
      `  skipping ${missing.length} gallery mark(s) not on disk (${missing
        .map((c) => c.path.split('/').pop())
        .join(', ')}) — \`npm run fetch:logos\` rehydrates them`,
    )
  }
  return wanted.filter((c) => have.has(c.path.split('/').pop()!))
}

const listArg = argOf('--list')
const listed = listArg === null ? null : readCaseList(readFileSync(resolve(listArg), 'utf8'))
const notes = new Map(listed?.map((c) => [c.id, c.listed]))
const corpus: AbCorpusCase[] = listed ?? [
  ...AB_CORPUS,
  ...galleryCases(),
  ...AB_LINE_ART_CASES,
  ...AB_COLOUR_LINE_CASES,
]
const cases = onlyArg ? corpus.filter((c) => onlyArg.has(c.id)) : corpus
// `--only` folds into a stamp that exists; with nothing to fold into, or a name the corpus
// does not have, it stops instead of writing a stamp of three cases that looks whole.
const manifestPath = join(outDir, 'manifest.json')
const existing: AbSnapshotManifest | null =
  onlyArg && existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null
if (onlyArg) {
  const unknown = [...onlyArg].filter((id) => !corpus.some((c) => c.id === id))
  if (unknown.length || cases.length === 0) {
    console.error(`--only: no such case ${unknown.join(', ') || '(none given)'}`)
    process.exit(2)
  }
  if (!existing) {
    console.error(`--only: no stamp ${name} to fold into (${manifestPath}); freeze it whole first`)
    process.exit(2)
  }
}
// Only now: a refused `--only` must not leave an empty directory that reads as a stamp (the
// pairing note below goes by the directory).
mkdirSync(outDir, { recursive: true })

const manifest: AbSnapshotManifest = {
  name,
  rev: dirty ? `${rev}+dirty` : rev,
  date: new Date().toISOString().slice(0, 10),
  createdAt: new Date().toISOString(),
  res: AB_SNAPSHOT_RES,
  ...(pairArg ? { pair: pairArg } : {}),
  ...(listArg ? { list: listArg.split(/[\\/]/).pop() } : {}),
  cases: [],
}

/** One rasterization of a case, shared by every lane that traces at the same resolution
 *  (flat and mono both run at the flat cap, so the raster is decoded and stored once). */
interface Raster {
  bytes: Uint8Array
  img: ReturnType<typeof decodePng>
  file: string
}

const totalT0 = performance.now()
for (const c of cases) {
  const src = readFileSync(resolve(root, c.path))

  // The input pixels, ONE RASTER PER DISTINCT LANE RESOLUTION: rasterize SVG cases with
  // resvg (transparent background — the same policy the app's own canvas rasterization
  // uses); PNG cases pass through verbatim, because production never upscales a raster and
  // a stamp must not either.
  const rasters = new Map<number, Raster>()
  const rasterAt = (res: number): Raster => {
    const hit = rasters.get(res)
    if (hit) return hit
    const bytes: Uint8Array =
      c.kind === 'svg'
        ? new Resvg(src.toString('utf8'), {
            fitTo: { mode: 'width', value: res },
            // The gallery lane composites on white, exactly as /labs/gallery does; the
            // fixtures keep the transparent input the app's own rasterization produces.
            ...(c.background ? { background: c.background } : {}),
          })
            .render()
            .asPng()
        : src
    const img = decodePng(bytes)
    // A PNG fixture bigger than a lane's cap would be traced whole here while production
    // downscales it first — a silent input mismatch. Both PNG fixtures are 512², well
    // under every cap; say so rather than let a future one slip through.
    if (c.kind === 'png' && Math.max(img.width, img.height) > res) {
      console.log(
        `  note: ${c.id} is ${img.width}×${img.height}, above this lane's ${res}px cap — production would downscale it, this stamp traces it whole`,
      )
    }
    const raster = { bytes, img, file: lanePngName(c.id, res) }
    rasters.set(res, raster)
    return raster
  }

  const t0 = performance.now()
  const svgOf: Partial<Record<AbLaneKey, string>> = {}
  const timings: string[] = []
  const lanes = caseLanes(c)
  const sizeOf = (lane: { res: number }): number => c.res ?? lane.res
  for (const lane of lanes) {
    const r = rasterAt(sizeOf(lane))
    const lt0 = performance.now()
    svgOf[lane.key] = serializeDoc(
      await traceImage(r.img as unknown as ImageData, {
        ...DEFAULT_VECTORIZE_OPTIONS,
        engine: 'planar',
        ...lane.opts,
        ...lane.resolve?.(r.img),
      }),
      // ABSOLUTE: the lab diffs stamps by exact serialization, and every stamp frozen
      // before issue #71 was written this way — so stamps from either side compare.
      2,
      { pathForm: 'absolute' },
    )
    timings.push(`${lane.key} @${sizeOf(lane)} ${((performance.now() - lt0) / 1000).toFixed(1)}s`)
  }

  // `png`/`width`/`height` describe the PRIMARY raster; a lane that traced something else
  // records its own, and a reader resolves both through `laneFiles`. A case only records
  // the lanes it ran — `laneFiles` answers null for the rest.
  const primary = rasterAt(c.res ?? AB_SNAPSHOT_RES)
  for (const r of rasters.values()) writeFileSync(join(outDir, r.file), r.bytes)
  for (const lane of lanes) writeFileSync(join(outDir, `${c.id}.${lane.key}.svg`), svgOf[lane.key]!)
  const entry: AbSnapshotCase = {
    id: c.id,
    name: c.name,
    png: primary.file,
    width: primary.img.width,
    height: primary.img.height,
    ...(notes.has(c.id) ? { listed: notes.get(c.id) } : {}),
  }
  for (const lane of lanes) {
    const r = rasterAt(sizeOf(lane))
    const svg = `${c.id}.${lane.key}.svg`
    if (lane.key === 'flat') entry.flat = svg
    else if (lane.key === 'mono') entry.mono = svg
    else if (lane.key === 'cline') entry.cline = svg
    else if (lane.key === 'stack') entry.stack = svg
    else if (lane.key === 'grad') {
      entry.grad = svg
      if (r.file !== primary.file) {
        entry.gradPng = r.file
        entry.gradWidth = r.img.width
        entry.gradHeight = r.img.height
      }
    } else if (lane.key === 'line') {
      entry.line = svg
      entry.linePng = r.file
      entry.lineWidth = r.img.width
      entry.lineHeight = r.img.height
    }
  }
  if (existing && existing.rev !== manifest.rev) entry.rev = manifest.rev
  manifest.cases.push(entry)
  console.log(
    `${c.id.padEnd(14)} ${primary.img.width}×${primary.img.height}  ${timings.join(' · ')}  = ${((performance.now() - t0) / 1000).toFixed(1)}s`,
  )
}

if (existing) {
  // The stamp keeps its own name, revision and date; the folded cases take their corpus place.
  // `foldedAt` is what moves the manifest's text: a case folded in again at the same revision
  // writes the same entry over new files, and /labs/ab keys its cache on that text (abCacheKey.ts).
  const order = new Map(corpus.map((c, i) => [c.id, i]))
  const byId = new Map(existing.cases.map((c) => [c.id, c]))
  for (const c of manifest.cases) byId.set(c.id, c)
  const merged = [...byId.values()].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9))
  const folded: AbSnapshotManifest = { ...existing, foldedAt: manifest.createdAt, cases: merged }
  writeFileSync(manifestPath, JSON.stringify(folded, null, 2) + '\n')
  console.log(
    `\n${manifest.cases.length} case(s) folded into ${AB_SNAPSHOT_DIR}/${name}/ at ${manifest.rev} (the stamp is ${existing.rev}, ${merged.length} cases)`,
  )
  process.exit(0)
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
console.log(
  `\n${manifest.cases.length} cases × ${AB_LANES.length} lanes (${AB_LANES.map((l) => `${l.key} @${l.res}`).join(', ')}) snapshotted at ${manifest.rev} in ${((performance.now() - totalT0) / 1000 / 60).toFixed(1)} min → ${AB_SNAPSHOT_DIR}/${name}/  (dropdown: "${name}")`,
)
const partner = pairArg ?? conventionalPartner(name)
if (partner) {
  const have = existsSync(join(root, AB_SNAPSHOT_DIR, partner))
  console.log(
    have
      ? `  paired with "${partner}" — /labs/ab lists them as one entry that diffs the two stamps directly`
      : `  pairs with "${partner}" once that stamp exists (pnpm gen:absnapshot ${partner})`,
  )
}
