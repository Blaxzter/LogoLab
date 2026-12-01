// FREEFORM-GRADIENT DIAG — what the gradient path makes of a colour field no single SVG
// ramp expresses (issue #65: Lovable's freeform blend, Gmail's ramps that turn along the M).
//
//   node bench/freeformDiag.ts lovable-icon google-gmail          # logos-cc0 names
//   node bench/freeformDiag.ts --file some.svg                    # any authored SVG
//   --res N (default 512)   --out DIR (write <case>.<row>.png + .svg)   --regions (per-region table)
//   --auto (also run the MCP's traceIcon, search on: what `npx logolab` gives)
//   --ladder key=value,… (override DEFAULT_PAINT_LADDER for this run: a threshold measured off and on)
//   --grad (the gradients-on row alone)
//
// The corpus is read from $BENCH_TOOLS (bench/compare/paths.ts), like bench/compare/run.ts.
// Rows: `grad` = traceImage with gradients on (tiled defaults), `flat` = gradients off.
// The score is the shipped one (fidelity() on rasterizeDoc at the trace's own resolution),
// so it reads like the studio's ΔE, not exactly like the comparison's resvg render.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { ensureImageData } from './nodeHarness.ts'
import { renderGround } from './compare/render.ts'
import { DATASETS } from './compare/paths.ts'
import { LOGOS_COMMIT } from './compare/logosCc0.ts'
import { traceImage, DEFAULT_VECTORIZE_OPTIONS } from '../src/lib/trace/index.ts'
import { DEFAULT_PAINT_LADDER } from '../src/lib/trace/gradient.ts'
import { rasterizeDoc } from '../src/lib/render/raster.ts'
import { fidelity } from '../src/lib/render/fidelity.ts'
import { serializeDoc } from '../src/lib/path/model.ts'
import { encodePng } from '../src/lib/png/encode.ts'
import type { EditableDoc, PathItem } from '../src/lib/path/types.ts'
import type { VectorizeOptions } from '../src/types.ts'

ensureImageData()
const argv = process.argv.slice(2)
const flag = (n: string): string | null => {
  const i = argv.indexOf(n)
  return i < 0 ? null : (argv[i + 1] ?? '')
}
const RES = Number(flag('--res') ?? 512)
const OUT = flag('--out')
const FILE = flag('--file')
const names = argv.filter(
  (a, i) => !a.startsWith('--') && !['--res', '--out', '--file', '--ladder'].includes(argv[i - 1]),
)
for (const kv of (flag('--ladder') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=')
  // Numbers only: `layers` is the nested fit's options, and a number written over it breaks the fit.
  const ladder = DEFAULT_PAINT_LADDER as unknown as Record<string, unknown>
  if (typeof ladder[k] !== 'number' || v === undefined || v === '' || !Number.isFinite(Number(v))) {
    throw new Error(`--ladder: no numeric option ${kv}`)
  }
  ladder[k] = Number(v)
}
const logos = join(DATASETS, 'gilbarbara-logos', LOGOS_COMMIT, 'logos')
const cases = FILE
  ? [{ name: basename(FILE, '.svg'), path: FILE }]
  : names.map((n) => ({ name: n, path: join(logos, `${n}.svg`) }))
if (OUT) mkdirSync(OUT, { recursive: true })

const count = (doc: EditableDoc): { paths: number; nodes: number; grads: number; glows: number } => {
  let nodes = 0
  let grads = 0
  let glows = 0
  const items = doc.items.filter((i): i is PathItem => i.kind === 'path')
  for (const it of items) {
    for (const sp of it.subPaths) nodes += sp.nodes.length
    if (it.gradient) grads++
    if (it.id.includes('-glow-')) glows++
  }
  return { paths: items.length, nodes, grads, glows }
}

for (const c of cases) {
  if (!existsSync(c.path)) {
    console.log(`${c.name}: no such file ${c.path}`)
    continue
  }
  const src = renderGround(readFileSync(c.path, 'utf8'), RES)
  const img = src as unknown as ImageData
  const rows: [string, VectorizeOptions][] = [
    ['grad', { ...DEFAULT_VECTORIZE_OPTIONS, gradients: true }],
    ['flat', { ...DEFAULT_VECTORIZE_OPTIONS, gradients: false }],
  ]
  console.log(`\n${c.name}  ${src.width}×${src.height}`)
  for (const [row, opts] of rows) {
    if (row === 'flat' && argv.includes('--grad')) continue
    const t = performance.now()
    const doc = await traceImage(img, opts)
    const ms = performance.now() - t
    const px = rasterizeDoc(doc, src.width, src.height)
    const f = fidelity(src.data, px, src.width, src.height)
    const k = count(doc)
    console.log(
      `  ${row.padEnd(5)} ΔE ${f.meanDeltaE.toFixed(3)}  p95 ${f.p95DeltaE.toFixed(2)}  paths ${String(k.paths).padStart(3)}  nodes ${String(k.nodes).padStart(4)}  gradients ${k.grads} (glow overlays ${k.glows})  ${ms.toFixed(0)} ms`,
    )
    if (argv.includes('--regions')) {
      for (const it of doc.items.filter((i): i is PathItem => i.kind === 'path')) {
        const g = it.gradient
        console.log(
          `      ${it.id.padEnd(16)} ${it.fill}  ${g ? `${g.type} ${g.stops.length} stops${g.stops.some((s) => (s.opacity ?? 1) < 1) ? ' (translucent)' : ''}` : 'solid'}`,
        )
      }
    }
    if (OUT) {
      writeFileSync(join(OUT, `${c.name}.${row}.png`), encodePng(px, src.width, src.height))
      writeFileSync(join(OUT, `${c.name}.${row}.svg`), serializeDoc(doc, 2))
    }
  }
  if (argv.includes('--auto')) {
    const { traceIcon } = await import('../src/mcp/trace.ts')
    const { loadSource } = await import('../src/mcp/image.ts')
    // Without --out the raster the MCP reads goes to a temp folder, not the working directory:
    // a logo's PNG left in the repo root is one `git add .` from being committed.
    const png = join(OUT ?? mkdtempSync(join(tmpdir(), 'freeform-diag-')), `${c.name}.src.png`)
    writeFileSync(png, encodePng(src.data, src.width, src.height))
    const out = await traceIcon(loadSource(png), {})
    console.log(`  auto  ${out.plan.summary}`)
    if (OUT) writeFileSync(join(OUT, `${c.name}.auto.svg`), out.svg)
  }
  if (OUT) writeFileSync(join(OUT, `${c.name}.src.png`), encodePng(src.data, src.width, src.height))
}
