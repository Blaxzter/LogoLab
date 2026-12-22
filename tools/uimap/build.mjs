/* Turns recordings into a map anyone can open: a folder of static files.
 *
 *   node tools/uimap/build.mjs [--config uimap/config.mjs] [--label after] [--compare before] [--pack]
 *
 *   <out>/site/index.html, viewer.css, viewer.js   the viewer (tools/uimap/viewer, copied)
 *   <out>/site/atlas.json                          everything the viewer draws (README: "The format")
 *   <out>/site/shots, before, screens, css, assets pictures, earlier pictures, frozen pages
 *   <out>/site/thumbs.webp                         one sheet with every screen small
 *
 * With --compare each screen that looks different from the other recording also carries its earlier
 * picture, so the viewer can show before and after.
 *
 * With --pack the pictures and pages go into two files per group instead of one each, for hosts that
 * count files. The viewer opens either.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import sharp from 'sharp'

const { values: opt } = parseArgs({
  options: {
    config: { type: 'string', default: 'uimap/config.mjs' },
    label: { type: 'string', default: 'after' },
    compare: { type: 'string' },
    pack: { type: 'boolean' },
  },
})
const HERE = dirname(fileURLToPath(import.meta.url))
const { default: config } = await import(pathToFileURL(resolve(opt.config)).href)
const ROOT = resolve(config.out ?? '.uimap')
const SITE = join(ROOT, 'site')
const from = (label, id) => join(ROOT, 'captures', label, id)

rmSync(SITE, { recursive: true, force: true })
for (const d of ['shots', 'before', 'screens', 'css', 'assets']) mkdirSync(join(SITE, d), { recursive: true })
cpSync(join(HERE, 'viewer'), SITE, { recursive: true })

const THUMB = 0.25
const MIME = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', gif: 'image/gif' }
const uses = new Map()
for (const s of config.screens) {
  const file = join(from(opt.label, s.id), 'snap.json')
  if (!existsSync(file)) continue
  for (const name of new Set(readFileSync(file, 'utf8').match(/(?<=asset:)[a-f0-9]{16}\.[a-z0-9]+/g)))
    uses.set(name, (uses.get(name) ?? 0) + 1)
}
const screens = []
const missing = []
for (const s of config.screens) {
  const dir = from(opt.label, s.id)
  if (!existsSync(join(dir, 'snap.json'))) {
    missing.push(s.id)
    continue
  }
  const snap = JSON.parse(readFileSync(join(dir, 'snap.json'), 'utf8'))
  copyFileSync(join(dir, 'shot.webp'), join(SITE, 'shots', `${s.id}.webp`))
  writeFileSync(join(SITE, 'screens', `${s.id}.html`), page(s, snap))
  const earlier = opt.compare && join(from(opt.compare, s.id), 'shot.webp')
  const change = earlier && existsSync(earlier) ? await difference(join(dir, 'shot.webp'), earlier) : null
  if (change?.share > 0) copyFileSync(earlier, join(SITE, 'before', `${s.id}.webp`))
  screens.push({
    id: s.id,
    group: s.group,
    title: s.title,
    note: s.note,
    route: s.path ?? '/',
    viewport: s.viewport ?? 'desktop',
    theme: s.theme ?? 'light',
    w: snap.width,
    h: snap.height,
    changed: change?.share > 0 ? change : undefined,
    // A finding's selector was written for the version it was found in, so that one fills the gaps.
    marks: { ...(opt.compare && marks(from(opt.compare, s.id))), ...snap.marks },
  })
}

const known = new Set(screens.map((s) => s.id))
const flows = (config.flows ?? [])
  .map((f) => ({ ...f, steps: f.steps.filter((x) => known.has(x.screen)) }))
  .filter((f) => f.steps.length > 1)
const groups = config.groups.filter((g) => screens.some((s) => s.group === g.id))
layout(groups, screens)
const sheet = await thumbs(screens)
const findings = (config.findings ?? []).map((f) => (known.has(f.screen) ? f : { ...f, screen: undefined }))
const atlas = {
  uimap: 1,
  title: config.title,
  recorded: new Date().toISOString(),
  revision: git('rev-parse', '--short', 'HEAD'),
  compare: opt.compare
    ? { before: config.beforeLabel ?? opt.compare, after: config.afterLabel ?? opt.label }
    : undefined,
  thumbs: sheet,
  packed: opt.pack,
  groups,
  screens,
  flows,
  findings,
  paths: config.paths ?? [],
  pathsNote: config.pathsNote,
}
if (opt.pack) pack()
// One record per line keeps the file readable in a diff.
writeFileSync(join(SITE, 'atlas.json'), JSON.stringify(atlas, null, 0).replace(/\},\{"id"/g, '},\n{"id"'))
const files = readdirSync(SITE, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length
console.log(
  `${screens.length} screens, ${screens.filter((s) => s.changed).length} changed, ${flows.length} flows, ${files} files → ${SITE}`,
)
if (missing.length) console.log(`not recorded: ${missing.join(', ')}`)

function marks(dir) {
  const file = join(dir, 'snap.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).marks : {}
}

/* ------------------------------------------------------------------ one frozen page */

