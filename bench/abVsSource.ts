// Two A/B stamps against the SOURCE, headless: which files a change moved, and whether each
// moved lane ended closer to the input it traced or further from it.
//
//   node bench/abVsSource.ts before-freeform after-freeform
//   --lane grad (one lane)   --all (list the unchanged lanes too)   --tie 0.005
//
// /labs/ab shows the same verdict per row (src/components/labs/abSource.ts); this is the table
// for a terminal, and the count a PR description can quote. Both sides are rendered by resvg at
// the input's own size and scored with the shipped ΔE field (`deltaEField`, source alpha over
// white), so the two numbers differ by the trace alone. A lane present in one stamp only is
// listed as one-sided, never dropped.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { decodePng } from '../src/lib/png/decode.ts'
import { deltaEField } from '../src/lib/render/fidelity.ts'
import { renderTrace, releaseRenders } from './compare/render.ts'
import { AB_LANES, AB_SNAPSHOT_DIR, laneFiles, type AbLaneKey, type AbSnapshotManifest } from './abCorpus.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (n: string): string | null => {
  const i = argv.indexOf(n)
  return i < 0 ? null : (argv[i + 1] ?? '')
}
const [baseName, headName] = argv.filter((a, i) => !a.startsWith('--') && !['--lane', '--tie'].includes(argv[i - 1]))
if (!baseName || !headName) {
  console.error('usage: node bench/abVsSource.ts <base-stamp> <head-stamp> [--lane grad] [--all] [--tie 0.005]')
  process.exit(2)
}
const ONLY = flag('--lane') as AbLaneKey | null
const ALL = argv.includes('--all')
const TIE = Number(flag('--tie') ?? 0.005)

const load = (name: string): { dir: string; manifest: AbSnapshotManifest } => {
  const dir = join(root, AB_SNAPSHOT_DIR, name)
  const file = join(dir, 'manifest.json')
  if (!existsSync(file)) {
    console.error(`no stamp ${name} (${file})`)
    process.exit(2)
  }
  return { dir, manifest: JSON.parse(readFileSync(file, 'utf8')) }
}
const base = load(baseName)
const head = load(headName)

const score = (dir: string, svgFile: string, pngFile: string): number => {
  const src = decodePng(new Uint8Array(readFileSync(join(dir, pngFile))))
  const out = renderTrace(readFileSync(join(dir, svgFile), 'utf8'), src.width, src.height)
  const { de } = deltaEField(src.data, out.data, src.width, src.height)
  let sum = 0
  for (let i = 0; i < de.length; i++) sum += de[i]
  return sum / de.length
}

interface Row {
  id: string
  lane: AbLaneKey
  base: number
  head: number
  /** The two lane files are the same bytes (listed only under --all). A file that changed and
   *  renders the same scores the same too, and is still a changed file. */
  identical: boolean
}
const rows: Row[] = []
const oneSided: string[] = []
let same = 0
const headCases = new Map(head.manifest.cases.map((c) => [c.id, c]))
for (const bc of base.manifest.cases) {
  const hc = headCases.get(bc.id)
  if (!hc) {
    oneSided.push(`${bc.id} (only in ${baseName})`)
    continue
  }
  for (const lane of AB_LANES) {
    if (ONLY && lane.key !== ONLY) continue
    const bf = laneFiles(bc, lane.key)
    const hf = laneFiles(hc, lane.key)
    if (!bf && !hf) continue
    if (!bf || !hf) {
      oneSided.push(`${bc.id} ${lane.key} (only in ${bf ? baseName : headName})`)
      continue
    }
    const identical = readFileSync(join(base.dir, bf.svg)).equals(readFileSync(join(head.dir, hf.svg)))
    if (identical) same++
    if (identical && !ALL) continue
    const b = score(base.dir, bf.svg, bf.png)
    const h = identical ? b : score(head.dir, hf.svg, hf.png)
    rows.push({ id: bc.id, lane: lane.key, base: b, head: h, identical })
    await releaseRenders()
  }
}
for (const hc of head.manifest.cases) {
  if (!base.manifest.cases.some((c) => c.id === hc.id)) oneSided.push(`${hc.id} (only in ${headName})`)
}

rows.sort((a, b) => b.head - b.base - (a.head - a.base))
const pad = Math.max(8, ...rows.map((r) => r.id.length))
console.log(`${baseName} (${base.manifest.rev}) → ${headName} (${head.manifest.rev}), mean ΔE against the input\n`)
for (const r of rows) {
  const d = r.head - r.base
  const verdict = r.identical ? 'unchanged' : Math.abs(d) <= TIE ? 'tie' : d < 0 ? 'closer' : 'FURTHER'
  console.log(
    `${r.id.padEnd(pad)}  ${r.lane.padEnd(5)}  ${r.base.toFixed(3)} → ${r.head.toFixed(3)}  ${(d >= 0 ? '+' : '') + d.toFixed(3)}  ${verdict}`,
  )
}
const moved = rows.filter((r) => !r.identical)
for (const lane of AB_LANES) {
  const l = moved.filter((r) => r.lane === lane.key)
  if (!l.length) continue
  const closer = l.filter((r) => r.head - r.base < -TIE).length
  const further = l.filter((r) => r.head - r.base > TIE).length
  const mean = (k: 'base' | 'head'): number => l.reduce((s, r) => s + r[k], 0) / l.length
  console.log(
    `\n${lane.key}: ${l.length} changed, ${closer} closer, ${further} further, ${l.length - closer - further} tie; mean ΔE over them ${mean('base').toFixed(3)} → ${mean('head').toFixed(3)}`,
  )
}
console.log(`\n${same} lane files byte-identical`)
if (oneSided.length) console.log(`one-sided: ${oneSided.join(', ')}`)
