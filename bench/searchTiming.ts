// How long the MCP `search` costs (issue #70): traceIcon with search off and on, per case,
// on a slice of the benchmark's own PNGs (the v9 run's truth.png files, so the numbers are
// the ones the comparison measured).
//
//   node --experimental-strip-types bench/searchTiming.ts [--cases <dir>] [--n 12] [--corpus a,b]
//
// --cases defaults to .bench-tools/results/v9/cases (BENCH_TOOLS honoured). Each case is
// traced three ways: search off, search with its candidates one after another in this
// thread (LOGOLAB_SEARCH_THREADS=1, the old way), and search with them side by side on
// worker threads (searchPool.ts). Prints the median and mean seconds per corpus, and
// checks the two searched SVGs are byte-identical.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadSource } from '../src/mcp/image.ts'
import { ensureImageData } from '../src/mcp/runtime.ts'
import { closeSearchPool } from '../src/mcp/searchPool.ts'
import { traceIcon } from '../src/mcp/trace.ts'
import { RESULTS } from './compare/paths.ts'

ensureImageData()

const arg = (k: string): string | undefined => {
  const i = process.argv.indexOf(k)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const casesDir = arg('--cases') ?? join(RESULTS, 'v9', 'cases')
const n = Number(arg('--n') ?? 12)
const corpora = (arg('--corpus') ?? 'logos-cc0,svgemoji-v0').split(',')
/** What the parallel run uses: the default (one thread per candidate, up to the cores) unless set. */
const threads = process.env.LOGOLAB_SEARCH_THREADS ?? ''

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length

for (const corpus of corpora) {
  const dir = join(casesDir, corpus)
  if (!existsSync(dir)) {
    console.log(`${corpus}: no cases under ${dir}`)
    continue
  }
  const all = readdirSync(dir).filter((c) => existsSync(join(dir, c, 'truth.png')))
  const step = Math.max(1, Math.floor(all.length / n))
  const pick = all.filter((_, i) => i % step === 0).slice(0, n)
  const off: number[] = []
  const seq: number[] = []
  const on: number[] = []
  let differ = 0
  for (const c of pick) {
    const src = loadSource(join(dir, c, 'truth.png'))
    const a = await traceIcon(src, { search: false })
    process.env.LOGOLAB_SEARCH_THREADS = '1'
    const s1 = await traceIcon(src, { search: true })
    process.env.LOGOLAB_SEARCH_THREADS = threads
    const b = await traceIcon(src, { search: true })
    off.push(a.ms / 1000)
    seq.push(s1.ms / 1000)
    on.push(b.ms / 1000)
    const same = s1.svg === b.svg
    if (!same) differ++
    const cands = b.plan.search?.candidates.map((x) => `${x.id} ${(x.ms / 1000).toFixed(2)}s`).join(', ') ?? '-'
    console.log(
      `  ${c.padEnd(32)} off ${(a.ms / 1000).toFixed(2)}s  one thread ${(s1.ms / 1000).toFixed(2)}s  ` +
        `parallel ${(b.ms / 1000).toFixed(2)}s  [${cands}]${same ? '' : '  SVG DIFFERS'}`,
    )
  }
  const row = (xs: number[]) =>
    `median ${median(xs).toFixed(2)}s mean ${mean(xs).toFixed(2)}s (×${(median(xs) / median(off)).toFixed(2)})`
  console.log(
    `${corpus} (${pick.length}): search off median ${median(off).toFixed(2)}s mean ${mean(off).toFixed(2)}s; ` +
      `one thread ${row(seq)}; parallel ${row(on)}; ${differ} SVGs differ`,
  )
}
await closeSearchPool()