function page(s, snap) {
  const css = snap.sheets.map((x) => x.text).join('\n')
  const name = `${hash(css)}.css`
  writeFileSync(join(SITE, 'css', name), asset(css))
  const attrs = (list) => list.map(([k, v]) => ` ${k}="${esc(v)}"`).join('')
  return `<!doctype html>
<html${attrs(snap.htmlAttrs)}>
<head>
<meta charset="utf-8">
<title>${esc(s.title)}</title>
<link rel="stylesheet" href="../css/${name}">
<style>*,*::before,*::after{animation:none!important;transition:none!important}</style>
</head>
<body${attrs(snap.bodyAttrs)}>
${asset(snap.markup)}
<script>
addEventListener('load', () => {
  document.scrollingElement.scrollTop = ${Number(snap.pageScroll) || 0}
  for (const el of document.querySelectorAll('[data-snap-scroll]')) [el.scrollTop, el.scrollLeft] = el.dataset.snapScroll.split(',')
})
</script>
</body>
</html>
`
}

/* Small files go into the page itself, or a map of two hundred screens is a thousand files. What
 * counts is the copies: a drawing on twenty screens would be in twenty pages. */
function asset(text) {
  return text.replace(/asset:([a-f0-9]{16}\.([a-z0-9]+))/g, (_, name, type) => {
    const file = readFileSync(join(ROOT, 'captures', '_assets', name))
    if (file.length * (uses.get(name) ?? 1) < 12_000 && MIME[type])
      return `data:${MIME[type]};base64,${file.toString('base64')}`
    copyFileSync(join(ROOT, 'captures', '_assets', name), join(SITE, 'assets', name))
    return `../assets/${name}`
  })
}

/* ------------------------------------------------------------------ fewer files */

/* packs/<group>.json holds pictures, packs/<group>-pages.json the frozen pages with what they show.
 * Stylesheets and what those load (fonts) stay files. */
function pack() {
  mkdirSync(join(SITE, 'packs'))
  const read = (...at) => readFileSync(join(SITE, ...at))
  const styles = readdirSync(join(SITE, 'css')).map((f) => read('css', f).toString())
  const loaded = new Set()
  for (const g of groups) {
    const pictures = { shots: {}, before: {} }
    const pages = { screens: {}, assets: {} }
    for (const s of screens.filter((q) => q.group === g.id)) {
      pictures.shots[s.id] = read('shots', `${s.id}.webp`).toString('base64')
      if (s.changed) pictures.before[s.id] = read('before', `${s.id}.webp`).toString('base64')
      const html = read('screens', `${s.id}.html`).toString()
      pages.screens[s.id] = html
      for (const [, name] of html.matchAll(/\.\.\/assets\/([a-f0-9]{16}\.[a-z0-9]+)/g)) {
        pages.assets[name] ??= read('assets', name).toString('base64')
        loaded.add(name)
      }
    }
    writeFileSync(join(SITE, 'packs', `${g.id}.json`), JSON.stringify(pictures))
    writeFileSync(join(SITE, 'packs', `${g.id}-pages.json`), JSON.stringify(pages))
  }
  for (const d of ['shots', 'before', 'screens']) rmSync(join(SITE, d), { recursive: true })
  for (const name of loaded) if (!styles.some((css) => css.includes(name))) rmSync(join(SITE, 'assets', name))
}

/* ------------------------------------------------------------------ before and after */

