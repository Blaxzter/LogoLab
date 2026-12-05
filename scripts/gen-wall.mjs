// The landing page's wall: every tile is a LogoLab trace from a benchmark run, next to
// the PNG it was traced from.
//
//   node scripts/gen-wall.mjs [runDir]        # default .bench-tools/results/v9
//
// Reads the run's cases (gitignored, local) and writes public/wall/, which IS committed,
// because the deploy has no .bench-tools to read:
//
//   public/wall/tiles.json      every tile's numbers (no SVG: that is one file per tile)
//   public/wall/t/<id>.svg      the trace, exactly as the run wrote it
//   public/wall/t/<id>.webp     the PNG the tracer was given, lossless
//
// Licences: Twemoji CC-BY 4.0, Fluent / Feather / Tabler MIT, Lucide ISC, the logo corpus
// CC0 1.0 (gilbarbara/logos). CC0 covers the logo ARTWORK, not the marks: the landing page
// says they are their owners' trademarks and that nothing implies endorsement. Brand icons
// inside the icon sets (feather's github, tabler's brand-*) are still left out. The footer
// carries the attribution.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import sharp from 'sharp'

const run = process.argv[2] ?? '.bench-tools/results/v9'
const out = 'public/wall'
/** Strokes sources are 2048px line art; at 512 they still show every pixel the eye can. */
const MAX_SOURCE = 512

const SETS = [
  { corpus: 'svgemoji-v0', tool: 'logolab-auto', set: 'emoji' },
  { corpus: 'strokes-oss', tool: 'logolab-strokes', set: 'line' },
  { corpus: 'fluent2', tool: 'logolab-auto', set: 'fluent' },
  { corpus: 'truth0', tool: 'logolab-auto', set: 'shapes' },
  { corpus: 'logos-cc0', tool: 'logolab-auto', set: 'logo' },
]

const BRANDS =
  /(^|-)(brand|github|gitlab|twitter|facebook|instagram|linkedin|youtube|slack|figma|chrome|codepen|codesandbox|dribbble|framer|trello|twitch|discord|whatsapp|apple|android|windows|google|amazon|paypal|reddit|tiktok|x)(-|$)/

const SOURCES = {
  emoji: { name: 'Twemoji', licence: 'CC-BY 4.0', by: 'Twitter, Inc. and other contributors' },
  feather: { name: 'Feather', licence: 'MIT', by: 'Cole Bemis' },
  lucide: { name: 'Lucide', licence: 'ISC', by: 'Lucide Icons and Contributors' },
  tabler: { name: 'Tabler Icons', licence: 'MIT', by: 'Paweł Kuna' },
  fluent: { name: 'Fluent UI Emoji', licence: 'MIT', by: 'Microsoft' },
  shapes: { name: 'LogoLab test shapes', licence: 'MIT', by: 'LogoLab' },
  logo: { name: 'SVG Logos', licence: 'CC0 1.0', by: 'Gil Barbara' },
}

function label(set, caseName) {
  if (set === 'emoji') {
    const cps = caseName.replace(/-twemoji$/, '').split('-')
    return { title: String.fromCodePoint(...cps.map((h) => Number.parseInt(h, 16))), source: 'emoji' }
  }
  if (set === 'line') {
    const [family, ...rest] = caseName.split('-')
    return { title: rest.join(' '), source: family }
  }
  if (set === 'fluent')
    return {
      title: caseName
        .replace(/^fluent-/, '')
        .replace(/-flat$/, '')
        .replace(/-/g, ' '),
      source: 'fluent',
    }
  if (set === 'logo') return { title: caseName.replace(/-icon$/, '').replace(/-/g, ' '), source: 'logo' }
  return { title: caseName.replace(/-/g, ' '), source: 'shapes' }
}

const results = JSON.parse(readFileSync(join(run, 'results.json'), 'utf8')).rows
const row = new Map(results.map((r) => [`${r.tool}|${r.caseId}`, r]))

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 't'), { recursive: true })

const bySet = []
for (const { corpus, tool, set } of SETS) {
  const tiles = []
  for (const caseName of readdirSync(join(run, 'cases', corpus)).sort()) {
    // Brand icons inside the ICON sets read as endorsement next to the tool; the logo set is
    // brand marks by definition and is shown as what it is, with the trademark notice.
    if (set !== 'logo' && BRANDS.test(caseName)) continue
    const dir = join(run, 'cases', corpus, caseName)
    const svgFile = join(dir, `${tool}.svg`)
    const r = row.get(`${tool}|${corpus}/${caseName}`)
    if (!existsSync(svgFile) || !r || r.status !== 'ok') continue
    const svg = readFileSync(svgFile, 'utf8').trim()
    const overlay = JSON.parse(readFileSync(join(dir, 'overlay.json'), 'utf8'))
    const id = `${set}-${caseName}`
    const { title, source } = label(set, caseName)
    // One file per tile, fetched by the <img> that shows it: the page loads only the tiles
    // on screen, and the inspector's download is the file exactly as the run wrote it.
    writeFileSync(join(out, 't', `${id}.svg`), svg)

    const meta = await sharp(join(dir, 'truth.png')).metadata()
    const size = Math.min(MAX_SOURCE, meta.width)
    await sharp(join(dir, 'truth.png'))
      .resize({ width: size, kernel: 'lanczos3' })
      .webp({ lossless: true, effort: 6 })
      .toFile(join(out, 't', `${id}.webp`))

    tiles.push({
      id,
      set,
      title,
      source,
      vb: [overlay.width, overlay.height],
      traced: meta.width,
      shown: size,
      nodes: r.docNodes,
      paths: r.docPaths,
      bytes: Buffer.byteLength(svg),
      gzip: gzipSync(svg).length,
      de: Math.round(r.meanDeltaE * 1000) / 1000,
    })
  }
  bySet.push(tiles)
}

// Spread every set evenly through the wall, so a screenful is a mix and not 200 black
// line icons in a row. Deterministic: same run, same wall.
const total = bySet.reduce((n, t) => n + t.length, 0)
const order = bySet
  .flatMap((tiles) => tiles.map((tile, i) => ({ tile, key: (i + 0.5) / tiles.length })))
  .sort((a, b) => a.key - b.key || a.tile.id.localeCompare(b.tile.id))
  .map((e) => e.tile)

writeFileSync(
  join(out, 'tiles.json'),
  JSON.stringify({ run: run.split(/[\\/]/).pop(), sources: SOURCES, tiles: order }),
)

const json = readFileSync(join(out, 'tiles.json'))
console.log(
  `${total} tiles (${bySet.map((t) => t.length).join(' / ')}), tiles.json ${(json.length / 1024).toFixed(0)} KB, gzip ${(gzipSync(json).length / 1024).toFixed(0)} KB`,
)