/* The share of pixels that differ visibly, and the box around them. */
async function difference(a, b) {
  const [x, y] = await Promise.all(
    [a, b].map((f) => sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true })),
  )
  const { width: w, height: h } = x.info
  if (w !== y.info.width || h !== y.info.height) return { share: 1 }
  let n = 0
  let box = [w, h, 0, 0]
  for (let i = 0; i < w * h; i++) {
    const o = i * 3
    const d =
      Math.abs(x.data[o] - y.data[o]) +
      Math.abs(x.data[o + 1] - y.data[o + 1]) +
      Math.abs(x.data[o + 2] - y.data[o + 2])
    if (d < 48) continue
    n++
    const px = i % w
    const py = (i / w) | 0
    box = [Math.min(box[0], px), Math.min(box[1], py), Math.max(box[2], px), Math.max(box[3], py)]
  }
  // A handful of pixels is encoder noise.
  if (n < 40) return { share: 0 }
  return {
    share: Number((n / (w * h)).toFixed(4)),
    box: [box[0] / w, box[1] / h, box[2] / w, box[3] / h].map((v) => Number(v.toFixed(3))),
  }
}

/* ------------------------------------------------------------------ the canvas */

/* A block of rows per group, screens left to right in the order the project lists them; the blocks
 * run down as many columns as give the map about the shape of a window. */
function layout(groups, all) {
  const GAP = 120
  const ROW = 260
  const TITLE = 460
  const BETWEEN = 560
  const WIDTH = config.rowWidth ?? 6200
  const blocks = groups.map((group) => {
    const list = all.filter((s) => s.group === group.id)
    let [x, y, tall, wide] = [0, TITLE, 0, 0]
    for (const s of list) {
      if (x > 0 && x + s.w > WIDTH) {
        y += tall + ROW
        x = 0
        tall = 0
      }
      s.x = x
      s.y = y
      x += s.w + GAP
      tall = Math.max(tall, s.h)
      wide = Math.max(wide, x - GAP)
    }
    return { group, list, w: wide, h: y + tall }
  })
  const tallness = (list) => list.reduce((sum, b) => sum + b.h + BETWEEN, 0)
  // The split of the blocks, in order, into n columns whose tallest is shortest.
  const split = (list, n) => {
    if (n === 1 || list.length <= 1) return { cols: [list], h: tallness(list) }
    let best
    for (let i = 1; i < list.length; i++) {
      const rest = split(list.slice(i), n - 1)
      const h = Math.max(tallness(list.slice(0, i)), rest.h)
      if (!best || h < best.h) best = { cols: [list.slice(0, i), ...rest.cols], h }
    }
    return best
  }
  const off = ({ cols, h }) => Math.abs(Math.log((cols.length * (WIDTH + BETWEEN)) / h / 1.4))
  const { cols } = [1, 2, 3, 4, 5].map((n) => split(blocks, n)).sort((p, q) => off(p) - off(q))[0]
  cols.forEach((col, i) => {
    let y = 0
    for (const b of col) {
      b.group.x = i * (WIDTH + BETWEEN)
      b.group.y = y
      for (const s of b.list) {
        s.x += b.group.x
        s.y += y
      }
      y += b.h + BETWEEN
    }
  })
}

/* Zoomed out, a hundred full pictures would be a gigabyte of pixels; one small sheet is not. */
async function thumbs(all) {
  const MAX = 4000
  const parts = []
  let x = 0
  let y = 0
  let tall = 0
  for (const s of all) {
    const w = Math.round(s.w * THUMB)
    const h = Math.round(s.h * THUMB)
    if (x + w > MAX) {
      y += tall + 2
      x = 0
      tall = 0
    }
    s.t = [x, y]
    parts.push({
      input: await sharp(join(SITE, 'shots', `${s.id}.webp`))
        .resize(w, h)
        .toBuffer(),
      left: x,
      top: y,
    })
    x += w + 2
    tall = Math.max(tall, h)
  }
  const size = { width: MAX, height: y + tall }
  await sharp({ create: { ...size, channels: 3, background: '#888' } })
    .composite(parts)
    .webp({ quality: 82 })
    .toFile(join(SITE, 'thumbs.webp'))
  return { scale: THUMB, ...size }
}

function esc(v) {
  return String(v).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}
function hash(s) {
  return createHash('sha256').update(s).digest('hex').slice(0, 12)
}
function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8' }).trim()
  } catch {
    return undefined
  }
}
